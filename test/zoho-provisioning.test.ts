import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { AuthService, hashToken } from '../src/modules/auth/auth.service';
process.env.ZOHO_ORGANIZATION_ID = 'zoho-org-1';

function match(row: any, where: any): boolean {
  return Object.entries(where || {}).every(([k, v]: any) => {
    if (v === undefined) return true;
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v) return Array.isArray(v.in) && v.in.includes(row[k]);
      return true;
    }
    return row[k] === v;
  });
}

function createFakeDb() {
  const org = { id: 'org-1', name: 'Clear Energy', timezone: 'Asia/Kolkata', createdAt: new Date() };
  const users: any[] = [
    {
      id: 'u-admin',
      organizationId: 'org-1',
      email: 'test@clearenergy.ai',
      fullName: 'Grid Administrator',
      roleCode: 'Admin',
      employeeId: null,
      active: true,
      passwordHash: 'x:y',
      failedAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
    },
    {
      id: 'u-inactive',
      organizationId: 'org-1',
      email: 'inactive.user@clearenergy.ai',
      fullName: 'Inactive User',
      roleCode: 'Member',
      employeeId: 'e-inactive',
      active: false,
      passwordHash: 'x:y',
      failedAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
    },
    {
      id: 'u-foreign',
      organizationId: 'org-2',
      email: 'foreign@clearenergy.ai',
      fullName: 'Foreign User',
      roleCode: 'Admin',
      employeeId: 'e-foreign',
      active: true,
      passwordHash: 'x:y',
      failedAttempts: 0,
      lockedUntil: null,
      createdAt: new Date(),
    },
  ];
  const resources: any[] = [
    {
      id: 'r-admin',
      organizationId: 'org-1',
      kind: 'roles',
      code: 'Admin',
      version: 1,
      active: true,
      deletedAt: null,
      data: { name: 'Admin', code: 'Admin', permissions: [] },
    },
    {
      id: 'r-manager',
      organizationId: 'org-1',
      kind: 'roles',
      code: 'Manager',
      version: 1,
      active: true,
      deletedAt: null,
      data: { name: 'Manager', code: 'Manager', permissions: [] },
    },
    {
      id: 'r-member',
      organizationId: 'org-1',
      kind: 'roles',
      code: 'Member',
      version: 1,
      active: true,
      deletedAt: null,
      data: { name: 'Member', code: 'Member', permissions: [] },
    },
    {
      id: 'o-hq',
      organizationId: 'org-1',
      kind: 'offices',
      code: 'HQ',
      version: 1,
      active: true,
      deletedAt: null,
      data: { name: 'Head Office' },
    },
    {
      id: 'e-unprovisioned-mgr',
      organizationId: 'org-1',
      kind: 'employees',
      code: 'EMP-TEST',
      version: 1,
      active: true,
      deletedAt: null,
      ownerId: 'e-unprovisioned-mgr',
      data: { fullName: 'test', workEmail: 'test.manager@clearenergy.ai', roleId: 'r-manager', officeId: 'o-hq' },
    },
    {
      id: 'e-inactive',
      organizationId: 'org-1',
      kind: 'employees',
      code: 'EMP-INACT',
      version: 1,
      active: true,
      deletedAt: null,
      ownerId: 'e-inactive',
      data: { fullName: 'Inactive User', workEmail: 'inactive.user@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq' },
    },
    {
      id: 'e-foreign-email-collision',
      organizationId: 'org-1',
      kind: 'employees',
      code: 'EMP-COLL',
      version: 1,
      active: true,
      deletedAt: null,
      ownerId: 'e-foreign-email-collision',
      data: { fullName: 'Collision', workEmail: 'foreign@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq' },
    },
  ];
  const sessions: any[] = [];
  const audits: any[] = [];

  const db: any = {
    users,
    resources,
    sessions,
    audits,
    organization: { findFirst: async () => org, findUniqueOrThrow: async () => org },
    user: {
      findFirst: async ({ where }: any) => users.find((u) => match(u, where)) || null,
      findUnique: async ({ where }: any) => users.find((u) => match(u, where)) || null,
      findMany: async ({ where }: any) => users.filter((u) => match(u, where)).map((u) => ({ ...u })),
      create: async ({ data }: any) => {
        const row = { id: randomUUID(), createdAt: new Date(), ...data };
        users.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const u = users.find((x) => match(x, where));
        if (!u) throw new Error('User not found');
        Object.assign(u, data);
        return u;
      },
      count: async ({ where }: any) => users.filter((u) => match(u, where)).length,
    },
    session: {
      create: async ({ data }: any) => {
        const row = { id: randomUUID(), createdAt: new Date(), ...data };
        sessions.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => {
        const s = sessions.find((x) => x.tokenHash === where.tokenHash);
        return s ? { ...s, user: users.find((u) => u.id === s.userId) } : null;
      },
    },
    resource: {
      findFirst: async ({ where }: any) => resources.find((r) => match(r, where)) || null,
      findMany: async ({ where }: any) => resources.filter((r) => match(r, where)).map((r) => ({ ...r })),
      create: async ({ data }: any) => {
        const row = { id: data.id || randomUUID(), version: 1, active: true, deletedAt: null, parentId: null, ownerId: null, code: null, createdAt: new Date(), updatedAt: new Date(), ...data };
        resources.push(row);
        return row;
      },
      upsert: async ({ where, create, update }: any) => {
        const existing = resources.find((r) => r.id === where.id);
        if (existing) { Object.assign(existing, update); return existing; }
        const row = { ...create };
        resources.push(row);
        return row;
      },
      deleteMany: async () => ({ count: 0 }),
    },
    auditEvent: {
      create: async ({ data }: any) => { audits.push(data); return data; },
      createMany: async ({ data }: any) => { audits.push(...data); return { count: data.length }; },
    },
    $transaction: async (fn: any) => fn(db),
    $queryRaw: async (strings: TemplateStringsArray, ...params: any[]) => {
      const sql = strings.join('?');
      if (sql.includes('FROM Organization')) return [org];
      if (sql.includes('FROM User WHERE LOWER(email)')) {
        const email = String(params[0] || '').toLowerCase();
        return users.filter((u) => u.email.toLowerCase() === email).slice(0, 1);
      }
      return [];
    },
  };
  return db;
}

test('Zoho provisioning repair and Add Member end-to-end Manager/Member Zoho login checks', async (t) => {
  process.env.RUN_WORKER = 'false';
  const db = createFakeDb();
  const token = randomBytes(16).toString('hex');
  const csrf = randomBytes(16).toString('hex');
  await db.session.create({ data: { userId: 'u-admin', tokenHash: hashToken(token), csrfHash: hashToken(csrf), expiresAt: new Date(Date.now() + 3600_000) } });
  const adminCookie = `grid_session=${token}`;

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue(db)
    .compile();
  const app = moduleRef.createNestApplication({ rawBody: true });
  app.use(cookieParser());
  await app.init();
  const auth = moduleRef.get(AuthService);

  try {
    await t.test('unverified organization membership cannot provision an employee', async () => {
      const beforeUsers = db.users.length;
      const res = await auth.checkZohoAccount({ email: 'test.manager@clearenergy.ai', emailVerified: true, sub: 'z-mgr' }, 'WEB', {});
      assert.equal(res.ok, false);
      assert.equal((res as any).reason, 'unverified');
      assert.equal(db.users.length, beforeUsers);
    });

    await t.test('POST /employees/:id/provision-zoho repairs existing Manager employee idempotently and enables Zoho login', async () => {
      const first = await request(app.getHttpServer())
        .post('/api/v1/employees/e-unprovisioned-mgr/provision-zoho')
        .set('Cookie', adminCookie)
        .set('x-csrf-token', csrf)
        .send({})
        .expect(200);

      assert.equal(first.body.data.status, 'provisioned');
      assert.equal(first.body.data.roleCode, 'Manager');
      assert.equal(first.body.data.active, true);
      assert.equal(db.resources.filter((r: any) => r.kind === 'jobs').length, 0);

      // Idempotent repeat call
      const second = await request(app.getHttpServer())
        .post('/api/v1/employees/e-unprovisioned-mgr/provision-zoho')
        .set('Cookie', adminCookie)
        .set('x-csrf-token', csrf)
        .send({})
        .expect(200);
      assert.equal(second.body.data.status, 'already_provisioned');

      // Zoho login now succeeds (case-insensitive) and keeps Manager role
      const zohoRes = await auth.checkZohoAccount({ email: 'Test.Manager@ClearEnergy.AI', emailVerified: true, sub: 'z-mgr', organizationId:'zoho-org-1' }, 'WEB', {});
      assert.equal(zohoRes.ok, true);
      assert.equal((zohoRes as any).user.roleCode, 'Manager');
    });

    await t.test('mismatched email, inactive user, and cross-org duplicate email are rejected cleanly', async () => {
      const mismatched = await auth.checkZohoAccount({ email: 'wrong.alias@clearenergy.ai', emailVerified: true, sub: 'z-x' }, 'WEB', {});
      assert.equal(mismatched.ok, false);
      assert.equal((mismatched as any).reason, 'unverified');

      const inactive = await auth.checkZohoAccount({ email: 'inactive.user@clearenergy.ai', emailVerified: true, sub: 'z-inact', organizationId:'zoho-org-1' }, 'WEB', {});
      assert.equal(inactive.ok, false);
      assert.equal((inactive as any).reason, 'turned_off');

      await request(app.getHttpServer())
        .post('/api/v1/employees/e-foreign-email-collision/provision-zoho')
        .set('Cookie', adminCookie)
        .set('x-csrf-token', csrf)
        .send({})
        .expect(409);
    });

    await t.test('non-Admin cannot call provision-zoho and protected Admin remains intact', async () => {
      const mgrUser = db.users.find((u: any) => u.email === 'test.manager@clearenergy.ai');
      const mgrTok = randomBytes(16).toString('hex');
      const mgrCsrf = randomBytes(16).toString('hex');
      await db.session.create({ data: { userId: mgrUser.id, tokenHash: hashToken(mgrTok), csrfHash: hashToken(mgrCsrf), expiresAt: new Date(Date.now() + 3600_000) } });

      await request(app.getHttpServer())
        .post('/api/v1/employees/e-inactive/provision-zoho')
        .set('Cookie', `grid_session=${mgrTok}`)
        .set('x-csrf-token', mgrCsrf)
        .send({})
        .expect(403);

      const adminUser = db.users.find((u: any) => u.email === 'test@clearenergy.ai');
      assert.equal(adminUser.roleCode, 'Admin');
      assert.equal(adminUser.active, true);
    });

    await t.test('provision-zoho preserves existing role, preserves protected Admin, rejects email mismatch, and handles Member sign-in', async () => {
      // Existing active User with role Manager linked to Employee with stale roleId r-member must keep roleCode Manager
      db.resources.push({
        id: 'e-existing-mgr',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'EMP-EMGR',
        version: 1,
        active: true,
        deletedAt: null,
        ownerId: 'e-existing-mgr',
        data: { fullName: 'Existing Manager', workEmail: 'existing.mgr@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq' },
      });
      db.users.push({
        id: 'u-existing-mgr',
        organizationId: 'org-1',
        email: 'existing.mgr@clearenergy.ai',
        fullName: 'Existing Manager',
        roleCode: 'Manager',
        employeeId: 'e-existing-mgr',
        active: true,
        passwordHash: 'x:y',
        failedAttempts: 0,
        lockedUntil: null,
        createdAt: new Date(),
      });

      const preserveRes = await request(app.getHttpServer())
        .post('/api/v1/employees/e-existing-mgr/provision-zoho')
        .set('Cookie', adminCookie)
        .set('x-csrf-token', csrf)
        .send({})
        .expect(200);
      assert.equal(preserveRes.body.data.status, 'already_provisioned');
      assert.equal(preserveRes.body.data.roleCode, 'Manager');
      assert.equal(db.users.find((u: any) => u.id === 'u-existing-mgr').roleCode, 'Manager');

      // Protected Admin employee link attempt must never alter test@clearenergy.ai
      db.resources.push({
        id: 'e-protected-link',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'EMP-ADMIN',
        version: 1,
        active: true,
        deletedAt: null,
        ownerId: 'e-protected-link',
        data: { fullName: 'Admin Link', workEmail: 'test@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq' },
      });
      const adminRepairRes = await request(app.getHttpServer())
        .post('/api/v1/employees/e-protected-link/provision-zoho')
        .set('Cookie', adminCookie)
        .set('x-csrf-token', csrf)
        .send({})
        .expect(200);
      assert.equal(adminRepairRes.body.data.status, 'already_provisioned');
      assert.equal(adminRepairRes.body.data.roleCode, 'Admin');
      assert.equal(db.users.find((u: any) => u.email === 'test@clearenergy.ai').roleCode, 'Admin');
      assert.equal(db.users.find((u: any) => u.email === 'test@clearenergy.ai').employeeId, null);

      // Email mismatch between linked User and Employee returns 409 Conflict
      db.resources.push({
        id: 'e-email-mismatch',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'EMP-MISM',
        version: 1,
        active: true,
        deletedAt: null,
        ownerId: 'e-email-mismatch',
        data: { fullName: 'Mismatch', workEmail: 'new.alias@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq' },
      });
      db.users.push({
        id: 'u-email-mismatch',
        organizationId: 'org-1',
        email: 'old.alias@clearenergy.ai',
        fullName: 'Mismatch',
        roleCode: 'Member',
        employeeId: 'e-email-mismatch',
        active: true,
        passwordHash: 'x:y',
        failedAttempts: 0,
        lockedUntil: null,
        createdAt: new Date(),
      });
      await request(app.getHttpServer())
        .post('/api/v1/employees/e-email-mismatch/provision-zoho')
        .set('Cookie', adminCookie)
        .set('x-csrf-token', csrf)
        .send({})
        .expect(409);

      // Member provisioned via repair endpoint can immediately sign in via Zoho
      db.resources.push({
        id: 'e-unprovisioned-mem',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'EMP-MEM',
        version: 1,
        active: true,
        deletedAt: null,
        ownerId: 'e-unprovisioned-mem',
        data: { fullName: 'Field Member', workEmail: 'field.member@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq' },
      });
      const memProv = await request(app.getHttpServer())
        .post('/api/v1/employees/e-unprovisioned-mem/provision-zoho')
        .set('Cookie', adminCookie)
        .set('x-csrf-token', csrf)
        .send({})
        .expect(200);
      assert.equal(memProv.body.data.status, 'provisioned');
      assert.equal(memProv.body.data.roleCode, 'Member');
      const memLogin = await auth.checkZohoAccount({ email: 'field.member@clearenergy.ai', emailVerified: true, sub: 'z-mem', organizationId:'zoho-org-1' }, 'WEB', {});
      assert.equal(memLogin.ok, true);
      assert.equal((memLogin as any).user.roleCode, 'Member');
    });
  } finally {
    await app.close();
  }
});
