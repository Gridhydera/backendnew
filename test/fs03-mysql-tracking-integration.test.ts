import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { PrismaService } from '../src/database/prisma.service';
import { TrackingService, TrackingActor } from '../src/modules/live-tracking/tracking.service';
import { TrackingGateway } from '../src/modules/live-tracking/tracking.gateway';
import { exportFile, uploadDirectory } from '../src/modules/workflows/files';
import { Graph } from '../src/common/graph';

test('FS03 Real MySQL: Tracking lifecycle, concurrency deduplication, status states, hierarchy isolation, Socket.IO & exports', async (t) => {
  const prisma = new PrismaService();
  await prisma.$connect();

  const orgId = `org_fs03_${randomUUID().slice(0, 8)}`;
  const adminEmpId = `emp_admin_${randomUUID().slice(0, 8)}`;
  const mgrEmpId = `emp_mgr_${randomUUID().slice(0, 8)}`;
  const rep1EmpId = `emp_rep1_${randomUUID().slice(0, 8)}`;
  const rep2EmpId = `emp_rep2_${randomUUID().slice(0, 8)}`;
  const customMgrEmpId = `emp_cmgr_${randomUUID().slice(0, 8)}`;
  const officeId = `off_fs03_${randomUUID().slice(0, 8)}`;
  const generatedStorageNames: string[] = [];

  t.after(async () => {
    for (const storageName of generatedStorageNames) {
      await fs.unlink(path.join(uploadDirectory(), storageName)).catch(() => {});
    }
    await prisma.organization.delete({ where: { id: orgId } }).catch(() => {});
    await prisma.$disconnect();
  });

  // 1. Seed isolated synthetic organization in local MySQL (cascades cleanly on delete)
  await prisma.organization.create({
    data: { id: orgId, name: 'FS03 Integration Test Org', timezone: 'Asia/Kolkata' },
  });

  await prisma.resource.createMany({
    data: [
      {
        id: `role_mgr_${orgId}`,
        organizationId: orgId,
        kind: 'roles',
        code: 'Manager',
        createdBy: 'u_admin',
        updatedBy: 'u_admin',
        data: { code: 'Manager', name: 'Manager', permissions: [{ moduleCode: 'field', scope: 'team', actions: ['read', 'write'] }] },
      },
      {
        id: `role_cmgr_${orgId}`,
        organizationId: orgId,
        kind: 'roles',
        code: 'FieldLeadCustom',
        createdBy: 'u_admin',
        updatedBy: 'u_admin',
        data: { code: 'FieldLeadCustom', name: 'Field Lead Custom', permissions: [{ moduleCode: 'field', scope: 'team', actions: ['read', 'write'] }] },
      },
      {
        id: `role_mem_${orgId}`,
        organizationId: orgId,
        kind: 'roles',
        code: 'Member',
        createdBy: 'u_admin',
        updatedBy: 'u_admin',
        data: { code: 'Member', name: 'Member', permissions: [{ moduleCode: 'field', scope: 'own', actions: ['read', 'write'] }] },
      },
      {
        id: officeId,
        organizationId: orgId,
        kind: 'offices',
        createdBy: 'u_admin',
        updatedBy: 'u_admin',
        data: { name: 'Hyderabad Test Office', city: 'Hyderabad', timezone: 'Asia/Kolkata', active: true },
      },
      {
        id: adminEmpId,
        organizationId: orgId,
        kind: 'employees',
        createdBy: 'u_admin',
        updatedBy: 'u_admin',
        data: { fullName: 'FS03 Admin', workEmail: 'admin@fs03.test.local', roleCode: 'Admin', officeId, active: true },
      },
      {
        id: mgrEmpId,
        organizationId: orgId,
        kind: 'employees',
        createdBy: 'u_admin',
        updatedBy: 'u_admin',
        data: { fullName: 'FS03 Manager', workEmail: 'mgr@fs03.test.local', roleCode: 'Manager', officeId, active: true },
      },
      {
        id: rep1EmpId,
        organizationId: orgId,
        kind: 'employees',
        createdBy: 'u_admin',
        updatedBy: 'u_admin',
        data: { fullName: 'FS03 Rep One', workEmail: 'rep1@fs03.test.local', roleCode: 'Member', officeId, reportingManagerId: mgrEmpId, active: true },
      },
      {
        id: rep2EmpId,
        organizationId: orgId,
        kind: 'employees',
        createdBy: 'u_admin',
        updatedBy: 'u_admin',
        data: { fullName: 'FS03 Rep Two', workEmail: 'rep2@fs03.test.local', roleCode: 'Member', officeId, reportingManagerId: customMgrEmpId, active: true },
      },
      {
        id: customMgrEmpId,
        organizationId: orgId,
        kind: 'employees',
        createdBy: 'u_admin',
        updatedBy: 'u_admin',
        data: { fullName: 'FS03 Custom Mgr', workEmail: 'cmgr@fs03.test.local', roleCode: 'FieldLeadCustom', officeId, active: true },
      },
    ],
  });

  const tracking = new TrackingService(prisma);
  const rep1Actor: TrackingActor = { id: 'u_rep1', organizationId: orgId, employeeId: rep1EmpId, roleCode: 'Member' };
  const rep2Actor: TrackingActor = { id: 'u_rep2', organizationId: orgId, employeeId: rep2EmpId, roleCode: 'Member' };
  const mgrActor: TrackingActor = { id: 'u_mgr', organizationId: orgId, employeeId: mgrEmpId, roleCode: 'Manager' };
  const customMgrActor: TrackingActor = { id: 'u_cmgr', organizationId: orgId, employeeId: customMgrEmpId, roleCode: 'FieldLeadCustom' };
  const adminActor: TrackingActor = { id: 'u_admin', organizationId: orgId, employeeId: adminEmpId, roleCode: 'Admin' };

  // 2. Session start, recovery (idempotent start), and status
  const session1 = await tracking.start(rep1Actor, { deviceId: 'chrome-fs03' });
  const recovered = await tracking.start(rep1Actor, { deviceId: 'chrome-fs03-reload' });
  assert.equal(recovered.id, session1.id, 'Starting again while active must recover the same MySQL session');
  const statusRes = await tracking.status(rep1Actor);
  assert.equal(statusRes.session?.id, session1.id);

  // 3. Invalid coordinates / timestamps / accuracy rejected
  await assert.rejects(() => tracking.submit(rep1Actor, { sessionId: session1.id, point: { capturedAt: new Date().toISOString(), latitude: 95, longitude: 78 } }), /Invalid latitude/);
  await assert.rejects(() => tracking.submit(rep1Actor, { sessionId: session1.id, point: { capturedAt: new Date().toISOString(), latitude: 17, longitude: 185 } }), /Invalid longitude/);
  await assert.rejects(() => tracking.submit(rep1Actor, { sessionId: session1.id, point: { capturedAt: new Date(Date.now() + 600000).toISOString(), latitude: 17, longitude: 78 } }), /Invalid capturedAt/);
  await assert.rejects(() => tracking.submit(rep1Actor, { sessionId: session1.id, point: { capturedAt: new Date().toISOString(), latitude: 17, longitude: 78, accuracyMetres: -5 } }), /Invalid accuracyMetres/);

  // Unauthorized submission to another employee's active session rejected
  await assert.rejects(() => tracking.submit(rep2Actor, { sessionId: session1.id, point: { capturedAt: new Date().toISOString(), latitude: 17.4, longitude: 78.4 } }), /Active tracking session required/);

  // 4. Concurrent bulk GPS submission & deduplication in MySQL
  const t0 = new Date(Date.now() - 20_000).toISOString();
  const t1 = new Date(Date.now() - 10_000).toISOString();
  const t2 = new Date(Date.now() - 5_000).toISOString();
  const [c1, c2] = await Promise.all([
    tracking.submit(rep1Actor, {
      sessionId: session1.id,
      points: [
        { capturedAt: t0, latitude: 17.385, longitude: 78.4867, accuracyMetres: 12, speedMetresPerSecond: 4.5 },
        { capturedAt: t1, latitude: 17.386, longitude: 78.4877, accuracyMetres: 10, speedMetresPerSecond: 5.2 },
      ],
    }),
    tracking.submit(rep1Actor, {
      sessionId: session1.id,
      points: [
        { capturedAt: t1, latitude: 17.386, longitude: 78.4877, accuracyMetres: 10, speedMetresPerSecond: 5.2 },
        { capturedAt: t2, latitude: 17.387, longitude: 78.4887, accuracyMetres: 8, speedMetresPerSecond: 0.1 },
      ],
    }),
  ]);
  assert.equal(c1.accepted + c2.accepted, 3, 'Concurrent overlapping batches must persist exactly 3 unique GPS points in MySQL');
  const dbCount = await prisma.trackingLocation.count({ where: { sessionId: session1.id } });
  assert.equal(dbCount, 3);

  // 5. Status states: stationary (speed 0.1 < 0.5), live (speed >= 0.5), stale (> stale threshold), offline (stopped)
  let liveRows = await tracking.live(adminActor);
  const rep1LiveStationary = liveRows.find((r) => r.employeeId === rep1EmpId);
  assert.equal(rep1LiveStationary?.status, 'stationary');

  await tracking.submit(rep1Actor, {
    sessionId: session1.id,
    point: { capturedAt: new Date().toISOString(), latitude: 17.388, longitude: 78.489, speedMetresPerSecond: 3.2 },
  });
  liveRows = await tracking.live(adminActor);
  assert.equal(liveRows.find((r) => r.employeeId === rep1EmpId)?.status, 'live');

  // Stale session check on rep2 with 10-minute old point
  const session2 = await tracking.start(rep2Actor, { deviceId: 'ios-fs03' });
  const staleAt = new Date(Date.now() - 10 * 60_000).toISOString();
  await tracking.submit(rep2Actor, {
    sessionId: session2.id,
    point: { capturedAt: staleAt, latitude: 17.45, longitude: 78.38, speedMetresPerSecond: 2.0 },
  });
  liveRows = await tracking.live(adminActor);
  assert.equal(liveRows.find((r) => r.employeeId === rep2EmpId)?.status, 'stale');

  // History retrieval from MySQL
  const todayStr = new Date().toISOString().slice(0, 10);
  const historyRes = await tracking.history(mgrActor, rep1EmpId, todayStr);
  assert.equal(historyRes.points.length, 4);
  assert.ok(new Date(historyRes.points[0].capturedAt).getTime() <= new Date(historyRes.points[3].capturedAt).getTime());

  // Stop session -> offline
  await tracking.stop(rep1Actor);
  liveRows = await tracking.live(adminActor);
  assert.equal(liveRows.find((r) => r.employeeId === rep1EmpId)?.status, 'offline');

  // 6. Hierarchy isolation & dynamic reporting change
  assert.deepEqual(await tracking.allowedIds(rep1Actor), [rep1EmpId]);
  await assert.rejects(() => tracking.assertEmployee(rep1Actor, rep2EmpId), /Employee tracking access denied/);

  const mgrAllowedBefore = await tracking.allowedIds(mgrActor);
  assert.ok(mgrAllowedBefore.includes(mgrEmpId) && mgrAllowedBefore.includes(rep1EmpId));
  assert.ok(!mgrAllowedBefore.includes(rep2EmpId));

  const customMgrAllowed = await tracking.allowedIds(customMgrActor);
  assert.ok(customMgrAllowed.includes(rep2EmpId));
  assert.ok(!customMgrAllowed.includes(rep1EmpId));

  // Reassign rep2 to report to mgrEmpId -> manager immediately sees rep2
  await prisma.resource.update({
    where: { id: rep2EmpId },
    data: { data: { fullName: 'FS03 Rep Two', workEmail: 'rep2@fs03.test.local', roleCode: 'Member', officeId, reportingManagerId: mgrEmpId, active: true } },
  });
  const mgrAllowedAfter = await tracking.allowedIds(mgrActor);
  assert.ok(mgrAllowedAfter.includes(rep2EmpId));

  // 7. Socket.IO Gateway authorization, room subscription & error handling
  const joinedRooms: string[] = [];
  const emitted: Array<{ event: string; payload: any }> = [];
  let disconnected = false;
  const mockAuth = {
    authenticate: async (req: any) => {
      if (req.headers.authorization === 'Bearer valid-mgr') {
        req.actor = mgrActor;
        return;
      }
      throw new Error('Unauthorized');
    },
  } as any;
  const gateway = new TrackingGateway(mockAuth, tracking);
  const roomEmits: Array<{ room: string; event: string; payload: any }> = [];
  (gateway as any).server = {
    to: (room: string) => ({
      emit: (event: string, payload: any) => roomEmits.push({ room, event, payload }),
    }),
  };

  // Unauthenticated connection rejected
  await gateway.handleConnection({
    handshake: { headers: {}, auth: {} },
    data: {},
    join: (r: string) => joinedRooms.push(r),
    emit: (event: string, payload: any) => emitted.push({ event, payload }),
    disconnect: () => { disconnected = true; },
  } as any);
  assert.equal(disconnected, true);
  assert.equal(emitted[0]?.event, 'tracking:error');

  // Authenticated manager joins permitted rooms only
  joinedRooms.length = 0;
  emitted.length = 0;
  await gateway.handleConnection({
    handshake: { headers: {}, auth: { token: 'valid-mgr' } },
    data: {},
    join: (r: string) => joinedRooms.push(r),
    emit: (event: string, payload: any) => emitted.push({ event, payload }),
    disconnect: () => {},
  } as any);
  assert.ok(joinedRooms.includes(`${orgId}:${mgrEmpId}`));
  assert.ok(joinedRooms.includes(`${orgId}:${rep1EmpId}`));
  assert.ok(joinedRooms.includes(`${orgId}:${rep2EmpId}`));
  assert.ok(!joinedRooms.includes(`${orgId}:${customMgrEmpId}`));
  assert.equal(emitted[0]?.event, 'tracking:connected');

  gateway.publish(orgId, rep1EmpId, { employeeId: rep1EmpId, latitude: 17.39, longitude: 78.49 });
  assert.equal(roomEmits[0]?.room, `${orgId}:${rep1EmpId}`);
  assert.equal(roomEmits[0]?.event, 'tracking:location');

  // 8. Real CSV, XLSX, and PDF export content verification
  const g = new Graph([], { id: 'u_admin', organizationId: orgId, employeeId: adminEmpId, fullName: 'FS03 Admin', roleCode: 'Admin' }, 'Asia/Kolkata');
  const sampleRows = [
    { Date: todayStr, Member: 'FS03 Rep One', CheckIn: '09:30', MinutesOnSite: 45, Inside200m: 'Yes' },
  ];

  const csvJob = await exportFile(g, 'fs03-report', sampleRows, 'csv');
  const csvFile = g.get('files', csvJob.resultFileId);
  generatedStorageNames.push(csvFile.storageName);
  const csvBytes = await fs.readFile(path.join(uploadDirectory(), csvFile.storageName));
  assert.equal(csvFile.mimeType, 'text/csv');
  assert.ok(csvBytes.toString('utf8').includes('FS03 Rep One'));

  const xlsxJob = await exportFile(g, 'fs03-report', sampleRows, 'xlsx');
  const xlsxFile = g.get('files', xlsxJob.resultFileId);
  generatedStorageNames.push(xlsxFile.storageName);
  const xlsxBytes = await fs.readFile(path.join(uploadDirectory(), xlsxFile.storageName));
  assert.equal(xlsxBytes.subarray(0, 2).toString('utf8'), 'PK');
  const parsedWb = new ExcelJS.Workbook();
  await parsedWb.xlsx.load(xlsxBytes as any);
  assert.equal(parsedWb.worksheets[0].getRow(2).getCell(2).value, 'FS03 Rep One');

  const pdfJob = await exportFile(g, 'fs03-report', sampleRows, 'pdf');
  const pdfFile = g.get('files', pdfJob.resultFileId);
  generatedStorageNames.push(pdfFile.storageName);
  const pdfBytes = await fs.readFile(path.join(uploadDirectory(), pdfFile.storageName));
  assert.equal(pdfBytes.subarray(0, 5).toString('utf8'), '%PDF-');
});
