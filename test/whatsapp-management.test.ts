import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { WhatsappService } from '../src/modules/whatsapp/whatsapp.service';
import { WhatsappAutomationsService } from '../src/modules/whatsapp/whatsapp-automations.service';
import { checkOperation } from '../src/modules/workflows/access';

function createInMemoryPrisma(orgs = [{ id: 'org-1', name: 'Org One', timezone: 'Asia/Kolkata' }]) {
  const resources: any[] = [];
  const matches = (row: any, where: any): boolean =>
    Object.entries(where || {}).every(([k, v]) => {
      if (v === undefined) return true;
      if (v && typeof v === 'object' && 'in' in v && Array.isArray((v as any).in)) {
        return (v as any).in.includes(row[k]);
      }
      return row[k] === v;
    });

  return {
    resources,
    organization: {
      findFirst: async ({ where }: any = {}) => (where ? orgs.find((o) => matches(o, where)) : orgs[0]) || null,
      findMany: async () => [...orgs],
      findUniqueOrThrow: async ({ where }: any) => orgs.find((o) => o.id === where.id) || orgs[0],
    },
    resource: {
      findFirst: async ({ where }: any) => resources.find((r) => matches(r, where)) || null,
      findMany: async ({ where }: any) => resources.filter((r) => matches(r, where)).map((r) => ({ ...r })),
      create: async ({ data }: any) => {
        const dup = resources.find(
          (r) => r.organizationId === data.organizationId && r.kind === data.kind && r.code === data.code && r.deletedAt === null,
        );
        if (dup) {
          const err: any = new Error('Unique constraint');
          err.code = 'P2002';
          throw err;
        }
        const row = {
          id: randomUUID(),
          version: 1,
          active: true,
          deletedAt: null,
          parentId: null,
          ownerId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        resources.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const idx = resources.findIndex((r) => r.id === where.id);
        if (idx === -1) throw new Error('Not found');
        resources[idx] = {
          ...resources[idx],
          data: data.data ?? resources[idx].data,
          updatedBy: data.updatedBy ?? resources[idx].updatedBy,
          version: resources[idx].version + 1,
          updatedAt: new Date(),
        };
        return resources[idx];
      },
    },
  } as any;
}

test('WhatsApp Management Module: RBAC, 24h window, opt-out, status monotonicity, and automations', async (t) => {
  const prevEnv = {
    WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
    WHATSAPP_BUSINESS_ACCOUNT_ID: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
  };
  const origFetch = globalThis.fetch;

  process.env.WHATSAPP_ACCESS_TOKEN = 'secret-test-token-never-expose';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '111222333444';
  process.env.WHATSAPP_BUSINESS_ACCOUNT_ID = '999888777666';

  let mockSentCount = 0;
  globalThis.fetch = (async () => {
    mockSentCount += 1;
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ messages: [{ id: `wamid.MOCK_${mockSentCount}`, message_status: 'accepted' }] }),
      json: async () => ({ messages: [{ id: `wamid.MOCK_${mockSentCount}`, message_status: 'accepted' }] }),
    } as any;
  }) as any;

  try {
    await t.test('RBAC blocks Member from /whatsapp/settings and /whatsapp/webhook-logs', () => {
      const fakeGraph: any = {
        actor: { id: 'u-1', roleCode: 'Member', organizationId: 'org-1' },
        list: () => [{ code: 'Member', permissions: [{ moduleCode: 'whatsapp', actions: ['read', 'write'], scope: 'all' }] }],
      };
      assert.throws(
        () => checkOperation(fakeGraph, { module: 'WhatsApp', method: 'GET', path: '/api/v1/whatsapp/settings', fields: '', response: '', access: '' }),
        ForbiddenException,
      );
      assert.throws(
        () => checkOperation(fakeGraph, { module: 'WhatsApp', method: 'GET', path: '/api/v1/whatsapp/webhook-logs', fields: '', response: '', access: '' }),
        ForbiddenException,
      );
      // Member with whatsapp read can access overview
      checkOperation(fakeGraph, { module: 'WhatsApp', method: 'GET', path: '/api/v1/whatsapp/overview', fields: '', response: '', access: '' });
    });

    await t.test('Settings never leak accessToken, appSecret, or verifyToken', async () => {
      const db = createInMemoryPrisma();
      const svc = new WhatsappService(db);
      const settings = await svc.getSettings('org-1');
      const serialized = JSON.stringify(settings);
      assert.equal(serialized.includes('secret-test-token-never-expose'), false);
      assert.equal((settings as any).accessToken, undefined);
      assert.equal((settings as any).appSecret, undefined);
      assert.equal((settings as any).verifyToken, undefined);
      assert.equal(settings.hasAccessToken, true);
    });

    await t.test('Unknown WABA/PhoneNumberId is never assigned to an arbitrary organization', async () => {
      const db = createInMemoryPrisma([
        { id: 'org-1', name: 'Org 1', timezone: 'Asia/Kolkata' },
        { id: 'org-2', name: 'Org 2', timezone: 'Asia/Kolkata' },
      ]);
      const svc = new WhatsappService(db);
      await svc.handleWebhookEvent({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'UNKNOWN_WABA_999',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: 'UNKNOWN_PHONE_999' },
                  messages: [{ id: 'wamid.UNKNOWN_1', from: '919876543210', type: 'text', text: { body: 'Hi' }, timestamp: '1735000000' }],
                },
              },
            ],
          },
        ],
      });
      const contacts = db.resources.filter((r: any) => r.kind === 'whatsapp-contacts');
      assert.equal(contacts.length, 0);
    });

    await t.test('24h service window, outbound text, and out-of-order status monotonicity', async () => {
      const db = createInMemoryPrisma();
      const svc = new WhatsappService(db);

      // Before any inbound message, free-form text is blocked
      await assert.rejects(
        () => svc.sendMessage('org-1', { to: '+919876500001', type: 'text', textBody: 'Hello!' }),
        BadRequestException,
      );

      // Inbound webhook opens the 24h window
      await svc.handleWebhookEvent({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: '999888777666',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: '111222333444' },
                  contacts: [{ wa_id: '919876500001', profile: { name: 'Ramesh' } }],
                  messages: [{ id: 'wamid.IN_1', from: '919876500001', type: 'text', text: { body: 'Need LPG quote' }, timestamp: String(Math.floor(Date.now() / 1000)) }],
                },
              },
            ],
          },
        ],
      });

      const sent = await svc.sendMessage('org-1', { to: '+919876500001', type: 'text', textBody: 'Sure, sharing quote!' });
      assert.equal(sent.status, 'accepted');
      assert.ok(sent.providerMessageId);

      // Delivered arrives first, then out-of-order Sent arrives later -> status must remain delivered!
      await svc.handleWebhookEvent({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: '999888777666',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: '111222333444' },
                  statuses: [{ id: sent.providerMessageId, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }],
                },
              },
            ],
          },
        ],
      });
      await svc.handleWebhookEvent({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: '999888777666',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: '111222333444' },
                  statuses: [{ id: sent.providerMessageId, status: 'sent', timestamp: String(Math.floor(Date.now() / 1000) - 5) }],
                },
              },
            ],
          },
        ],
      });

      const msgRow = db.resources.find((r: any) => r.kind === 'whatsapp-messages' && r.data.providerMessageId === sent.providerMessageId);
      assert.equal(msgRow.data.status, 'delivered');
      assert.ok(msgRow.data.sentAt);
      assert.ok(msgRow.data.deliveredAt);
    });

    await t.test('Opt-out STOP keyword blocks future outbound messages', async () => {
      const db = createInMemoryPrisma();
      const svc = new WhatsappService(db);
      await svc.handleWebhookEvent({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: '999888777666',
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: '111222333444' },
                  messages: [{ id: 'wamid.STOP_1', from: '919876500002', type: 'text', text: { body: 'STOP' }, timestamp: String(Math.floor(Date.now() / 1000)) }],
                },
              },
            ],
          },
        ],
      });

      await assert.rejects(
        () => svc.sendMessage('org-1', { to: '+919876500002', type: 'template', templateName: 'hello_world' }),
        ForbiddenException,
      );
    });

    await t.test('Automations default to disabled, enforce idempotency, and gate inbound proposal intake', async () => {
      const db = createInMemoryPrisma();
      const autoSvc = new WhatsappAutomationsService(db);
      let callbackCount = 0;
      autoSvc.registerSender(async () => {
        callbackCount += 1;
        return { messageId: 'm1', providerMessageId: 'wamid.AUTO_1' };
      });

      const created = await autoSvc.saveAutomation('org-1', 'admin-1', {
        name: 'Proposal Sent Alert',
        triggerEvent: 'proposal.sent',
        templateName: 'proposal_ready',
      });
      assert.equal(created.enabled, false);

      // Disabled rule must not fire
      const resDisabled = await autoSvc.dispatchEvent('org-1', 'proposal.sent', { entityId: 'prop-1', recipientPhone: '+919876500003' });
      assert.equal(resDisabled.triggered, 0);
      assert.equal(callbackCount, 0);

      // Enable rule -> fires once, second dispatch with same entityId is deduplicated
      await autoSvc.saveAutomation('org-1', 'admin-1', { ...created, enabled: true }, created.id);
      const res1 = await autoSvc.dispatchEvent('org-1', 'proposal.sent', { entityId: 'prop-1', recipientPhone: '+919876500003' });
      const res2 = await autoSvc.dispatchEvent('org-1', 'proposal.sent', { entityId: 'prop-1', recipientPhone: '+919876500003' });
      assert.equal(res1.triggered, 1);
      assert.equal(res2.triggered, 0);
      assert.equal(res2.skipped, 1);
      assert.equal(callbackCount, 1);

      // Inbound proposal enquiry creates a review task requiring confirmation, never auto-sending a proposal
      const intakeRule = await autoSvc.saveAutomation('org-1', 'admin-1', {
        name: 'Inbound Enquiry Intake',
        triggerEvent: 'whatsapp.inbound_proposal_enquiry',
        enabled: true,
      });
      assert.equal(intakeRule.enabled, true);
      const resIntake = await autoSvc.dispatchEvent('org-1', 'whatsapp.inbound_proposal_enquiry', {
        entityId: 'wamid.ENQ_1',
        conversationId: 'conv-1',
        variables: { client_name: 'ABC Asphalt' },
      });
      assert.equal(resIntake.triggered, 1);
      const intakeTask = db.resources.find((r: any) => r.kind === 'tasks');
      assert.ok(intakeTask);
      assert.equal(intakeTask.data.requiresConfirmation, true);
    });

    await t.test('Delayed automation schedules persistent job, supports cancellation, and executes via executeAutomationJob', async () => {
      const db = createInMemoryPrisma();
      const autoSvc = new WhatsappAutomationsService(db);
      let delivered = 0;
      autoSvc.registerSender(async () => {
        delivered += 1;
        return { messageId: 'm-delay', providerMessageId: 'wamid.DELAY_1' };
      });

      const rule = await autoSvc.saveAutomation('org-1', 'admin-1', {
        name: 'Delayed Proposal Follow-up',
        triggerEvent: 'proposal.follow_up_due',
        templateName: 'proposal_followup',
        delayMinutes: 15,
        enabled: true,
      });
      const res = await autoSvc.dispatchEvent('org-1', 'proposal.follow_up_due', {
        entityId: 'prop-delay-1',
        recipientPhone: '+919876500010',
      });
      assert.equal(res.scheduled, 1);
      const job = db.resources.find((r: any) => r.kind === 'jobs' && r.data.type === 'whatsapp-automation');
      const run = db.resources.find((r: any) => r.kind === 'whatsapp-automation-runs' && r.data.status === 'scheduled');
      assert.ok(job);
      assert.ok(run);

      await autoSvc.executeAutomationJob('org-1', job.data.payload);
      assert.equal(delivered, 1);
      const completedRun = db.resources.find((r: any) => r.id === run.id);
      assert.equal(completedRun.data.status, 'success');

      // Test cancellation of a second scheduled run
      const res2 = await autoSvc.dispatchEvent('org-1', 'proposal.follow_up_due', {
        entityId: 'prop-delay-2',
        recipientPhone: '+919876500011',
      });
      assert.equal(res2.scheduled, 1);
      const run2 = db.resources.find((r: any) => r.kind === 'whatsapp-automation-runs' && r.data.entityId === 'prop-delay-2');
      await autoSvc.cancelPendingRun('org-1', 'admin-1', run2.id);
      const cancelledRun2 = db.resources.find((r: any) => r.id === run2.id);
      assert.equal(cancelledRun2.data.status, 'cancelled');
    });

    await t.test('Meta Graph API defaults to v25.0 and WHATSAPP_DEFAULT_ORGANIZATION_ID maps multi-org webhooks explicitly', async () => {
      const db = createInMemoryPrisma([
        { id: 'org-1', name: 'Org One', timezone: 'Asia/Kolkata' },
        { id: 'org-2', name: 'Org Two', timezone: 'Asia/Kolkata' },
      ]);
      const svc = new WhatsappService(db);
      const settings = await svc.getSettings('org-2');
      assert.equal(settings.apiVersion, 'v25.0');

      const prevDefaultOrg = process.env.WHATSAPP_DEFAULT_ORGANIZATION_ID;
      process.env.WHATSAPP_DEFAULT_ORGANIZATION_ID = 'org-2';
      try {
        await svc.handleWebhookEvent({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: '999888777666',
              changes: [
                {
                  field: 'messages',
                  value: {
                    metadata: { phone_number_id: '111222333444' },
                    messages: [{ id: 'wamid.ORG2_1', from: '919876500099', type: 'text', text: { body: 'Hi Org 2' }, timestamp: String(Math.floor(Date.now() / 1000)) }],
                  },
                },
              ],
            },
          ],
        });
        const org2Contact = db.resources.find((r: any) => r.kind === 'whatsapp-contacts' && r.organizationId === 'org-2');
        const org1Contact = db.resources.find((r: any) => r.kind === 'whatsapp-contacts' && r.organizationId === 'org-1');
        assert.ok(org2Contact);
        assert.equal(org1Contact, undefined);
      } finally {
        if (prevDefaultOrg === undefined) delete process.env.WHATSAPP_DEFAULT_ORGANIZATION_ID;
        else process.env.WHATSAPP_DEFAULT_ORGANIZATION_ID = prevDefaultOrg;
      }
    });
  } finally {
    globalThis.fetch = origFetch;
    if (prevEnv.WHATSAPP_ACCESS_TOKEN === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = prevEnv.WHATSAPP_ACCESS_TOKEN;
    if (prevEnv.WHATSAPP_PHONE_NUMBER_ID === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    else process.env.WHATSAPP_PHONE_NUMBER_ID = prevEnv.WHATSAPP_PHONE_NUMBER_ID;
    if (prevEnv.WHATSAPP_BUSINESS_ACCOUNT_ID === undefined) delete process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
    else process.env.WHATSAPP_BUSINESS_ACCOUNT_ID = prevEnv.WHATSAPP_BUSINESS_ACCOUNT_ID;
  }
});
