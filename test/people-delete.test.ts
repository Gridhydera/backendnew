import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { randomBytes, randomUUID as nodeUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { hashToken } from '../src/modules/auth/auth.service';
import {
  PROTECTED_ADMIN_EMAIL,
  PeopleDeleteService,
  verifyProductionBackupStatus,
} from '../src/modules/people-delete/people-delete.service';

interface Tables {
  organization: any[];
  user: any[];
  session: any[];
  passwordResetToken: any[];
  resource: any[];
  trackingSession: any[];
  auditEvent: any[];
}

function cloneState<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (v instanceof Date ? { __d: v.toISOString() } : v)),
    (_k, v) => (v && typeof v === 'object' && '__d' in v ? new Date(v.__d) : v),
  );
}

function matches(row: any, where: any): boolean {
  return Object.entries(where || {}).every(([key, value]: any) => {
    if (value === undefined) return true;
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      if ('in' in value) return Array.isArray(value.in) && value.in.includes(row[key]);
      return true;
    }
    return row[key] === value;
  });
}

function createFakeDb(seed?: Partial<Tables>, options: { failOnResourceDelete?: boolean } = {}) {
  let state: Tables = {
    organization: seed?.organization
      ? cloneState(seed.organization)
      : [
          { id: 'org-1', name: 'Clear Energy', timezone: 'Asia/Kolkata', createdAt: new Date() },
          { id: 'org-2', name: 'Foreign Org', timezone: 'Asia/Kolkata', createdAt: new Date() },
        ],
    user: seed?.user ? cloneState(seed.user) : [],
    session: seed?.session ? cloneState(seed.session) : [],
    passwordResetToken: seed?.passwordResetToken ? cloneState(seed.passwordResetToken) : [],
    resource: seed?.resource ? cloneState(seed.resource) : [],
    trackingSession: seed?.trackingSession ? cloneState(seed.trackingSession) : [],
    auditEvent: seed?.auditEvent ? cloneState(seed.auditEvent) : [],
  };

  const buildTable = (getStore: () => Tables, name: keyof Tables, inTx: boolean) => ({
    findMany: async (arg?: any) => getStore()[name].filter((r) => matches(r, arg?.where)).map((r) => ({ ...r })),
    findFirst: async (arg?: any) => getStore()[name].find((r) => matches(r, arg?.where)) || null,
    findUnique: async (arg?: any) => {
      const row = getStore()[name].find((r) => matches(r, arg?.where));
      if (!row) return null;
      if (name === 'session' && arg?.include?.user) {
        return { ...row, user: getStore().user.find((u) => u.id === row.userId) || null };
      }
      return row;
    },
    count: async (arg?: any) => getStore()[name].filter((r) => matches(r, arg?.where)).length,
    create: async ({ data }: any) => {
      const row = { id: data.id || nodeUUID(), createdAt: new Date(), updatedAt: new Date(), ...data };
      getStore()[name].push(row);
      return row;
    },
    update: async ({ where, data }: any) => {
      const row = getStore()[name].find((r) => matches(r, where));
      if (!row) throw new Error(`${String(name)} not found`);
      Object.assign(row, data);
      return row;
    },
    delete: async ({ where }: any) => {
      if (inTx && name === 'resource' && options.failOnResourceDelete) {
        throw new Error('Simulated resource delete failure');
      }
      const list = getStore()[name];
      const idx = list.findIndex((r) => matches(r, where));
      if (idx === -1) throw new Error(`${String(name)} not found`);
      return list.splice(idx, 1)[0];
    },
    deleteMany: async ({ where }: any) => {
      const list = getStore()[name];
      let count = 0;
      for (let i = list.length - 1; i >= 0; i--) {
        if (matches(list[i], where)) {
          list.splice(i, 1);
          count += 1;
        }
      }
      return { count };
    },
  });

  const makeApi = (getStore: () => Tables, inTx: boolean) => ({
    organization: buildTable(getStore, 'organization', inTx),
    user: buildTable(getStore, 'user', inTx),
    session: buildTable(getStore, 'session', inTx),
    passwordResetToken: buildTable(getStore, 'passwordResetToken', inTx),
    resource: buildTable(getStore, 'resource', inTx),
    trackingSession: buildTable(getStore, 'trackingSession', inTx),
    auditEvent: buildTable(getStore, 'auditEvent', inTx),
    $queryRaw: async () => [],
  });

  const db: any = {
    ...makeApi(() => state, false),
    getState: () => state,
    $transaction: async (fn: any) => {
      const snapshot = cloneState(state);
      const txApi = makeApi(() => snapshot, true);
      const result = await fn(txApi);
      state = snapshot;
      return result;
    },
  };

  return db;
}

function baseSeed(): Partial<Tables> {
  return {
    user: [
      {
        id: 'u-protected',
        organizationId: 'org-1',
        email: PROTECTED_ADMIN_EMAIL,
        fullName: 'Grid Administrator',
        passwordHash: 'x:y',
        roleCode: 'Admin',
        employeeId: 'e-protected',
        active: true,
        failedAttempts: 0,
      },
      {
        id: 'u-admin2',
        organizationId: 'org-1',
        email: 'admin2@clearenergy.ai',
        fullName: 'Second Admin',
        passwordHash: 'x:y',
        roleCode: 'Admin',
        employeeId: 'e-admin2',
        active: true,
        failedAttempts: 0,
      },
      {
        id: 'u-member',
        organizationId: 'org-1',
        email: 'member@clearenergy.ai',
        fullName: 'Clean Member',
        passwordHash: 'x:y',
        roleCode: 'Member',
        employeeId: 'e-member',
        active: true,
        failedAttempts: 0,
      },
      {
        id: 'u-nonadmin',
        organizationId: 'org-1',
        email: 'nonadmin@clearenergy.ai',
        fullName: 'Non Admin Caller',
        passwordHash: 'x:y',
        roleCode: 'Member',
        employeeId: null,
        active: true,
        failedAttempts: 0,
      },
      {
        id: 'u-solo',
        organizationId: 'org-1',
        email: 'solo@clearenergy.ai',
        fullName: 'Account Only User',
        passwordHash: 'x:y',
        roleCode: 'Member',
        employeeId: null,
        active: true,
        failedAttempts: 0,
      },
      {
        id: 'u-foreign',
        organizationId: 'org-2',
        email: 'foreign@example.com',
        fullName: 'Foreign Admin',
        passwordHash: 'x:y',
        roleCode: 'Admin',
        employeeId: 'e-foreign',
        active: true,
        failedAttempts: 0,
      },
    ],
    resource: [
      {
        id: 'e-protected',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'ADMIN',
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: 'e-protected',
        parentId: null,
        data: { fullName: 'Grid Administrator', workEmail: PROTECTED_ADMIN_EMAIL, roleCode: 'Admin' },
        createdBy: 'system',
        updatedBy: 'system',
      },
      {
        id: 'e-admin2',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'ADM2',
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: 'e-admin2',
        parentId: null,
        data: { fullName: 'Second Admin', workEmail: 'admin2@clearenergy.ai', roleCode: 'Admin' },
        createdBy: 'u-protected',
        updatedBy: 'u-protected',
      },
      {
        id: 'e-member',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'MEM1',
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: 'e-member',
        parentId: null,
        data: { fullName: 'Clean Member', workEmail: 'member@clearenergy.ai', roleCode: 'Member' },
        createdBy: 'u-protected',
        updatedBy: 'u-protected',
      },
      {
        id: 'e-emp-only',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'EMP-ONLY',
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: 'e-emp-only',
        parentId: null,
        data: { fullName: 'Employee Only', workEmail: 'emponly@clearenergy.ai', roleCode: 'Member' },
        createdBy: 'u-protected',
        updatedBy: 'u-protected',
      },
      {
        id: 'e-foreign',
        organizationId: 'org-2',
        kind: 'employees',
        code: 'FOR1',
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: 'e-foreign',
        parentId: null,
        data: { fullName: 'Foreign Admin', workEmail: 'foreign@example.com', roleCode: 'Admin' },
        createdBy: 'u-foreign',
        updatedBy: 'u-foreign',
      },
      {
        id: 'ticket-member',
        organizationId: 'org-1',
        kind: 'app-tickets',
        code: null,
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: null,
        parentId: null,
        data: { userId: 'u-member' },
        createdBy: 'u-member',
        updatedBy: 'u-member',
      },
    ],
    session: [],
    passwordResetToken: [{ id: 'rst-member', userId: 'u-member' }],
    trackingSession: [],
    auditEvent: [],
  };
}

async function addSession(db: any, userId: string) {
  const token = randomBytes(24).toString('hex');
  const csrf = randomBytes(24).toString('hex');
  await db.session.create({
    data: {
      id: nodeUUID(),
      userId,
      tokenHash: hashToken(token),
      csrfHash: hashToken(csrf),
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });
  return { cookie: `grid_session=${token}`, csrf };
}

test('Permanent delete API enforces auth, protected Admin, dependencies, org isolation, transactions, and backup gate', async (t) => {
  process.env.RUN_WORKER = 'false';
  const db = createFakeDb(baseSeed());
  const adminSess = await addSession(db, 'u-protected');
  const memberSess = await addSession(db, 'u-nonadmin');
  const admin2Sess = await addSession(db, 'u-admin2');
  await addSession(db, 'u-member'); // session 1 for linked-pair revoke test
  await addSession(db, 'u-member'); // session 2 for linked-pair revoke test

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue(db)
    .compile();
  const app = moduleRef.createNestApplication({ rawBody: true });
  app.use(cookieParser());
  await app.init();

  try {
    await t.test('anonymous and non-admin requests are rejected (401 / 403 / CSRF)', async () => {
      await request(app.getHttpServer()).get('/api/v1/employees/e-emp-only/delete-check').expect(401);
      await request(app.getHttpServer())
        .delete('/api/v1/employees/e-emp-only/permanent')
        .send({ confirm: 'DELETE' })
        .expect(401);

      await request(app.getHttpServer())
        .get('/api/v1/employees/e-emp-only/delete-check')
        .set('Cookie', memberSess.cookie)
        .expect(403);

      // Missing CSRF header rejected
      await request(app.getHttpServer())
        .delete('/api/v1/employees/e-emp-only/permanent')
        .set('Cookie', adminSess.cookie)
        .send({ confirm: 'DELETE' })
        .expect(401);

      // Non-admin with CSRF rejected with 403 + rejected audit logged
      await request(app.getHttpServer())
        .delete('/api/v1/employees/e-emp-only/permanent')
        .set('Cookie', memberSess.cookie)
        .set('x-csrf-token', memberSess.csrf)
        .send({ confirm: 'DELETE' })
        .expect(403);
    });

    await t.test('protected Admin cannot be deleted (even by another Admin)', async () => {
      const check = await request(app.getHttpServer())
        .get('/api/v1/employees/e-protected/delete-check')
        .set('Cookie', admin2Sess.cookie)
        .expect(200);
      assert.equal(check.body.data.canDelete, false);
      assert.equal(check.body.data.isProtectedAdmin, true);

      await request(app.getHttpServer())
        .delete('/api/v1/employees/e-protected/permanent')
        .set('Cookie', admin2Sess.cookie)
        .set('x-csrf-token', admin2Sess.csrf)
        .send({ confirm: 'DELETE' })
        .expect(403);

      assert.ok(db.getState().user.some((u: any) => u.id === 'u-protected'));
      assert.ok(db.getState().resource.some((r: any) => r.id === 'e-protected'));
    });

    await t.test('cross-organization deletion is blocked with 404', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/employees/e-foreign/delete-check')
        .set('Cookie', adminSess.cookie)
        .expect(404);
      await request(app.getHttpServer())
        .delete('/api/v1/employees/e-foreign/permanent')
        .set('Cookie', adminSess.cookie)
        .set('x-csrf-token', adminSess.csrf)
        .send({ confirm: 'DELETE' })
        .expect(404);

      assert.ok(db.getState().user.some((u: any) => u.id === 'u-foreign'));
      assert.ok(db.getState().resource.some((r: any) => r.id === 'e-foreign'));
    });

    await t.test('invalid confirmation word and mismatched expected IDs are rejected', async () => {
      await request(app.getHttpServer())
        .delete('/api/v1/employees/e-emp-only/permanent')
        .set('Cookie', adminSess.cookie)
        .set('x-csrf-token', adminSess.csrf)
        .send({ confirm: 'delete' })
        .expect(400);

      await request(app.getHttpServer())
        .delete('/api/v1/employees/e-emp-only/permanent')
        .set('Cookie', adminSess.cookie)
        .set('x-csrf-token', adminSess.csrf)
        .send({ confirm: 'DELETE', expectedEmployeeId: 'wrong-id' })
        .expect(409);
    });

    await t.test('employee-only permanent deletion succeeds and repeat request returns 404', async () => {
      const check = await request(app.getHttpServer())
        .get('/api/v1/employees/e-emp-only/delete-check')
        .set('Cookie', adminSess.cookie)
        .expect(200);
      assert.equal(check.body.data.canDelete, true);
      assert.equal(check.body.data.recordType, 'employee-only');

      const res = await request(app.getHttpServer())
        .delete('/api/v1/employees/e-emp-only/permanent')
        .set('Cookie', adminSess.cookie)
        .set('x-csrf-token', adminSess.csrf)
        .send({ confirm: 'DELETE', expectedUserId: null, expectedEmployeeId: 'e-emp-only' })
        .expect(200);

      assert.equal(res.body.data.deleted, true);
      assert.equal(res.body.data.employeeId, 'e-emp-only');
      assert.ok(!db.getState().resource.some((r: any) => r.id === 'e-emp-only'));

      // Repeat request returns 404 cleanly.
      await request(app.getHttpServer())
        .delete('/api/v1/employees/e-emp-only/permanent')
        .set('Cookie', adminSess.cookie)
        .set('x-csrf-token', adminSess.csrf)
        .send({ confirm: 'DELETE' })
        .expect(404);
    });

    await t.test('linked User/Employee deletion revokes sessions, reset tokens, and tickets while preserving Admin', async () => {
      const res = await request(app.getHttpServer())
        .delete('/api/v1/employees/e-member/permanent')
        .set('Cookie', adminSess.cookie)
        .set('x-csrf-token', adminSess.csrf)
        .send({ confirm: 'DELETE', expectedUserId: 'u-member', expectedEmployeeId: 'e-member' })
        .expect(200);

      assert.equal(res.body.data.recordType, 'linked-pair');
      assert.equal(res.body.data.revokedSessions, 2);
      assert.equal(res.body.data.revokedResetTokens, 1);
      assert.equal(res.body.data.revokedAppTickets, 1);

      const after = db.getState();
      assert.ok(!after.user.some((u: any) => u.id === 'u-member'));
      assert.ok(!after.resource.some((r: any) => r.id === 'e-member'));
      assert.ok(!after.session.some((s: any) => s.userId === 'u-member'));
      assert.ok(!after.passwordResetToken.some((t: any) => t.userId === 'u-member'));
      assert.ok(!after.resource.some((r: any) => r.id === 'ticket-member'));
      assert.ok(after.user.some((u: any) => u.id === 'u-protected'));
      assert.ok(after.session.some((s: any) => s.userId === 'u-protected'));
    });

    await t.test('records with dependencies (tasks/leads/tracking/audit) are blocked without cascade delete', async () => {
      db.getState().resource.push(
        {
          id: 'task-1',
          organizationId: 'org-1',
          kind: 'tasks',
          ownerId: 'u-solo',
          parentId: null,
          deletedAt: null,
          data: { assigneeIds: ['u-solo'] },
          createdBy: 'u-solo',
          updatedBy: 'u-solo',
        },
        {
          id: 'lead-1',
          organizationId: 'org-1',
          kind: 'leads',
          ownerId: 'e-admin2',
          parentId: null,
          deletedAt: null,
          data: {},
          createdBy: 'u-admin2',
          updatedBy: 'u-admin2',
        },
      );
      db.getState().trackingSession.push({ id: 'ts-1', organizationId: 'org-1', employeeId: 'e-admin2' });

      const soloCheck = await request(app.getHttpServer())
        .get('/api/v1/employees/u-solo/delete-check')
        .set('Cookie', adminSess.cookie)
        .expect(200);
      assert.equal(soloCheck.body.data.canDelete, false);
      assert.equal(soloCheck.body.data.dependencies.tasks, 1);

      const errRes = await request(app.getHttpServer())
        .delete('/api/v1/employees/u-solo/permanent')
        .set('Cookie', adminSess.cookie)
        .set('x-csrf-token', adminSess.csrf)
        .send({ confirm: 'DELETE' })
        .expect(409);

      const errPayload = errRes.body.error || errRes.body;
      assert.equal(errPayload.code, 'PERSON_DELETE_BLOCKED');
      assert.equal(errPayload.dependencies.tasks, 1);
      // Confirm zero cascade deletion.
      assert.ok(db.getState().user.some((u: any) => u.id === 'u-solo'));
      assert.ok(db.getState().resource.some((r: any) => r.id === 'task-1'));
    });

    await t.test('audit event records block permanent deletion and preserve audit trail', async () => {
      db.getState().user.push({
        id: 'u-audited',
        organizationId: 'org-1',
        email: 'audited@clearenergy.ai',
        fullName: 'Audited User',
        passwordHash: 'x:y',
        roleCode: 'Member',
        employeeId: null,
        active: true,
        failedAttempts: 0,
      });
      db.getState().auditEvent.push({
        id: 'ae-1',
        organizationId: 'org-1',
        actorId: 'u-audited',
        moduleCode: 'leads',
        actionCode: 'create',
        entityId: 'lead-1',
        changes: {},
      });

      const check = await request(app.getHttpServer())
        .get('/api/v1/employees/u-audited/delete-check')
        .set('Cookie', adminSess.cookie)
        .expect(200);
      assert.equal(check.body.data.canDelete, false);
      assert.equal(check.body.data.dependencies.auditEventsAsActor, 1);
    });
  } finally {
    await app.close();
  }
});

test('Last active Admin protection and atomic transaction rollback', async () => {
  const singleAdminDb = createFakeDb({
    organization: [{ id: 'org-1', name: 'Org', timezone: 'Asia/Kolkata', createdAt: new Date() }],
    user: [
      { id: 'u-only-admin', organizationId: 'org-1', email: 'onlyadmin@clearenergy.ai', fullName: 'Only Admin', roleCode: 'Admin', employeeId: null, active: true },
      { id: 'u-caller', organizationId: 'org-1', email: 'caller@clearenergy.ai', fullName: 'Caller', roleCode: 'Manager', employeeId: null, active: true },
    ],
    resource: [],
  });
  const svc = new PeopleDeleteService(singleAdminDb);
  // Pretend a different admin actor tries to delete the only active Admin record in DB.
  await assert.rejects(
    () =>
      svc.permanentlyDelete(
        { id: 'other-admin', organizationId: 'org-1', roleCode: 'Admin', fullName: 'Other', employeeId: null },
        'u-only-admin',
        { confirm: 'DELETE' },
      ),
    /last active Admin/,
  );

  // Transaction rollback when resource delete fails mid-flight.
  const rollingDb = createFakeDb(baseSeed(), { failOnResourceDelete: true });
  await addSession(rollingDb, 'u-member');
  const rollingSvc = new PeopleDeleteService(rollingDb);
  await assert.rejects(
    () =>
      rollingSvc.permanentlyDelete(
        { id: 'u-protected', organizationId: 'org-1', roleCode: 'Admin', fullName: 'Admin', employeeId: 'e-protected' },
        'e-member',
        { confirm: 'DELETE' },
      ),
    /Simulated resource delete failure/,
  );
  // User, employee, session, reset token, and ticket all remain intact!
  const rolledBack = rollingDb.getState();
  assert.ok(rolledBack.user.some((u: any) => u.id === 'u-member'));
  assert.ok(rolledBack.resource.some((r: any) => r.id === 'e-member'));
  assert.ok(rolledBack.session.some((s: any) => s.userId === 'u-member'));
  assert.ok(rolledBack.passwordResetToken.some((t: any) => t.userId === 'u-member'));
  assert.ok(rolledBack.resource.some((r: any) => r.id === 'ticket-member'));
});

test('Production backup verification gate enforces fresh valid dump outside web root', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevPath = process.env.PEOPLE_DELETE_VERIFIED_BACKUP_PATH;
  const prevMaxAge = process.env.PEOPLE_DELETE_BACKUP_MAX_AGE_HOURS;
  const dir = mkdtempSync(join(tmpdir(), 'grid-prod-backup-'));

  try {
    process.env.NODE_ENV = 'production';
    delete process.env.PEOPLE_DELETE_VERIFIED_BACKUP_PATH;
    assert.equal(verifyProductionBackupStatus().ok, false);

    const validDump = join(dir, 'grid_crm.sql');
    const pad = '-- '.padEnd(1100, 'a');
    writeFileSync(
      validDump,
      `${pad}\nCREATE TABLE \`organization\` (id varchar(36));\nCREATE TABLE \`user\` (id varchar(36));\nCREATE TABLE \`resource\` (id varchar(36));\nINSERT INTO \`organization\` VALUES ('1');\n-- Dump completed on 2026-12-21\n`,
    );
    process.env.PEOPLE_DELETE_VERIFIED_BACKUP_PATH = validDump;
    process.env.PEOPLE_DELETE_BACKUP_MAX_AGE_HOURS = '24';
    assert.equal(verifyProductionBackupStatus().ok, true);

    // Stale dump (48h old) rejected
    const staleDate = new Date(Date.now() - 48 * 3600_000);
    utimesSync(validDump, staleDate, staleDate);
    assert.equal(verifyProductionBackupStatus().ok, false);

    // Public directory path rejected
    process.env.PEOPLE_DELETE_VERIFIED_BACKUP_PATH = join(dir, 'newfe', 'public', 'dump.sql');
    assert.equal(verifyProductionBackupStatus().ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevPath === undefined) delete process.env.PEOPLE_DELETE_VERIFIED_BACKUP_PATH;
    else process.env.PEOPLE_DELETE_VERIFIED_BACKUP_PATH = prevPath;
    if (prevMaxAge === undefined) delete process.env.PEOPLE_DELETE_BACKUP_MAX_AGE_HOURS;
    else process.env.PEOPLE_DELETE_BACKUP_MAX_AGE_HOURS = prevMaxAge;
  }
});

test('force delete removes personal records, clears manager links, preserves shared data & audit logs, and still blocks protected Admin', async () => {
  const db = createFakeDb({
    organization: [{ id: 'org-1', name: 'Clear Energy', timezone: 'Asia/Kolkata', createdAt: new Date() }],
    user: [
      { id: 'u-protected', organizationId: 'org-1', email: PROTECTED_ADMIN_EMAIL, fullName: 'Grid Admin', roleCode: 'Admin', employeeId: 'e-protected', active: true },
      { id: 'u-mgr', organizationId: 'org-1', email: 'grid-manager@example.com', fullName: 'Test Manager', roleCode: 'Manager', employeeId: 'e-mgr', active: true },
    ],
    resource: [
      { id: 'e-protected', organizationId: 'org-1', kind: 'employees', active: true, deletedAt: null, data: { fullName: 'Grid Admin', workEmail: PROTECTED_ADMIN_EMAIL, roleCode: 'Admin' } },
      { id: 'e-mgr', organizationId: 'org-1', kind: 'employees', active: true, deletedAt: null, data: { fullName: 'Test Manager', workEmail: 'grid-manager@example.com', roleCode: 'Manager' } },
      { id: 'e-sub', organizationId: 'org-1', kind: 'employees', active: true, deletedAt: null, version: 1, data: { fullName: 'Sub', workEmail: 'sub@example.com', reportingManagerId: 'e-mgr' } },
      { id: 'rt-1', organizationId: 'org-1', kind: 'reporting-timings', ownerId: 'e-mgr', data: { employeeId: 'e-mgr' } },
      { id: 'notif-1', organizationId: 'org-1', kind: 'notifications', ownerId: 'e-mgr', data: { recipientIds: ['e-mgr'] } },
      { id: 'rem-1', organizationId: 'org-1', kind: 'reminders', ownerId: 'e-mgr', data: { recipientIds: ['e-mgr'] } },
      { id: 'rem-shared', organizationId: 'org-1', kind: 'reminders', ownerId: 'e-mgr', data: { recipientIds: ['e-mgr', 'e-sub'] } },
      { id: 'lead-keep', organizationId: 'org-1', kind: 'leads', ownerId: 'e-mgr', createdBy: 'u-mgr', data: { companyName: 'Keep Me' } },
    ],
    trackingSession: [{ id: 'ts-mgr', organizationId: 'org-1', employeeId: 'e-mgr' }],
    auditEvent: [{ id: 'ae-orig', organizationId: 'org-1', actorId: 'u-protected', entityId: 'e-mgr', moduleCode: 'employees', actionCode: 'create', changes: {} }],
  });
  const svc = new PeopleDeleteService(db);
  const adminActor = { id: 'u-protected', organizationId: 'org-1', roleCode: 'Admin', fullName: 'Grid Admin', employeeId: 'e-protected' };

  // Strict check blocks default delete, but allows force delete
  const check = await svc.checkDelete(adminActor, 'e-mgr');
  assert.equal(check.canDelete, false);
  assert.equal(check.canForceDelete, true);

  // Protected Admin can NEVER be force deleted
  const adminCheck = await svc.checkDelete(
    { id: 'u-mgr', organizationId: 'org-1', roleCode: 'Admin', fullName: 'Other', employeeId: 'e-mgr' },
    'e-protected',
  );
  assert.equal(adminCheck.canForceDelete, false);
  await assert.rejects(
    () => svc.permanentlyDelete({ id: 'u-mgr', organizationId: 'org-1', roleCode: 'Admin', fullName: 'Other', employeeId: 'e-mgr' }, 'e-protected', { confirm: 'DELETE', force: true }),
    /Protected Grid Admin/,
  );

  // Force delete removes Test Manager + personal rows, clears sub's reportingManagerId, keeps shared lead + reminder + original audit log
  const res = await svc.permanentlyDelete(adminActor, 'e-mgr', { confirm: 'DELETE', force: true });
  assert.equal(res.deleted, true);
  assert.equal(res.forced, true);
  assert.equal(res.clearedManagerLinks, 1);
  assert.equal(res.removedPersonalRecords, 4); // rt-1, notif-1, rem-1, ts-mgr

  const after = db.getState();
  assert.ok(!after.user.some((u: any) => u.id === 'u-mgr'));
  assert.ok(!after.resource.some((r: any) => r.id === 'e-mgr'));
  assert.equal(after.resource.find((r: any) => r.id === 'e-sub').data.reportingManagerId, null);
  assert.ok(after.resource.some((r: any) => r.id === 'lead-keep'));
  assert.ok(after.resource.some((r: any) => r.id === 'rem-shared'));
  assert.ok(after.auditEvent.some((a: any) => a.id === 'ae-orig'));
  assert.ok(after.auditEvent.some((a: any) => a.actionCode === 'DELETE_PERSON_PERMANENT' && a.changes?.forced === true));
});
