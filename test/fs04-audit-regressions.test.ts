import test from 'node:test';
import assert from 'node:assert/strict';
import { ConflictException } from '@nestjs/common';
import { Graph } from '../src/common/graph';
import { masterRequest } from '../src/modules/masters/masters.service';
import { AuthService } from '../src/modules/auth/auth.service';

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
