import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PROTECTED_ADMIN_EMAIL,
  buildCleanupPlan,
  executeCleanupPlan,
  verifyBackupFile,
} from '../tools/cleanup-people';

interface SeedState {
  organization: any[];
  user: any[];
  session: any[];
  passwordResetToken: any[];
  resource: any[];
  trackingSession: any[];
  auditEvent: any[];
}

function matchScalarOrOperator(value: any, condition: any): boolean {
  if (condition === undefined) return true;
  if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
    if ('in' in condition) return Array.isArray(condition.in) && condition.in.includes(value);
    return true;
  }
  return value === condition;
}

function matchRow(row: any, where: any): boolean {
  return Object.entries(where || {}).every(([k, v]) => matchScalarOrOperator(row[k], v));
}

function cloneState<T>(val: T): T {
  return JSON.parse(JSON.stringify(val, (_k, v) => (v instanceof Date ? { __date: v.toISOString() } : v)), (_k, v) =>
    v && typeof v === 'object' && '__date' in v ? new Date(v.__date) : v,
  );
}

function createMockDb(seed: Partial<SeedState> = {}, options: { failOnResourceUpdate?: boolean } = {}) {
  let state: SeedState = {
    organization: seed.organization ? cloneState(seed.organization) : [{ id: 'org-1', name: 'Clear Energy', timezone: 'Asia/Kolkata', createdAt: new Date() }],
    user: seed.user ? cloneState(seed.user) : [],
    session: seed.session ? cloneState(seed.session) : [],
    passwordResetToken: seed.passwordResetToken ? cloneState(seed.passwordResetToken) : [],
    resource: seed.resource ? cloneState(seed.resource) : [],
    trackingSession: seed.trackingSession ? cloneState(seed.trackingSession) : [],
    auditEvent: seed.auditEvent ? cloneState(seed.auditEvent) : [],
  };

  let writes = 0;

  const buildTable = (getStore: () => SeedState, name: keyof SeedState, inTx: boolean) => ({
    findMany: async (arg?: any) => getStore()[name].filter((r) => matchRow(r, arg?.where)).map((r) => ({ ...r })),
    findFirst: async (arg?: any) => getStore()[name].find((r) => matchRow(r, arg?.where)) || null,
    findUnique: async (arg?: any) => getStore()[name].find((r) => matchRow(r, arg?.where)) || null,
    count: async (arg?: any) => getStore()[name].filter((r) => matchRow(r, arg?.where)).length,
    create: async ({ data }: any) => {
      writes += 1;
      const store = getStore();
      const row = { id: data.id || `gen-${store[name].length + 1}`, createdAt: new Date(), ...data };
      store[name].push(row);
      return row;
    },
    update: async ({ where, data }: any) => {
      if (inTx && name === 'resource' && options.failOnResourceUpdate) {
        throw new Error('Simulated mid-transaction database failure');
      }
      writes += 1;
      const row = getStore()[name].find((r) => matchRow(r, where));
      if (!row) throw new Error(`${String(name)} not found for update`);
      for (const [k, v] of Object.entries(data) as any) {
        if (v && typeof v === 'object' && 'increment' in v) row[k] = Number(row[k] || 0) + v.increment;
        else if (v !== undefined) row[k] = v;
      }
      return row;
    },
    delete: async ({ where }: any) => {
      writes += 1;
      const store = getStore();
      const idx = store[name].findIndex((r) => matchRow(r, where));
      if (idx === -1) throw new Error(`${String(name)} not found for delete`);
      return store[name].splice(idx, 1)[0];
    },
    deleteMany: async ({ where }: any) => {
      const store = getStore();
      let count = 0;
      for (let i = store[name].length - 1; i >= 0; i--) {
        if (matchRow(store[name][i], where)) {
          store[name].splice(i, 1);
          count += 1;
          writes += 1;
        }
      }
      return { count };
    },
  });

  const makeApi = (getStore: () => SeedState, inTx: boolean) => ({
    organization: buildTable(getStore, 'organization', inTx),
    user: buildTable(getStore, 'user', inTx),
    session: buildTable(getStore, 'session', inTx),
    passwordResetToken: buildTable(getStore, 'passwordResetToken', inTx),
    resource: buildTable(getStore, 'resource', inTx),
    trackingSession: buildTable(getStore, 'trackingSession', inTx),
    auditEvent: buildTable(getStore, 'auditEvent', inTx),
  });

  const db: any = {
    ...makeApi(() => state, false),
    getState: () => state,
    getWrites: () => writes,
    $transaction: async (fn: any) => {
      const snapshot = cloneState(state);
      const txApi = makeApi(() => snapshot, true);
      const result = await fn(txApi);
      // Commit snapshot atomically only on success.
      state = snapshot;
      return result;
    },
  };

  return db;
}

function baseFixture(): Partial<SeedState> {
  return {
    organization: [
      { id: 'org-1', name: 'Clear Energy', timezone: 'Asia/Kolkata', createdAt: new Date('2026-01-01') },
      { id: 'org-2', name: 'Other Org', timezone: 'Asia/Kolkata', createdAt: new Date('2026-01-02') },
    ],
    user: [
      {
        id: 'admin-user',
        organizationId: 'org-1',
        email: PROTECTED_ADMIN_EMAIL,
        fullName: 'Grid Administrator',
        roleCode: 'Admin',
        employeeId: 'admin-emp',
        active: true,
        createdAt: new Date('2026-01-01'),
      },
      {
        id: 'other-user',
        organizationId: 'org-1',
        email: 'member@clearenergy.ai',
        fullName: 'Other Member',
        roleCode: 'Member',
        employeeId: 'other-emp',
        active: true,
        createdAt: new Date('2026-01-03'),
      },
      {
        id: 'user-only',
        organizationId: 'org-1',
        email: 'solo@clearenergy.ai',
        fullName: 'Solo User',
        roleCode: 'Admin',
        employeeId: null,
        active: true,
        createdAt: new Date('2026-01-04'),
      },
      {
        id: 'foreign-user',
        organizationId: 'org-2',
        email: 'foreign@example.com',
        fullName: 'Foreign User',
        roleCode: 'Admin',
        employeeId: 'foreign-emp',
        active: true,
        createdAt: new Date('2026-01-05'),
      },
    ],
    resource: [
      {
        id: 'admin-emp',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'ADMIN',
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: 'admin-emp',
        parentId: null,
        data: { fullName: 'Grid Administrator', workEmail: PROTECTED_ADMIN_EMAIL, roleCode: 'Admin' },
        createdBy: 'system',
        updatedBy: 'system',
      },
      {
        id: 'other-emp',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'EMP-002',
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: 'other-emp',
        parentId: null,
        data: { fullName: 'Other Member', workEmail: 'member@clearenergy.ai', roleCode: 'Member' },
        createdBy: 'admin-user',
        updatedBy: 'admin-user',
      },
      {
        id: 'emp-only',
        organizationId: 'org-1',
        kind: 'employees',
        code: 'EMP-003',
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: 'emp-only',
        parentId: null,
        data: { fullName: 'Emp Only', workEmail: 'emponly@clearenergy.ai', roleCode: 'Member' },
        createdBy: 'admin-user',
        updatedBy: 'admin-user',
      },
      {
        id: 'foreign-emp',
        organizationId: 'org-2',
        kind: 'employees',
        code: 'FOR-001',
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: 'foreign-emp',
        parentId: null,
        data: { fullName: 'Foreign Emp', workEmail: 'foreign@example.com', roleCode: 'Admin' },
        createdBy: 'foreign-user',
        updatedBy: 'foreign-user',
      },
      {
        id: 'ticket-other',
        organizationId: 'org-1',
        kind: 'app-tickets',
        code: null,
        active: true,
        deletedAt: null,
        version: 1,
        ownerId: null,
        parentId: null,
        data: { userId: 'other-user' },
        createdBy: 'other-user',
        updatedBy: 'other-user',
      },
    ],
    session: [
      { id: 'sess-admin', userId: 'admin-user' },
      { id: 'sess-other-1', userId: 'other-user' },
      { id: 'sess-other-2', userId: 'other-user' },
      { id: 'sess-foreign', userId: 'foreign-user' },
    ],
    passwordResetToken: [{ id: 'rst-other', userId: 'other-user' }],
    trackingSession: [],
    auditEvent: [],
  };
}

test('dry-run makes zero changes and reports foreign-org records separately', async () => {
  const db = createMockDb(baseFixture());
  const plan = await buildCleanupPlan(db, { organizationId: 'org-1' });

  assert.equal(db.getWrites(), 0);
  assert.equal(plan.fatalBlockers.length, 0);
  assert.equal(plan.protectedAdmin.userId, 'admin-user');
  assert.equal(plan.protectedAdmin.employeeId, 'admin-emp');
  assert.equal(plan.candidates.length, 3);
  assert.equal(plan.otherOrganizationRecords.length, 2);
  assert.ok(plan.candidates.every((c) => c.userId !== 'admin-user' && c.employeeId !== 'admin-emp'));

  await assert.rejects(
    () => executeCleanupPlan(db, { organizationId: 'org-1', approvedPlanHash: plan.planHash, approvedIds: ['other-user', 'other-emp'] }),
    /dry-run is default/,
  );
  assert.equal(db.getWrites(), 0);
});

test('protected Admin cannot be targeted, deactivated, or missing (last Admin protection)', async () => {
  const db = createMockDb(baseFixture());
  const plan = await buildCleanupPlan(db, { organizationId: 'org-1' });

  await assert.rejects(
    () =>
      executeCleanupPlan(db, {
        organizationId: 'org-1',
        dryRun: false,
        confirmExecute: true,
        approvedPlanHash: plan.planHash,
        approvedIds: ['admin-user'],
      }),
    /protected Admin userId/,
  );

  // Missing protected Admin aborts plan and execution.
  const noAdminFixture = baseFixture();
  noAdminFixture.user = noAdminFixture.user!.filter((u) => u.id !== 'admin-user');
  const noAdminDb = createMockDb(noAdminFixture);
  const badPlan = await buildCleanupPlan(noAdminDb, { organizationId: 'org-1' });
  assert.ok(badPlan.fatalBlockers.some((b) => b.includes('NOT found')));

  // Duplicate protected Admin email aborts plan.
  const dupAdminFixture = baseFixture();
  dupAdminFixture.user!.push({
    ...dupAdminFixture.user![0],
    id: 'admin-dup',
    email: 'TEST@CLEARENERGY.AI',
  });
  const dupDb = createMockDb(dupAdminFixture);
  const dupPlan = await buildCleanupPlan(dupDb, { organizationId: 'org-1' });
  assert.ok(dupPlan.fatalBlockers.some((b) => b.includes('Multiple users')));
});

test('cross-organization protection rejects foreign IDs and never touches other orgs', async () => {
  const db = createMockDb(baseFixture());
  const plan = await buildCleanupPlan(db, { organizationId: 'org-1' });

  await assert.rejects(
    () =>
      executeCleanupPlan(db, {
        organizationId: 'org-1',
        dryRun: false,
        confirmExecute: true,
        approvedPlanHash: plan.planHash,
        approvedIds: ['foreign-user', 'foreign-emp'],
      }),
    /unknown, protected, or cross-organization/,
  );
  assert.equal(db.getState().user.find((u: any) => u.id === 'foreign-user').active, true);
});

test('linked User/Employee pair must be approved together and revokes sessions/tokens/tickets', async () => {
  const db = createMockDb(baseFixture());
  const plan = await buildCleanupPlan(db, { organizationId: 'org-1' });

  // Reject partial approval (userId without employeeId)
  await assert.rejects(
    () =>
      executeCleanupPlan(db, {
        organizationId: 'org-1',
        dryRun: false,
        confirmExecute: true,
        approvedPlanHash: plan.planHash,
        approvedIds: ['other-user'],
      }),
    /linked User\/Employee pair/,
  );

  // Approved execution deactivates user, soft-deletes employee, revokes access, preserves admin & foreign sessions.
  const result = await executeCleanupPlan(db, {
    organizationId: 'org-1',
    dryRun: false,
    confirmExecute: true,
    approvedPlanHash: plan.planHash,
    approvedIds: ['other-user', 'other-emp', 'user-only', 'emp-only'],
  });

  assert.equal(result.executed, true);
  assert.deepEqual(result.deactivatedUserIds.sort(), ['other-user', 'user-only']);
  assert.deepEqual(result.softDeletedEmployeeIds.sort(), ['emp-only', 'other-emp']);
  assert.equal(result.revokedSessionsCount, 2);
  assert.equal(result.revokedResetTokensCount, 1);
  assert.equal(result.revokedAppTicketsCount, 1);
  assert.equal(result.remainingActiveAdmins, 1);

  const after = db.getState();
  assert.equal(after.user.find((u: any) => u.id === 'admin-user').active, true);
  assert.equal(after.session.some((s: any) => s.id === 'sess-admin'), true);
  assert.equal(after.session.some((s: any) => s.id === 'sess-foreign'), true);
  assert.equal(after.session.some((s: any) => s.userId === 'other-user'), false);
  assert.equal(after.auditEvent.length, 1);
});

test('dependency detection blocks removal when tasks/leads/tracking/admin-manager exist and permanent delete blocks audit logs', async () => {
  const fixture = baseFixture();
  fixture.resource!.push(
    {
      id: 'task-1',
      organizationId: 'org-1',
      kind: 'tasks',
      ownerId: 'other-emp',
      parentId: null,
      deletedAt: null,
      data: { assigneeIds: ['other-emp'] },
      createdBy: 'other-user',
      updatedBy: 'other-user',
    },
    {
      id: 'lead-1',
      organizationId: 'org-1',
      kind: 'leads',
      ownerId: 'other-emp',
      parentId: null,
      deletedAt: null,
      data: {},
      createdBy: 'other-user',
      updatedBy: 'other-user',
    },
  );
  fixture.trackingSession!.push({ id: 'ts-1', organizationId: 'org-1', employeeId: 'other-emp' });
  fixture.auditEvent!.push({ id: 'ev-1', organizationId: 'org-1', actorId: 'user-only', entityId: null });
  // Make emp-only the reportingManagerId of protected Admin
  fixture.resource!.find((r) => r.id === 'admin-emp').data.reportingManagerId = 'emp-only';

  const db = createMockDb(fixture);
  const plan = await buildCleanupPlan(db, { organizationId: 'org-1' });
  const other = plan.candidates.find((c) => c.userId === 'other-user')!;
  assert.equal(other.proposedAction, 'blocked');
  assert.equal(other.dependencies.tasks, 1);
  assert.equal(other.dependencies.leads, 1);
  assert.equal(other.dependencies.trackingSessions, 1);

  const empOnly = plan.candidates.find((c) => c.employeeId === 'emp-only')!;
  assert.equal(empOnly.proposedAction, 'blocked');
  assert.equal(empOnly.dependencies.reportingManagerOfProtectedAdmin, true);

  // Permanent delete mode blocks user-only because of audit event
  const permPlan = await buildCleanupPlan(db, { organizationId: 'org-1', mode: 'permanent-delete' });
  const soloPerm = permPlan.candidates.find((c) => c.userId === 'user-only')!;
  assert.equal(soloPerm.proposedAction, 'blocked');
  assert.ok(soloPerm.blockers.some((b) => b.includes('audit events')));

  // Permanent delete refuses without confirmPermanentDelete flag
  await assert.rejects(
    () =>
      executeCleanupPlan(db, {
        organizationId: 'org-1',
        mode: 'permanent-delete',
        dryRun: false,
        confirmExecute: true,
        approvedPlanHash: permPlan.planHash,
        approvedIds: ['user-only'],
      }),
    /confirmPermanentDelete/,
  );
});

test('stale plan hash aborts execution when records changed after dry run', async () => {
  const db = createMockDb(baseFixture());
  const plan = await buildCleanupPlan(db, { organizationId: 'org-1' });

  // Mutate candidate employee version after dry run
  db.getState().resource.find((r: any) => r.id === 'other-emp').version = 2;

  await assert.rejects(
    () =>
      executeCleanupPlan(db, {
        organizationId: 'org-1',
        dryRun: false,
        confirmExecute: true,
        approvedPlanHash: plan.planHash,
        approvedIds: ['other-user', 'other-emp'],
      }),
    /database state changed/,
  );
});

test('transaction failure rolls back all partial changes atomically', async () => {
  const db = createMockDb(baseFixture(), { failOnResourceUpdate: true });
  const plan = await buildCleanupPlan(db, { organizationId: 'org-1' });

  await assert.rejects(
    () =>
      executeCleanupPlan(db, {
        organizationId: 'org-1',
        dryRun: false,
        confirmExecute: true,
        approvedPlanHash: plan.planHash,
        approvedIds: ['other-user', 'other-emp'],
      }),
    /Simulated mid-transaction database failure/,
  );

  const after = db.getState();
  assert.equal(after.user.find((u: any) => u.id === 'other-user').active, true);
  assert.equal(after.resource.find((r: any) => r.id === 'other-emp').deletedAt, null);
  assert.equal(after.session.filter((s: any) => s.userId === 'other-user').length, 2);
  assert.equal(after.auditEvent.length, 0);
});

test('repeated execution is idempotent', async () => {
  const db = createMockDb(baseFixture());
  const firstPlan = await buildCleanupPlan(db, { organizationId: 'org-1' });
  await executeCleanupPlan(db, {
    organizationId: 'org-1',
    dryRun: false,
    confirmExecute: true,
    approvedPlanHash: firstPlan.planHash,
    approvedIds: ['other-user', 'other-emp'],
  });

  const secondPlan = await buildCleanupPlan(db, { organizationId: 'org-1' });
  const cleaned = secondPlan.candidates.find((c) => c.userId === 'other-user')!;
  assert.equal(cleaned.alreadyCleaned, true);
  assert.equal(cleaned.proposedAction, 'skip-already-cleaned');

  const secondResult = await executeCleanupPlan(db, {
    organizationId: 'org-1',
    dryRun: false,
    confirmExecute: true,
    approvedPlanHash: secondPlan.planHash,
    approvedIds: ['other-user', 'other-emp'],
  });
  assert.equal(secondResult.deactivatedUserIds.length, 0);
  assert.equal(secondResult.softDeletedEmployeeIds.length, 0);
  assert.equal(secondResult.skippedAlreadyCleanedKeys.length, 1);
});

test('verifyBackupFile accepts case-insensitive MySQL dumps and rejects public paths or incomplete files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'grid-backup-test-'));
  try {
    const valid = join(dir, 'grid_crm_backup.sql');
    const pad = '-- '.padEnd(1100, 'x');
    writeFileSync(
      valid,
      `${pad}\nCREATE TABLE \`organization\` (\`id\` varchar(36));\nCREATE TABLE \`user\` (\`id\` varchar(36));\nCREATE TABLE \`resource\` (\`id\` varchar(36));\nINSERT INTO \`organization\` VALUES ('1');\n-- Dump completed on 2026-12-21\n`,
    );
    assert.doesNotThrow(() => verifyBackupFile(valid));

    const emptyDump = join(dir, 'no-footer.sql');
    writeFileSync(emptyDump, `${pad}\nCREATE TABLE \`organization\` (id varchar(36));\n`);
    assert.throws(() => verifyBackupFile(emptyDump), /missing expected table/);

    assert.throws(() => verifyBackupFile(join(dir, 'newfe', 'public', 'dump.sql')), /outside public web/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
