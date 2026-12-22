import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { AuthService, hashToken } from '../src/modules/auth/auth.service';
import { StoreService } from '../src/database/store.service';
import { DispatcherService } from '../src/common/dispatcher.service';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';
process.env.ZOHO_ORGANIZATION_ID = 'zoho-org-1';

const op = (method: string, route: string) =>
  (catalogue.endpoints as any[]).find((e) => e.method === method && e.path === `/api/v1${route}`)!;

function makeEnv() {
  const org = { id: 'org-1', name: 'Clear Energy', timezone: 'Asia/Kolkata' };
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
      id: 'u-mgr',
      organizationId: 'org-1',
      email: 'manager@clearenergy.ai',
      fullName: 'Manager User',
      roleCode: 'Manager',
      employeeId: 'e-mgr',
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
      parentId: null,
      ownerId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      data: { name: 'Admin', code: 'Admin', permissions: [] },
    },
    {
      id: 'r-member',
      organizationId: 'org-1',
      kind: 'roles',
      code: 'Member',
      version: 1,
      active: true,
      deletedAt: null,
      parentId: null,
      ownerId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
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
      parentId: null,
      ownerId: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      data: { name: 'Head Office' },
    },
    {
      id: 'e-mgr',
      organizationId: 'org-1',
      kind: 'employees',
      code: 'MGR-1',
      version: 1,
      active: true,
      deletedAt: null,
      parentId: null,
      ownerId: 'e-mgr',
      createdAt: new Date(),
      updatedAt: new Date(),
      data: { fullName: 'Manager User', workEmail: 'manager@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq' },
    },
  ];
  const sessions: any[] = [];
  const audits: any[] = [];

  const match = (row: any, where: any) =>
    Object.entries(where || {}).every(([k, v]: any) => {
      if (v === undefined) return true;
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('in' in v) return v.in.includes(row[k]);
        return true;
      }
      return row[k] === v;
    });

  const db: any = {
    organization: {
      findFirst: async () => org,
      findUniqueOrThrow: async () => org,
    },
    user: {
      findUnique: async ({ where }: any) => users.find((u) => match(u, where)) || null,
      findFirst: async ({ where }: any) => users.find((u) => match(u, where)) || null,
      findMany: async ({ where }: any) => users.filter((u) => match(u, where)).map((u) => ({ ...u })),
      create: async ({ data }: any) => {
        if (users.some((u) => u.email.toLowerCase() === String(data.email).toLowerCase())) {
          throw new Error('Duplicate user email');
        }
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
      updateMany: async () => ({ count: 0 }),
      deleteMany: async () => ({ count: 0 }),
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
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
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

  const auth = new AuthService(db);
  const store = new StoreService(db);
  const dispatcher = new DispatcherService(auth, store, db);

  const makeSession = async (userId: string) => {
    const token = randomBytes(16).toString('hex');
    const csrf = randomBytes(16).toString('hex');
    await db.session.create({ data: { userId, tokenHash: hashToken(token), csrfHash: hashToken(csrf), expiresAt: new Date(Date.now() + 3600_000) } });
    return { token, csrf };
  };
  const makeRes = () => ({ status: () => {}, setHeader: () => {} });

  return { dispatcher, auth, users, resources, makeSession, makeRes };
}

test('Add Member with canSignIn=true provisions linked Employee + Zoho User, preserves fields, prevents duplicates, and sends no email', async () => {
  const { dispatcher, auth, users, resources, makeSession, makeRes } = makeEnv();
  const admin = await makeSession('u-admin');
  const manager = await makeSession('u-mgr');

  // Non-Admin rejected
  await assert.rejects(
    () => dispatcher.handle(op('POST', '/employees'), { method: 'POST', params: {}, query: {}, headers: { 'x-csrf-token': manager.csrf }, cookies: { grid_session: manager.token }, body: { fullName: 'Blocked', workEmail: 'blocked@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq', canSignIn: true } }, makeRes()),
    ForbiddenException,
  );

  // Exact domain validation rejects lookalike and subdomain emails
  for (const badEmail of ['evil@clearenergy.ai.example.com', 'sub@team.clearenergy.ai', 'ext@gmail.com']) {
    await assert.rejects(
      () => dispatcher.handle(op('POST', '/employees'), { method: 'POST', params: {}, query: {}, headers: { 'x-csrf-token': admin.csrf }, cookies: { grid_session: admin.token }, body: { fullName: 'Bad', workEmail: badEmail, roleId: 'r-member', officeId: 'o-hq', canSignIn: true } }, makeRes()),
      /clearenergy\.ai/i,
    );
  }

  // Provision member via /employees with canSignIn: true
  const created: any = await dispatcher.handle(
    op('POST', '/employees'),
    {
      method: 'POST',
      params: {},
      query: {},
      headers: { 'x-csrf-token': admin.csrf },
      cookies: { grid_session: admin.token },
      body: {
        fullName: 'Priya Nair',
        workEmail: '  Priya.Nair@ClearEnergy.AI ',
        phone: '+919876543210',
        roleId: 'r-member',
        officeId: 'o-hq',
        reportingManagerId: 'e-mgr',
        baseLocation: 'Hyderabad',
        joiningDate: '2026-12-22',
        canSignIn: true,
      },
    },
    makeRes(),
  );

  assert.equal(created.data.workEmail, 'priya.nair@clearenergy.ai');
  assert.equal(created.data.roleId, 'r-member');
  assert.equal(created.data.officeId, 'o-hq');
  assert.equal(created.data.reportingManagerId, 'e-mgr');
  assert.equal(created.data.baseLocation, 'Hyderabad');

  // Linked active User exists in same org, no invitation job queued
  const linkedUser = users.find((u) => u.email === 'priya.nair@clearenergy.ai');
  assert.ok(linkedUser);
  assert.equal(linkedUser.employeeId, created.data.id);
  assert.equal(linkedUser.active, true);
  assert.equal(linkedUser.roleCode, 'Member');
  assert.equal(resources.filter((r) => r.kind === 'jobs').length, 0);

  // Duplicate prevention (same normalized email)
  await assert.rejects(
    () => dispatcher.handle(op('POST', '/employees'), { method: 'POST', params: {}, query: {}, headers: { 'x-csrf-token': admin.csrf }, cookies: { grid_session: admin.token }, body: { fullName: 'Priya Dup', workEmail: 'priya.nair@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq', canSignIn: true } }, makeRes()),
    /already exists/i,
  );

  // Appears exactly once in People AND Users & Permissions as active
  const peopleRes: any = await dispatcher.handle(op('GET', '/employees'), { method: 'GET', params: {}, query: { page: 1, pageSize: 50 }, headers: {}, cookies: { grid_session: admin.token }, body: {} }, makeRes());
  const usersRes: any = await dispatcher.handle(op('GET', '/users'), { method: 'GET', params: {}, query: { page: 1, pageSize: 50 }, headers: {}, cookies: { grid_session: admin.token }, body: {} }, makeRes());
  assert.equal(peopleRes.data.filter((r: any) => r.workEmail === 'priya.nair@clearenergy.ai').length, 1);
  assert.equal(peopleRes.data.find((r: any) => r.workEmail === 'priya.nair@clearenergy.ai').accountStatus, 'active');
  assert.equal(usersRes.data.filter((r: any) => r.email === 'priya.nair@clearenergy.ai').length, 1);
  assert.equal(usersRes.data.find((r: any) => r.email === 'priya.nair@clearenergy.ai').accountStatus, 'active');

  // Immediately eligible for Zoho login
  const zohoCheck = await auth.checkZohoAccount({ email: 'priya.nair@clearenergy.ai', emailVerified: true, sub: 'z-123', organizationId:'zoho-org-1' }, 'WEB', {});
  assert.equal(zohoCheck.ok, true);
  assert.equal((zohoCheck as any).user.id, linkedUser.id);
  assert.equal(created.data.userId, linkedUser.id);
  assert.equal(created.data.roleCode, 'Member');
  assert.equal(created.data.accountActive, true);
  assert.equal(created.data.accountStatus, 'active');
});

test('Add Member ALWAYS creates active linked User even when canSignIn is omitted or false, and rolls back atomically on failure', async () => {
  const { dispatcher, auth, users, resources, makeSession, makeRes } = makeEnv();
  const admin = await makeSession('u-admin');
  resources.push({
    id: 'r-manager',
    organizationId: 'org-1',
    kind: 'roles',
    code: 'Manager',
    version: 1,
    active: true,
    deletedAt: null,
    parentId: null,
    ownerId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    data: { name: 'Manager', code: 'Manager', permissions: [] },
  });

  // 1. canSignIn omitted -> creates active Member User + Employee
  const omittedRes: any = await dispatcher.handle(
    op('POST', '/employees'),
    {
      method: 'POST',
      params: {},
      query: {},
      headers: { 'x-csrf-token': admin.csrf },
      cookies: { grid_session: admin.token },
      body: {
        fullName: 'Omitted Flag Member',
        workEmail: 'omitted.member@clearenergy.ai',
        roleId: 'r-member',
        officeId: 'o-hq',
      },
    },
    makeRes(),
  );
  const omittedUser = users.find((u) => u.email === 'omitted.member@clearenergy.ai');
  assert.ok(omittedUser);
  assert.equal(omittedUser.active, true);
  assert.equal(omittedUser.employeeId, omittedRes.data.id);
  assert.equal(omittedUser.roleCode, 'Member');
  assert.equal(omittedRes.data.userId, omittedUser.id);
  const omittedLogin = await auth.checkZohoAccount({ email: 'Omitted.Member@ClearEnergy.AI', emailVerified: true, sub: 'z-omit', organizationId:'zoho-org-1' }, 'WEB', {});
  assert.equal(omittedLogin.ok, true);
  assert.equal((omittedLogin as any).user.roleCode, 'Member');

  // 2. canSignIn: false -> STILL creates active Manager User + Employee
  const falseRes: any = await dispatcher.handle(
    op('POST', '/employees'),
    {
      method: 'POST',
      params: {},
      query: {},
      headers: { 'x-csrf-token': admin.csrf },
      cookies: { grid_session: admin.token },
      body: {
        fullName: 'False Flag Manager',
        workEmail: 'false.manager@clearenergy.ai',
        roleId: 'r-manager',
        officeId: 'o-hq',
        canSignIn: false,
      },
    },
    makeRes(),
  );
  const falseUser = users.find((u) => u.email === 'false.manager@clearenergy.ai');
  assert.ok(falseUser);
  assert.equal(falseUser.active, true);
  assert.equal(falseUser.employeeId, falseRes.data.id);
  assert.equal(falseUser.roleCode, 'Manager');
  const mgrLogin = await auth.checkZohoAccount({ email: 'false.manager@clearenergy.ai', emailVerified: true, sub: 'z-mgr2', organizationId:'zoho-org-1' }, 'WEB', {});
  assert.equal(mgrLogin.ok, true);
  assert.equal((mgrLogin as any).user.roleCode, 'Manager');

  // 3. Atomic rollback when User creation fails -> neither Employee nor User persisted
  const beforeResources = resources.length;
  const beforeUsers = users.length;
  const origCreate = (dispatcher as any).db.user.create;
  (dispatcher as any).db.user.create = async () => { throw new Error('Simulated DB error'); };
  try {
    await assert.rejects(
      () => dispatcher.handle(
        op('POST', '/employees'),
        {
          method: 'POST',
          params: {},
          query: {},
          headers: { 'x-csrf-token': admin.csrf },
          cookies: { grid_session: admin.token },
          body: { fullName: 'Rollback Member', workEmail: 'rollback@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq' },
        },
        makeRes(),
      ),
      /Simulated DB error/,
    );
  } finally {
    (dispatcher as any).db.user.create = origCreate;
  }
  assert.equal(users.length, beforeUsers);
  assert.equal(resources.filter((r) => r.data?.workEmail === 'rollback@clearenergy.ai').length, 0);
  assert.equal(resources.length, beforeResources);
});
