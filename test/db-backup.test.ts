import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { hashToken } from '../src/modules/auth/auth.service';
import {
  DbBackupService,
  formatBackupFilename,
  parseDatabaseUrl,
  sanitizeProcessError,
} from '../src/modules/db-backup/db-backup.service';

function createFakeDb() {
  const adminToken = randomBytes(16).toString('hex');
  const adminCsrf = randomBytes(16).toString('hex');
  const salesToken = randomBytes(16).toString('hex');
  const salesCsrf = randomBytes(16).toString('hex');
  const managerToken = randomBytes(16).toString('hex');
  const managerCsrf = randomBytes(16).toString('hex');

  const users = [
    {
      id: 'user-admin',
      organizationId: 'org-1',
      employeeId: 'emp-admin',
      email: 'admin@clearenergy.ai',
      fullName: 'Grid Admin',
      roleCode: 'Admin',
      active: true,
    },
    {
      id: 'user-sales',
      organizationId: 'org-1',
      employeeId: 'emp-sales',
      email: 'sales@clearenergy.ai',
      fullName: 'Sales User',
      roleCode: 'Sales',
      active: true,
    },
    {
      id: 'user-manager',
      organizationId: 'org-1',
      employeeId: 'emp-manager',
      email: 'manager@clearenergy.ai',
      fullName: 'Manager User',
      roleCode: 'Manager',
      active: true,
    },
  ];

  const sessions = [
    {
      id: 'sess-admin',
      userId: 'user-admin',
      tokenHash: hashToken(adminToken),
      csrfHash: hashToken(adminCsrf),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      user: users[0],
    },
    {
      id: 'sess-sales',
      userId: 'user-sales',
      tokenHash: hashToken(salesToken),
      csrfHash: hashToken(salesCsrf),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      user: users[1],
    },
    {
      id: 'sess-manager',
      userId: 'user-manager',
      tokenHash: hashToken(managerToken),
      csrfHash: hashToken(managerCsrf),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      user: users[2],
    },
  ];

  const auditEvents: any[] = [];

  const db: any = {
    $connect: async () => {},
    $disconnect: async () => {},
    $queryRaw: async () => [{ '1': 1 }],
    session: {
      findUnique: async ({ where }: any) => sessions.find((s) => s.tokenHash === where.tokenHash) || null,
      updateMany: async () => ({ count: 0 }),
      deleteMany: async () => ({ count: 0 }),
    },
    resource: {
      findFirst: async () => null,
      findMany: async () => [],
    },
    auditEvent: {
      create: async ({ data }: any) => {
        const entry = { id: `audit-${auditEvents.length + 1}`, createdAt: new Date(), ...data };
        auditEvents.push(entry);
        return entry;
      },
    },
  };

  return { db, adminToken, adminCsrf, salesToken, salesCsrf, managerToken, managerCsrf, auditEvents };
}

async function createTestApp(db: any) {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(PrismaService)
    .useValue(db)
    .compile();

  const app = moduleRef.createNestApplication();
  app.use(cookieParser());
  await app.init();
  return app;
}

function tempBackupFiles() {
  return readdirSync(tmpdir()).filter((name) => name.startsWith('grid-db-backup-') && name.endsWith('.sql'));
}

test('parseDatabaseUrl, formatBackupFilename, and sanitizeProcessError work safely', () => {
  const cfg = parseDatabaseUrl('mysql://grid_user:s3cr3t%21Pass@127.0.0.1:3307/grid_crm');
  assert.deepEqual(cfg, {
    host: '127.0.0.1',
    port: 3307,
    user: 'grid_user',
    password: 's3cr3t!Pass',
    database: 'grid_crm',
  });

  const filename = formatBackupFilename('grid_crm', new Date('2026-12-22T11:32:07.000Z'));
  assert.equal(filename, 'grid_crm_backup_2026-12-22_11-32-07.sql');

  const sanitized = sanitizeProcessError('mysql://grid:secret@db:3306/grid_crm failed password=secret');
  assert.ok(!sanitized.includes('secret'));
  assert.ok(sanitized.includes('[DATABASE_URL redacted]'));
});

test('DB backup endpoints enforce flag, authentication, Admin role, CSRF, confirmation, concurrency, and temp file cleanup', async () => {
  const prevFlag = process.env.ENABLE_DB_BACKUP_DOWNLOAD;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'mysql://grid_user:superSecret@127.0.0.1:3306/grid_crm';
  delete process.env.ENABLE_DB_BACKUP_DOWNLOAD;

  const { db, adminToken, adminCsrf, salesToken, salesCsrf, managerToken, managerCsrf, auditEvents } = createFakeDb();
  const app = await createTestApp(db);
  const service = app.get(DbBackupService);
  const beforeFiles = new Set(tempBackupFiles());

  try {
    // 1. Unauthenticated -> 401
    await request(app.getHttpServer()).get('/api/v1/admin/db-backup/status').expect(401);
    await request(app.getHttpServer()).post('/api/v1/admin/db-backup/download').send({ confirm: 'DOWNLOAD' }).expect(401);

    // 2. Non-Admin -> 403
    await request(app.getHttpServer())
      .get('/api/v1/admin/db-backup/status')
      .set('Cookie', [`grid_session=${salesToken}`])
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/admin/db-backup/download')
      .set('Cookie', [`grid_session=${salesToken}`])
      .set('X-CSRF-Token', salesCsrf)
      .send({ confirm: 'DOWNLOAD' })
      .expect(403);

    // 2b. Manager -> 403 even if flag is enabled
    process.env.ENABLE_DB_BACKUP_DOWNLOAD = 'true';
    await request(app.getHttpServer())
      .get('/api/v1/admin/db-backup/status')
      .set('Cookie', [`grid_session=${managerToken}`])
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/admin/db-backup/download')
      .set('Cookie', [`grid_session=${managerToken}`])
      .set('X-CSRF-Token', managerCsrf)
      .send({ confirm: 'DOWNLOAD' })
      .expect(403);
    delete process.env.ENABLE_DB_BACKUP_DOWNLOAD;

    // 3. Flag disabled by default -> status false, download 403
    const disabledStatus = await request(app.getHttpServer())
      .get('/api/v1/admin/db-backup/status')
      .set('Cookie', [`grid_session=${adminToken}`])
      .expect(200);
    assert.deepEqual(disabledStatus.body, { data: { enabled: false, inProgress: false } });

    await request(app.getHttpServer())
      .post('/api/v1/admin/db-backup/download')
      .set('Cookie', [`grid_session=${adminToken}`])
      .set('X-CSRF-Token', adminCsrf)
      .send({ confirm: 'DOWNLOAD' })
      .expect(403);

    // 4. Enable flag
    process.env.ENABLE_DB_BACKUP_DOWNLOAD = 'true';
    const enabledStatus = await request(app.getHttpServer())
      .get('/api/v1/admin/db-backup/status')
      .set('Cookie', [`grid_session=${adminToken}`])
      .expect(200);
    assert.deepEqual(enabledStatus.body, { data: { enabled: true, inProgress: false } });

    // 5. Missing CSRF -> 401
    await request(app.getHttpServer())
      .post('/api/v1/admin/db-backup/download')
      .set('Cookie', [`grid_session=${adminToken}`])
      .send({ confirm: 'DOWNLOAD' })
      .expect(401);

    // 6. Missing explicit confirmation -> 400
    await request(app.getHttpServer())
      .post('/api/v1/admin/db-backup/download')
      .set('Cookie', [`grid_session=${adminToken}`])
      .set('X-CSRF-Token', adminCsrf)
      .send({ confirm: 'NOPE' })
      .expect(400);

    // 7. Successful download + temp file cleanup + audit log
    let capturedTempPath = '';
    (service as any).dumpRunner = async (_cfg: any, outPath: string) => {
      capturedTempPath = outPath;
      writeFileSync(outPath, '-- MySQL dump\nSELECT 1;\n', 'utf8');
    };

    const dlRes = await request(app.getHttpServer())
      .post('/api/v1/admin/db-backup/download')
      .set('Cookie', [`grid_session=${adminToken}`])
      .set('X-CSRF-Token', adminCsrf)
      .send({ confirm: 'DOWNLOAD' })
      .expect(200);

    assert.match(dlRes.headers['content-disposition'], /^attachment; filename="grid_crm_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.sql"$/);
    assert.match(dlRes.headers['cache-control'], /no-store/);
    assert.equal(dlRes.headers['pragma'], 'no-cache');
    assert.equal(dlRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(dlRes.text, '-- MySQL dump\nSELECT 1;\n');

    // Wait a tick for stream finish listener cleanup
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(capturedTempPath);
    assert.equal(existsSync(capturedTempPath), false, 'Temp SQL file must be deleted after download');

    // 8. Concurrent backup request -> 409 Conflict
    let releaseSlowDump!: () => void;
    const slowDumpStarted = new Promise<void>((resolve) => {
      (service as any).dumpRunner = async (_cfg: any, outPath: string) => {
        resolve();
        await new Promise<void>((done) => {
          releaseSlowDump = done;
        });
        writeFileSync(outPath, '-- Slow dump\nSELECT 2;\n', 'utf8');
      };
    });

    const firstReqPromise = request(app.getHttpServer())
      .post('/api/v1/admin/db-backup/download')
      .set('Cookie', [`grid_session=${adminToken}`])
      .set('X-CSRF-Token', adminCsrf)
      .send({ confirm: 'DOWNLOAD' })
      .expect(200)
      .then((res) => res);

    await slowDumpStarted;

    await request(app.getHttpServer())
      .post('/api/v1/admin/db-backup/download')
      .set('Cookie', [`grid_session=${adminToken}`])
      .set('X-CSRF-Token', adminCsrf)
      .send({ confirm: 'DOWNLOAD' })
      .expect(409);

    releaseSlowDump();
    await firstReqPromise;
    await new Promise((r) => setTimeout(r, 30));

    // 9. Failure cleanup + sanitized audit log
    let failedTempPath = '';
    (service as any).dumpRunner = async (_cfg: any, outPath: string) => {
      failedTempPath = outPath;
      writeFileSync(outPath, 'partial', 'utf8');
      throw new Error('mysql://grid_user:superSecret@127.0.0.1:3306/grid_crm connection refused');
    };

    await request(app.getHttpServer())
      .post('/api/v1/admin/db-backup/download')
      .set('Cookie', [`grid_session=${adminToken}`])
      .set('X-CSRF-Token', adminCsrf)
      .send({ confirm: 'DOWNLOAD' })
      .expect(500);

    assert.equal(existsSync(failedTempPath), false, 'Temp SQL file must be deleted on failure');

    // Verify audit events logged and zero secrets leaked
    const actions = auditEvents.map((e) => e.actionCode);
    assert.ok(actions.includes('DB_BACKUP_REJECTED'));
    assert.ok(actions.includes('DB_BACKUP_DOWNLOADED'));
    assert.ok(actions.includes('DB_BACKUP_FAILED'));
    const serializedAudits = JSON.stringify(auditEvents);
    assert.ok(!serializedAudits.includes('superSecret'), 'Credentials must never appear in audit logs');

    const afterFiles = tempBackupFiles().filter((f) => !beforeFiles.has(f));
    assert.deepEqual(afterFiles, []);
  } finally {
    await app.close();
    if (prevFlag === undefined) delete process.env.ENABLE_DB_BACKUP_DOWNLOAD;
    else process.env.ENABLE_DB_BACKUP_DOWNLOAD = prevFlag;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  }
});
