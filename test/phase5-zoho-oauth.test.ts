import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { AuthService, hashToken, isAllowedEmailDomain } from '../src/modules/auth/auth.service';
import { ZohoOidcService, generatePkcePair } from '../src/modules/auth/zoho-oidc.service';

function makeSignedIdToken(privateKey: any, kid: string, payload: Record<string, any>) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${body}`);
  signer.end();
  const sig = signer.sign(privateKey).toString('base64url');
  return `${header}.${body}.${sig}`;
}

function makeMockDb() {
  const org = { id: 'org-1', name: 'Clear Energy' };
  const users: any[] = [
    { id: 'u-admin', organizationId: 'org-1', email: 'admin@clearenergy.ai', fullName: 'Admin', roleCode: 'Admin', employeeId: 'e-admin', active: true, passwordHash: 'x:y', failedAttempts: 0, lockedUntil: null },
    { id: 'u-emp', organizationId: 'org-1', email: 'emp@clearenergy.ai', fullName: 'Emp', roleCode: 'Member', employeeId: 'e-emp', active: true, passwordHash: 'x:y', failedAttempts: 0, lockedUntil: null },
    { id: 'u-off', organizationId: 'org-1', email: 'off@clearenergy.ai', fullName: 'Disabled', roleCode: 'Member', employeeId: 'e-off', active: false, passwordHash: 'x:y', failedAttempts: 0, lockedUntil: null },
    { id: 'u-inact', organizationId: 'org-1', email: 'inactive@clearenergy.ai', fullName: 'InactiveEmp', roleCode: 'Member', employeeId: 'e-inact', active: true, passwordHash: 'x:y', failedAttempts: 0, lockedUntil: null },
  ];
  const employees: any[] = [
    { id: 'e-admin', organizationId: 'org-1', kind: 'employees', active: true, deletedAt: null },
    { id: 'e-emp', organizationId: 'org-1', kind: 'employees', active: true, deletedAt: null },
    { id: 'e-off', organizationId: 'org-1', kind: 'employees', active: true, deletedAt: null },
    { id: 'e-inact', organizationId: 'org-1', kind: 'employees', active: false, deletedAt: null },
  ];
  const sessions: any[] = [];
  const resources: any[] = [...employees];
  const audits: any[] = [];

  const db: any = {
    organization: { findFirst: async () => org },
    user: {
      findFirst: async ({ where }: any) => users.find((u) => u.email.toLowerCase() === String(where.email.equals).toLowerCase()) || null,
      findUnique: async ({ where }: any) => users.find((u) => (where.email ? u.email === where.email : u.id === where.id)) || null,
      update: async ({ where, data }: any) => {
        const u = users.find((x) => x.id === where.id);
        if (u) Object.assign(u, data);
        return u;
      },
    },
    session: {
      create: async ({ data }: any) => {
        const row = { id: `s-${sessions.length + 1}`, createdAt: new Date(), ...data };
        sessions.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => {
        const s = sessions.find((x) => x.tokenHash === where.tokenHash);
        if (!s) return null;
        return { ...s, user: users.find((u) => u.id === s.userId) };
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const s of sessions) {
          if (where.tokenHash && s.tokenHash !== where.tokenHash) continue;
          Object.assign(s, data);
          count++;
        }
        return { count };
      },
      deleteMany: async ({ where }: any) => {
        let count = 0;
        for (let i = sessions.length - 1; i >= 0; i--) {
          const s = sessions[i];
          if ((where.tokenHash && s.tokenHash !== where.tokenHash) || (where.userId && s.userId !== where.userId)) continue;
          sessions.splice(i, 1);
          count++;
        }
        return { count };
      },
    },
    resource: {
      findFirst: async ({ where }: any) => resources.find((r) =>
        (!where.id || r.id === where.id) &&
        (!where.organizationId || r.organizationId === where.organizationId) &&
        (!where.kind || r.kind === where.kind) &&
        (!where.code || r.code === where.code) &&
        r.deletedAt === null
      ) || null,
      findMany: async ({ where }: any) => resources.filter((r) => (!where.kind || r.kind === where.kind) && r.deletedAt === null),
      create: async ({ data }: any) => {
        const row = { id: `r-${resources.length + 1}`, version: 1, deletedAt: null, ...data };
        resources.push(row);
        return row;
      },
      update: async ({ where, data }: any) => {
        const r = resources.find((x) => x.id === where.id);
        if (r) Object.assign(r, { ...data, version: (r.version || 1) + 1 });
        return r;
      },
      delete: async ({ where }: any) => {
        const idx = resources.findIndex((x) => x.id === where.id);
        if (idx >= 0) resources.splice(idx, 1);
      },
    },
    auditEvent: {
      create: async ({ data }: any) => {
        audits.push({ id: `a-${audits.length + 1}`, createdAt: new Date(), ...data });
      },
    },
  };
  return { db, sessions, audits, users };
}

test('Phase 5: Zoho OIDC PKCE flow, exact domain check, account checks, and audit logging', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
  const issuer = 'https://accounts.zoho.in';
  const clientId = 'zoho-client-1';
  let nextEmail = 'emp@clearenergy.ai';
  let nextVerified = true;
  let nextNonce = '';
  let failToken = false;

  const mockFetch: typeof fetch = (async (url: string | URL) => {
    const u = String(url);
    if (u.endsWith('/.well-known/openid-configuration')) {
      return new Response(JSON.stringify({
        issuer,
        authorization_endpoint: `${issuer}/oauth/v2/auth`,
        token_endpoint: `${issuer}/oauth/v2/token`,
        jwks_uri: `${issuer}/oauth/v2/keys`,
      }), { status: 200 });
    }
    if (u.endsWith('/oauth/v2/keys')) {
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    }
    if (u.endsWith('/oauth/v2/token')) {
      if (failToken) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
      const idToken = makeSignedIdToken(privateKey, 'k1', {
        iss: issuer,
        aud: clientId,
        nonce: nextNonce,
        email: nextEmail,
        email_verified: nextVerified,
        exp: Math.floor(Date.now() / 1000) + 300,
      });
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'tok' }), { status: 200 });
    }
    throw new Error(`Unexpected URL ${u}`);
  }) as any;

  process.env.ZOHO_CLIENT_ID = clientId;
  process.env.ZOHO_CLIENT_SECRET = 'zoho-secret';
  process.env.ZOHO_REDIRECT_URI = 'http://localhost:4001/api/v1/auth/zoho/callback';
  process.env.AUTH_STATE_SECRET = 'test-state-secret-32-chars-minimum-length';
  process.env.GRID_AUTH_MODE = 'hybrid';

  const { db, sessions, audits } = makeMockDb();
  const auth = new AuthService(db);
  const oidc = new ZohoOidcService(mockFetch);

  // Exact domain validation rejects lookalike domains
  assert.equal(isAllowedEmailDomain('user@clearenergy.ai', ['clearenergy.ai']), true);
  assert.equal(isAllowedEmailDomain('user@clearenergy.ai.example.com', ['clearenergy.ai']), false);
  assert.equal(isAllowedEmailDomain('user@gmail.com', ['clearenergy.ai']), false);

  // 1. Start OAuth flow
  const start = await auth.startZohoAuth('web', '/leads', oidc);
  const parsedUrl = new URL(start.url);
  assert.equal(parsedUrl.searchParams.get('code_challenge_method'), 'S256');
  const state = parsedUrl.searchParams.get('state')!;
  const stateCookie = auth.verifyOAuthCookie(start.cookieValue)!;
  nextNonce = stateCookie.nonce;

  // 2. Successful sign-in
  const okRes = await auth.completeZohoCallback({ code: 'auth-code-1', state }, start.cookieValue, { ip: '127.0.0.1' }, oidc);
  assert.equal(okRes.ok, true);
  assert.equal(sessions.length, 1);
  assert.equal(audits.some((a) => a.actionCode === 'SIGN_IN'), true);

  nextEmail = 'EMP@ClearEnergy.AI';
  const caseMatch = await auth.completeZohoCallback({ code: 'auth-code-1', state }, start.cookieValue, {}, oidc);
  assert.equal(caseMatch.ok, true);
  assert.equal(sessions.length, 2);
  nextEmail = 'emp@clearenergy.ai';

  // 3. Invalid state rejected
  const badState = await auth.completeZohoCallback({ code: 'auth-code-1', state: 'wrong-state' }, start.cookieValue, {}, oidc);
  assert.equal(badState.ok, false);
  assert.equal((badState as any).reason, 'expired');
  assert.equal(audits.some((a) => a.actionCode === 'OAUTH_CALLBACK_INVALID'), true);

  // 4. Unverified email rejected
  nextVerified = false;
  const unverified = await auth.completeZohoCallback({ code: 'c', state }, start.cookieValue, {}, oidc);
  assert.equal(unverified.ok, false);
  assert.equal((unverified as any).reason, 'unverified');
  nextVerified = true;

  // 5. Unauthorized / lookalike domain rejected
  nextEmail = 'hacker@clearenergy.ai.example.com';
  const wrongDom = await auth.completeZohoCallback({ code: 'c', state }, start.cookieValue, {}, oidc);
  assert.equal(wrongDom.ok, false);
  assert.equal((wrongDom as any).reason, 'wrong_domain');

  // 6. Unknown employee rejected (no auto-provisioning)
  nextEmail = 'stranger@clearenergy.ai';
  const notAdded = await auth.completeZohoCallback({ code: 'c', state }, start.cookieValue, {}, oidc);
  assert.equal(notAdded.ok, false);
  assert.equal((notAdded as any).reason, 'not_added');

  // 7. Disabled user and inactive employee rejected
  nextEmail = 'off@clearenergy.ai';
  const turnedOff = await auth.completeZohoCallback({ code: 'c', state }, start.cookieValue, {}, oidc);
  assert.equal(turnedOff.ok, false);
  assert.equal((turnedOff as any).reason, 'turned_off');

  nextEmail = 'inactive@clearenergy.ai';
  const inactEmp = await auth.completeZohoCallback({ code: 'c', state }, start.cookieValue, {}, oidc);
  assert.equal(inactEmp.ok, false);
  assert.equal((inactEmp as any).reason, 'turned_off');

  // 8. Invalid/expired code at token endpoint rejected
  failToken = true;
  const failedTok = await auth.completeZohoCallback({ code: 'expired', state }, start.cookieValue, {}, oidc);
  assert.equal(failedTok.ok, false);
  assert.equal((failedTok as any).reason, 'failed');

  // 9. Background polling does not extend web inactivity timeout, and expired session triggers SESSION_EXPIRED
  const activeToken = (okRes as any).token;
  const sessionRow = sessions[0];
  const shortExpiry = new Date(Date.now() + 30_000);
  sessionRow.expiresAt = shortExpiry;
  await auth.authenticate({ cookies: { grid_session: activeToken }, method: 'GET', headers: { 'x-grid-background': '1' } }, false);
  assert.equal(sessionRow.expiresAt.getTime(), shortExpiry.getTime());

  sessionRow.expiresAt = new Date(Date.now() - 1000);
  await assert.rejects(() => auth.authenticate({ cookies: { grid_session: activeToken }, method: 'GET', headers: {} }, false));
  assert.equal(audits.some((a) => a.actionCode === 'SESSION_EXPIRED'), true);

  // 10. Legacy password login disabled in zoho_only mode
  process.env.GRID_AUTH_MODE = 'zoho_only';
  await assert.rejects(() => auth.handle('/auth/login', 'POST', { body: { email: 'admin@clearenergy.ai', password: 'x' } }, {}), /zoho/i);
  await assert.rejects(() => auth.handle('/auth/password/forgot', 'POST', { body: { email: 'admin@clearenergy.ai' } }, {}), /zoho/i);

  // 11. Admin settings reject empty domains (anti-lockout)
  await assert.rejects(() => auth.saveSignInSettings('org-1', 'u-admin', [], 60), /at least one/i);
  const savedSettings = await auth.saveSignInSettings('org-1', 'u-admin', ['@ClearEnergy.ai', 'partner.clearenergy.ai'], 120);
  assert.deepEqual(savedSettings, { allowedDomains: ['clearenergy.ai', 'partner.clearenergy.ai'], webIdleMinutes: 120 });

  delete process.env.ZOHO_CLIENT_ID;
  delete process.env.ZOHO_CLIENT_SECRET;
  delete process.env.ZOHO_REDIRECT_URI;
  delete process.env.AUTH_STATE_SECRET;
  delete process.env.GRID_AUTH_MODE;
  assert.ok(generatePkcePair().codeChallenge);
  assert.ok(hashToken('x'));
});
