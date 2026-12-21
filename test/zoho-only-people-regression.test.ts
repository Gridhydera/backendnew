import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AuthService, hashToken, passwordHash } from '../src/modules/auth/auth.service';
import {
  DispatcherService,
  buildCombinedEmployeeRows,
  buildCombinedUserRows,
} from '../src/common/dispatcher.service';
import { StoreService } from '../src/database/store.service';
import { bootstrapAdmin } from '../prisma/bootstrap-admin';
import { readZohoConfig } from '../src/modules/auth/zoho-oidc.service';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';

function op(method: string, path: string): any {
  return (catalogue.endpoints as any[]).find(
    (entry) => entry.method === method && entry.path === `/api/v1${path}`,
  );
}

function makeInMemoryEnv() {
  const org = { id: 'org-1', name: 'Clear Energy', timezone: 'Asia/Kolkata' };
  const users: any[] = [
    {
      id: 'u-admin-only',
      organizationId: 'org-1',
      email: 'test@clearenergy.ai',
      fullName: 'Grid Administrator',
      passwordHash: passwordHash(randomBytes(16).toString('hex')),
      roleCode: 'Admin',
      employeeId: null,
      active: true,
      failedAttempts: 0,
      lockedUntil: null,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    },
    {
      id: 'u-manager',
      organizationId: 'org-1',
      email: 'manager@clearenergy.ai',
      fullName: 'Sales Manager',
      passwordHash: passwordHash(randomBytes(16).toString('hex')),
      roleCode: 'Manager',
      employeeId: 'e-manager',
      active: true,
      failedAttempts: 0,
      lockedUntil: null,
      createdAt: new Date('2026-12-02T00:00:00.000Z'),
    },
  ];
  const resources: any[] = [
    {
      id: 'r-admin',
      organizationId: 'org-1',
      kind: 'roles',
      code: 'Admin',
      parentId: null,
      ownerId: null,
      version: 1,
      active: true,
      deletedAt: null,
      createdBy: 'u-admin-only',
      updatedBy: 'u-admin-only',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      data: { name: 'Admin', code: 'Admin', permissions: [] },
    },
    {
      id: 'r-manager',
      organizationId: 'org-1',
      kind: 'roles',
      code: 'Manager',
      parentId: null,
      ownerId: null,
      version: 1,
      active: true,
      deletedAt: null,
      createdBy: 'u-admin-only',
      updatedBy: 'u-admin-only',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      data: {
        name: 'Manager',
        code: 'Manager',
        permissions: [{ moduleCode: 'employees', actions: ['read', 'write'], scope: 'all' }],
      },
    },
    {
      id: 'r-member',
      organizationId: 'org-1',
      kind: 'roles',
      code: 'Member',
      parentId: null,
      ownerId: null,
      version: 1,
      active: true,
      deletedAt: null,
      createdBy: 'u-admin-only',
      updatedBy: 'u-admin-only',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      data: { name: 'Member', code: 'Member', permissions: [] },
    },
    {
      id: 'o-hq',
      organizationId: 'org-1',
      kind: 'offices',
      code: 'HQ',
      parentId: null,
      ownerId: null,
      version: 1,
      active: true,
      deletedAt: null,
      createdBy: 'u-admin-only',
      updatedBy: 'u-admin-only',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      data: { name: 'Head Office', address: 'Hyderabad' },
    },
    {
      id: 'e-manager',
      organizationId: 'org-1',
      kind: 'employees',
      code: 'MGR-1',
      parentId: null,
      ownerId: 'e-manager',
      version: 1,
      active: true,
      deletedAt: null,
      createdBy: 'u-admin-only',
      updatedBy: 'u-admin-only',
      createdAt: new Date('2026-12-02T00:00:00.000Z'),
      updatedAt: new Date('2026-12-02T00:00:00.000Z'),
      data: {
        fullName: 'Sales Manager',
        workEmail: 'manager@clearenergy.ai',
        roleId: 'r-manager',
        officeId: 'o-hq',
      },
    },
    {
      id: 'e-uninvited',
      organizationId: 'org-1',
      kind: 'employees',
      code: 'EMP-2',
      parentId: null,
      ownerId: 'e-uninvited',
      version: 1,
      active: true,
      deletedAt: null,
      createdBy: 'u-admin-only',
      updatedBy: 'u-admin-only',
      createdAt: new Date('2026-12-03T00:00:00.000Z'),
      updatedAt: new Date('2026-12-03T00:00:00.000Z'),
      data: {
        fullName: 'New Member',
        workEmail: 'newmember@clearenergy.ai',
        roleId: 'r-member',
        officeId: 'o-hq',
      },
    },
    {
      id: 'e-external',
      organizationId: 'org-1',
      kind: 'employees',
      code: 'EMP-EXT',
      parentId: null,
      ownerId: 'e-external',
      version: 1,
      active: true,
      deletedAt: null,
      createdBy: 'u-admin-only',
      updatedBy: 'u-admin-only',
      createdAt: new Date('2026-12-03T00:00:00.000Z'),
      updatedAt: new Date('2026-12-03T00:00:00.000Z'),
      data: {
        fullName: 'External Legacy',
        workEmail: 'legacy@gmail.com',
        roleId: 'r-member',
        officeId: 'o-hq',
      },
    },
  ];
  const sessions: any[] = [];
  const resetTokens: any[] = [];
  const audits: any[] = [];

  const matches = (row: any, where: any) =>
    Object.entries(where || {}).every(([key, value]: any) => {
      if (value === undefined) return true;
      if (value && typeof value === 'object' && !(value instanceof Date)) {
        if ('in' in value) return value.in.includes(row[key]);
        if ('gt' in value) return row[key] > value.gt;
      }
      return row[key] === value;
    });

  const db: any = {
    organization: {
      findFirst: async () => org,
      findUniqueOrThrow: async () => org,
    },
    user: {
      findUnique: async ({ where }: any) =>
        users.find((u) => (where.email ? u.email === where.email : u.id === where.id)) || null,
      findFirst: async ({ where }: any) => users.find((u) => matches(u, where)) || null,
      findMany: async ({ where }: any) => users.filter((u) => matches(u, where)).map((u) => ({ ...u })),
      count: async ({ where }: any) => users.filter((u) => matches(u, where)).length,
      create: async ({ data }: any) => {
        const row = { id: `u-${users.length + 1}`, createdAt: new Date(), active: true, lockedUntil: null, ...data };
        users.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const row = users.find((u) => u.id === where.id);
        if (!row) throw new Error('User not found');
        Object.assign(row, data);
        return row;
      },
    },
    session: {
      create: async ({ data }: any) => {
        const row = { id: `s-${sessions.length + 1}`, createdAt: new Date(), ...data };
        sessions.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => {
        const s = sessions.find((row) => row.tokenHash === where.tokenHash);
        return s ? { ...s, user: users.find((u) => u.id === s.userId) } : null;
      },
      deleteMany: async ({ where }: any) => {
        let count = 0;
        for (let i = sessions.length - 1; i >= 0; i--) {
          if (matches(sessions[i], where)) {
            sessions.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    passwordResetToken: {
      create: async ({ data }: any) => {
        resetTokens.push(data);
        return data;
      },
      deleteMany: async ({ where }: any) => {
        let count = 0;
        for (let i = resetTokens.length - 1; i >= 0; i--) {
          if (matches(resetTokens[i], where)) {
            resetTokens.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    resource: {
      findFirst: async ({ where }: any) => resources.find((r) => matches(r, where)) || null,
      findMany: async ({ where }: any) => resources.filter((r) => matches(r, where)).map((r) => ({ ...r })),
      create: async ({ data }: any) => {
        const now = new Date();
        const row = { id: `res-${resources.length + 1}`, version: 1, active: true, deletedAt: null, parentId: null, ownerId: null, code: null, createdAt: now, updatedAt: now, ...data };
        resources.push(row);
        return row;
      },
      upsert: async ({ where, create, update }: any) => {
        const existing = resources.find((r) => r.id === where.id);
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const row = { id: where.id, version: 1, active: true, deletedAt: null, parentId: null, ownerId: null, code: null, createdAt: new Date(), updatedAt: new Date(), ...create };
        resources.push(row);
        return row;
      },
      delete: async ({ where }: any) => {
        const idx = resources.findIndex((r) => r.id === where.id);
        if (idx >= 0) resources.splice(idx, 1);
      },
      deleteMany: async ({ where }: any) => {
        let count = 0;
        for (let i = resources.length - 1; i >= 0; i--) {
          if (matches(resources[i], where)) {
            resources.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    auditEvent: {
      create: async ({ data }: any) => {
        audits.push({ id: `a-${audits.length + 1}`, createdAt: new Date(), ...data });
      },
      createMany: async ({ data }: any) => {
        for (const item of data) audits.push({ id: `a-${audits.length + 1}`, createdAt: new Date(), ...item });
      },
    },
    $queryRaw: async () => [],
    $transaction: async (fn: any) => fn(db),
  };

  const makeSession = async (userId: string) => {
    const token = randomBytes(16).toString('hex');
    const csrf = randomBytes(16).toString('hex');
    await db.session.create({
      data: { userId, tokenHash: hashToken(token), csrfHash: hashToken(csrf), expiresAt: new Date(Date.now() + 3600_000) },
    });
    return { token, csrf };
  };

  const auth = new AuthService(db);
  const store = new StoreService(db);
  const dispatcher = new DispatcherService(auth, store, db);
  const makeRes = () => ({ statusCode: 200, status(c: number) { this.statusCode = c; return this; }, setHeader() {}, clearCookie() {}, cookie() {} });

  return { db, users, resources, sessions, resetTokens, audits, auth, dispatcher, makeSession, makeRes };
}

test('Zoho-only mode is enforced unconditionally even when GRID_AUTH_MODE=hybrid or password', async () => {
  const prev = process.env.GRID_AUTH_MODE;
  const prevDomains = process.env.DEFAULT_ALLOWED_DOMAINS;
  try {
    process.env.GRID_AUTH_MODE = 'hybrid';
    process.env.DEFAULT_ALLOWED_DOMAINS = 'clearenergy.ai,evil.com';
    const cfg = readZohoConfig();
    assert.equal(cfg.authMode, 'zoho_only');
    assert.deepEqual(cfg.defaultAllowedDomains, ['clearenergy.ai']);

    process.env.GRID_AUTH_MODE = 'password';
    assert.equal(readZohoConfig().authMode, 'zoho_only');

    const { auth, makeSession } = makeInMemoryEnv();
    for (const path of ['/auth/login', '/auth/password/forgot', '/auth/password/reset']) {
      await assert.rejects(
        () => auth.handle(path, 'POST', { body: { email: 'test@clearenergy.ai', password: 'password123' } }, {}),
        ForbiddenException,
      );
    }
    const adminSession = await makeSession('u-admin-only');
    const req: any = { method: 'POST', cookies: { grid_session: adminSession.token }, headers: { 'x-csrf-token': adminSession.csrf }, body: {} };
    await auth.authenticate(req, false);
    await assert.rejects(() => auth.handle('/auth/password/change', 'POST', req, {}), ForbiddenException);

    // Existing sessions, /auth/me, and logout keep working
    const me = await auth.handle('/auth/me', 'GET', { ...req, method: 'GET', query: {} }, {});
    assert.equal((me as any).email, 'test@clearenergy.ai');
    const loggedOut = await auth.handle('/auth/logout', 'POST', req, { clearCookie() {} });
    assert.deepEqual(loggedOut, { loggedOut: true });
    await assert.rejects(() => auth.authenticate({ ...req, method: 'GET' }, false));

    // Sign-in settings reject external domains even for Admin
    await assert.rejects(() => auth.saveSignInSettings('org-1', 'u-admin-only', ['gmail.com'], 120), /clearenergy\.ai/i);
    await assert.rejects(() => auth.saveSignInSettings('org-1', 'u-admin-only', ['clearenergy.ai', 'partner.com'], 120), /clearenergy\.ai/i);
    const saved = await auth.saveSignInSettings('org-1', 'u-admin-only', ['@ClearEnergy.ai'], 120);
    assert.deepEqual(saved, { allowedDomains: ['clearenergy.ai'], webIdleMinutes: 120 });
  } finally {
    if (prev === undefined) delete process.env.GRID_AUTH_MODE;
    else process.env.GRID_AUTH_MODE = prev;
    if (prevDomains === undefined) delete process.env.DEFAULT_ALLOWED_DOMAINS;
    else process.env.DEFAULT_ALLOWED_DOMAINS = prevDomains;
  }
});

test('test@clearenergy.ai appears in People and Users as active Admin without creating duplicates', async () => {
  const { dispatcher, makeSession, makeRes } = makeInMemoryEnv();
  const adminSession = await makeSession('u-admin-only');

  const peopleRes: any = await dispatcher.handle(
    op('GET', '/employees'),
    { method: 'GET', params: {}, query: { page: 1, pageSize: 50, search: 'test@clearenergy.ai' }, headers: {}, cookies: { grid_session: adminSession.token } },
    makeRes(),
  );
  assert.equal(peopleRes.data.length, 1);
  assert.equal(peopleRes.data[0].id, 'u-admin-only');
  assert.equal(peopleRes.data[0].workEmail, 'test@clearenergy.ai');
  assert.equal(peopleRes.data[0].roleCode, 'Admin');
  assert.equal(peopleRes.data[0].active, true);
  assert.equal(peopleRes.data[0].isUserOnly, true);
  assert.equal(peopleRes.data[0].hasEmployeeRecord, false);

  // Detail/profile/attendance/leave-balances work for user-only Admin instead of 404
  const detail: any = await dispatcher.handle(
    op('GET', '/employees/{id}'),
    { method: 'GET', params: { id: 'u-admin-only' }, query: {}, headers: {}, cookies: { grid_session: adminSession.token } },
    makeRes(),
  );
  assert.equal(detail.data.email, 'test@clearenergy.ai');
  assert.equal(detail.data.roleCode, 'Admin');

  const att: any = await dispatcher.handle(
    op('GET', '/employees/{id}/attendance'),
    { method: 'GET', params: { id: 'u-admin-only' }, query: {}, headers: {}, cookies: { grid_session: adminSession.token } },
    makeRes(),
  );
  assert.deepEqual(att.data, { data: [] });

  const balances: any = await dispatcher.handle(
    op('GET', '/employees/{id}/leave-balances'),
    { method: 'GET', params: { id: 'u-admin-only' }, query: {}, headers: {}, cookies: { grid_session: adminSession.token } },
    makeRes(),
  );
  assert.deepEqual(balances.data, []);

  // Duplicate email matching by normalized email never duplicates rows
  const combinedEmployees = buildCombinedEmployeeRows(
    [{ id: 'emp-1', fullName: 'Admin Emp', workEmail: 'TEST@ClearEnergy.AI', active: true, deletedAt: null }],
    [{ id: 'u-1', email: 'test@clearenergy.ai', fullName: 'Grid Admin', roleCode: 'Admin', employeeId: null, active: true }],
    [{ id: 'r-admin', code: 'Admin', name: 'Admin' }],
  );
  assert.equal(combinedEmployees.length, 1);
  assert.equal(combinedEmployees[0].userId, 'u-1');
  assert.equal(combinedEmployees[0].roleCode, 'Admin');

  const combinedUsers = buildCombinedUserRows(
    [{ id: 'emp-1', fullName: 'Admin Emp', workEmail: 'TEST@ClearEnergy.AI', active: true, version: 1, deletedAt: null }],
    [{ id: 'u-1', email: 'test@clearenergy.ai', fullName: 'Grid Admin', roleCode: 'Admin', employeeId: null, active: true }],
  );
  assert.equal(combinedUsers.length, 1);
  assert.equal(combinedUsers[0].employeeId, 'emp-1');
  assert.equal(combinedUsers[0].userId, 'u-1');
});

test('Member creation, invitations, and email edits enforce Admin role, @clearenergy.ai domain, Zoho-only invites, and duplicate prevention', async () => {
  const prevEncKey = process.env.SETTINGS_ENCRYPTION_KEY;
  process.env.SETTINGS_ENCRYPTION_KEY = '0'.repeat(64);
  try {
  const { dispatcher, users, resetTokens, resources, makeSession, makeRes } = makeInMemoryEnv();
  const adminSession = await makeSession('u-admin-only');
  const managerSession = await makeSession('u-manager');
  const adminHeaders = { 'x-csrf-token': adminSession.csrf };
  const managerHeaders = { 'x-csrf-token': managerSession.csrf };

  // Non-Admin cannot create or invite members
  await assert.rejects(
    () => dispatcher.handle(
      op('POST', '/employees'),
      { method: 'POST', params: {}, query: {}, headers: managerHeaders, cookies: { grid_session: managerSession.token }, body: { fullName: 'Blocked', workEmail: 'blocked@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq' } },
      makeRes(),
    ),
    ForbiddenException,
  );
  await assert.rejects(
    () => dispatcher.handle(
      op('POST', '/employees/{id}/invite'),
      { method: 'POST', params: { id: 'e-uninvited' }, query: {}, headers: managerHeaders, cookies: { grid_session: managerSession.token }, body: {} },
      makeRes(),
    ),
    ForbiddenException,
  );

  // Admin cannot create employee with external domain even when canSignIn is false
  await assert.rejects(
    () => dispatcher.handle(
      op('POST', '/employees'),
      { method: 'POST', params: {}, query: {}, headers: adminHeaders, cookies: { grid_session: adminSession.token }, body: { fullName: 'Ext', workEmail: 'ext@gmail.com', roleId: 'r-member', officeId: 'o-hq', canSignIn: false } },
      makeRes(),
    ),
    /clearenergy\.ai/i,
  );

  // Admin cannot supply password on member creation
  await assert.rejects(
    () => dispatcher.handle(
      op('POST', '/employees'),
      { method: 'POST', params: {}, query: {}, headers: adminHeaders, cookies: { grid_session: adminSession.token }, body: { fullName: 'Pwd', workEmail: 'pwd@clearenergy.ai', roleId: 'r-member', officeId: 'o-hq', canSignIn: true, password: 'some-password-123' } },
      makeRes(),
    ),
    /passwords are disabled/i,
  );

  // Admin cannot create duplicate employee for existing user-only Admin test@clearenergy.ai
  await assert.rejects(
    () => dispatcher.handle(
      op('POST', '/employees'),
      { method: 'POST', params: {}, query: {}, headers: adminHeaders, cookies: { grid_session: adminSession.token }, body: { fullName: 'Dup Admin', workEmail: 'TEST@clearenergy.ai', roleId: 'r-admin', officeId: 'o-hq' } },
      makeRes(),
    ),
    /already has a Grid account/i,
  );

  // Admin can create a @clearenergy.ai member with Zoho sign-in enabled and no password
  const created: any = await dispatcher.handle(
    op('POST', '/employees'),
    { method: 'POST', params: {}, query: {}, headers: adminHeaders, cookies: { grid_session: adminSession.token }, body: { fullName: 'Zoho User', workEmail: '  ZohoUser@ClearEnergy.AI  ', roleId: 'r-member', officeId: 'o-hq', canSignIn: true } },
    makeRes(),
  );
  assert.equal(created.data.workEmail, 'zohouser@clearenergy.ai');
  assert.ok(users.some((u) => u.email === 'zohouser@clearenergy.ai' && u.employeeId === created.data.id && u.active === true));

  // Admin invite rejects legacy external employee email
  await assert.rejects(
    () => dispatcher.handle(
      op('POST', '/employees/{id}/invite'),
      { method: 'POST', params: { id: 'e-external' }, query: {}, headers: adminHeaders, cookies: { grid_session: adminSession.token }, body: {} },
      makeRes(),
    ),
    /clearenergy\.ai/i,
  );

  // Admin invite creates User without any password reset token
  const inviteJob: any = await dispatcher.handle(
    op('POST', '/employees/{id}/invite'),
    { method: 'POST', params: { id: 'e-uninvited' }, query: {}, headers: adminHeaders, cookies: { grid_session: adminSession.token }, body: {} },
    makeRes(),
  );
  assert.equal(inviteJob.data.type, 'account-email');
  assert.equal(resetTokens.length, 0);
  assert.ok(users.some((u) => u.email === 'newmember@clearenergy.ai' && u.employeeId === 'e-uninvited'));

  // Manager cannot edit employee email or escalate role
  await assert.rejects(
    () => dispatcher.handle(
      op('PATCH', '/employees/{id}'),
      { method: 'PATCH', params: { id: 'e-uninvited' }, query: {}, headers: managerHeaders, cookies: { grid_session: managerSession.token }, body: { workEmail: 'changed@clearenergy.ai', version: 1 } },
      makeRes(),
    ),
    ForbiddenException,
  );
  await assert.rejects(
    () => dispatcher.handle(
      op('PATCH', '/employees/{id}'),
      { method: 'PATCH', params: { id: 'e-uninvited' }, query: {}, headers: managerHeaders, cookies: { grid_session: managerSession.token }, body: { roleId: 'r-admin', version: 1 } },
      makeRes(),
    ),
    ForbiddenException,
  );

  // Admin cannot change employee email to external domain
  await assert.rejects(
    () => dispatcher.handle(
      op('PATCH', '/employees/{id}'),
      { method: 'PATCH', params: { id: 'e-uninvited' }, query: {}, headers: adminHeaders, cookies: { grid_session: adminSession.token }, body: { workEmail: 'outside@gmail.com', version: 1 } },
      makeRes(),
    ),
    /clearenergy\.ai/i,
  );

  // Admin email edit updates both Employee and linked User
  await dispatcher.handle(
    op('PATCH', '/employees/{id}'),
    { method: 'PATCH', params: { id: 'e-uninvited' }, query: {}, headers: adminHeaders, cookies: { grid_session: adminSession.token }, body: { workEmail: 'Renamed@ClearEnergy.AI', version: 1 } },
    makeRes(),
  );
  assert.equal(users.find((u) => u.employeeId === 'e-uninvited')?.email, 'renamed@clearenergy.ai');
  assert.equal((resources.find((r) => r.id === 'e-uninvited') as any)?.data?.workEmail, 'renamed@clearenergy.ai');
  } finally {
    if (prevEncKey === undefined) delete process.env.SETTINGS_ENCRYPTION_KEY;
    else process.env.SETTINGS_ENCRYPTION_KEY = prevEncKey;
  }
});

test('bootstrapAdmin supports passwordless Zoho-only Admin creation and preserves existing Admin', async () => {
  const createdRows: any[] = [];
  const fakeDb: any = {
    organization: { findFirst: async () => ({ id: 'org-1' }) },
    user: {
      findFirst: async () => null,
      create: async (args: any) => {
        createdRows.push(args.data);
        return args.data;
      },
    },
  };
  const result = await bootstrapAdmin(fakeDb, 'newadmin@clearenergy.ai', true, '');
  assert.equal(result.status, 'created');
  assert.equal(createdRows.length, 1);
  assert.equal(createdRows[0].email, 'newadmin@clearenergy.ai');
  assert.equal(createdRows[0].roleCode, 'Admin');
  assert.equal(createdRows[0].active, true);
  assert.ok(createdRows[0].passwordHash.includes(':'));

  const existingDb: any = {
    organization: { findFirst: async () => ({ id: 'org-1' }) },
    user: {
      findFirst: async () => ({ id: 'u-1', roleCode: 'Admin', active: true }),
      create: async () => {
        throw new Error('Should not create duplicate Admin');
      },
    },
  };
  assert.deepEqual(await bootstrapAdmin(existingDb, 'test@clearenergy.ai', true, ''), {
    status: 'exists',
    roleCode: 'Admin',
    active: true,
  });
});

test('Bootstrapped Admin appears exactly once in People alongside a separate seeded Administrator', async () => {
  const { dispatcher, users, resources, makeSession, makeRes } = makeInMemoryEnv();
  // Simulate seeded Administrator linked to its own Employee record (distinct email from test@clearenergy.ai)
  resources.push({
    id: 'e-seeded-admin',
    organizationId: 'org-1',
    kind: 'employees',
    code: 'ADMIN',
    parentId: null,
    ownerId: 'e-seeded-admin',
    version: 1,
    active: true,
    deletedAt: null,
    createdBy: 'u-seeded-admin',
    updatedBy: 'u-seeded-admin',
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
    data: {
      fullName: 'Administrator',
      workEmail: 'admin@clearenergy.ai',
      roleId: 'r-admin',
      officeId: 'o-hq',
      roleCode: 'Admin',
    },
  });
  users.push({
    id: 'u-seeded-admin',
    organizationId: 'org-1',
    email: 'admin@clearenergy.ai',
    fullName: 'Administrator',
    passwordHash: passwordHash(randomBytes(16).toString('hex')),
    roleCode: 'Admin',
    employeeId: 'e-seeded-admin',
    active: true,
    failedAttempts: 0,
    lockedUntil: null,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
  });

  const adminSession = await makeSession('u-admin-only');
  const allPeople: any = await dispatcher.handle(
    op('GET', '/employees'),
    { method: 'GET', params: {}, query: { page: 1, pageSize: 200, sortBy: 'fullName', sortOrder: 'asc' }, headers: {}, cookies: { grid_session: adminSession.token } },
    makeRes(),
  );

  const bootstrappedRows = allPeople.data.filter((r: any) => r.email === 'test@clearenergy.ai' || r.workEmail === 'test@clearenergy.ai');
  const seededRows = allPeople.data.filter((r: any) => r.email === 'admin@clearenergy.ai' || r.workEmail === 'admin@clearenergy.ai');
  assert.equal(bootstrappedRows.length, 1);
  assert.equal(seededRows.length, 1);
  assert.notEqual(bootstrappedRows[0].id, seededRows[0].id);
  assert.equal(bootstrappedRows[0].isUserOnly, true);
  assert.equal(bootstrappedRows[0].hasEmployeeRecord, false);
  assert.equal(bootstrappedRows[0].roleCode, 'Admin');
  assert.equal(bootstrappedRows[0].roleId, 'r-admin');
  assert.equal(bootstrappedRows[0].active, true);
  assert.equal(seededRows[0].isUserOnly, false);
  assert.equal(seededRows[0].hasEmployeeRecord, true);

  // Case-insensitive roleCode matching & duplicate user guard in buildCombinedEmployeeRows
  const deduped = buildCombinedEmployeeRows(
    [],
    [
      { id: 'u-boot', email: 'test@clearenergy.ai', fullName: 'Grid Administrator', roleCode: 'admin', employeeId: null, active: true },
      { id: 'u-boot', email: 'test@clearenergy.ai', fullName: 'Grid Administrator', roleCode: 'admin', employeeId: null, active: true },
    ],
    [{ id: 'r-admin', code: 'Admin', name: 'Admin' }],
  );
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].roleId, 'r-admin');
});
