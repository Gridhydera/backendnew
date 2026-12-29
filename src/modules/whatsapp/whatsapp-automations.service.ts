import { createHash } from 'node:crypto';
import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { WHATSAPP_RESOURCE_KINDS } from './whatsapp-crypto-config';
import { registerWhatsappEventListener, registerWhatsappJobExecutor } from './whatsapp-event-bus';
import { formatWhatsappLog, sanitizeErrorMessage, whatsappLogger } from './whatsapp-logger';
import { WhatsappGateway } from './whatsapp.gateway';

export interface AutomationTriggerCatalogItem {
  eventKey: string;
  label: string;
  sourceModule: string;
  category: 'Leads & Clients' | 'Tasks' | 'Employees' | 'Proposals' | 'WhatsApp' | 'Custom';
  description: string;
  availableVariables: string[];
  legacyNotificationEvent?: boolean;
}

export const WHATSAPP_AUTOMATION_CATALOG: AutomationTriggerCatalogItem[] = [
  { eventKey: 't_assign', label: 'Task Assigned', sourceModule: 'tasks', category: 'Tasks', description: 'Triggered when a task is assigned to an employee.', availableVariables: ['employee_name', 'task_title', 'due_date', 'priority'], legacyNotificationEvent: true },
  { eventKey: 't_remind', label: 'Task Reminder', sourceModule: 'tasks', category: 'Tasks', description: 'Triggered when a manager/admin sends a task reminder.', availableVariables: ['employee_name', 'task_title', 'due_date'], legacyNotificationEvent: true },
  { eventKey: 't_due', label: 'Task Due Soon', sourceModule: 'tasks', category: 'Tasks', description: 'Triggered when a task reaches its due date.', availableVariables: ['employee_name', 'task_title', 'due_date'], legacyNotificationEvent: true },
  { eventKey: 't_over', label: 'Task Overdue', sourceModule: 'tasks', category: 'Tasks', description: 'Triggered when a task becomes overdue.', availableVariables: ['employee_name', 'task_title', 'due_date'], legacyNotificationEvent: true },
  { eventKey: 't_ment', label: '@Mention in Comment', sourceModule: 'comments', category: 'Tasks', description: 'Triggered when someone is @mentioned in a task, lead, or leave comment.', availableVariables: ['employee_name', 'mentioned_by', 'entity_title'], legacyNotificationEvent: true },

  { eventKey: 'l_assign', label: 'Lead Assigned', sourceModule: 'leads', category: 'Leads & Clients', description: 'Triggered when a lead is assigned to a sales engineer.', availableVariables: ['assigned_employee_name', 'company_name', 'client_name', 'stage'], legacyNotificationEvent: true },
  { eventKey: 'l_fu', label: 'Lead Follow-up Due', sourceModule: 'leads', category: 'Leads & Clients', description: 'Triggered when a lead follow-up is due or scheduled.', availableVariables: ['client_name', 'company_name', 'assigned_employee_name', 'follow_up_date'], legacyNotificationEvent: true },
  { eventKey: 'l_stage', label: 'Lead Stage Changed', sourceModule: 'leads', category: 'Leads & Clients', description: 'Triggered when a lead moves to a new pipeline stage.', availableVariables: ['client_name', 'company_name', 'stage', 'assigned_employee_name'], legacyNotificationEvent: true },
  { eventKey: 'lead.created', label: 'New Lead Created', sourceModule: 'leads', category: 'Leads & Clients', description: 'Triggered when a new industrial or retail lead is created.', availableVariables: ['client_name', 'company_name', 'assigned_employee_name'] },
  { eventKey: 'client.welcome', label: 'Client Welcome Message', sourceModule: 'leads', category: 'Leads & Clients', description: 'Triggered when a lead converts to Won or client onboarding begins.', availableVariables: ['client_name', 'company_name', 'assigned_employee_name'] },

  { eventKey: 'v_apply', label: 'Leave Applied', sourceModule: 'leave', category: 'Employees', description: 'Triggered when an employee submits a leave application.', availableVariables: ['employee_name', 'leave_type', 'from_date', 'to_date'], legacyNotificationEvent: true },
  { eventKey: 'v_dec', label: 'Leave Approved / Rejected', sourceModule: 'leave', category: 'Employees', description: 'Triggered when a leave request is approved or rejected.', availableVariables: ['employee_name', 'decision', 'from_date', 'to_date'], legacyNotificationEvent: true },
  { eventKey: 'v_app', label: 'Leave Appeal Submitted', sourceModule: 'leave', category: 'Employees', description: 'Triggered when a rejected leave is appealed.', availableVariables: ['employee_name', 'leave_type'], legacyNotificationEvent: true },
  { eventKey: 'a_late', label: 'Late Attendance Alert', sourceModule: 'attendance', category: 'Employees', description: 'Triggered when an employee checks in late or misses check-in.', availableVariables: ['employee_name', 'check_in_time'], legacyNotificationEvent: true },
  { eventKey: 'a_sig', label: 'Field No-Signal Alert', sourceModule: 'field', category: 'Employees', description: 'Triggered when a field engineer loses GPS signal.', availableVariables: ['employee_name', 'last_seen_at'], legacyNotificationEvent: true },
  { eventKey: 'a_stop', label: 'Field Unplanned Stop Alert', sourceModule: 'field', category: 'Employees', description: 'Triggered when a field engineer has an unplanned stop.', availableVariables: ['employee_name', 'duration_minutes'], legacyNotificationEvent: true },
  { eventKey: 'n_new', label: 'New Announcement Published', sourceModule: 'announcements', category: 'Employees', description: 'Triggered when an admin publishes an announcement.', availableVariables: ['title', 'summary', 'employee_name'], legacyNotificationEvent: true },
  { eventKey: 'n_unread', label: 'Unread Announcement Reminder', sourceModule: 'announcements', category: 'Employees', description: 'Triggered to remind employees of unread announcements.', availableVariables: ['title', 'employee_name'], legacyNotificationEvent: true },

  { eventKey: 'proposal.created', label: 'Proposal Created', sourceModule: 'proposals', category: 'Proposals', description: 'Triggered when a draft proposal is created.', availableVariables: ['client_name', 'company_name', 'proposal_number', 'proposal_title', 'proposal_amount', 'assigned_employee_name'] },
  { eventKey: 'proposal.updated', label: 'Proposal Updated', sourceModule: 'proposals', category: 'Proposals', description: 'Triggered when a proposal is updated.', availableVariables: ['client_name', 'company_name', 'proposal_number', 'proposal_title', 'proposal_amount', 'assigned_employee_name'] },
  { eventKey: 'proposal.document_generated', label: 'Proposal Document Generated', sourceModule: 'proposals', category: 'Proposals', description: 'Triggered when a proposal PDF/Word/Excel is generated (does not mean sent).', availableVariables: ['client_name', 'company_name', 'proposal_number', 'proposal_title', 'proposal_amount', 'proposal_link', 'assigned_employee_name'] },
  { eventKey: 'proposal.sent', label: 'Proposal Sent', sourceModule: 'proposals', category: 'Proposals', description: 'Triggered when a proposal is explicitly sent to the client.', availableVariables: ['client_name', 'company_name', 'proposal_number', 'proposal_title', 'proposal_amount', 'proposal_link', 'expiry_date', 'assigned_employee_name'] },
  { eventKey: 'proposal.approved', label: 'Proposal Approved', sourceModule: 'proposals', category: 'Proposals', description: 'Triggered when a proposal is approved.', availableVariables: ['client_name', 'company_name', 'proposal_number', 'proposal_title', 'proposal_amount', 'assigned_employee_name'] },
  { eventKey: 'proposal.rejected', label: 'Proposal Rejected', sourceModule: 'proposals', category: 'Proposals', description: 'Triggered when a proposal is rejected.', availableVariables: ['client_name', 'company_name', 'proposal_number', 'proposal_title', 'assigned_employee_name'] },
  { eventKey: 'proposal.expired', label: 'Proposal Expired', sourceModule: 'proposals', category: 'Proposals', description: 'Triggered when a proposal passes its validity/expiry date.', availableVariables: ['client_name', 'company_name', 'proposal_number', 'proposal_title', 'expiry_date', 'assigned_employee_name'] },
  { eventKey: 'proposal.follow_up_due', label: 'Proposal Follow-up Due', sourceModule: 'proposals', category: 'Proposals', description: 'Triggered when a proposal follow-up is due.', availableVariables: ['client_name', 'company_name', 'proposal_number', 'proposal_title', 'proposal_link', 'assigned_employee_name'] },

  { eventKey: 'whatsapp.inbound_message', label: 'Incoming WhatsApp Message', sourceModule: 'whatsapp', category: 'WhatsApp', description: 'Triggered on incoming WhatsApp messages matching optional keywords.', availableVariables: ['client_name', 'phone_number', 'message_preview'] },
  { eventKey: 'whatsapp.inbound_proposal_enquiry', label: 'Inbound Proposal Enquiry (Draft Intake)', sourceModule: 'whatsapp', category: 'WhatsApp', description: 'Creates a draft proposal intake task for employee confirmation when an inbound enquiry matches.', availableVariables: ['client_name', 'phone_number', 'message_preview'] },
];

export type WhatsappSendCallback = (params: {
  organizationId: string;
  to: string;
  type: 'text' | 'template';
  textBody?: string;
  templateName?: string;
  languageCode?: string;
  components?: any[];
  sourceModule: string;
  relatedEntityId?: string | null;
  relatedEntityType?: string | null;
  automationId?: string | null;
}) => Promise<{ messageId?: string | null; providerMessageId?: string | null }>;

@Injectable()
export class WhatsappAutomationsService implements OnModuleInit {
  private sendCallback: WhatsappSendCallback | null = null;

  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Optional() @Inject(WhatsappGateway) private readonly gateway?: WhatsappGateway,
  ) {}

  onModuleInit() {
    registerWhatsappEventListener((organizationId, eventKey, context) =>
      this.dispatchEvent(organizationId, eventKey, context),
    );
    registerWhatsappJobExecutor((organizationId, payload) =>
      this.executeAutomationJob(organizationId, payload),
    );
  }

  registerSender(cb: WhatsappSendCallback) {
    this.sendCallback = cb;
  }

  getCatalog(): AutomationTriggerCatalogItem[] {
    return WHATSAPP_AUTOMATION_CATALOG;
  }

  async listAutomations(organizationId: string): Promise<any[]> {
    if (!this.db?.resource?.findMany) return [];
    const rows = await this.db.resource.findMany({
      where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.AUTOMATIONS, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r: any) => ({ id: r.id, ...(r.data as any), createdAt: r.createdAt, updatedAt: r.updatedAt }));
  }

  async listRuns(organizationId: string, automationId?: string, limit = 100): Promise<any[]> {
    if (!this.db?.resource?.findMany) return [];
    const rows = await this.db.resource.findMany({
      where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.AUTOMATION_RUNS, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 250),
    });
    return rows
      .map((r: any) => ({ id: r.id, ...(r.data as any), createdAt: r.createdAt }))
      .filter((r: any) => !automationId || r.automationId === automationId);
  }

  async saveAutomation(
    organizationId: string,
    actorId: string,
    input: Record<string, any>,
    id?: string,
  ): Promise<any> {
    const now = new Date().toISOString();
    const catalogItem = WHATSAPP_AUTOMATION_CATALOG.find((c) => c.eventKey === input.triggerEvent);
    const delayMinutes = Math.max(0, Number(input.delayMinutes || 0));
    const delayHours = Math.max(0, Number(input.delayHours || 0));
    const scheduledAt = input.scheduledAt ? String(input.scheduledAt) : null;

    const baseData = {
      name: String(input.name || catalogItem?.label || 'WhatsApp Automation').trim(),
      sourceModule: String(input.sourceModule || catalogItem?.sourceModule || 'custom'),
      triggerEvent: String(input.triggerEvent || ''),
      triggerConditions: input.triggerConditions && typeof input.triggerConditions === 'object' ? input.triggerConditions : {},
      recipientMode: String(input.recipientMode || 'contact'),
      customRecipients: Array.isArray(input.customRecipients) ? input.customRecipients : [],
      templateName: String(input.templateName || '').trim(),
      templateLanguage: String(input.templateLanguage || 'en').trim(),
      variableMapping: input.variableMapping && typeof input.variableMapping === 'object' ? input.variableMapping : {},
      schedule: scheduledAt ? 'scheduled' : delayMinutes > 0 || delayHours > 0 ? 'delayed' : input.schedule || 'immediate',
      delayMinutes,
      delayHours,
      scheduledAt,
      retryCount: Math.min(Math.max(Number(input.retryCount ?? 1), 0), 5),
      enabled: Boolean(input.enabled === true),
      updatedAt: now,
    };

    if (id) {
      const existing = await this.db.resource.findFirst({
        where: { id, organizationId, kind: WHATSAPP_RESOURCE_KINDS.AUTOMATIONS, deletedAt: null },
      });
      if (!existing) throw new Error('Automation not found');
      const cur = (existing.data || {}) as Record<string, any>;
      const merged = {
        ...cur,
        ...baseData,
        lastExecutedAt: cur.lastExecutedAt || null,
        successCount: Number(cur.successCount || 0),
        failureCount: Number(cur.failureCount || 0),
      };
      const updated = await this.db.resource.update({
        where: { id: existing.id },
        data: { data: merged, updatedBy: actorId, version: { increment: 1 } },
      });
      return { id: updated.id, ...merged };
    }

    const code = `auto_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const data = {
      ...baseData,
      lastExecutedAt: null,
      successCount: 0,
      failureCount: 0,
      createdAt: now,
    };
    const created = await this.db.resource.create({
      data: {
        organizationId,
        kind: WHATSAPP_RESOURCE_KINDS.AUTOMATIONS,
        code,
        createdBy: actorId,
        updatedBy: actorId,
        data,
      },
    });
    return { id: created.id, ...data };
  }

  async cancelPendingRun(organizationId: string, actorId: string, runId: string): Promise<any> {
    const runRow = await this.db.resource.findFirst({
      where: { id: runId, organizationId, kind: WHATSAPP_RESOURCE_KINDS.AUTOMATION_RUNS, deletedAt: null },
    });
    if (!runRow) throw new Error('Automation run not found');
    const runData = (runRow.data || {}) as Record<string, any>;
    if (runData.status !== 'scheduled' && runData.status !== 'retry_scheduled') {
      throw new Error('Only scheduled or pending retry runs can be cancelled');
    }
    const now = new Date().toISOString();
    if (runData.jobId) {
      const jobRow = await this.db.resource.findFirst({
        where: { id: runData.jobId, organizationId, kind: 'jobs', deletedAt: null },
      });
      if (jobRow && this.db.resource.update) {
        await this.db.resource.update({
          where: { id: jobRow.id },
          data: {
            data: { ...(jobRow.data as any), status: 'cancelled', cancelledAt: now },
            updatedBy: actorId,
            version: { increment: 1 },
          },
        });
      }
    }
    const nextRun = { ...runData, status: 'cancelled', cancelledAt: now, cancelledBy: actorId };
    await this.db.resource.update({
      where: { id: runRow.id },
      data: { data: nextRun, updatedBy: actorId, version: { increment: 1 } },
    });
    return { id: runRow.id, ...nextRun };
  }

  async dispatchEvent(
    organizationId: string,
    triggerEvent: string,
    context: {
      entityId: string;
      entityType?: string;
      recipientPhone?: string | null;
      variables?: Record<string, any>;
      messageText?: string;
      contactId?: string;
      conversationId?: string;
    },
  ): Promise<{ triggered: number; scheduled: number; skipped: number; failed: number }> {
    if (!this.db?.resource?.findMany) return { triggered: 0, scheduled: 0, skipped: 0, failed: 0 };
    const all = await this.listAutomations(organizationId);
    const matching = all.filter((a) => a.enabled === true && a.triggerEvent === triggerEvent);
    if (matching.length === 0) return { triggered: 0, scheduled: 0, skipped: 0, failed: 0 };

    let triggered = 0;
    let scheduled = 0;
    let skipped = 0;
    let failed = 0;

    for (const auto of matching) {
      try {
        if (auto.triggerConditions?.keywordIncludes && context.messageText) {
          const kw = String(auto.triggerConditions.keywordIncludes).toLowerCase();
          if (!String(context.messageText).toLowerCase().includes(kw)) {
            skipped += 1;
            continue;
          }
        }
        if (auto.triggerConditions?.stage && context.variables?.stage) {
          if (String(auto.triggerConditions.stage).toLowerCase() !== String(context.variables.stage).toLowerCase()) {
            skipped += 1;
            continue;
          }
        }

        const idempotencyKey = createHash('sha256')
          .update(`${organizationId}:${auto.id}:${triggerEvent}:${context.entityId}`)
          .digest('hex')
          .slice(0, 40);

        const existingRun = await this.db.resource.findFirst({
          where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.AUTOMATION_RUNS, code: idempotencyKey, deletedAt: null },
          select: { id: true },
        });
        if (existingRun) {
          skipped += 1;
          continue;
        }

        if (triggerEvent === 'whatsapp.inbound_proposal_enquiry') {
          await this.createDraftProposalIntakeTask(organizationId, auto, context, idempotencyKey);
          triggered += 1;
          continue;
        }

        const totalDelayMinutes = Number(auto.delayMinutes || 0) + Number(auto.delayHours || 0) * 60;
        const explicitScheduledMs = auto.scheduledAt ? new Date(auto.scheduledAt).getTime() : 0;
        const isFutureScheduled = (explicitScheduledMs > Date.now()) || totalDelayMinutes > 0;

        if (isFutureScheduled) {
          const scheduledAt =
            explicitScheduledMs > Date.now()
              ? new Date(explicitScheduledMs).toISOString()
              : new Date(Date.now() + totalDelayMinutes * 60_000).toISOString();

          const jobRow = await this.db.resource.create({
            data: {
              organizationId,
              kind: 'jobs',
              code: `JOB-WA-${idempotencyKey.slice(0, 12)}`,
              createdBy: 'whatsapp-automation',
              updatedBy: 'whatsapp-automation',
              data: {
                type: 'whatsapp-automation',
                status: 'queued',
                attempts: 0,
                maxAttempts: Math.max(1, Number(auto.retryCount ?? 1) + 1),
                payload: {
                  automationId: auto.id,
                  triggerEvent,
                  context,
                  idempotencyKey,
                  scheduledAt,
                },
              },
            },
          });

          await this.db.resource.create({
            data: {
              organizationId,
              kind: WHATSAPP_RESOURCE_KINDS.AUTOMATION_RUNS,
              code: idempotencyKey,
              createdBy: 'whatsapp-automation',
              updatedBy: 'whatsapp-automation',
              data: {
                automationId: auto.id,
                automationName: auto.name,
                triggerEvent,
                entityId: context.entityId,
                status: 'scheduled',
                scheduledAt,
                jobId: jobRow.id,
                executedAt: null,
              },
            },
          });
          scheduled += 1;
          continue;
        }

        const ok = await this.executeAutomationInternal(organizationId, auto, triggerEvent, context, idempotencyKey);
        if (ok) triggered += 1;
        else failed += 1;
      } catch (err: any) {
        failed += 1;
        whatsappLogger.warn(
          formatWhatsappLog('automation.execution.failed', {
            organizationId,
            automationId: auto.id,
            triggerEvent,
            error: sanitizeErrorMessage(err),
          }),
        );
      }
    }

    return { triggered, scheduled, skipped, failed };
  }

  async executeAutomationJob(organizationId: string, payload: Record<string, any>): Promise<void> {
    const autoRow = await this.db.resource.findFirst({
      where: { id: payload.automationId, organizationId, kind: WHATSAPP_RESOURCE_KINDS.AUTOMATIONS, deletedAt: null },
    });
    const runRow = await this.db.resource.findFirst({
      where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.AUTOMATION_RUNS, code: payload.idempotencyKey, deletedAt: null },
    });

    if (!autoRow || !(autoRow.data as any)?.enabled || (runRow?.data as any)?.status === 'cancelled') {
      if (runRow && (runRow.data as any)?.status !== 'cancelled' && this.db.resource.update) {
        await this.db.resource.update({
          where: { id: runRow.id },
          data: {
            data: { ...(runRow.data as any), status: 'cancelled', reason: 'Automation disabled before execution' },
            updatedBy: 'whatsapp-automation',
            version: { increment: 1 },
          },
        });
      }
      return;
    }

    const auto = { id: autoRow.id, ...(autoRow.data as any) };
    await this.executeAutomationInternal(
      organizationId,
      auto,
      payload.triggerEvent,
      payload.context || {},
      payload.idempotencyKey,
      runRow?.id,
    );
  }

  private async executeAutomationInternal(
    organizationId: string,
    auto: any,
    triggerEvent: string,
    context: any,
    idempotencyKey: string,
    existingRunId?: string,
  ): Promise<boolean> {
    const recipients = this.resolveRecipients(auto, context);
    if (recipients.length === 0 || !auto.templateName || !this.sendCallback) {
      return false;
    }

    const vars = context.variables || {};
    const mapping = auto.variableMapping || {};
    const bodyParams = Object.keys(mapping)
      .sort()
      .map((k) => {
        const varKey = mapping[k];
        const val = vars[varKey] ?? vars[k] ?? '';
        return { type: 'text', text: String(val || '-').slice(0, 1024) };
      });
    const components = bodyParams.length > 0 ? [{ type: 'body', parameters: bodyParams }] : [];

    let anySuccess = false;
    let lastError: string | null = null;

    for (const to of recipients) {
      try {
        await this.sendCallback({
          organizationId,
          to,
          type: 'template',
          templateName: auto.templateName,
          languageCode: auto.templateLanguage || 'en',
          components,
          sourceModule: auto.sourceModule || 'automation',
          relatedEntityId: context.entityId,
          relatedEntityType: context.entityType || null,
          automationId: auto.id,
        });
        anySuccess = true;
      } catch (err: any) {
        lastError = sanitizeErrorMessage(err);
      }
    }

    const now = new Date().toISOString();
    const runPayload = {
      automationId: auto.id,
      automationName: auto.name,
      triggerEvent,
      entityId: context.entityId,
      status: anySuccess ? 'success' : 'failed',
      error: lastError,
      recipientCount: recipients.length,
      executedAt: now,
    };

    if (existingRunId && this.db.resource.update) {
      await this.db.resource.update({
        where: { id: existingRunId },
        data: { data: runPayload, updatedBy: 'whatsapp-automation', version: { increment: 1 } },
      });
    } else {
      await this.db.resource.create({
        data: {
          organizationId,
          kind: WHATSAPP_RESOURCE_KINDS.AUTOMATION_RUNS,
          code: idempotencyKey,
          createdBy: 'whatsapp-automation',
          updatedBy: 'whatsapp-automation',
          data: runPayload,
        },
      });
    }

    await this.db.resource.update({
      where: { id: auto.id },
      data: {
        data: {
          ...auto,
          lastExecutedAt: now,
          successCount: Number(auto.successCount || 0) + (anySuccess ? 1 : 0),
          failureCount: Number(auto.failureCount || 0) + (anySuccess ? 0 : 1),
          updatedAt: now,
        },
        updatedBy: 'whatsapp-automation',
        version: { increment: 1 },
      },
    });

    this.gateway?.emitToOrg(organizationId, 'whatsapp.automation.executed', {
      automationId: auto.id,
      triggerEvent,
      status: anySuccess ? 'success' : 'failed',
    });

    return anySuccess;
  }

  private resolveRecipients(auto: any, context: { recipientPhone?: string | null; variables?: Record<string, any> }): string[] {
    if (auto.recipientMode === 'custom_phone' && Array.isArray(auto.customRecipients)) {
      return auto.customRecipients.map((x: any) => String(x || '').trim()).filter(Boolean);
    }
    if (context.recipientPhone) return [context.recipientPhone];
    if (context.variables?.recipientPhone) return [String(context.variables.recipientPhone)];
    return [];
  }

  private async createDraftProposalIntakeTask(
    organizationId: string,
    auto: any,
    context: { entityId: string; variables?: Record<string, any>; messageText?: string; contactId?: string; conversationId?: string },
    idempotencyKey: string,
  ) {
    const now = new Date().toISOString();
    const clientName = context.variables?.client_name || 'WhatsApp Contact';
    await this.db.resource.create({
      data: {
        organizationId,
        kind: 'tasks',
        code: `TSK-WA-${Date.now().toString(36).toUpperCase()}`,
        createdBy: 'whatsapp-automation',
        updatedBy: 'whatsapp-automation',
        data: {
          title: `Review WhatsApp proposal enquiry — ${clientName}`,
          description: `Initiated from incoming WhatsApp enquiry. Requires employee confirmation of fuel, consumption, and sizing before creating or sending a proposal. Conversation: ${context.conversationId || '-'}`,
          status: 'todo',
          priority: 'High',
          dueDate: now.slice(0, 10),
          sourceModule: 'whatsapp',
          relatedEntityId: context.conversationId || context.entityId,
          requiresConfirmation: true,
          createdAt: now,
        },
      },
    });
    await this.db.resource.create({
      data: {
        organizationId,
        kind: WHATSAPP_RESOURCE_KINDS.AUTOMATION_RUNS,
        code: idempotencyKey,
        createdBy: 'whatsapp-automation',
        updatedBy: 'whatsapp-automation',
        data: {
          automationId: auto.id,
          automationName: auto.name,
          triggerEvent: 'whatsapp.inbound_proposal_enquiry',
          entityId: context.entityId,
          status: 'success',
          note: 'Created draft proposal intake task for employee confirmation',
          executedAt: now,
        },
      },
    });
  }
}
