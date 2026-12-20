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
};

export type ZohoConfig = {
  accountsBaseUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  webUrl: string;
  appRedirectUri: string;
  cookieDomain?: string;
  stateSecret: string;
  authMode: 'hybrid' | 'password' | 'zoho_only';
  defaultAllowedDomains: string[];
  defaultWebIdleMinutes: number;
};

export function readZohoConfig(): ZohoConfig {
  const stateSecret = (process.env.AUTH_STATE_SECRET || '').trim();
  if (stateSecret.length < 32) throw new Error('AUTH_STATE_SECRET is required and must contain at least 32 characters');
  const rawMode = String(process.env.GRID_AUTH_MODE || 'hybrid').trim().toLowerCase();
  const authMode: ZohoConfig['authMode'] =
    rawMode === 'zoho_only' ? 'zoho_only' : rawMode === 'password' ? 'password' : 'hybrid';
  return {
    accountsBaseUrl: (process.env.ZOHO_ACCOUNTS_BASE_URL || process.env.ZOHO_ACCOUNTS_URL || 'https://accounts.zoho.in').replace(/\/+$/, ''),
    clientId: (process.env.ZOHO_CLIENT_ID || '').trim(),
    clientSecret: (process.env.ZOHO_CLIENT_SECRET || '').trim(),
    redirectUri: (process.env.ZOHO_REDIRECT_URI || '').trim(),
    webUrl: (process.env.WEB_URL || process.env.CORS_ORIGINS?.split(',')[0] || 'http://localhost:3000').trim().replace(/\/+$/, ''),
    appRedirectUri: (process.env.APP_REDIRECT_URI || 'grid://auth/callback').trim(),
    cookieDomain: (process.env.COOKIE_DOMAIN || '').trim() || undefined,
    stateSecret,
    authMode,
    defaultAllowedDomains: (process.env.DEFAULT_ALLOWED_DOMAINS || 'clearenergy.ai')
      .split(',')
      .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
      .filter(Boolean),
    defaultWebIdleMinutes: Math.max(5, Number(process.env.WEB_IDLE_MINUTES || 480) || 480),
  };
}

export function isZohoConfigured(cfg: ZohoConfig = readZohoConfig()): boolean {
  return Boolean(cfg.clientId && cfg.clientSecret && cfg.redirectUri);
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

type FetchLike = typeof fetch;

export class ZohoOidcService {
  private disc?: { at: number; data: ZohoDiscovery };
  private jwks?: { at: number; keys: any[] };
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async discovery(cfg: ZohoConfig = readZohoConfig()): Promise<ZohoDiscovery> {
    if (this.disc && Date.now() - this.disc.at < 3600_000) return this.disc.data;
    const res = await this.fetchImpl(`${cfg.accountsBaseUrl}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error(`Zoho discovery failed: HTTP ${res.status}`);
    const data = (await res.json()) as ZohoDiscovery;
    this.disc = { at: Date.now(), data };
    return data;
  }

  private async fetchJwks(jwksUri: string, force = false): Promise<any[]> {
    if (!force && this.jwks && Date.now() - this.jwks.at < 3600_000) return this.jwks.keys;
    const res = await this.fetchImpl(jwksUri);
    if (!res.ok) throw new Error(`Zoho JWKS fetch failed: HTTP ${res.status}`);
    const json = (await res.json()) as { keys?: any[] };
    const keys = Array.isArray(json?.keys) ? json.keys : [];
    this.jwks = { at: Date.now(), keys };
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
    if (!['RS256', 'ES256'].includes(header.alg)) {
      throw new Error(`Unsupported ID token algorithm: ${header.alg}`);
    }
    let keys = await this.fetchJwks(jwksUri);
    let jwk = keys.find((k) => !header.kid || k.kid === header.kid);
    if (!jwk) {
      keys = await this.fetchJwks(jwksUri, true);
      jwk = keys.find((k) => !header.kid || k.kid === header.kid);
    }
    if (!jwk) throw new Error('Matching Zoho signing key not found');

    const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
    const verifier = createVerify(header.alg === 'ES256' ? 'SHA256' : 'RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(sigB64, 'base64url');
    const valid =
      header.alg === 'ES256'
        ? verifier.verify({ key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)
        : verifier.verify(publicKey, signature);
    if (!valid) throw new Error('Zoho ID token signature invalid');

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) throw new Error('Zoho ID token expired');
    if (payload.iss !== expectedIssuer) throw new Error('Zoho ID token issuer mismatch');
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audList.includes(expectedAudience)) throw new Error('Zoho ID token audience mismatch');
    if (payload.nonce !== expectedNonce) throw new Error('Zoho ID token nonce mismatch');
    return payload;
  }

  async authorizeUrl(state: string, nonce: string, codeChallenge: string, cfg: ZohoConfig = readZohoConfig()): Promise<string> {
    if (!isZohoConfigured(cfg)) throw new Error('Zoho OAuth is not configured');
    const d = await this.discovery(cfg);
    const url = new URL(d.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      scope: 'openid email profile',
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
    const res = await this.fetchImpl(d.token_endpoint, {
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
      throw new Error(`Zoho token exchange failed: ${tok.error ?? res.status}`);
    }
    const payload = await this.verifyIdToken(tok.id_token, d.jwks_uri, d.issuer, cfg.clientId, nonce);
    let email = typeof payload.email === 'string' ? payload.email : '';
    let emailVerified = payload.email_verified === true;
    let name = typeof payload.name === 'string' ? payload.name : undefined;

    if (!email && d.userinfo_endpoint && tok.access_token) {
      const ui = await this.fetchImpl(d.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${tok.access_token}` },
      });
      if (ui.ok) {
        const info = (await ui.json()) as { email?: string; email_verified?: boolean; name?: string };
        email = info.email ?? '';
        emailVerified = info.email_verified === true;
        name = name ?? info.name;
      }
    }
    if (!email) throw new Error('Zoho did not return an email address');
    return {
      email: email.trim().toLowerCase(),
      emailVerified,
      name,
      sub: typeof payload.sub === 'string' ? payload.sub : undefined,
    };
  }
}
