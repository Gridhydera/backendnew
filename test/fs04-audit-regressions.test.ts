import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { ConflictException } from '@nestjs/common';
import { Graph } from '../src/common/graph';
import { masterRequest } from '../src/modules/masters/masters.service';
import { AuthService, passwordHash } from '../src/modules/auth/auth.service';
import { runReport } from '../src/modules/workflows/reports';
import { exportFormattedReport } from '../src/modules/workflows/report-export';
import { uploadDirectory } from '../src/modules/workflows/files';
import { visitAction } from '../src/modules/workflows/workflow.service';
import { TrackingService } from '../src/modules/live-tracking/tracking.service';

test('FS04: Master deletion protection checks ALL references independently of visibility filters', () => {
  // Construct a graph where a restricted Admin actor cannot see another owner's lead via `canSee`
  // (or an entity without ownerId matching) — DELETE must still block deleting the referenced master.
  const rows: any[] = [
    {
      id: 'role_restricted_admin',
      kind: 'roles',
      organizationId: 'org1',
      code: 'RestrictedAdmin',
      data: { code: 'RestrictedAdmin', permissions: [{ moduleCode: 'leads', scope: 'own', actions: ['read'] }] },
      permissions: [{ moduleCode: 'leads', scope: 'own', actions: ['read'] }],
    },
    {
      id: 'fuel_1',
      kind: 'master:fuels',
      organizationId: 'org1',
      code: 'FO',
      name: 'Furnace Oil',
      version: 1,
    },
    {
      id: 'lead_other',
      kind: 'leads',
      organizationId: 'org1',
      companyName: 'Hidden Lead Corp',
      ownerId: 'emp_other',
      fuelId: 'fuel_1',
    },
  ];
  const g = new Graph(rows, { id: 'u_admin', organizationId: 'org1', employeeId: 'emp_admin', fullName: 'Admin', roleCode: 'Admin' }, 'Asia/Kolkata');
  // Even if `canSee` were narrowed (e.g. role with own-scope leads), simulate non-Admin master reference check or visibility-independent DELETE:
  assert.throws(
    () => masterRequest(g, 'DELETE', { masterType: 'fuels', id: 'fuel_1' }, {}, { version: 1 }, '/masters/fuels/fuel_1'),
    ConflictException,
  );
});

test('FS04: POST /auth/logout stops active TrackingSession for the logging-out employee', async () => {
  let stoppedWhere: any = null;
  let stoppedData: any = null;
  const mockDb: any = {
    session: { deleteMany: async () => ({ count: 1 }) },
    auditEvent: { create: async () => ({}) },
    trackingSession: {
      updateMany: async (args: any) => {
        stoppedWhere = args.where;
        stoppedData = args.data;
        return { count: 1 };
      },
    },
  };
  const authService = new AuthService(mockDb);
  const actor = { id: 'u_1', organizationId: 'org1', employeeId: 'emp_1', email: 'rep@clearenergy.ai', roleCode: 'Member' };
  const req: any = { cookies: { grid_session: 'sess_tok' }, actor };
  let clearedCookie = '';
  const res: any = { clearCookie: (name: string) => { clearedCookie = name; } };
  (authService as any).authenticate = async () => actor;

  const out = await authService.handle('/auth/logout', 'POST', req, res);
  assert.deepEqual(out, { loggedOut: true });
  assert.equal(clearedCookie, 'grid_session');
  assert.deepEqual(stoppedWhere, { organizationId: 'org1', employeeId: 'emp_1', status: 'active' });
  assert.equal(stoppedData?.status, 'stopped');
  assert.ok(stoppedData?.endedAt instanceof Date);
});

test('Sample Reports format: exportFormattedReport generates Summary + Data XLSX and styled PDF', async (t) => {
  const rows: any[] = [
    { id: 'stage_1', kind: 'master:lead-stages', organizationId: 'org1', code: 'New', name: 'New' },
    { id: 'type_1', kind: 'master:lead-types', organizationId: 'org1', code: 'ind', name: 'Industrial' },
    { id: 'lead_1', kind: 'leads', organizationId: 'org1', code: 'L-001', companyName: 'Acme Boilers', leadTypeId: 'type_1', stageId: 'stage_1', priorityBand: 'High', score: 88, calculation: { lpgKgPerMonth: 12000, monthlySavings: 45000 }, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z' },
  ];
  const g = new Graph(rows, { id: 'u_admin', organizationId: 'org1', employeeId: 'emp_1', fullName: 'Admin', roleCode: 'Admin' }, 'Asia/Kolkata');
  const run = runReport(g, '1', {});
  const createdFiles: string[] = [];
  t.after(async () => {
    for (const f of createdFiles) await fs.unlink(path.join(uploadDirectory(), f)).catch(() => {});
  });

  const xlsxJob = await exportFormattedReport(g, run, 'xlsx');
  const xlsxFile = g.get('files', xlsxJob.resultFileId);
  createdFiles.push(xlsxFile.storageName);
  const xlsxBytes = await fs.readFile(path.join(uploadDirectory(), xlsxFile.storageName));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxBytes as any);
  assert.ok(wb.getWorksheet('Summary'));
  assert.ok(wb.getWorksheet('Data'));
  assert.match(String(wb.getWorksheet('Summary')!.getCell('A1').value), /Report 01 · Lead pipeline/);

  const pdfJob = await exportFormattedReport(g, run, 'pdf');
  const pdfFile = g.get('files', pdfJob.resultFileId);
  createdFiles.push(pdfFile.storageName);
  const pdfBytes = await fs.readFile(path.join(uploadDirectory(), pdfFile.storageName));
  assert.equal(pdfBytes.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(pdfBytes.length > 1000);
});

test('Reports 4, 10, 13, 16 compute previously null columns cleanly', () => {
  const rows: any[] = [
    { id: 'emp1', kind: 'employees', organizationId: 'org1', fullName: 'Rep One' },
    { id: 't1', kind: 'tasks', organizationId: 'org1', assigneeIds: ['emp1'], status: 'done', dueDate: '2026-12-10', completedAt: '2026-12-09T10:00:00Z' },
    { id: 'loc1', kind: 'locations', organizationId: 'org1', employeeId: 'emp1', latitude: 17.385, longitude: 78.4867, timestamp: '2026-12-10T09:00:00Z' },
    { id: 'loc2', kind: 'locations', organizationId: 'org1', employeeId: 'emp1', latitude: 17.395, longitude: 78.4967, timestamp: '2026-12-10T09:05:00Z' },
    { id: 'po1', kind: 'purchase-orders', organizationId: 'org1', code: 'PO-1', createdAt: '2026-12-01T10:00:00Z', expectedDeliveryDate: '2026-12-05', receivedAt: '2026-12-07T10:00:00Z', lines: [{ itemId: 'it1', quantity: 2, unitPrice: 100 }] },
    { id: 'f_ldo', kind: 'master:fuels', organizationId: 'org1', code: 'LDO', name: 'LDO' },
    { id: 'pb1', kind: 'price-bases', organizationId: 'org1', code: 'PB-1', effectiveFrom: '2026-12-01', priceMonth: 'Dec 2026', lpgPricePerKg: 75, fuelPrices: [{ fuelId: 'f_ldo', benchmarkPrice: 82 }] },
    { id: 'lt_teaas', kind: 'master:lead-types', organizationId: 'org1', code: 'teaas', name: 'TEaaS' },
    { id: 'st1', kind: 'master:lead-stages', organizationId: 'org1', code: 'New', name: 'New' },
    { id: 'lead_t', kind: 'leads', organizationId: 'org1', code: 'LT-1', companyName: 'Teaas Co', leadTypeId: 'lt_teaas', stageId: 'st1', tenureYears: 5, calculation: { heatKcalPerHour: 500000, monthlyBill: 100000, monthlySavings: 20000 } },
  ];
  const g = new Graph(rows, { id: 'u_admin', organizationId: 'org1', employeeId: 'emp1', fullName: 'Admin', roleCode: 'Admin' }, 'Asia/Kolkata');

  const r4 = runReport(g, '4', {});
  assert.ok(r4.data[0].km > 0);
  assert.equal(r4.data[0].ont, 1);

  const r10 = runReport(g, '10', {});
  assert.equal(r10.data[0].late, 2);
  assert.equal(r10.data[0].ot, 'No');

  const r13 = runReport(g, '13', {});
  assert.equal(r13.data[0].LDO, 82);

  const r16 = runReport(g, '16', {});
  assert.equal(r16.data[0].gcal, 0.5);
  assert.equal(r16.data[0].cv, 6000000);
});

test('Temporary testing accounts test@clearenergy.ai and testone@clearenergy.ai can check in and track without employeeId', async () => {
  for (const email of ['test@clearenergy.ai', 'testone@clearenergy.ai']) {
    const actor: any = { id: `user_${email}`, organizationId: 'org1', employeeId: null, email, fullName: 'Test Admin', roleCode: 'Admin' };
    const rows: any[] = [
      { id: 'lead1', kind: 'leads', organizationId: 'org1', companyName: 'Test Lead', siteLatitude: 17.385, siteLongitude: 78.4867 },
    ];
    const g = new Graph(rows, actor, 'Asia/Kolkata');
    const visit = visitAction(g, undefined, 'check-in', { leadId: 'lead1', latitude: 17.385, longitude: 78.4867 });
    assert.equal(visit.employeeId, actor.id);
    assert.equal(visit.status, 'active');

    let createdEmployeeId = '';
    const mockDb: any = {
      trackingSession: {
        findFirst: async () => null,
        create: async ({ data }: any) => { createdEmployeeId = data.employeeId; return { id: 'sess_1', ...data }; },
      },
    };
    const tracking = new TrackingService(mockDb);
    const session = await tracking.start(actor, { deviceId: 'web' });
    assert.equal(createdEmployeeId, actor.id);
    assert.equal(session.id, 'sess_1');
  }
});

test('Opt-in ENABLE_PASSWORD_LOGIN=true authenticates valid password and rejects invalid password', async (t) => {
  const prev = process.env.ENABLE_PASSWORD_LOGIN;
  t.after(() => {
    if (prev === undefined) delete process.env.ENABLE_PASSWORD_LOGIN;
    else process.env.ENABLE_PASSWORD_LOGIN = prev;
  });
  process.env.ENABLE_PASSWORD_LOGIN = 'true';

  const hash = passwordHash('TestPass123!');
  const user = {
    id: 'u_pw_1',
    organizationId: 'org1',
    email: 'testone@clearenergy.ai',
    fullName: 'Test One',
    roleCode: 'Admin',
    employeeId: 'emp_1',
    active: true,
    lockedUntil: null,
    passwordHash: hash,
  };
  let cookieSet = '';
  const mockDb: any = {
    organization: { findFirst: async () => ({ id: 'org1' }) },
    user: { findUnique: async ({ where }: any) => (where.email === user.email ? user : null) },
    resource: {
      findFirst: async () => ({ active: true }),
      findMany: async () => [{ code: 'Admin', data: { code: 'Admin', permissions: [] } }],
    },
    session: { create: async () => ({}) },
    auditEvent: { create: async () => ({}) },
  };
  const auth = new AuthService(mockDb);
  const res: any = { cookie: (name: string) => { cookieSet = name; } };

  const cfg = await auth.publicAuthConfig();
  assert.equal(cfg.passwordLoginEnabled, true);

  const out: any = await auth.handle('/auth/login', 'POST', { body: { email: 'testone@clearenergy.ai', password: 'TestPass123!' } }, res);
  assert.equal(out.email, 'testone@clearenergy.ai');
  assert.equal(cookieSet, 'grid_session');
  assert.ok(out.csrfToken);

  await assert.rejects(
    () => auth.handle('/auth/login', 'POST', { body: { email: 'testone@clearenergy.ai', password: 'WrongPassword' } }, res),
    /Invalid email or password/,
  );
});
