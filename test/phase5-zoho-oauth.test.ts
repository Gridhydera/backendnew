import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { AuthService, hashToken, isAllowedEmailDomain, passwordHash } from '../src/modules/auth/auth.service';
import { ZohoOidcService, generatePkcePair, getZohoConfigDiagnostics, readZohoConfig, isZohoConfigured } from '../src/modules/auth/zoho-oidc.service';

function makeSignedIdToken(privateKey: any, kid: string, payload: Record<string, any>) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ sub: 'zoho-subject', iat: Math.floor(Date.now()/1000), ...payload })).toString('base64url');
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
  resources.push({id:'r-member',organizationId:'org-1',kind:'roles',code:'Member',data:{name:'Member',permissions:[]},deletedAt:null});
  const audits: any[] = [];
  const rawQueries: any[] = [];

  const db: any = {
    $queryRaw: async (strings: TemplateStringsArray, ...parameters: any[]) => {
      const sql = strings.join('?');
      rawQueries.push({ sql, parameters });
      const email = String(parameters[0] || '').toLowerCase();
      return users.filter((user) => user.email.toLowerCase() === email).slice(0, 1);
    },
    organization: { findFirst: async () => org },
    $transaction: async (work: any) => work(db),
    user: {
      findFirst: async ({ where }: any) => users.find((u) => u.email.toLowerCase() === String(where.email.equals).toLowerCase()) || null,
      findUnique: async ({ where }: any) => users.find((u) => (where.email ? u.email === where.email : u.id === where.id)) || null,
      create: async ({data}: any) => { const row={id:`u-${users.length+1}`, ...data}; users.push(row); return row; },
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
  return { db, sessions, audits, users, resources, rawQueries };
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
  let member = true;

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
    if (u.endsWith('/directory/api/v2/orgs')) return new Response(JSON.stringify({status_code:200,orgs:member?[{org_id:'zoho-org-1',is_active:true}]:[]}),{status:200});
    throw new Error(`Unexpected URL ${u}`);
  }) as any;

  process.env.ZOHO_CLIENT_ID = clientId;
  process.env.ZOHO_CLIENT_SECRET = 'zoho-secret';
  process.env.ZOHO_REDIRECT_URI = 'http://localhost:4001/api/v1/auth/zoho/callback';
  process.env.AUTH_STATE_SECRET = 'test-state-secret-32-chars-minimum-length';
  process.env.GRID_AUTH_MODE = 'hybrid';
  process.env.ZOHO_ORGANIZATION_ID = 'zoho-org-1';

  const { db, sessions, audits, users, resources, rawQueries } = makeMockDb();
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
  assert.equal(users.find((row)=>row.id==='u-admin')?.roleCode,'Admin');

  nextEmail = 'EMP@ClearEnergy.AI';
  const caseMatch = await auth.completeZohoCallback({ code: 'auth-code-1', state }, start.cookieValue, {}, oidc);
  assert.equal(caseMatch.ok, true);
  assert.equal(sessions.length, 2);
  assert.match(rawQueries[1].sql, /LOWER\(email\)=LOWER\(\?\) LIMIT 1/);
  assert.deepEqual(rawQueries[1].parameters, ['emp@clearenergy.ai']);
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

  // 6. First login creates a linked Member and subsequent login reuses it.
  nextEmail = 'stranger@clearenergy.ai';
  const firstLogin = await auth.completeZohoCallback({ code: 'c', state }, start.cookieValue, {}, oidc);
  assert.equal(firstLogin.ok, true);
  const newUser=users.find((row)=>row.email===nextEmail);
  assert.equal(newUser?.roleCode,'Member');
  assert.ok(resources.some((row)=>row.id===newUser.employeeId&&row.kind==='employees'&&(row.data as any).workEmail===nextEmail));
  const employeeCount=resources.filter((row)=>row.kind==='employees').length;
  const secondLogin = await auth.completeZohoCallback({ code: 'c', state }, start.cookieValue, {}, oidc);
  assert.equal(secondLogin.ok, true);
  assert.equal(resources.filter((row)=>row.kind==='employees').length,employeeCount);
  assert.equal(users.filter((row)=>row.email===nextEmail).length,1);
  member=false;
  const outside=await auth.completeZohoCallback({code:'c',state},start.cookieValue,{},oidc);
  assert.equal(outside.ok,false);
  member=true;

  // 7. Disabled user and inactive employee rejected
  nextEmail = 'off@clearenergy.ai';
  const turnedOff = await auth.completeZohoCallback({ code: 'c', state }, start.cookieValue, {}, oidc);
  assert.equal(turnedOff.ok, false);
  assert.equal((turnedOff as any).reason, 'turned_off');
  assert.equal(users.find((row)=>row.id==='u-off')?.active,false);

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

  // 10. Password login and reset are always disabled regardless of GRID_AUTH_MODE
  process.env.GRID_AUTH_MODE = 'hybrid';
  await assert.rejects(() => auth.handle('/auth/login', 'POST', { body: { email: 'admin@clearenergy.ai', password: 'x' } }, {}), /zoho/i);
  await assert.rejects(() => auth.handle('/auth/password/forgot', 'POST', { body: { email: 'admin@clearenergy.ai' } }, {}), /zoho/i);
  await assert.rejects(() => auth.handle('/auth/password/reset', 'POST', { body: { resetToken: 'x', newPassword: 'password123' } }, {}), /zoho/i);

  // 11. Admin settings reject empty and non-clearenergy.ai domains (anti-lockout + domain lock)
  await assert.rejects(() => auth.saveSignInSettings('org-1', 'u-admin', [], 60), /at least one/i);
  await assert.rejects(() => auth.saveSignInSettings('org-1', 'u-admin', ['@ClearEnergy.ai', 'partner.clearenergy.ai'], 120), /clearenergy\.ai/i);
  const savedSettings = await auth.saveSignInSettings('org-1', 'u-admin', ['@ClearEnergy.ai'], 120);
  assert.deepEqual(savedSettings, { allowedDomains: ['clearenergy.ai'], webIdleMinutes: 120 });

  delete process.env.ZOHO_CLIENT_ID;
  delete process.env.ZOHO_CLIENT_SECRET;
  delete process.env.ZOHO_REDIRECT_URI;
  delete process.env.AUTH_STATE_SECRET;
  delete process.env.GRID_AUTH_MODE;
  delete process.env.ZOHO_ORGANIZATION_ID;
  assert.ok(generatePkcePair().codeChallenge);
  assert.ok(hashToken('x'));
});

function withEnv(t: any, values: Record<string, string | undefined>) {
  const before = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) value === undefined ? delete process.env[key] : process.env[key] = value;
  t.after(() => { for (const [key, value] of Object.entries(before)) value === undefined ? delete process.env[key] : process.env[key] = value; });
}

test('OAuth configuration supports canonical aliases without exposing secrets and requires production state signing', (t) => {
  withEnv(t, { NODE_ENV:'production', FRONTEND_URL:'https://gridv2.clearenergy.ai', WEB_URL:'http://legacy.invalid', ZOHO_ACCOUNTS_URL:'https://accounts.zoho.in', ZOHO_ACCOUNTS_BASE_URL:'https://accounts.zoho.com', ZOHO_CLIENT_ID:'test-client', ZOHO_CLIENT_SECRET:'test-secret', ZOHO_REDIRECT_URI:'https://gridv2api.clearenergy.ai/api/v1/auth/zoho/callback', ZOHO_ORGANIZATION_ID:'zoho-org-1', AUTH_STATE_SECRET:undefined });
  assert.equal(readZohoConfig().webUrl, 'https://gridv2.clearenergy.ai');
  assert.equal(readZohoConfig().accountsBaseUrl, 'https://accounts.zoho.in');
  assert.equal(isZohoConfigured(), false);
  process.env.AUTH_STATE_SECRET = 'a-test-only-stable-signing-secret-longer-than-32';
  assert.equal(isZohoConfigured(), true);
});

test('Signed OAuth state rejects expiry, tampering, extra segments and unsigned cancellation', async (t) => {
  withEnv(t, { AUTH_STATE_SECRET:'a-test-only-stable-signing-secret-longer-than-32' });
  const {db,sessions} = makeMockDb(); const auth = new AuthService(db);
  const expired = auth.signOAuthCookie({state:'valid', exp:Date.now()-1});
  assert.equal(auth.verifyOAuthCookie(expired), null);
  const cookie = auth.signOAuthCookie({state:'valid', nonce:'nonce', codeVerifier:'verifier', exp:Date.now()+60000});
  assert.equal(auth.verifyOAuthCookie(cookie+'extra'), null);
  assert.equal(auth.verifyOAuthCookie(cookie+'.extra'), null);
  const cancelled = await auth.completeZohoCallback({error:'access_denied',state:'valid'},cookie,{});
  assert.equal(cancelled.ok,false); assert.equal((cancelled as any).reason,'cancelled');
  const forged = await auth.completeZohoCallback({error:'access_denied',state:'wrong'},cookie,{});
  assert.equal((forged as any).reason,'expired');
  assert.equal(sessions.length,0);
});

test('OIDC validates signed subject, expiry, issuer, audience, nonce, azp and issued-at claims', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {modulusLength:2048});
  const jwk = {...publicKey.export({format:'jwk'}), kid:'security-key',use:'sig',alg:'RS256'};
  const oidc = new ZohoOidcService((async () => new Response(JSON.stringify({keys:[jwk]}))) as typeof fetch);
  const issuer = 'https://accounts.zoho.in', now = Math.floor(Date.now()/1000);
  const valid = {iss:issuer,aud:'client',nonce:'nonce',exp:now+300,sub:'subject',iat:now,email:'emp@clearenergy.ai',email_verified:true};
  const verify = (changes:Record<string,any>) => oidc.verifyIdToken(makeSignedIdToken(privateKey,'security-key',{...valid,...changes}),issuer+'/oauth/v2/keys',issuer,'client','nonce');
  assert.equal((await verify({})).sub,'subject');
  for (const changes of [{exp:now-120},{iss:'https://attacker.invalid'},{aud:'other-client'},{nonce:'other-nonce'},{sub:''},{iat:now+120},{azp:'other-client'},{aud:['client','other-client']},{nbf:now+120}]) await assert.rejects(() => verify(changes));
  const badSignature=makeSignedIdToken(privateKey,'security-key',valid).split('.');
  badSignature[2]=Buffer.from('invalid-signature').toString('base64url');
  await assert.rejects(() => oidc.verifyIdToken(badSignature.join('.'),issuer+'/oauth/v2/keys',issuer,'client','nonce'), /signature/);
});

test('Discovery cannot redirect token exchange or JWKS to another origin', async () => {
  const cfg={...readZohoConfig(),accountsBaseUrl:'https://accounts.zoho.in'};
  const oidc=new ZohoOidcService((async()=>new Response(JSON.stringify({issuer:cfg.accountsBaseUrl,authorization_endpoint:cfg.accountsBaseUrl+'/oauth/v2/auth',token_endpoint:'https://attacker.invalid/token',jwks_uri:cfg.accountsBaseUrl+'/oauth/v2/keys'}))) as typeof fetch);
  await assert.rejects(()=>oidc.discovery(cfg),/Untrusted Zoho endpoint/);
  await assert.rejects(()=>oidc.discovery({...cfg,accountsBaseUrl:'http://127.0.0.1'}),/Invalid Zoho accounts origin/);
});

test('Userinfo email must belong to the verified ID-token subject; token errors stay sanitized', async () => {
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const issuer='https://accounts.zoho.in'; let tokenFailure=false;
  const cfg={...readZohoConfig(),accountsBaseUrl:issuer,clientId:'client',clientSecret:'NEVER_RETURN_SECRET',redirectUri:'http://localhost:4001/api/v1/auth/zoho/callback',organizationId:'zoho-org-1'};
  const oidc=new ZohoOidcService((async(url:any,init:any)=>{
    if(String(url).endsWith('openid-configuration'))return new Response(JSON.stringify({issuer,authorization_endpoint:issuer+'/oauth/v2/auth',token_endpoint:issuer+'/oauth/v2/token',jwks_uri:issuer+'/oauth/v2/keys',userinfo_endpoint:issuer+'/oauth/v2/userinfo'}));
    if(String(url).endsWith('/keys'))return new Response(JSON.stringify({keys:[{...publicKey.export({format:'jwk'}),kid:'k',alg:'RS256'}]}));
    if(String(url).endsWith('/token')){
      assert.equal(String(url).includes(cfg.clientSecret),false);
      assert.equal(init.body.get('client_secret'),cfg.clientSecret);
      assert.equal(init.redirect,'error'); assert.ok(init.signal);
      if(tokenFailure)return new Response(JSON.stringify({error:'NEVER_RETURN_SECRET'}),{status:400});
      return new Response(JSON.stringify({id_token:makeSignedIdToken(privateKey,'k',{iss:issuer,aud:'client',nonce:'nonce',exp:Math.floor(Date.now()/1000)+300,email:undefined}),access_token:'NEVER_RETURN_ACCESS_TOKEN'}));
    }
    return new Response(JSON.stringify({sub:'a-different-subject',email:'emp@clearenergy.ai',email_verified:true}));
  }) as typeof fetch);
  await assert.rejects(()=>oidc.identityFromCode('code','nonce','verifier',cfg),/subject mismatch/);
  tokenFailure=true;
  await assert.rejects(()=>oidc.identityFromCode('code','nonce','verifier',cfg),(error:Error)=>error.message==='Zoho token exchange failed');
});

test('Zoho-only mode rejects password login while existing sessions still bootstrap CSRF and log out', async (t) => {
  withEnv(t,{GRID_AUTH_MODE:'hybrid',NODE_ENV:'production',COOKIE_DOMAIN:'.clearenergy.ai'});
  const {db,users,sessions}=makeMockDb(); const auth=new AuthService(db);
  users[1].passwordHash=passwordHash('test-password-123');
  const res:any={cookie:()=>{},clearCookie:()=>{}};
  await assert.rejects(()=>auth.handle('/auth/login','POST',{body:{email:'EMP@clearenergy.ai',password:'test-password-123'}},res),/zoho/i);
  const rawToken='existing-zoho-session-token';
  await db.session.create({data:{userId:'u-emp',tokenHash:hashToken(rawToken),csrfHash:hashToken('initial-csrf'),expiresAt:new Date(Date.now()+60_000)}});
  const cleared:any[]=[];
  const req:any={cookies:{grid_session:rawToken},headers:{},method:'GET',query:{bootstrapCsrf:'1'}};
  await auth.authenticate(req, false);
  const current=await auth.handle('/auth/me','GET',req,{clearCookie:(...args:any[])=>cleared.push(args)});
  assert.ok(current && 'id' in current && 'csrfToken' in current && typeof current.csrfToken === 'string');
  assert.equal(current.id,'u-emp'); assert.ok(current.csrfToken);
  assert.equal(sessions[0].csrfHash,hashToken(current.csrfToken));
  await auth.handle('/auth/logout','POST',{...req,method:'POST',headers:{'x-csrf-token':current.csrfToken}},{clearCookie:(...args:any[])=>cleared.push(args)});
  assert.equal(sessions.length,0); assert.equal(cleared[0][1].domain,'.clearenergy.ai');
  await assert.rejects(()=>auth.authenticate(req,false));
});

test('Mobile Zoho OAuth resolves platform=APP from server-side state store when cookie is missing and is single-use', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k-mob', use: 'sig', alg: 'RS256' };
  const issuer = 'https://accounts.zoho.in';
  const clientId = 'zoho-mobile-client';
  let nextNonce = '';

  withEnv(t, {
    ZOHO_CLIENT_ID: clientId,
    ZOHO_CLIENT_SECRET: 'zoho-secret',
    ZOHO_REDIRECT_URI: 'https://gridv2api.clearenergy.ai/api/v1/auth/zoho/callback',
    ZOHO_ORGANIZATION_ID: 'zoho-org-1',
    AUTH_STATE_SECRET: 'test-state-secret-32-chars-minimum-length',
  });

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
    if (u.endsWith('/oauth/v2/keys')) return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    if (u.endsWith('/oauth/v2/token')) {
      const idToken = makeSignedIdToken(privateKey, 'k-mob', {
        iss: issuer,
        aud: clientId,
        nonce: nextNonce,
        email: 'emp@clearenergy.ai',
        email_verified: true,
        exp: Math.floor(Date.now() / 1000) + 300,
      });
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'tok' }), { status: 200 });
    }
    if (u.endsWith('/directory/api/v2/orgs')) return new Response(JSON.stringify({status_code:200,orgs:[{org_id:'zoho-org-1',is_active:true}]}),{status:200});
    throw new Error(`Unexpected URL ${u}`);
  }) as any;

  const { db } = makeMockDb();
  const auth = new AuthService(db);
  const oidc = new ZohoOidcService(mockFetch);

  const start = await auth.startZohoAuth('app', '/today', oidc);
  const state = new URL(start.url).searchParams.get('state')!;
  nextNonce = auth.verifyOAuthCookie(start.cookieValue)!.nonce;

  // No cookie forwarded (simulates Android Chrome omitting grid_oauth)
  const first = await auth.completeZohoCallback({ code: 'mob-code', state }, undefined, {}, oidc);
  assert.equal(first.ok, true);
  assert.equal(first.platform, 'APP');
  assert.ok((first as any).ticket);

  // Server-side state entry is single-use: replay without cookie fails as expired
  const replay = await auth.completeZohoCallback({ code: 'mob-code', state }, undefined, {}, oidc);
  assert.equal(replay.ok, false);
  assert.equal((replay as any).reason, 'expired');
});

test('Missing or invalid Zoho configuration is reported safely without exposing secrets', async (t) => {
  withEnv(t, {
    NODE_ENV: 'production',
    ZOHO_CLIENT_ID: 'client-id',
    ZOHO_CLIENT_SECRET: 'super-secret-value',
    ZOHO_REDIRECT_URI: 'https://gridv2api.clearenergy.ai/api/v1/auth/zoho/callback',
    ZOHO_ORGANIZATION_ID: undefined,
    AUTH_STATE_SECRET: 'short',
  });

  const diag = getZohoConfigDiagnostics();
  assert.equal(diag.configured, false);
  assert.equal(diag.mode, 'legacy');
  assert.deepEqual(diag.missing, []);
  assert.equal(diag.invalid.length, 1);
  assert.match(diag.invalid[0], /AUTH_STATE_SECRET/);
  const serialized = JSON.stringify(diag);
  assert.equal(serialized.includes('super-secret-value'), false);
  assert.equal(serialized.includes('short'), false);

  const { db } = makeMockDb();
  const auth = new AuthService(db);
  await assert.rejects(() => auth.startZohoAuth('web', '/today'), /Zoho OAuth is not configured/);
});

test('Blank ZOHO_ORGANIZATION_ID uses legacy Zoho login mode without org scopes or JIT provisioning', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k-legacy', use: 'sig', alg: 'RS256' };
  const issuer = 'https://accounts.zoho.in';
  const clientId = 'zoho-legacy-client';
  let nextEmail = 'admin@clearenergy.ai';
  let nextNonce = '';
  let orgApiCalled = false;

  withEnv(t, {
    NODE_ENV: 'production',
    ZOHO_CLIENT_ID: clientId,
    ZOHO_CLIENT_SECRET: 'zoho-secret',
    ZOHO_REDIRECT_URI: 'https://gridv2api.clearenergy.ai/api/v1/auth/zoho/callback',
    ZOHO_ORGANIZATION_ID: '',
    ZOHO_ACCOUNTS_URL: 'https://accounts.zoho.in',
    ZOHO_DISCOVERY_URL: undefined,
    ZOHO_AUTHORIZATION_URL: undefined,
    ZOHO_TOKEN_URL: undefined,
    ZOHO_USERINFO_URL: undefined,
    ZOHO_JWKS_URL: undefined,
    ZOHO_SCOPES: undefined,
    AUTH_STATE_SECRET: 'test-state-secret-32-chars-minimum-length',
  });

  const diag = getZohoConfigDiagnostics();
  assert.equal(diag.configured, true);
  assert.equal(diag.mode, 'legacy');
  assert.equal(isZohoConfigured(), true);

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
    if (u.endsWith('/oauth/v2/keys')) return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    if (u.endsWith('/oauth/v2/token')) {
      const idToken = makeSignedIdToken(privateKey, 'k-legacy', {
        iss: issuer,
        aud: clientId,
        nonce: nextNonce,
        email: nextEmail,
        email_verified: true,
        exp: Math.floor(Date.now() / 1000) + 300,
      });
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'tok' }), { status: 200 });
    }
    if (u.includes('/directory/api/v2/orgs')) {
      orgApiCalled = true;
      return new Response(JSON.stringify({ status_code: 200, orgs: [] }), { status: 200 });
    }
    throw new Error(`Unexpected URL ${u}`);
  }) as any;

  const { db, users, resources, sessions } = makeMockDb();
  const auth = new AuthService(db);
  const oidc = new ZohoOidcService(mockFetch);

  // Scope must not include ZohoDirectory.Orgs.READ
  const start = await auth.startZohoAuth('web', '/today', oidc);
  const authUrl = new URL(start.url);
  assert.equal(authUrl.searchParams.get('scope'), 'openid email profile');
  const state = authUrl.searchParams.get('state')!;
  nextNonce = auth.verifyOAuthCookie(start.cookieValue)!.nonce;

  // Existing active user succeeds and preserves role
  const existingOk = await auth.completeZohoCallback({ code: 'c1', state }, start.cookieValue, {}, oidc);
  assert.equal(existingOk.ok, true);
  assert.equal((existingOk as any).user.roleCode, 'Admin');
  assert.equal(sessions.length, 1);
  assert.equal(orgApiCalled, false);

  // Unknown user with allowed domain is rejected with not_added and no User/Employee is created
  const beforeUsers = users.length;
  const beforeEmployees = resources.filter((r) => r.kind === 'employees').length;
  nextEmail = 'new.person@clearenergy.ai';
  const unknownRes = await auth.completeZohoCallback({ code: 'c2', state }, start.cookieValue, {}, oidc);
  assert.equal(unknownRes.ok, false);
  assert.equal((unknownRes as any).reason, 'not_added');
  assert.equal(users.length, beforeUsers);
  assert.equal(resources.filter((r) => r.kind === 'employees').length, beforeEmployees);

  // Disallowed domain is rejected
  nextEmail = 'outsider@gmail.com';
  const badDomain = await auth.completeZohoCallback({ code: 'c3', state }, start.cookieValue, {}, oidc);
  assert.equal(badDomain.ok, false);
  assert.equal((badDomain as any).reason, 'wrong_domain');

  // Inactive user and inactive employee are rejected
  nextEmail = 'off@clearenergy.ai';
  const inactiveUser = await auth.completeZohoCallback({ code: 'c4', state }, start.cookieValue, {}, oidc);
  assert.equal(inactiveUser.ok, false);
  assert.equal((inactiveUser as any).reason, 'turned_off');

  nextEmail = 'inactive@clearenergy.ai';
  const inactiveEmp = await auth.completeZohoCallback({ code: 'c5', state }, start.cookieValue, {}, oidc);
  assert.equal(inactiveEmp.ok, false);
  assert.equal((inactiveEmp as any).reason, 'turned_off');
});

test('Configured ZOHO_ORGANIZATION_ID enforces org verification, never falls back to legacy, and rejects invalid org config', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k-org', use: 'sig', alg: 'RS256' };
  const issuer = 'https://accounts.zoho.in';
  const clientId = 'zoho-org-client';
  let nextNonce = '';
  let orgIdsInZoho = ['zoho-org-1'];

  withEnv(t, {
    NODE_ENV: 'production',
    ZOHO_CLIENT_ID: clientId,
    ZOHO_CLIENT_SECRET: 'zoho-secret',
    ZOHO_REDIRECT_URI: 'https://gridv2api.clearenergy.ai/api/v1/auth/zoho/callback',
    ZOHO_ORGANIZATION_ID: 'zoho-org-1',
    ZOHO_DIRECTORY_API_URL: 'https://zohoapis.in',
    AUTH_STATE_SECRET: 'test-state-secret-32-chars-minimum-length',
  });

  assert.equal(getZohoConfigDiagnostics().mode, 'organization_jit');
  assert.equal(isZohoConfigured(), true);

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
    if (u.endsWith('/oauth/v2/keys')) return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    if (u.endsWith('/oauth/v2/token')) {
      const idToken = makeSignedIdToken(privateKey, 'k-org', {
        iss: issuer,
        aud: clientId,
        nonce: nextNonce,
        email: 'emp@clearenergy.ai',
        email_verified: true,
        exp: Math.floor(Date.now() / 1000) + 300,
      });
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'tok' }), { status: 200 });
    }
    if (u.endsWith('/directory/api/v2/orgs')) {
      return new Response(JSON.stringify({
        status_code: 200,
        orgs: orgIdsInZoho.map((id) => ({ org_id: id, is_active: true })),
      }), { status: 200 });
    }
    throw new Error(`Unexpected URL ${u}`);
  }) as any;

  const { db } = makeMockDb();
  const auth = new AuthService(db);
  const oidc = new ZohoOidcService(mockFetch);

  const start = await auth.startZohoAuth('web', '/today', oidc);
  const authUrl = new URL(start.url);
  assert.equal(authUrl.searchParams.get('scope'), 'openid,email,profile,ZohoDirectory.Orgs.READ');
  const state = authUrl.searchParams.get('state')!;
  nextNonce = auth.verifyOAuthCookie(start.cookieValue)!.nonce;

  // Even for an existing Grid user, failing org verification must NOT fall back to legacy login
  orgIdsInZoho = ['some-other-org'];
  const failedOrg = await auth.completeZohoCallback({ code: 'c1', state }, start.cookieValue, {}, oidc);
  assert.equal(failedOrg.ok, false);
  assert.equal((failedOrg as any).reason, 'failed');

  // Invalid ZOHO_DIRECTORY_API_URL must be caught by diagnostics and must not bypass verification
  process.env.ZOHO_DIRECTORY_API_URL = 'http://127.0.0.1:8080';
  const badDiag = getZohoConfigDiagnostics();
  assert.equal(badDiag.configured, false);
  assert.match(badDiag.invalid[0], /ZOHO_DIRECTORY_API_URL/);
  assert.equal(isZohoConfigured(), false);
  await assert.rejects(() => auth.startZohoAuth('web', '/today', oidc), /Zoho OAuth is not configured/);
});

test('Directory API non-OK response logs sanitized status/errorCode without leaking tokens and rejects login', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k-dir-err', use: 'sig', alg: 'RS256' };
  const issuer = 'https://accounts.zoho.in';
  const clientId = 'zoho-dir-err-client';
  const secretToken = '1000.secret-access-token-value';
  let nextNonce = '';

  withEnv(t, {
    NODE_ENV: 'production',
    ZOHO_CLIENT_ID: clientId,
    ZOHO_CLIENT_SECRET: 'zoho-secret',
    ZOHO_REDIRECT_URI: 'https://gridv2api.clearenergy.ai/api/v1/auth/zoho/callback',
    ZOHO_ORGANIZATION_ID: '60038496060',
    ZOHO_DIRECTORY_API_URL: 'https://zohoapis.in',
    AUTH_STATE_SECRET: 'test-state-secret-32-chars-minimum-length',
  });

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
    if (u.endsWith('/oauth/v2/keys')) return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    if (u.endsWith('/oauth/v2/token')) {
      const idToken = makeSignedIdToken(privateKey, 'k-dir-err', {
        iss: issuer,
        aud: clientId,
        nonce: nextNonce,
        email: 'admin@clearenergy.ai',
        email_verified: true,
        exp: Math.floor(Date.now() / 1000) + 300,
      });
      return new Response(JSON.stringify({ id_token: idToken, access_token: secretToken }), { status: 200 });
    }
    if (u.endsWith('/directory/api/v2/orgs')) {
      return new Response(JSON.stringify({
        status_code: 403,
        error_code: 'INVALID_OAUTHSCOPE',
        message: 'Token does not have required scope',
      }), { status: 403 });
    }
    throw new Error(`Unexpected URL ${u}`);
  }) as any;

  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: any[]) => {
    warnings.push(args.map(String).join(' '));
  };
  t.after(() => { console.warn = origWarn; });

  const { db, sessions } = makeMockDb();
  const auth = new AuthService(db);
  const oidc = new ZohoOidcService(mockFetch);

  const start = await auth.startZohoAuth('web', '/today', oidc);
  const state = new URL(start.url).searchParams.get('state')!;
  nextNonce = auth.verifyOAuthCookie(start.cookieValue)!.nonce;

  // Existing Admin must NOT bypass verification when Directory API returns 403
  const res = await auth.completeZohoCallback({ code: 'c1', state }, start.cookieValue, {}, oidc);
  assert.equal(res.ok, false);
  assert.equal((res as any).reason, 'failed');
  assert.equal(sessions.length, 0);

  const dirLog = warnings.find((w) => w.includes('[zoho:directory]'));
  assert.ok(dirLog);
  assert.match(dirLog, /"status":403/);
  assert.match(dirLog, /"errorCode":"INVALID_OAUTHSCOPE"/);
  assert.equal(warnings.join('\n').includes(secretToken), false);
});


test('Zoho Directory OIDC custom endpoints: discovery, JWKS, UserInfo, unregistered rejection, session & logout', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'dir-key-1', use: 'sig', alg: 'RS256' };
  const ssoBase = 'https://directory.zoho.in/p/60102007276/app/678469000000004002/sso';
  const clientId = '1002-60102007276.TESTCLIENTID';
  let nextEmail = 'emp@clearenergy.ai';
  let nextName = 'Directory Employee';
  let nextNonce = '';
  let userinfoCalled = 0;
  let userinfoFail = false;

  withEnv(t, {
    NODE_ENV: 'production',
    ZOHO_CLIENT_ID: clientId,
    ZOHO_CLIENT_SECRET: 'test-directory-secret',
    ZOHO_AUTHORIZATION_URL: `${ssoBase}/authorize`,
    ZOHO_TOKEN_URL: `${ssoBase}/token`,
    ZOHO_USERINFO_URL: `${ssoBase}/userinfo`,
    ZOHO_DISCOVERY_URL: `${ssoBase}/.well-known/openid-configuration`,
    ZOHO_JWKS_URL: `${ssoBase}/keys`,
    ZOHO_REDIRECT_URI: 'https://gridv2api.clearenergy.ai/api/v1/auth/zoho/callback',
    ZOHO_SCOPES: '"openid profile email"',
    ZOHO_ORGANIZATION_ID: '',
    AUTH_STATE_SECRET: 'test-state-secret-32-chars-minimum-length',
  });

  const diag = getZohoConfigDiagnostics();
  assert.equal(diag.configured, true);
  assert.equal(readZohoConfig().scopes, 'openid profile email');
  assert.equal(readZohoConfig().accountsBaseUrl, 'https://directory.zoho.in');

  const mockFetch: typeof fetch = (async (url: string | URL) => {
    const u = String(url);
    if (u === `${ssoBase}/.well-known/openid-configuration`) {
      return new Response(JSON.stringify({
        issuer: ssoBase,
        authorization_endpoint: `${ssoBase}/authorize`,
        token_endpoint: `${ssoBase}/token`,
        userinfo_endpoint: `${ssoBase}/userinfo`,
        jwks_uri: `${ssoBase}/keys`,
      }), { status: 200 });
    }
    if (u === `${ssoBase}/keys`) {
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    }
    if (u === `${ssoBase}/token`) {
      const idToken = makeSignedIdToken(privateKey, 'dir-key-1', {
        iss: ssoBase,
        aud: clientId,
        sub: 'dir-sub-1',
        nonce: nextNonce,
        exp: Math.floor(Date.now() / 1000) + 300,
      });
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'dir-access-token' }), { status: 200 });
    }
    if (u === `${ssoBase}/userinfo`) {
      userinfoCalled++;
      if (userinfoFail) return new Response(JSON.stringify({ error: 'invalid_token' }), { status: 401 });
      return new Response(JSON.stringify({
        sub: 'dir-sub-1',
        email: nextEmail,
        email_verified: true,
        name: nextName,
      }), { status: 200 });
    }
    throw new Error(`Unexpected URL ${u}`);
  }) as any;

  const { db, users, sessions } = makeMockDb();
  const auth = new AuthService(db);
  const oidc = new ZohoOidcService(mockFetch);

  // 1. Start auth uses Zoho Directory authorize endpoint & configured scopes
  const start = await auth.startZohoAuth('web', '/today', oidc);
  const authUrl = new URL(start.url);
  assert.equal(`${authUrl.origin}${authUrl.pathname}`, `${ssoBase}/authorize`);
  assert.equal(authUrl.searchParams.get('scope'), 'openid profile email');
  const state = authUrl.searchParams.get('state')!;
  nextNonce = auth.verifyOAuthCookie(start.cookieValue)!.nonce;

  // 2. Callback exchanges code, validates ID token, calls UserInfo, creates session
  const okRes = await auth.completeZohoCallback({ code: 'dir-code-1', state }, start.cookieValue, { ip: '127.0.0.1' }, oidc);
  assert.equal(okRes.ok, true);
  assert.equal(userinfoCalled, 1);
  assert.equal(sessions.length, 1);
  assert.equal((okRes as any).user.roleCode, 'Member');

  // 3. Logout invalidates session and clears cookie
  const rawToken = (okRes as any).token;
  const req: any = { cookies: { grid_session: rawToken }, headers: {}, method: 'GET', query: { bootstrapCsrf: '1' } };
  await auth.authenticate(req, false);
  const me = await auth.handle('/auth/me', 'GET', req, { clearCookie: () => {} });
  const cleared: any[] = [];
  await auth.handle('/auth/logout', 'POST', { ...req, method: 'POST', headers: { 'x-csrf-token': (me as any).csrfToken } }, { clearCookie: (...args: any[]) => cleared.push(args) });
  assert.equal(sessions.length, 0);
  assert.equal(cleared.length, 1);

  // 4. Unregistered employee is rejected with not_added (no auto-provisioning)
  const userCountBefore = users.length;
  nextEmail = 'unregistered@clearenergy.ai';
  const start2 = await auth.startZohoAuth('web', '/today', oidc);
  nextNonce = auth.verifyOAuthCookie(start2.cookieValue)!.nonce;
  const state2 = new URL(start2.url).searchParams.get('state')!;
  const unregisteredRes = await auth.completeZohoCallback({ code: 'dir-code-2', state: state2 }, start2.cookieValue, {}, oidc);
  assert.equal(unregisteredRes.ok, false);
  assert.equal((unregisteredRes as any).reason, 'not_added');
  assert.equal(users.length, userCountBefore);

  // 5. UserInfo failure rejects login
  nextEmail = 'emp@clearenergy.ai';
  userinfoFail = true;
  const start3 = await auth.startZohoAuth('web', '/today', oidc);
  nextNonce = auth.verifyOAuthCookie(start3.cookieValue)!.nonce;
  const state3 = new URL(start3.url).searchParams.get('state')!;
  const uiFailRes = await auth.completeZohoCallback({ code: 'dir-code-3', state: state3 }, start3.cookieValue, {}, oidc);
  assert.equal(uiFailRes.ok, false);
  assert.equal((uiFailRes as any).reason, 'failed');
  userinfoFail = false;

  // 6. Discovery mismatch with configured endpoint is rejected
  const mismatchOidc = new ZohoOidcService((async () => new Response(JSON.stringify({
    issuer: ssoBase,
    authorization_endpoint: `${ssoBase}/authorize`,
    token_endpoint: `${ssoBase}/different-token`,
    userinfo_endpoint: `${ssoBase}/userinfo`,
    jwks_uri: `${ssoBase}/keys`,
  }))) as typeof fetch);
  await assert.rejects(() => mismatchOidc.discovery(readZohoConfig()), /token_endpoint mismatch/);
});


test('Zoho Directory actual discovery response: accounts.zoho.in/oauthapp issuer with directory.zoho.in endpoints', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'dir-actual-k1', use: 'sig', alg: 'RS256' };
  const ssoBase = 'https://directory.zoho.in/p/60102007276/app/678469000000004002/sso';
  const expectedIssuer = 'https://accounts.zoho.in/oauthapp/1002-60102007276';
  const clientId = '1002-60102007276.TMZEPLSORAK8DDWUD5FYZAYM0EC45V';
  let discoveredIssuer = expectedIssuer;
  let idTokenIssuer = expectedIssuer;
  let nextNonce = '';

  withEnv(t, {
    NODE_ENV: 'production',
    ZOHO_CLIENT_ID: clientId,
    ZOHO_CLIENT_SECRET: 'test-directory-secret',
    ZOHO_AUTHORIZATION_URL: `${ssoBase}/authorize`,
    ZOHO_TOKEN_URL: `${ssoBase}/token`,
    ZOHO_USERINFO_URL: `${ssoBase}/userinfo`,
    ZOHO_DISCOVERY_URL: `${ssoBase}/.well-known/openid-configuration`,
    ZOHO_ISSUER: expectedIssuer,
    ZOHO_JWKS_URL: `${ssoBase}/keys`,
    ZOHO_REDIRECT_URI: 'https://gridv2api.clearenergy.ai/api/v1/auth/zoho/callback',
    ZOHO_SCOPES: '"openid profile email"',
    ZOHO_ORGANIZATION_ID: '',
    AUTH_STATE_SECRET: 'test-state-secret-32-chars-minimum-length',
  });

  const mockFetch: typeof fetch = (async (url: string | URL) => {
    const u = String(url);
    if (u === `${ssoBase}/.well-known/openid-configuration`) {
      return new Response(JSON.stringify({
        issuer: discoveredIssuer,
        authorization_endpoint: `${ssoBase}/authorize`,
        token_endpoint: `${ssoBase}/token`,
        userinfo_endpoint: `${ssoBase}/userinfo`,
        jwks_uri: `${ssoBase}/keys`,
      }), { status: 200 });
    }
    if (u === `${ssoBase}/keys`) {
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    }
    if (u === `${ssoBase}/token`) {
      const idToken = makeSignedIdToken(privateKey, 'dir-actual-k1', {
        iss: idTokenIssuer,
        aud: clientId,
        sub: 'dir-actual-sub-1',
        nonce: nextNonce,
        exp: Math.floor(Date.now() / 1000) + 300,
      });
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'dir-access-token' }), { status: 200 });
    }
    if (u === `${ssoBase}/userinfo`) {
      return new Response(JSON.stringify({
        sub: 'dir-actual-sub-1',
        email: 'emp@clearenergy.ai',
        email_verified: true,
        name: 'Actual Directory User',
      }), { status: 200 });
    }
    throw new Error(`Unexpected URL ${u}`);
  }) as any;

  const { db, sessions } = makeMockDb();
  const auth = new AuthService(db);
  const oidc = new ZohoOidcService(mockFetch);

  // 1. Works with exact ZOHO_ISSUER configured
  const start = await auth.startZohoAuth('web', '/today', oidc);
  const state = new URL(start.url).searchParams.get('state')!;
  nextNonce = auth.verifyOAuthCookie(start.cookieValue)!.nonce;
  const okRes = await auth.completeZohoCallback({ code: 'actual-code-1', state }, start.cookieValue, { ip: '127.0.0.1' }, oidc);
  assert.equal(okRes.ok, true);
  assert.equal(sessions.length, 1);

  // 2. Works without ZOHO_ISSUER set when discovery returns matching-DC accounts.zoho.in/oauthapp/...
  process.env.ZOHO_ISSUER = '';
  const oidcNoExplicitIssuer = new ZohoOidcService(mockFetch);
  const disc = await oidcNoExplicitIssuer.discovery(readZohoConfig());
  assert.equal(disc.issuer, expectedIssuer);

  // 3. Rejects wrong-DC accounts.zoho.com/oauthapp/... or arbitrary paths when ZOHO_ISSUER is unset
  discoveredIssuer = 'https://accounts.zoho.com/oauthapp/1002-60102007276';
  await assert.rejects(() => new ZohoOidcService(mockFetch).discovery(readZohoConfig()), /Untrusted Zoho issuer/);
  discoveredIssuer = 'https://accounts.zoho.in/other/path';
  await assert.rejects(() => new ZohoOidcService(mockFetch).discovery(readZohoConfig()), /Untrusted Zoho issuer/);
  discoveredIssuer = expectedIssuer;

  // 4. Rejects discovered issuer mismatch against explicit ZOHO_ISSUER
  process.env.ZOHO_ISSUER = expectedIssuer;
  discoveredIssuer = 'https://accounts.zoho.in/oauthapp/other-app';
  await assert.rejects(() => new ZohoOidcService(mockFetch).discovery(readZohoConfig()), /Untrusted Zoho issuer/);
  discoveredIssuer = expectedIssuer;

  // 5. Rejects ID token whose iss claim does not match discovered accounts.zoho.in/oauthapp issuer
  idTokenIssuer = 'https://directory.zoho.in';
  const startBadIss = await auth.startZohoAuth('web', '/today', oidc);
  const stateBadIss = new URL(startBadIss.url).searchParams.get('state')!;
  nextNonce = auth.verifyOAuthCookie(startBadIss.cookieValue)!.nonce;
  const badIssRes = await auth.completeZohoCallback({ code: 'actual-code-2', state: stateBadIss }, startBadIss.cookieValue, {}, oidc);
  assert.equal(badIssRes.ok, false);
  assert.equal((badIssRes as any).reason, 'failed');
});


test('Zoho Directory OIDC with ZOHO_ORGANIZATION_ID uses space-separated scopes, skips legacy org API, and prevents unauthorized JIT', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'dir-org-k1', use: 'sig', alg: 'RS256' };
  const ssoBase = 'https://directory.zoho.in/p/60102007276/app/678469000000004002/sso';
  const expectedIssuer = 'https://accounts.zoho.in/oauthapp/1002-60102007276';
  const clientId = '1002-60102007276.TMZEPLSORAK8DDWUD5FYZAYM0EC45V';
  let nextEmail = 'emp@clearenergy.ai';
  let nextNonce = '';
  let legacyOrgApiCalled = false;

  withEnv(t, {
    NODE_ENV: 'production',
    ZOHO_CLIENT_ID: clientId,
    ZOHO_CLIENT_SECRET: 'test-directory-secret',
    ZOHO_AUTHORIZATION_URL: `${ssoBase}/authorize`,
    ZOHO_TOKEN_URL: `${ssoBase}/token`,
    ZOHO_USERINFO_URL: `${ssoBase}/userinfo`,
    ZOHO_DISCOVERY_URL: `${ssoBase}/.well-known/openid-configuration`,
    ZOHO_ISSUER: expectedIssuer,
    ZOHO_JWKS_URL: `${ssoBase}/keys`,
    ZOHO_REDIRECT_URI: 'https://gridv2api.clearenergy.ai/api/v1/auth/zoho/callback',
    ZOHO_SCOPES: '"openid profile email"',
    ZOHO_ORGANIZATION_ID: '60102007276',
    AUTH_STATE_SECRET: 'test-state-secret-32-chars-minimum-length',
  });

  const mockFetch: typeof fetch = (async (url: string | URL) => {
    const u = String(url);
    if (u === `${ssoBase}/.well-known/openid-configuration`) {
      return new Response(JSON.stringify({
        issuer: expectedIssuer,
        authorization_endpoint: `${ssoBase}/authorize`,
        token_endpoint: `${ssoBase}/token`,
        userinfo_endpoint: `${ssoBase}/userinfo`,
        jwks_uri: `${ssoBase}/keys`,
        scopes_supported: ['openid', 'profile', 'email'],
      }), { status: 200 });
    }
    if (u === `${ssoBase}/keys`) {
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    }
    if (u === `${ssoBase}/token`) {
      const idToken = makeSignedIdToken(privateKey, 'dir-org-k1', {
        iss: expectedIssuer,
        aud: clientId,
        sub: 'dir-org-sub-1',
        nonce: nextNonce,
        exp: Math.floor(Date.now() / 1000) + 300,
      });
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'dir-access-token' }), { status: 200 });
    }
    if (u === `${ssoBase}/userinfo`) {
      return new Response(JSON.stringify({
        sub: 'dir-org-sub-1',
        email: nextEmail,
        email_verified: true,
        name: 'Registered Employee',
      }), { status: 200 });
    }
    if (u.includes('/directory/api/v2/orgs')) {
      legacyOrgApiCalled = true;
      return new Response(JSON.stringify({ status_code: 403 }), { status: 403 });
    }
    throw new Error(`Unexpected URL ${u}`);
  }) as any;

  const { db, users, sessions } = makeMockDb();
  const auth = new AuthService(db);
  const oidc = new ZohoOidcService(mockFetch);

  // 1. Authorization URL uses space-separated OIDC scopes without ZohoDirectory.Orgs.READ
  const start = await auth.startZohoAuth('web', '/today', oidc);
  const authUrl = new URL(start.url);
  assert.equal(authUrl.searchParams.get('scope'), 'openid profile email');
  assert.equal(authUrl.searchParams.get('scope')!.includes('ZohoDirectory.Orgs.READ'), false);
  const state = authUrl.searchParams.get('state')!;
  nextNonce = auth.verifyOAuthCookie(start.cookieValue)!.nonce;

  // 2. Registered active employee succeeds without calling legacy /directory/api/v2/orgs
  const okRes = await auth.completeZohoCallback({ code: 'dir-org-code-1', state }, start.cookieValue, { ip: '127.0.0.1' }, oidc);
  assert.equal(okRes.ok, true);
  assert.equal(legacyOrgApiCalled, false);
  assert.equal(sessions.length, 1);
  assert.equal((okRes as any).user.roleCode, 'Member');

  // 3. Unregistered employee is rejected with not_added (no unauthorized JIT provisioning)
  const usersBefore = users.length;
  nextEmail = 'unregistered@clearenergy.ai';
  const startUnreg = await auth.startZohoAuth('web', '/today', oidc);
  nextNonce = auth.verifyOAuthCookie(startUnreg.cookieValue)!.nonce;
  const unregRes = await auth.completeZohoCallback({ code: 'dir-org-code-2', state: new URL(startUnreg.url).searchParams.get('state')! }, startUnreg.cookieValue, {}, oidc);
  assert.equal(unregRes.ok, false);
  assert.equal((unregRes as any).reason, 'not_added');
  assert.equal(users.length, usersBefore);

  // 4. Mismatched ZOHO_ORGANIZATION_ID fails closed
  nextEmail = 'emp@clearenergy.ai';
  process.env.ZOHO_ORGANIZATION_ID = '99999999999';
  const startBadOrg = await auth.startZohoAuth('web', '/today', oidc);
  nextNonce = auth.verifyOAuthCookie(startBadOrg.cookieValue)!.nonce;
  const badOrgRes = await auth.completeZohoCallback({ code: 'dir-org-code-3', state: new URL(startBadOrg.url).searchParams.get('state')! }, startBadOrg.cookieValue, {}, oidc);
  assert.equal(badOrgRes.ok, false);
  assert.equal((badOrgRes as any).reason, 'failed');

  // 5. Unsupported scope in ZOHO_SCOPES is rejected against discovery scopes_supported
  process.env.ZOHO_ORGANIZATION_ID = '60102007276';
  process.env.ZOHO_SCOPES = 'openid profile email ZohoDirectory.Orgs.READ';
  await assert.rejects(() => auth.startZohoAuth('web', '/today', oidc), /Unsupported Zoho OIDC scope/);
});
