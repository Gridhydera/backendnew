import { createHash, createPublicKey, createVerify, randomBytes } from 'node:crypto';

export type ZohoDiscovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
};

export type ZohoIdentity = {
  email: string;
  emailVerified: boolean;
  name?: string;
  sub?: string;
  organizationId?: string;
};

export const REQUIRED_EMAIL_DOMAIN = 'clearenergy.ai';

export type ZohoConfig = {
  accountsBaseUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  webUrl: string;
  appRedirectUri: string;
  cookieDomain?: string;
  stateSecret: string;
  authMode: 'zoho_only';
  defaultAllowedDomains: string[];
  defaultWebIdleMinutes: number;
  organizationId: string;
  directoryApiUrl: string;
  defaultRoleCode: string;
};

const fallbackStateSecret = 'grid-v2-development-oauth-state-secret-change-me';
const ALLOWED_DIRECTORY_API_HOSTS = [
  'zohoapis.com',
  'zohoapis.eu',
  'zohoapis.in',
  'zohoapis.com.au',
  'zohoapis.jp',
  'zohoapis.ca',
  'zohoapis.com.cn',
  'zohoapis.sa',
];

function isValidDirectoryApiUrl(raw: string): boolean {
  try {
    const api = new URL(raw);
    return (
      api.protocol === 'https:' &&
      ALLOWED_DIRECTORY_API_HOSTS.includes(api.hostname) &&
      api.pathname === '/' &&
      !api.port &&
      !api.username &&
      !api.password &&
      !api.search &&
      !api.hash
    );
  } catch {
    return false;
  }
}

export type ZohoAuthMode = 'legacy' | 'organization_jit';

export function getZohoAuthMode(cfg: ZohoConfig = readZohoConfig()): ZohoAuthMode {
  return cfg.organizationId ? 'organization_jit' : 'legacy';
}

export function readZohoConfig(): ZohoConfig {
  const stateSecret = (process.env.AUTH_STATE_SECRET || fallbackStateSecret).trim();
  const authMode: ZohoConfig['authMode'] = 'zoho_only';
  return {
    accountsBaseUrl: (process.env.ZOHO_ACCOUNTS_URL || process.env.ZOHO_ACCOUNTS_BASE_URL || 'https://accounts.zoho.in').replace(/\/+$/, ''),
    clientId: (process.env.ZOHO_CLIENT_ID || '').trim(),
    clientSecret: (process.env.ZOHO_CLIENT_SECRET || '').trim(),
    redirectUri: (process.env.ZOHO_REDIRECT_URI || '').trim(),
    webUrl: (process.env.FRONTEND_URL || process.env.WEB_URL || process.env.CORS_ORIGINS?.split(',')[0] || 'http://localhost:3000').trim().replace(/\/+$/, ''),
    appRedirectUri: (process.env.APP_REDIRECT_URI || 'grid://auth/callback').trim(),
    cookieDomain: (process.env.COOKIE_DOMAIN || '').trim() || undefined,
    stateSecret,
    authMode,
    defaultAllowedDomains: [REQUIRED_EMAIL_DOMAIN],
    defaultWebIdleMinutes: Math.max(5, Number(process.env.WEB_IDLE_MINUTES || 480) || 480),
    organizationId: (process.env.ZOHO_ORGANIZATION_ID || '').trim(),
    directoryApiUrl: (process.env.ZOHO_DIRECTORY_API_URL || 'https://zohoapis.in').trim().replace(/\/+$/, ''),
    defaultRoleCode: (process.env.ZOHO_JIT_DEFAULT_ROLE || 'Member').trim(),
  };
}

export function isZohoConfigured(cfg: ZohoConfig = readZohoConfig()): boolean {
  return Boolean(
    cfg.clientId &&
      cfg.clientSecret &&
      cfg.redirectUri &&
      (!cfg.organizationId || isValidDirectoryApiUrl(cfg.directoryApiUrl)) &&
      (process.env.NODE_ENV !== 'production' || (cfg.stateSecret !== fallbackStateSecret && cfg.stateSecret.length >= 32)),
  );
}

export function getZohoConfigDiagnostics(cfg: ZohoConfig = readZohoConfig()): {
  configured: boolean;
  mode: ZohoAuthMode;
  missing: string[];
  invalid: string[];
} {
  const missing: string[] = [];
  const invalid: string[] = [];
  if (!cfg.clientId) missing.push('ZOHO_CLIENT_ID');
  if (!cfg.clientSecret) missing.push('ZOHO_CLIENT_SECRET');
  if (!cfg.redirectUri) missing.push('ZOHO_REDIRECT_URI');
  if (cfg.organizationId && !isValidDirectoryApiUrl(cfg.directoryApiUrl)) {
    invalid.push('ZOHO_DIRECTORY_API_URL (must be a valid HTTPS Zoho Directory API origin)');
  }
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.AUTH_STATE_SECRET?.trim()) {
      missing.push('AUTH_STATE_SECRET');
    } else if (cfg.stateSecret === fallbackStateSecret || cfg.stateSecret.length < 32) {
      invalid.push('AUTH_STATE_SECRET (must be at least 32 characters and not the fallback secret)');
    }
  }
  return {
    configured: missing.length === 0 && invalid.length === 0,
    mode: getZohoAuthMode(cfg),
    missing,
    invalid,
  };
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

type FetchLike = typeof fetch;

export class ZohoOidcService {
  private disc?: { at: number; base: string; data: ZohoDiscovery };
  private async request(url: string, init: RequestInit = {}) {
    return this.fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  }
  private jwks?: { at: number; uri: string; keys: any[] };
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async discovery(cfg: ZohoConfig = readZohoConfig()): Promise<ZohoDiscovery> {
    if (this.disc && this.disc.base === cfg.accountsBaseUrl && Date.now() - this.disc.at < 3600_000) return this.disc.data;
    const base = new URL(cfg.accountsBaseUrl);
    const trustedHosts = ['accounts.zoho.in','accounts.zoho.com','accounts.zoho.eu','accounts.zoho.com.au','accounts.zoho.com.cn','accounts.zohocloud.ca','accounts.zoho.jp','accounts.zoho.sa'];
    if (base.protocol !== 'https:' || !trustedHosts.includes(base.hostname) || base.username || base.password || base.port || base.pathname !== '/' || base.search || base.hash) throw new Error('Invalid Zoho accounts origin');
    const res = await this.request(`${cfg.accountsBaseUrl}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error(`Zoho discovery failed: HTTP ${res.status}`);
    const data = (await res.json()) as ZohoDiscovery;
    if (data.issuer !== base.origin) throw new Error('Untrusted Zoho issuer');
    for (const endpoint of [data.authorization_endpoint, data.token_endpoint, data.jwks_uri, data.userinfo_endpoint].filter(Boolean)) {
      const url = new URL(endpoint!);
      if (url.origin !== base.origin || url.username || url.password || url.hash) throw new Error('Untrusted Zoho endpoint');
    }
    this.disc = { at: Date.now(), base: cfg.accountsBaseUrl, data };
    return data;
  }

  private async fetchJwks(jwksUri: string, force = false): Promise<any[]> {
    if (!force && this.jwks && this.jwks.uri === jwksUri && Date.now() - this.jwks.at < 3600_000) return this.jwks.keys;
    const res = await this.request(jwksUri);
    if (!res.ok) throw new Error(`Zoho JWKS fetch failed: HTTP ${res.status}`);
    const json = (await res.json()) as { keys?: any[] };
    const keys = Array.isArray(json?.keys) ? json.keys : [];
    this.jwks = { at: Date.now(), uri: jwksUri, keys };
    return keys;
  }

  async verifyIdToken(
    idToken: string,
    jwksUri: string,
    expectedIssuer: string,
    expectedAudience: string,
    expectedNonce: string,
  ): Promise<Record<string, any>> {
    const parts = String(idToken || '').split('.');
    if (parts.length !== 3) throw new Error('Malformed Zoho ID token');
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!['RS256', 'RS384'].includes(header.alg)) {
      throw new Error(`Unsupported ID token algorithm: ${header.alg}`);
    }
    let keys = await this.fetchJwks(jwksUri);
    let jwk = keys.find((k) => typeof header.kid === 'string' && k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === header.alg));
    if (!jwk) {
      keys = await this.fetchJwks(jwksUri, true);
      jwk = keys.find((k) => typeof header.kid === 'string' && k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === header.alg));
    }
    if (!jwk) throw new Error('Matching Zoho signing key not found');

    const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    const verifier = createVerify(header.alg === 'RS384' ? 'RSA-SHA384' : 'RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(sigB64, 'base64url');
    const valid = verifier.verify(publicKey, signature);
    if (!valid) throw new Error('Zoho ID token signature invalid');

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec - 30) throw new Error('Zoho ID token expired');
    if (payload.iss !== expectedIssuer) throw new Error('Zoho ID token issuer mismatch');
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audList.includes(expectedAudience)) throw new Error('Zoho ID token audience mismatch');
    if (audList.length > 1 && payload.azp !== expectedAudience || payload.azp !== undefined && payload.azp !== expectedAudience) throw new Error('Zoho ID token authorized party mismatch');
    if (typeof payload.sub !== 'string' || !payload.sub.trim()) throw new Error('Zoho ID token subject missing');
    if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + 30 || payload.iat > payload.exp) throw new Error('Zoho ID token issued-at invalid');
    if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || payload.nbf > nowSec + 30)) throw new Error('Zoho ID token not active');
    if (payload.nonce !== expectedNonce) throw new Error('Zoho ID token nonce mismatch');
    return payload;
  }

  async authorizeUrl(state: string, nonce: string, codeChallenge: string, cfg: ZohoConfig = readZohoConfig()): Promise<string> {
    if (!isZohoConfigured(cfg)) throw new Error('Zoho OAuth is not configured');
    const d = await this.discovery(cfg);
    const url = new URL(d.authorization_endpoint);
    const scope = cfg.organizationId ? 'openid,email,profile,ZohoDirectory.Orgs.READ' : 'openid email profile';
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      scope,
      access_type: 'online',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    }).toString();
    return url.toString();
  }

  async identityFromCode(
    code: string,
    nonce: string,
    codeVerifier: string,
    cfg: ZohoConfig = readZohoConfig(),
  ): Promise<ZohoIdentity> {
    if (!isZohoConfigured(cfg)) throw new Error('Zoho OAuth is not configured');
    const d = await this.discovery(cfg);
    const res = await this.request(d.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: cfg.redirectUri,
        code,
        code_verifier: codeVerifier,
      }),
    });
    const tok = (await res.json().catch(() => ({}))) as { id_token?: string; access_token?: string; error?: string };
    if (!res.ok || tok.error || !tok.id_token) {
      throw new Error('Zoho token exchange failed');
    }
    const payload = await this.verifyIdToken(tok.id_token, d.jwks_uri, d.issuer, cfg.clientId, nonce);
    let email = typeof payload.email === 'string' ? payload.email : '';
    let emailVerified = payload.email_verified === true;
    let name = typeof payload.name === 'string' ? payload.name : undefined;

    if (!email && d.userinfo_endpoint && tok.access_token) {
      const ui = await this.request(d.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${tok.access_token}` },
      });
      if (ui.ok) {
        const info = (await ui.json()) as { sub?: string; email?: string; email_verified?: boolean; name?: string };
        if (info.sub !== payload.sub) throw new Error('Zoho userinfo subject mismatch');
        email = info.email ?? '';
        emailVerified = info.email_verified === true;
        name = name ?? info.name;
      }
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Zoho did not return an email address');
    if (cfg.organizationId) {
      if (!tok.access_token) throw new Error('Zoho access token missing');
      if (!isValidDirectoryApiUrl(cfg.directoryApiUrl)) throw new Error('Invalid Zoho Directory API origin');
      const api = new URL(cfg.directoryApiUrl);
      const orgResponse = await this.request(`${api.origin}/directory/api/v2/orgs`, { headers: { Authorization: `Zoho-oauthtoken ${tok.access_token}` } });
      if (!orgResponse.ok) {
        const errBody = (await orgResponse.json().catch(() => ({}))) as { status_code?: unknown; error_code?: unknown; code?: unknown; error?: unknown };
        const rawCode = errBody?.error_code ?? errBody?.code ?? errBody?.error;
        const errorCode = typeof rawCode === 'string' ? rawCode.slice(0, 64) : undefined;
        const statusCode = typeof errBody?.status_code === 'number' ? errBody.status_code : undefined;
        console.warn('[zoho:directory] Organization verification request failed:', JSON.stringify({
          status: orgResponse.status,
          statusCode,
          errorCode,
          apiOrigin: api.origin,
        }));
        throw new Error('Zoho organization verification failed');
      }
      const orgBody = (await orgResponse.json()) as { status_code?: number; error_code?: string; orgs?: Array<{ org_id?: string | number; is_active?: boolean }> };
      if (orgBody.status_code !== 200 || !Array.isArray(orgBody.orgs) || !orgBody.orgs.some((org) => String(org.org_id) === cfg.organizationId && org.is_active === true)) {
        console.warn('[zoho:directory] Organization membership not verified:', JSON.stringify({
          httpStatus: orgResponse.status,
          statusCode: typeof orgBody?.status_code === 'number' ? orgBody.status_code : undefined,
          errorCode: typeof orgBody?.error_code === 'string' ? orgBody.error_code.slice(0, 64) : undefined,
          expectedOrgId: cfg.organizationId,
          returnedOrgCount: Array.isArray(orgBody?.orgs) ? orgBody.orgs.length : 0,
        }));
        throw new Error('Zoho organization membership not verified');
      }
      return {
        email: email.trim().toLowerCase(),
        emailVerified,
        name,
        sub: typeof payload.sub === 'string' ? payload.sub : undefined,
        organizationId: cfg.organizationId,
      };
    }
    return {
      email: email.trim().toLowerCase(),
      emailVerified,
      name,
      sub: typeof payload.sub === 'string' ? payload.sub : undefined,
    };
  }
}
