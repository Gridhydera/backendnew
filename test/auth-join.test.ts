import test from 'node:test';
import assert from 'node:assert/strict';
import { UnauthorizedException } from '@nestjs/common';
import { AuthService, hashToken } from '../src/modules/auth/auth.service';

function makePrismaDouble(rowsFactory: (tokenHash: string) => any[]) {
  class PrismaService {
    calls: Array<{ strings: TemplateStringsArray; values: any[] }> = [];
    session = {
      findUnique: async () => {
        throw new Error('session.findUnique should not be called on consolidated /auth/me path');
      },
    };
    resource = {
      findMany: async () => {
        throw new Error('resource.findMany should not be called when prefetchedRoles are present');
      },
    };
    async $queryRaw(strings: TemplateStringsArray, ...values: any[]) {
      this.calls.push({ strings, values });
      return rowsFactory(String(values[0]));
    }
  }
  return new PrismaService();
}

test('AuthService consolidated SQL JOIN uses parameterized tokenHash, preserves org isolation, and skips extra role query', async () => {
  const token = 'raw-session-token';
  const csrf = 'raw-csrf-token';
  const db = makePrismaDouble((tokenHash) => {
    assert.equal(tokenHash, hashToken(token));
    return [
      {
        expiresAt: new Date(Date.now() + 60_000),
        csrfHash: hashToken(csrf),
        id: 'user-1',
        email: 'user@example.test',
        fullName: 'Test User',
        roleCode: 'Manager',
        employeeId: 'emp-1',
        organizationId: 'org-1',
        active: 1,
        roleRowCode: 'Manager',
        roleData: JSON.stringify({ permissions: [{ moduleCode: 'leads', actions: ['read'], scope: 'team' }] }),
      },
      {
        expiresAt: new Date(Date.now() + 60_000),
        csrfHash: hashToken(csrf),
        id: 'user-1',
        email: 'user@example.test',
        fullName: 'Test User',
        roleCode: 'Manager',
        employeeId: 'emp-1',
        organizationId: 'org-1',
        active: 1,
        roleRowCode: 'Manager',
        roleData: { permissions: [{ moduleCode: 'leads', actions: ['read', 'write'], scope: 'all' }] },
      },
    ];
  });

  const auth = new AuthService(db as any);
  const req: any = { method: 'GET', cookies: { grid_session: token }, headers: {} };
  await auth.authenticate(req, true);

  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].values.length, 1);
  assert.match(db.calls[0].strings.join('?'), /r\.organizationId = u\.organizationId/);

  const me: any = await auth.handle('/auth/me', 'GET', req, {});
  assert.equal(me.id, 'user-1');
  assert.equal((me as any).organizationId, undefined);
  assert.deepEqual(me.modulePermissions, [{ moduleCode: 'leads', actions: ['read'], scope: 'team' }]);
});

test('AuthService consolidated SQL JOIN handles missing role records cleanly', async () => {
  const db = makePrismaDouble(() => [
    {
      expiresAt: new Date(Date.now() + 60_000),
      csrfHash: hashToken('csrf'),
      id: 'user-2',
      email: 'norole@example.test',
      fullName: 'No Role',
      roleCode: 'Custom',
      employeeId: null,
      organizationId: 'org-2',
      active: true,
      roleRowCode: null,
      roleData: null,
    },
  ]);

  const auth = new AuthService(db as any);
  const req: any = { method: 'GET', cookies: { grid_session: 'tok' }, headers: {} };
  await auth.authenticate(req, true);
  const me: any = await auth.handle('/auth/me', 'GET', req, {});
  assert.deepEqual(me.modulePermissions, []);
});

test('AuthService consolidated SQL JOIN rejects expired, revoked, inactive, and CSRF-mismatched sessions', async () => {
  const authExpired = new AuthService(
    makePrismaDouble(() => [
      { expiresAt: new Date(Date.now() - 1000), csrfHash: hashToken('c'), id: 'u', email: 'e', fullName: 'n', roleCode: 'Member', employeeId: null, organizationId: 'o', active: 1 },
    ]) as any,
  );
  await assert.rejects(
    () => authExpired.authenticate({ method: 'GET', cookies: { grid_session: 't' }, headers: {} }, true),
    UnauthorizedException,
  );

  const authRevoked = new AuthService(makePrismaDouble(() => []) as any);
  await assert.rejects(
    () => authRevoked.authenticate({ method: 'GET', cookies: { grid_session: 't' }, headers: {} }, true),
    UnauthorizedException,
  );

  const authInactive = new AuthService(
    makePrismaDouble(() => [
      { expiresAt: new Date(Date.now() + 60_000), csrfHash: hashToken('c'), id: 'u', email: 'e', fullName: 'n', roleCode: 'Member', employeeId: null, organizationId: 'o', active: 0 },
    ]) as any,
  );
  await assert.rejects(
    () => authInactive.authenticate({ method: 'GET', cookies: { grid_session: 't' }, headers: {} }, true),
    UnauthorizedException,
  );

  const authCsrf = new AuthService(
    makePrismaDouble(() => [
      { expiresAt: new Date(Date.now() + 60_000), csrfHash: hashToken('good'), id: 'u', email: 'e', fullName: 'n', roleCode: 'Member', employeeId: null, organizationId: 'o', active: 1 },
    ]) as any,
  );
  await assert.rejects(
    () => authCsrf.authenticate({ method: 'POST', cookies: { grid_session: 't' }, headers: { 'x-csrf-token': 'bad' } }, true),
    UnauthorizedException,
  );
});

test('AuthService falls back to Prisma session.findUnique when not running against PrismaService', async () => {
  let findUniqueCalled = false;
  const fallbackDb: any = {
    session: {
      findUnique: async () => {
        findUniqueCalled = true;
        return {
          expiresAt: new Date(Date.now() + 60_000),
          csrfHash: hashToken('c'),
          user: { id: 'u1', email: 'a@b.c', organizationId: 'org', employeeId: null, roleCode: 'Admin', fullName: 'Admin', active: true },
        };
      },
    },
    $queryRaw: async () => {
      throw new Error('$queryRaw should not be called for non-PrismaService test doubles');
    },
  };
  const auth = new AuthService(fallbackDb);
  const req: any = { method: 'GET', cookies: { grid_session: 't' }, headers: {} };
  await auth.authenticate(req, true);
  assert.equal(findUniqueCalled, true);
  assert.equal(req.actor.id, 'u1');
});
