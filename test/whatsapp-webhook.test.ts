import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { WhatsappService } from '../src/modules/whatsapp/whatsapp.service';
import { sendProvider } from '../src/modules/workflows/provider';

const VERIFY_TOKEN = 'test-verify-token-xyz-123';
const APP_SECRET = 'test-app-secret-abc-987';

function signBody(rawBody: string, secret: string = APP_SECRET): string {
  const digest = createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('hex');
  return `sha256=${digest}`;
}

function createFakePrisma(options: { forceRaceP2002?: boolean } = {}) {
  const organizations = [{ id: 'org-test', name: 'Test Org', timezone: 'Asia/Kolkata' }];
  const resources: any[] = [];
  const sessions: any[] = [];

  const matches = (row: any, where: any): boolean =>
    Object.entries(where || {}).every(([k, v]) => (v === undefined ? true : row[k] === v));

  const db: any = {
    resources,
    organization: {
      findFirst: async () => organizations[0] || null,
      findUniqueOrThrow: async () => organizations[0],
    },
    session: {
      findUnique: async ({ where }: any) => sessions.find((s) => matches(s, where)) || null,
    },
    resource: {
      findFirst: async ({ where }: any) => resources.find((r) => matches(r, where)) || null,
      findMany: async ({ where }: any) => resources.filter((r) => matches(r, where)).map((r) => ({ ...r })),
      create: async ({ data }: any) => {
        if (options.forceRaceP2002) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const duplicate = resources.find(
          (r) => r.organizationId === data.organizationId && r.kind === data.kind && r.code === data.code,
        );
        if (duplicate) {
          const err: any = new Error('Unique constraint failed');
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
    },
    $queryRaw: async () => [],
  };

  return db;
}

function sampleIncomingMessagePayload(messageId: string, bodyText = 'TOP_SECRET_CUSTOMER_MESSAGE') {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '123456789012345',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '919999999999',
                phone_number_id: '987654321012345',
              },
              contacts: [
                {
                  profile: { name: 'Jane Sensitive' },
                  wa_id: '919876543210',
                },
              ],
              messages: [
                {
                  from: '919876543210',
                  id: messageId,
                  timestamp: '1700000000',
                  type: 'text',
                  text: { body: bodyText },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function sampleStatusPayload(statuses: Array<{ id: string; status: string; timestamp: string }>) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '123456789012345',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '919999999999',
                phone_number_id: '987654321012345',
              },
              statuses: statuses.map((s) => ({
                ...s,
                recipient_id: '919876543210',
              })),
            },
          },
        ],
      },
    ],
  };
}

test('WhatsApp Cloud API webhook verification, HMAC validation, deduplication, and auth isolation', async (t) => {
  const previousEnv = {
    RUN_WORKER: process.env.RUN_WORKER,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET,
  };

  process.env.RUN_WORKER = 'false';
  process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = VERIFY_TOKEN;
  process.env.WHATSAPP_APP_SECRET = APP_SECRET;

  const capturedLogs: Array<{ level: string; context: string; message: string }> = [];
  const origLog = Logger.prototype.log;
  const origWarn = Logger.prototype.warn;
  const origError = Logger.prototype.error;
  Logger.prototype.log = function (message: any) {
    capturedLogs.push({ level: 'log', context: String((this as any).context || ''), message: String(message) });
  };
  Logger.prototype.warn = function (message: any) {
    capturedLogs.push({ level: 'warn', context: String((this as any).context || ''), message: String(message) });
  };
  Logger.prototype.error = function (message: any) {
    capturedLogs.push({ level: 'error', context: String((this as any).context || ''), message: String(message) });
  };

  const mockDb = createFakePrisma();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue(mockDb)
    .compile();

  const app = moduleRef.createNestApplication({ rawBody: true });
  app.use(cookieParser());
  await app.init();

  try {
    await t.test('GET /api/v1/whatsapp/webhook succeeds without JWT and echoes raw challenge', async () => {
      const challenge = '1158201444';
      const res = await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .query({
          'hub.mode': 'subscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': challenge,
        })
        .expect(200);

      assert.match(String(res.headers['content-type'] || ''), /^text\/plain/i);
      assert.equal(res.text, challenge);
    });

    await t.test('GET /api/v1/whatsapp/webhook rejects invalid verify token with 403', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .query({
          'hub.mode': 'subscribe',
          'hub.verify_token': 'wrong-token',
          'hub.challenge': '999999',
        })
        .expect(403);
    });

    await t.test('GET /api/v1/whatsapp/webhook rejects wrong hub.mode and missing challenge with 403', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .query({
          'hub.mode': 'unsubscribe',
          'hub.verify_token': VERIFY_TOKEN,
          'hub.challenge': '999999',
        })
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook')
        .query({
          'hub.mode': 'subscribe',
          'hub.verify_token': VERIFY_TOKEN,
        })
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=a&hub.verify_token=b&hub.challenge=123')
        .expect(403);
    });

    await t.test('GET /api/v1/whatsapp/webhook fails closed with 403 when verify token env is unset', async () => {
      delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
      try {
        await request(app.getHttpServer())
          .get('/api/v1/whatsapp/webhook')
          .query({
            'hub.mode': 'subscribe',
            'hub.verify_token': VERIFY_TOKEN,
            'hub.challenge': '12345',
          })
          .expect(403);
      } finally {
        process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = VERIFY_TOKEN;
      }
    });

    await t.test('POST /api/v1/whatsapp/webhook accepts valid signature without JWT and omits sensitive fields', async () => {
      const payload = sampleIncomingMessagePayload('wamid.TEST_MSG_001', 'SUPER_SECRET_TEXT');
      const rawBody = JSON.stringify(payload);
      const signature = signBody(rawBody);

      const res = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signature)
        .send(rawBody)
        .expect(200);

      assert.deepEqual(res.body, {
        acknowledged: true,
        received: 1,
        processed: 1,
        duplicates: 0,
        ignored: 0,
      });

      const webhookEvents = mockDb.resources.filter((r: any) => r.kind === 'whatsapp-webhook-events');
      assert.equal(webhookEvents.length, 1);
      const storedJson = JSON.stringify(webhookEvents[0]);
      assert.equal(webhookEvents[0].kind, 'whatsapp-webhook-events');
      assert.ok(!storedJson.includes('SUPER_SECRET_TEXT'), 'message body must not be stored in webhook-events');
      assert.ok(!storedJson.includes('919876543210'), 'sender phone must not be stored in webhook-events');
      assert.ok(!storedJson.includes('Jane Sensitive'), 'contact name must not be stored in webhook-events');
    });

    await t.test('POST /api/v1/whatsapp/webhook accepts delivery/read status events', async () => {
      const payload = sampleStatusPayload([
        { id: 'wamid.STATUS_001', status: 'sent', timestamp: '1700000010' },
        { id: 'wamid.STATUS_001', status: 'delivered', timestamp: '1700000020' },
        { id: 'wamid.STATUS_001', status: 'read', timestamp: '1700000030' },
        { id: 'wamid.STATUS_001', status: 'failed', timestamp: '1700000040' },
      ]);
      const rawBody = JSON.stringify(payload);

      const res = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signBody(rawBody))
        .send(rawBody)
        .expect(200);

      assert.deepEqual(res.body, {
        acknowledged: true,
        received: 4,
        processed: 4,
        duplicates: 0,
        ignored: 0,
      });
    });

    await t.test('POST /api/v1/whatsapp/webhook rejects invalid, missing, malformed, and tampered signatures', async () => {
      const beforeCount = mockDb.resources.length;
      const payload = sampleIncomingMessagePayload('wamid.BAD_SIG_001');
      const compactBody = JSON.stringify(payload);
      const spacedBody = JSON.stringify(payload, null, 2);

      // Wrong secret
      await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signBody(compactBody, 'wrong-secret'))
        .send(compactBody)
        .expect(401);

      // Missing header
      await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .send(compactBody)
        .expect(401);

      // Malformed header (missing sha256= prefix)
      await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signBody(compactBody).replace(/^sha256=/, ''))
        .send(compactBody)
        .expect(401);

      // Malformed header (non-hex)
      await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', 'sha256=' + 'z'.repeat(64))
        .send(compactBody)
        .expect(401);

      // Raw body mismatch (signed compact JSON, sent pretty-printed JSON)
      await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signBody(compactBody))
        .send(spacedBody)
        .expect(401);

      assert.equal(mockDb.resources.length, beforeCount);
    });

    await t.test('POST /api/v1/whatsapp/webhook returns 503 when WHATSAPP_APP_SECRET is unset', async () => {
      delete process.env.WHATSAPP_APP_SECRET;
      try {
        const rawBody = JSON.stringify(sampleIncomingMessagePayload('wamid.NO_SECRET'));
        await request(app.getHttpServer())
          .post('/api/v1/whatsapp/webhook')
          .set('Content-Type', 'application/json')
          .set('X-Hub-Signature-256', signBody(rawBody))
          .send(rawBody)
          .expect(503);
      } finally {
        process.env.WHATSAPP_APP_SECRET = APP_SECRET;
      }
    });

    await t.test('POST /api/v1/whatsapp/webhook deduplicates repeated and in-batch duplicate events', async () => {
      const duplicateMsg = sampleIncomingMessagePayload('wamid.DUP_MSG_001');
      const rawMsg = JSON.stringify(duplicateMsg);

      const first = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signBody(rawMsg))
        .send(rawMsg)
        .expect(200);
      assert.equal(first.body.processed, 1);
      assert.equal(first.body.duplicates, 0);

      const second = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signBody(rawMsg))
        .send(rawMsg)
        .expect(200);
      assert.equal(second.body.processed, 0);
      assert.equal(second.body.duplicates, 1);

      // Duplicate status events inside the same payload
      const dupStatuses = sampleStatusPayload([
        { id: 'wamid.DUP_STATUS_001', status: 'read', timestamp: '1700000099' },
        { id: 'wamid.DUP_STATUS_001', status: 'read', timestamp: '1700000099' },
      ]);
      const rawStatuses = JSON.stringify(dupStatuses);
      const batchRes = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signBody(rawStatuses))
        .send(rawStatuses)
        .expect(200);
      assert.deepEqual(batchRes.body, {
        acknowledged: true,
        received: 2,
        processed: 1,
        duplicates: 1,
        ignored: 0,
      });

      // Fresh service instance sharing the same DB simulates restart / multi-instance dedupe
      const restartedService = new WhatsappService(mockDb);
      const afterRestart = await restartedService.handleWebhookEvent(duplicateMsg);
      assert.deepEqual(afterRestart, {
        acknowledged: true,
        received: 1,
        processed: 0,
        duplicates: 1,
        ignored: 0,
      });
    });

    await t.test('WhatsappService treats concurrent unique-constraint P2002 as duplicate', async () => {
      const racingService = new WhatsappService(createFakePrisma({ forceRaceP2002: true }));
      const result = await racingService.handleWebhookEvent(sampleIncomingMessagePayload('wamid.RACE_001'));
      assert.deepEqual(result, {
        acknowledged: true,
        received: 1,
        processed: 0,
        duplicates: 1,
        ignored: 0,
      });
    });

    await t.test('POST /api/v1/whatsapp/webhook ignores non-whatsapp payloads safely with 200', async () => {
      const rawBody = JSON.stringify({ object: 'page', entry: [] });
      const res = await request(app.getHttpServer())
        .post('/api/v1/whatsapp/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signBody(rawBody))
        .send(rawBody)
        .expect(200);

      assert.deepEqual(res.body, {
        acknowledged: true,
        received: 0,
        processed: 0,
        duplicates: 0,
        ignored: 1,
      });
    });

    await t.test('protected endpoints still require authentication', async () => {
      await request(app.getHttpServer()).get('/api/v1/leads').expect(401);
    });

    await t.test('DB storage errors and outgoing WhatsApp send/error are logged with [WhatsApp] context without leaking secrets', async () => {
      const failingDb = createFakePrisma();
      failingDb.resource.create = async () => {
        throw new Error('DB_WRITE_FAILED');
      };
      const failingService = new WhatsappService(failingDb);
      await assert.rejects(
        () => failingService.handleWebhookEvent(sampleIncomingMessagePayload('wamid.DB_FAIL_001')),
        /DB_WRITE_FAILED/,
      );

      const fakeToken = 'EAAG_SUPER_SECRET_ACCESS_TOKEN_999';
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.OUT_001' }] }), { status: 200 })) as any;
      try {
        const outId = await sendProvider('WhatsApp', '+91 91234 56789', 'Test', 'SECRET_OUTGOING_BODY', {
          apiVersion: 'v21.0',
          phoneNumberId: '987654321012345',
          token: fakeToken,
          templateName: 'grid_alert',
          language: 'en',
        });
        assert.equal(outId, 'wamid.OUT_001');
      } finally {
        globalThis.fetch = origFetch;
      }

      const waLogs = capturedLogs.filter((l) => l.context === 'WhatsApp');
      const allWaText = waLogs.map((l) => l.message).join('\n');
      assert.ok(allWaText.includes('"event":"webhook.verify.success"'), 'missing verify success log');
      assert.ok(allWaText.includes('"event":"webhook.verify.failed"'), 'missing verify failed log');
      assert.ok(allWaText.includes('"event":"webhook.post.received"'), 'missing post received log');
      assert.ok(allWaText.includes('"event":"webhook.signature.success"'), 'missing signature success log');
      assert.ok(allWaText.includes('"event":"webhook.signature.failed"'), 'missing signature failed log');
      assert.ok(allWaText.includes('"event":"message.incoming"'), 'missing incoming message log');
      assert.ok(allWaText.includes('"event":"message.status"') && allWaText.includes('"status":"sent"'), 'missing sent status log');
      assert.ok(allWaText.includes('"status":"delivered"'), 'missing delivered status log');
      assert.ok(allWaText.includes('"status":"read"'), 'missing read status log');
      assert.ok(allWaText.includes('"status":"failed"'), 'missing failed status log');
      assert.ok(allWaText.includes('"event":"db.store.success"'), 'missing db store success log');
      assert.ok(allWaText.includes('"event":"db.store.failed"'), 'missing db store failed log');
      assert.ok(allWaText.includes('"event":"webhook.event.ignored"'), 'missing ignored event log');
      assert.ok(allWaText.includes('"event":"message.outgoing.request"'), 'missing outgoing request log');
      assert.ok(allWaText.includes('"event":"message.outgoing.response"'), 'missing outgoing response log');
      assert.ok(!allWaText.includes(fakeToken), 'access token leaked in logs');
      assert.ok(!allWaText.includes('SECRET_OUTGOING_BODY'), 'outgoing message body leaked in logs');
      assert.ok(!allWaText.includes('9123456789'), 'full outgoing phone leaked in logs');
      assert.ok(!allWaText.includes('91234 56789'), 'full outgoing phone leaked in logs');
      assert.ok(allWaText.includes('****6789'), 'masked recipientLast4 should appear');
    });

    await t.test('logs never contain secrets, verify tokens, message text, or phone numbers', () => {
      const allLogs = capturedLogs.map((l) => l.message).join('\n');
      assert.ok(!allLogs.includes(VERIFY_TOKEN), 'verify token leaked in logs');
      assert.ok(!allLogs.includes(APP_SECRET), 'app secret leaked in logs');
      assert.ok(!allLogs.includes('SUPER_SECRET_TEXT'), 'message body leaked in logs');
      assert.ok(!allLogs.includes('919876543210'), 'phone number leaked in logs');
      assert.ok(!allLogs.includes('Jane Sensitive'), 'contact name leaked in logs');
    });
  } finally {
    Logger.prototype.log = origLog;
    Logger.prototype.warn = origWarn;
    Logger.prototype.error = origError;
    await app.close();

    if (previousEnv.RUN_WORKER === undefined) delete process.env.RUN_WORKER;
    else process.env.RUN_WORKER = previousEnv.RUN_WORKER;
    if (previousEnv.WHATSAPP_WEBHOOK_VERIFY_TOKEN === undefined) delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    else process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = previousEnv.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    if (previousEnv.WHATSAPP_APP_SECRET === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = previousEnv.WHATSAPP_APP_SECRET;
  }
});
