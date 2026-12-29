import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Graph } from '../../common/graph';
import { PrismaService } from '../../database/prisma.service';
import { AuthService } from '../auth/auth.service';
import { exportProposalDocument } from '../proposals/proposal-export';
import { checkOperation } from '../workflows/access';
import { uploadDirectory } from '../workflows/files';
import { emitWhatsappBusinessEvent } from './whatsapp-event-bus';
import { WhatsappAutomationsService } from './whatsapp-automations.service';
import { WhatsappService } from './whatsapp.service';

@Controller('api/v1/whatsapp')
export class WhatsappManagementController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(WhatsappService) private readonly whatsapp: WhatsappService,
    @Inject(WhatsappAutomationsService) private readonly automations: WhatsappAutomationsService,
  ) {}

  private async authorize(req: any, pathOverride?: string) {
    await this.auth.authenticate(req);
    const actor = req.actor;
    const roleRows = await this.db.resource.findMany({
      where: { organizationId: actor.organizationId, kind: 'roles', deletedAt: null },
      select: { id: true, data: true },
    });
    const fakeGraph: any = {
      actor,
      list: () => roleRows.map((r: any) => ({ id: r.id, ...(r.data as any) })),
    };
    checkOperation(fakeGraph, {
      module: 'WhatsApp',
      method: req.method,
      path: pathOverride || req.path,
      fields: '',
      response: '',
      access: '',
    });
    return actor;
  }

  @Get('overview')
  async overview(@Req() req: any, @Query('fromDate') fromDate?: string, @Query('toDate') toDate?: string) {
    const actor = await this.authorize(req);
    return this.whatsapp.getOverviewAndAnalytics(actor.organizationId, { fromDate, toDate });
  }

  @Get('analytics')
  async analytics(@Req() req: any, @Query('fromDate') fromDate?: string, @Query('toDate') toDate?: string) {
    const actor = await this.authorize(req);
    return this.whatsapp.getOverviewAndAnalytics(actor.organizationId, { fromDate, toDate });
  }

  @Get('conversations')
  async listConversations(
    @Req() req: any,
    @Query('search') search?: string,
    @Query('filter') filter?: string,
    @Query('assignedTo') assignedTo?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const actor = await this.authorize(req);
    const [result, employees] = await Promise.all([
      this.whatsapp.listConversations(actor.organizationId, {
        search,
        filter,
        assignedTo,
        page: page ? Number(page) : 1,
        limit: limit ? Number(limit) : 40,
      }),
      this.db.resource.findMany({
        where: { organizationId: actor.organizationId, kind: 'employees', deletedAt: null },
        select: { id: true, data: true },
      }),
    ]);
    return {
      ...result,
      employees: employees.map((e: any) => ({ id: e.id, name: (e.data as any)?.name || 'User', roleCode: (e.data as any)?.roleCode || 'Member' })),
    };
  }

  @Get('conversations/:id')
  async getConversation(
    @Req() req: any,
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const actor = await this.authorize(req);
    const detail = await this.whatsapp.getConversationDetail(
      actor.organizationId,
      id,
      page ? Number(page) : 1,
      limit ? Number(limit) : 50,
    );

    const linkedLeadId = detail.conversation?.linkedLeadId || detail.contact?.linkedLeadId || null;
    const [leadRow, proposalRows, taskRows, leadsList] = await Promise.all([
      linkedLeadId
        ? this.db.resource.findFirst({ where: { id: linkedLeadId, organizationId: actor.organizationId, kind: 'leads', deletedAt: null } })
        : Promise.resolve(null),
      this.db.resource.findMany({ where: { organizationId: actor.organizationId, kind: 'proposals', deletedAt: null } }),
      this.db.resource.findMany({ where: { organizationId: actor.organizationId, kind: 'tasks', deletedAt: null } }),
      this.db.resource.findMany({ where: { organizationId: actor.organizationId, kind: 'leads', deletedAt: null }, take: 50 }),
    ]);

    const relatedProposals = proposalRows
      .map((p: any) => ({ id: p.id, ...(p.data as any) }))
      .filter((p: any) => (linkedLeadId && p.leadId === linkedLeadId) || p.conversationId === id);

    const relatedTasks = taskRows
      .map((t: any) => ({ id: t.id, ...(t.data as any) }))
      .filter((t: any) => (linkedLeadId && t.leadId === linkedLeadId) || t.relatedEntityId === id);

    return {
      ...detail,
      linkedLead: leadRow ? { id: leadRow.id, ...(leadRow.data as any) } : null,
      relatedProposals,
      relatedTasks,
      availableLeads: leadsList.map((l: any) => ({
        id: l.id,
        company: (l.data as any)?.company || '',
        contactName: (l.data as any)?.contactName || '',
        phone: (l.data as any)?.phone || '',
        stage: (l.data as any)?.stage || 'New',
      })),
    };
  }

  @Post('conversations/:id/read')
  async markRead(@Req() req: any, @Param('id') id: string) {
    const actor = await this.authorize(req);
    return this.whatsapp.markConversationRead(actor.organizationId, actor.employeeId || actor.id, id);
  }

  @Patch('conversations/:id')
  async updateConversation(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    const actor = await this.authorize(req);
    return this.whatsapp.updateConversation(actor.organizationId, actor.employeeId || actor.id, id, {
      assignedTo: body?.assignedTo,
      status: body?.status,
      note: body?.note,
      linkedLeadId: body?.linkedLeadId,
    });
  }

  @Post('conversations/:id/messages')
  async sendConversationMessage(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    const actor = await this.authorize(req);
    const detail = await this.whatsapp.getConversationDetail(actor.organizationId, id, 1, 1);
    const phone = detail.conversation?.phoneDigits || detail.contact?.phoneDigits;
    if (!phone) throw new BadRequestException('Conversation contact phone is missing');
    return this.whatsapp.sendMessage(actor.organizationId, {
      to: phone,
      type: body?.type || 'text',
      textBody: body?.textBody,
      templateName: body?.templateName,
      languageCode: body?.languageCode,
      components: body?.components,
      mediaId: body?.mediaId,
      mediaUrl: body?.mediaUrl,
      filename: body?.filename,
      caption: body?.caption,
      sourceModule: 'whatsapp_inbox',
      relatedEntityId: detail.conversation?.linkedLeadId || id,
      relatedEntityType: detail.conversation?.linkedLeadId ? 'lead' : 'conversation',
      senderEmployeeId: actor.employeeId || actor.id,
      senderName: actor.name || null,
    });
  }

  @Post('conversations/:id/create-proposal')
  async createProposalFromConversation(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    const actor = await this.authorize(req, '/api/v1/proposals');
    const detail = await this.whatsapp.getConversationDetail(actor.organizationId, id, 1, 1);
    const contact = detail.contact || {};
    const conv = detail.conversation || {};
    const now = new Date().toISOString();

    let leadId = body?.leadId || conv.linkedLeadId || contact.linkedLeadId || null;
    let leadData: Record<string, any> | null = null;

    if (leadId) {
      const leadRow = await this.db.resource.findFirst({
        where: { id: leadId, organizationId: actor.organizationId, kind: 'leads', deletedAt: null },
      });
      if (leadRow) leadData = (leadRow.data || {}) as Record<string, any>;
    } else if (body?.createLead?.companyName) {
      const createdLead = await this.db.resource.create({
        data: {
          organizationId: actor.organizationId,
          kind: 'leads',
          code: `LD-WA-${Date.now().toString(36).toUpperCase()}`,
          ownerId: actor.employeeId || actor.id,
          createdBy: actor.id,
          updatedBy: actor.id,
          data: {
            companyName: String(body.createLead.companyName).trim(),
            contactName: String(body.createLead.contactName || contact.displayName || '').trim(),
            phone: contact.phoneNumber || conv.phoneNumber || '',
            stage: 'New',
            source: 'WhatsApp',
            ownerId: actor.employeeId || actor.id,
            createdAt: now,
          },
        },
      });
      leadId = createdLead.id;
      leadData = createdLead.data as Record<string, any>;
    }

    if (leadId) {
      await this.whatsapp.updateConversation(actor.organizationId, actor.employeeId || actor.id, id, {
        linkedLeadId: leadId,
      });
    }

    const code = `PROP-WA-${Date.now().toString(36).toUpperCase()}`;
    const proposalData = {
      code,
      title: String(body?.title || `${leadData?.companyName || contact.displayName || 'Customer'} LPG Proposal`).trim(),
      companyName: leadData?.companyName || body?.companyName || contact.displayName || '',
      attention: leadData?.contactName || contact.displayName || '',
      phone: leadData?.phone || contact.phoneNumber || conv.phoneNumber || '',
      address: leadData?.address || '',
      plantTypeId: leadData?.plantTypeId || null,
      fuelId: leadData?.fuelId || null,
      dailyConsumption: leadData?.dailyConsumption ?? null,
      monthlyConsumption: leadData?.monthlyConsumption ?? null,
      operatingHoursPerDay: leadData?.operatingHoursPerDay ?? null,
      workingDaysPerMonth: leadData?.workingDaysPerMonth ?? null,
      leadId,
      conversationId: id,
      status: 'draft',
      ownerId: actor.employeeId || actor.id,
      createdAt: now,
      updatedAt: now,
    };

    const createdProposal = await this.db.resource.create({
      data: {
        organizationId: actor.organizationId,
        kind: 'proposals',
        code,
        ownerId: actor.employeeId || actor.id,
        createdBy: actor.id,
        updatedBy: actor.id,
        data: proposalData,
      },
    });

    emitWhatsappBusinessEvent(actor.organizationId, 'proposal.created', {
      entityId: createdProposal.id,
      entityType: 'proposals',
      recipientPhone: proposalData.phone || null,
      variables: {
        client_name: proposalData.attention || proposalData.companyName,
        company_name: proposalData.companyName,
        proposal_number: code,
        proposal_title: proposalData.title,
      },
    });

    return { proposal: { id: createdProposal.id, ...proposalData }, leadId };
  }

  @Post('proposals/:id/send')
  async sendProposalViaWhatsapp(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    const actor = await this.authorize(req, '/api/v1/proposals');
    if (body?.confirmed !== true) {
      throw new BadRequestException('Explicit employee confirmation (confirmed: true) is required before sending a proposal.');
    }
    const proposalRow = await this.db.resource.findFirst({
      where: { id, organizationId: actor.organizationId, kind: 'proposals', deletedAt: null },
    });
    if (!proposalRow) throw new BadRequestException('Proposal not found');
    const pData = (proposalRow.data || {}) as Record<string, any>;
    const recipient = body?.to || pData.phone;
    if (!recipient) throw new BadRequestException('Recipient phone number is required');

    let mediaId = body?.mediaId || null;
    let filename = body?.filename || `${pData.code || 'Clear_Energy_Proposal'}.pdf`;

    // Automatically generate proposal PDF and upload to Meta Media API when no mediaId is passed
    if (!mediaId && body?.attachPdf !== false) {
      const graphKinds = ['proposals', 'leads', 'price-bases', 'master:fuels', 'master:plant-types', 'master:equipment', 'master:sizing', 'files', 'employees', 'roles'];
      const resourceRows = await this.db.resource.findMany({
        where: { organizationId: actor.organizationId, kind: { in: graphKinds }, deletedAt: null },
      });
      const mappedRows = resourceRows.map((r: any) => ({
        id: r.id,
        kind: r.kind,
        parentId: r.parentId,
        ownerId: r.ownerId,
        code: r.code,
        version: r.version,
        active: r.active,
        deletedAt: r.deletedAt,
        createdAt: r.createdAt?.toISOString?.() || r.createdAt,
        updatedAt: r.updatedAt?.toISOString?.() || r.updatedAt,
        ...(r.data as any),
      }));
      const g = new Graph(mappedRows, actor, 'Asia/Kolkata');
      const proposalRec = g.get('proposals', id);
      const exportJob = await exportProposalDocument(g, proposalRec, 'pdf');
      const fileRec = g.get('files', exportJob.resultFileId);
      filename = fileRec.originalName || filename;
      const pdfBuffer = await fs.readFile(path.join(uploadDirectory(), fileRec.storageName));
      const uploaded = await this.whatsapp.uploadMedia(actor.organizationId, pdfBuffer, 'application/pdf', filename);
      mediaId = uploaded.mediaId;

      // Persist newly generated file record in DB so it is linked to lead & proposal
      await this.db.resource.create({
        data: {
          id: fileRec.id,
          organizationId: actor.organizationId,
          kind: 'files',
          code: fileRec.id,
          ownerId: actor.employeeId || actor.id,
          createdBy: actor.id,
          updatedBy: actor.id,
          data: fileRec,
        },
      }).catch(() => {});
    }

    const templateComponents = body?.templateName && mediaId
      ? [
          { type: 'header', parameters: [{ type: 'document', document: { id: mediaId, filename } }] },
          ...(Array.isArray(body?.components) ? body.components : []),
        ]
      : body?.components;

    const sendResult = await this.whatsapp.sendMessage(actor.organizationId, {
      to: String(recipient),
      type: body?.templateName ? 'template' : mediaId || body?.mediaUrl ? 'document' : 'text',
      textBody: body?.textBody || `Hello ${pData.attention || ''}, please find your proposal ${pData.code || id} from Clear Energy.`,
      templateName: body?.templateName,
      languageCode: body?.languageCode || 'en',
      components: templateComponents,
      mediaId: mediaId || undefined,
      mediaUrl: body?.mediaUrl,
      filename,
      caption: body?.caption || `Clear Energy Proposal ${pData.code || ''}`.trim(),
      sourceModule: 'proposals',
      relatedEntityId: id,
      relatedEntityType: 'proposal',
      senderEmployeeId: actor.employeeId || actor.id,
      senderName: actor.name || null,
    });

    if (sendResult.status !== 'failed') {
      const now = new Date().toISOString();
      await this.db.resource.update({
        where: { id: proposalRow.id },
        data: {
          data: { ...pData, status: 'sent', sentAt: now, updatedAt: now },
          updatedBy: actor.id,
          version: { increment: 1 },
        },
      });
      emitWhatsappBusinessEvent(actor.organizationId, 'proposal.sent', {
        entityId: id,
        entityType: 'proposals',
        recipientPhone: String(recipient),
        variables: {
          client_name: pData.attention || pData.companyName || '',
          company_name: pData.companyName || '',
          proposal_number: pData.code || id,
          proposal_title: pData.title || pData.companyName || 'LPG Proposal',
        },
      });
    }

    return { ...sendResult, mediaId, filename };
  }

  @Post('messages/send')
  async sendDirectMessage(@Req() req: any, @Body() body: any) {
    const actor = await this.authorize(req);
    if (!body?.to) throw new BadRequestException('Recipient phone number is required');
    return this.whatsapp.sendMessage(actor.organizationId, {
      to: String(body.to),
      type: body?.type || (body?.templateName ? 'template' : 'text'),
      textBody: body?.textBody,
      templateName: body?.templateName,
      languageCode: body?.languageCode,
      components: body?.components,
      mediaId: body?.mediaId,
      mediaUrl: body?.mediaUrl,
      filename: body?.filename,
      caption: body?.caption,
      sourceModule: body?.sourceModule || 'whatsapp',
      relatedEntityId: body?.relatedEntityId || null,
      relatedEntityType: body?.relatedEntityType || null,
      senderEmployeeId: actor.employeeId || actor.id,
      senderName: actor.name || null,
    });
  }





  @Post('messages/:id/retry')
  async retryMessage(@Req() req: any, @Param('id') id: string) {
    const actor = await this.authorize(req);
    return this.whatsapp.retryMessage(actor.organizationId, actor.employeeId || actor.id, id);
  }

  @Post('media/upload')
  @UseInterceptors(FileInterceptor('file'))
  async uploadMedia(@Req() req: any, @UploadedFile() file: any) {
    const actor = await this.authorize(req);
    if (!file?.buffer) throw new BadRequestException('File upload is required');
    return this.whatsapp.uploadMedia(
      actor.organizationId,
      file.buffer,
      file.mimetype || 'application/octet-stream',
      file.originalname || 'attachment',
    );
  }

  @Get('contacts')
  async listContacts(
    @Req() req: any,
    @Query('search') search?: string,
    @Query('consentStatus') consentStatus?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const actor = await this.authorize(req);
    return this.whatsapp.listContacts(actor.organizationId, {
      search,
      consentStatus,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Post('contacts')
  async saveContact(@Req() req: any, @Body() body: any) {
    const actor = await this.authorize(req);
    return this.whatsapp.saveContact(actor.organizationId, actor.employeeId || actor.id, body || {});
  }

  @Get('templates')
  async listTemplates(@Req() req: any) {
    const actor = await this.authorize(req);
    return { items: await this.whatsapp.listTemplates(actor.organizationId) };
  }

  @Post('templates/sync')
  async syncTemplates(@Req() req: any) {
    const actor = await this.authorize(req);
    return this.whatsapp.syncTemplates(actor.organizationId, actor.employeeId || actor.id);
  }

  @Post('templates')
  async createTemplate(@Req() req: any, @Body() body: any) {
    const actor = await this.authorize(req);
    if (!body?.name || !body?.language || !Array.isArray(body?.components)) {
      throw new BadRequestException('Template name, language, and components are required');
    }
    return this.whatsapp.createTemplate(actor.organizationId, actor.employeeId || actor.id, {
      name: String(body.name).trim(),
      category: body.category || 'UTILITY',
      language: String(body.language).trim(),
      components: body.components,
    });
  }

  @Post('templates/:id/test')
  async testTemplate(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    const actor = await this.authorize(req);
    const tpls = await this.whatsapp.listTemplates(actor.organizationId);
    const tpl = tpls.find((t: any) => t.id === id || t.name === id);
    if (!tpl) throw new BadRequestException('Template not found');
    if (tpl.status !== 'APPROVED') throw new BadRequestException('Only Meta-approved templates can be tested');
    if (!body?.to) throw new BadRequestException('Recipient phone number is required');
    return this.whatsapp.sendMessage(actor.organizationId, {
      to: String(body.to),
      type: 'template',
      templateName: tpl.name,
      languageCode: tpl.language || 'en',
      components: Array.isArray(body.components) ? body.components : [],
      sourceModule: 'template_test',
      relatedEntityId: tpl.id,
      senderEmployeeId: actor.employeeId || actor.id,
      senderName: actor.name || null,
    });
  }





  @Get('automations')
  async listAutomations(@Req() req: any) {
    const actor = await this.authorize(req);
    const [items, catalog, runs] = await Promise.all([
      this.automations.listAutomations(actor.organizationId),
      Promise.resolve(this.automations.getCatalog()),
      this.automations.listRuns(actor.organizationId, undefined, 50),
    ]);
    return { items, catalog, runs };
  }

  @Get('automations/catalog')
  async automationCatalog(@Req() req: any) {
    await this.authorize(req);
    return { items: this.automations.getCatalog() };
  }

  @Get('automations/runs')
  async automationRuns(@Req() req: any, @Query('automationId') automationId?: string) {
    const actor = await this.authorize(req);
    return { items: await this.automations.listRuns(actor.organizationId, automationId) };
  }

  @Post('automations')
  async createAutomation(@Req() req: any, @Body() body: any) {
    const actor = await this.authorize(req);
    if (!body?.triggerEvent) throw new BadRequestException('triggerEvent is required');
    return this.automations.saveAutomation(actor.organizationId, actor.employeeId || actor.id, body);
  }

  @Patch('automations/:id')
  async updateAutomation(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    const actor = await this.authorize(req);
    return this.automations.saveAutomation(actor.organizationId, actor.employeeId || actor.id, body || {}, id);
  }

  @Post('automations/runs/:runId/cancel')
  async cancelAutomationRun(@Req() req: any, @Param('runId') runId: string) {
    const actor = await this.authorize(req, '/api/v1/whatsapp/automations');
    return this.automations.cancelPendingRun(actor.organizationId, actor.employeeId || actor.id, runId);
  }

  @Get('history')
  async history(
    @Req() req: any,
    @Query('search') search?: string,
    @Query('direction') direction?: string,
    @Query('status') status?: string,
    @Query('sourceModule') sourceModule?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const actor = await this.authorize(req);
    return this.whatsapp.listMessageHistory(actor.organizationId, {
      search,
      direction,
      status,
      sourceModule,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Get('webhook-logs')
  async webhookLogs(
    @Req() req: any,
    @Query('eventType') eventType?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const actor = await this.authorize(req);
    return this.whatsapp.listWebhookLogs(actor.organizationId, {
      eventType,
      status,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Get('settings')
  async getSettings(@Req() req: any) {
    const actor = await this.authorize(req);
    return this.whatsapp.getSettings(actor.organizationId);
  }

  @Patch('settings')
  async updateSettings(@Req() req: any, @Body() body: any) {
    const actor = await this.authorize(req);
    return this.whatsapp.updateSettings(actor.organizationId, actor.employeeId || actor.id, body || {});
  }

  @Post('settings/test-connection')
  async testConnection(@Req() req: any) {
    const actor = await this.authorize(req);
    return this.whatsapp.testConnection(actor.organizationId, actor.employeeId || actor.id);
  }

  @Post('settings/test-message')
  async testMessage(@Req() req: any, @Body() body: any) {
    const actor = await this.authorize(req);
    if (!body?.to) throw new BadRequestException('Recipient phone number is required');
    return this.whatsapp.sendMessage(actor.organizationId, {
      to: String(body.to),
      type: body?.templateName ? 'template' : 'text',
      textBody: body?.textBody || 'Grid WhatsApp test message',
      templateName: body?.templateName,
      languageCode: body?.languageCode || 'en',
      sourceModule: 'settings_test',
      senderEmployeeId: actor.employeeId || actor.id,
      senderName: actor.name || null,
    });
  }




}
