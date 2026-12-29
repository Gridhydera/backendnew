import { PrismaService } from '../../database/prisma.service';
import { decrypt, encrypt } from '../workflows/secrets';

export interface ResolvedWhatsappConfig {
  source: 'organization' | 'environment' | 'none';
  configured: boolean;
  accessToken: string | null;
  phoneNumberId: string | null;
  businessAccountId: string | null;
  appSecret: string | null;
  verifyToken: string | null;
  apiVersion: string;
  registeredNumber: string | null;
  verifiedName: string | null;
}

export interface SanitizedWhatsappSettings {
  configured: boolean;
  source: 'organization' | 'environment' | 'none';
  businessAccountId: string | null;
  phoneNumberId: string | null;
  registeredNumber: string | null;
  verifiedName: string | null;
  apiVersion: string;
  webhookUrl: string;
  defaultLanguage: string;
  defaultCountryCode: string;
  respectOptOut: boolean;
  autoCreateContacts: boolean;
  autoLinkLeads: boolean;
  inboundDraftProposalEnabled: boolean;
  showInSidebar: boolean;
  lastTemplateSyncAt: string | null;
  lastWebhookAt: string | null;
  lastConnectionTestAt: string | null;
  lastConnectionTestOk: boolean | null;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  hasVerifyToken: boolean;
}

export const WHATSAPP_RESOURCE_KINDS = {
  WEBHOOK_EVENTS: 'whatsapp-webhook-events',
  CONTACTS: 'whatsapp-contacts',
  CONVERSATIONS: 'whatsapp-conversations',
  MESSAGES: 'whatsapp-messages',
  TEMPLATES: 'whatsapp-templates',
  AUTOMATIONS: 'whatsapp-automations',
  AUTOMATION_RUNS: 'whatsapp-automation-runs',
  SETTINGS: 'whatsapp-settings',
} as const;

export function normalizePhoneDigits(raw: unknown, defaultCountryCode = '91'): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 && defaultCountryCode) {
    return `${defaultCountryCode}${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0') && defaultCountryCode) {
    return `${defaultCountryCode}${digits.slice(1)}`;
  }
  return digits;
}

export function normalizePhoneE164(raw: unknown, defaultCountryCode = '91'): string {
  const digits = normalizePhoneDigits(raw, defaultCountryCode);
  return digits ? `+${digits}` : '';
}

export function phoneMatchKey(raw: unknown): string {
  const digits = normalizePhoneDigits(raw, '');
  if (!digits) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function getEnvWhatsappConfig(): ResolvedWhatsappConfig {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || null;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || null;
  const businessAccountId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim() || null;
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() || null;
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() || null;
  const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || 'v25.0';
  const registeredNumber = process.env.WHATSAPP_REGISTERED_NUMBER?.trim() || null;
  const verifiedName = process.env.WHATSAPP_VERIFIED_NAME?.trim() || null;
  const configured = Boolean(accessToken && phoneNumberId);
  return {
    source: configured || phoneNumberId || businessAccountId ? 'environment' : 'none',
    configured,
    accessToken,
    phoneNumberId,
    businessAccountId,
    appSecret,
    verifyToken,
    apiVersion,
    registeredNumber,
    verifiedName,
  };
}

export async function resolveWhatsappConfigForOrg(
  db: PrismaService,
  organizationId: string,
): Promise<ResolvedWhatsappConfig> {
  const envCfg = getEnvWhatsappConfig();
  if (!db?.resource?.findFirst) return envCfg;

  const [credRow, settingsRow] = await Promise.all([
    db.resource.findFirst({
      where: { organizationId, kind: 'settings', code: 'channel-credentials:WhatsApp', deletedAt: null },
      select: { data: true },
    }),
    db.resource.findFirst({
      where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.SETTINGS, code: 'default', deletedAt: null },
      select: { data: true },
    }),
  ]);

  const settingsData = (settingsRow?.data || {}) as Record<string, any>;
  const credData = (credRow?.data || {}) as Record<string, any>;
  let orgCreds: Record<string, any> | null = null;

  if (credData?.encryptedCredentials) {
    try {
      orgCreds = decrypt(credData.encryptedCredentials);
    } catch {
      orgCreds = null;
    }
  }

  if (orgCreds && (orgCreds.token || orgCreds.accessToken || orgCreds.phoneNumberId)) {
    const accessToken = String(orgCreds.accessToken || orgCreds.token || '').trim() || null;
    const phoneNumberId = String(orgCreds.phoneNumberId || settingsData.phoneNumberId || '').trim() || null;
    const businessAccountId = String(orgCreds.businessAccountId || orgCreds.wabaId || settingsData.businessAccountId || '').trim() || null;
    const appSecret = String(orgCreds.appSecret || '').trim() || envCfg.appSecret;
    const verifyToken = String(orgCreds.verifyToken || '').trim() || envCfg.verifyToken;
    const apiVersion = String(orgCreds.apiVersion || settingsData.apiVersion || envCfg.apiVersion || 'v25.0').trim();
    return {
      source: 'organization',
      configured: Boolean(accessToken && phoneNumberId),
      accessToken,
      phoneNumberId,
      businessAccountId,
      appSecret,
      verifyToken,
      apiVersion,
      registeredNumber: String(settingsData.registeredNumber || orgCreds.registeredNumber || '').trim() || envCfg.registeredNumber,
      verifiedName: String(settingsData.verifiedName || orgCreds.verifiedName || '').trim() || envCfg.verifiedName,
    };
  }

  if (settingsData.useEnvironmentConfig === false) {
    return {
      source: 'none',
      configured: false,
      accessToken: null,
      phoneNumberId: settingsData.phoneNumberId || null,
      businessAccountId: settingsData.businessAccountId || null,
      appSecret: null,
      verifyToken: null,
      apiVersion: settingsData.apiVersion || envCfg.apiVersion,
      registeredNumber: settingsData.registeredNumber || null,
      verifiedName: settingsData.verifiedName || null,
    };
  }

  return {
    ...envCfg,
    registeredNumber: settingsData.registeredNumber || envCfg.registeredNumber,
    verifiedName: settingsData.verifiedName || envCfg.verifiedName,
    businessAccountId: settingsData.businessAccountId || envCfg.businessAccountId,
    phoneNumberId: settingsData.phoneNumberId || envCfg.phoneNumberId,
    apiVersion: settingsData.apiVersion || envCfg.apiVersion,
  };
}

export async function resolveOrganizationForWebhook(
  db: PrismaService,
  entryId: string | null,
  phoneNumberId: string | null,
): Promise<string | null> {
  if (!db?.resource?.findMany) return null;

  const settingsRows = await db.resource.findMany({
    where: { kind: WHATSAPP_RESOURCE_KINDS.SETTINGS, deletedAt: null },
    select: { organizationId: true, data: true },
  });

  for (const row of settingsRows) {
    const data = (row.data || {}) as Record<string, any>;
    if (phoneNumberId && data.phoneNumberId && String(data.phoneNumberId).trim() === phoneNumberId) {
      return row.organizationId;
    }
    if (entryId && data.businessAccountId && String(data.businessAccountId).trim() === entryId) {
      return row.organizationId;
    }
  }

  const credRows = await db.resource.findMany({
    where: { kind: 'settings', code: 'channel-credentials:WhatsApp', deletedAt: null },
    select: { organizationId: true, data: true },
  });

  for (const row of credRows) {
    const data = (row.data || {}) as Record<string, any>;
    if (!data?.encryptedCredentials) continue;
    try {
      const creds = decrypt(data.encryptedCredentials);
      if (phoneNumberId && String(creds.phoneNumberId || '').trim() === phoneNumberId) {
        return row.organizationId;
      }
      if (entryId && String(creds.businessAccountId || creds.wabaId || '').trim() === entryId) {
        return row.organizationId;
      }
    } catch {
      // Ignore undecryptable org rows
    }
  }

  const envCfg = getEnvWhatsappConfig();
  const matchesEnvPhone = Boolean(phoneNumberId && envCfg.phoneNumberId && phoneNumberId === envCfg.phoneNumberId);
  const matchesEnvWaba = Boolean(entryId && envCfg.businessAccountId && entryId === envCfg.businessAccountId);

  if (matchesEnvPhone || matchesEnvWaba) {
    const explicitOrgId = process.env.WHATSAPP_DEFAULT_ORGANIZATION_ID?.trim();
    if (explicitOrgId) {
      const org = await db.organization.findFirst({ where: { id: explicitOrgId }, select: { id: true } });
      if (org) return org.id;
    }
    if (db.organization?.findMany) {
      const orgs = await db.organization.findMany({ select: { id: true }, take: 2 });
      if (orgs.length === 1) return orgs[0].id;
    } else if (db.organization?.findFirst) {
      const org = await db.organization.findFirst({ select: { id: true } });
      if (org) return org.id;
    }
  }

  return null;
}

export async function saveOrgWhatsappPreferences(
  db: PrismaService,
  organizationId: string,
  actorId: string,
  updates: Record<string, any>,
): Promise<Record<string, any>> {
  const existing = await db.resource.findFirst({
    where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.SETTINGS, code: 'default', deletedAt: null },
  });
  const currentData = (existing?.data || {}) as Record<string, any>;
  // Never store secret keys inside whatsapp-settings
  const safeUpdates = { ...updates };
  delete safeUpdates.accessToken;
  delete safeUpdates.token;
  delete safeUpdates.appSecret;
  delete safeUpdates.verifyToken;
  delete safeUpdates.encryptedCredentials;

  const nextData = {
    ...currentData,
    ...safeUpdates,
    updatedAt: new Date().toISOString(),
  };

  if (existing) {
    await db.resource.update({
      where: { id: existing.id },
      data: { data: nextData, updatedBy: actorId, version: { increment: 1 } },
    });
  } else {
    await db.resource.create({
      data: {
        organizationId,
        kind: WHATSAPP_RESOURCE_KINDS.SETTINGS,
        code: 'default',
        createdBy: actorId,
        updatedBy: actorId,
        data: nextData,
      },
    });
  }
  return nextData;
}

export async function saveOrgWhatsappCredentials(
  db: PrismaService,
  organizationId: string,
  actorId: string,
  credentials: {
    accessToken?: string;
    phoneNumberId?: string;
    businessAccountId?: string;
    appSecret?: string;
    verifyToken?: string;
    apiVersion?: string;
  },
): Promise<void> {
  const existing = await db.resource.findFirst({
    where: { organizationId, kind: 'settings', code: 'channel-credentials:WhatsApp', deletedAt: null },
  });
  let current: Record<string, any> = {};
  if ((existing?.data as any)?.encryptedCredentials) {
    try {
      current = decrypt((existing?.data as any).encryptedCredentials);
    } catch {
      current = {};
    }
  }
  const merged = {
    ...current,
    ...(credentials.accessToken ? { accessToken: credentials.accessToken.trim(), token: credentials.accessToken.trim() } : {}),
    ...(credentials.phoneNumberId ? { phoneNumberId: credentials.phoneNumberId.trim() } : {}),
    ...(credentials.businessAccountId ? { businessAccountId: credentials.businessAccountId.trim(), wabaId: credentials.businessAccountId.trim() } : {}),
    ...(credentials.appSecret ? { appSecret: credentials.appSecret.trim() } : {}),
    ...(credentials.verifyToken ? { verifyToken: credentials.verifyToken.trim() } : {}),
    ...(credentials.apiVersion ? { apiVersion: credentials.apiVersion.trim() } : {}),
  };
  const encryptedCredentials = encrypt(merged);
  const data = {
    channel: 'WhatsApp',
    configured: Boolean(merged.accessToken && merged.phoneNumberId),
    encryptedCredentials,
    updatedAt: new Date().toISOString(),
  };
  if (existing) {
    await db.resource.update({
      where: { id: existing.id },
      data: { data, updatedBy: actorId, version: { increment: 1 } },
    });
  } else {
    await db.resource.create({
      data: {
        organizationId,
        kind: 'settings',
        code: 'channel-credentials:WhatsApp',
        createdBy: actorId,
        updatedBy: actorId,
        data,
      },
    });
  }
}

export async function getSanitizedWhatsappSettings(
  db: PrismaService,
  organizationId: string,
): Promise<SanitizedWhatsappSettings> {
  const [resolved, settingsRow, lastWebhookRow] = await Promise.all([
    resolveWhatsappConfigForOrg(db, organizationId),
    db?.resource?.findFirst
      ? db.resource.findFirst({
          where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.SETTINGS, code: 'default', deletedAt: null },
          select: { data: true },
        })
      : Promise.resolve(null),
    db?.resource?.findFirst
      ? db.resource.findFirst({
          where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.WEBHOOK_EVENTS, deletedAt: null },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true, data: true },
        })
      : Promise.resolve(null),
  ]);

  const prefs = ((settingsRow?.data || {}) as Record<string, any>);
  const publicWebhookBase = process.env.PUBLIC_API_URL?.trim() || 'https://gridv2api.clearenergy.ai';
  const webhookUrl = `${publicWebhookBase.replace(/\/$/, '')}/api/v1/whatsapp/webhook`;

  return {
    configured: resolved.configured,
    source: resolved.source,
    businessAccountId: resolved.businessAccountId,
    phoneNumberId: resolved.phoneNumberId,
    registeredNumber: resolved.registeredNumber,
    verifiedName: resolved.verifiedName,
    apiVersion: resolved.apiVersion || 'v25.0',
    webhookUrl,
    defaultLanguage: prefs.defaultLanguage || 'en',
    defaultCountryCode: prefs.defaultCountryCode || '91',
    respectOptOut: prefs.respectOptOut !== false,
    autoCreateContacts: prefs.autoCreateContacts !== false,
    autoLinkLeads: prefs.autoLinkLeads !== false,
    inboundDraftProposalEnabled: prefs.inboundDraftProposalEnabled === true,
    showInSidebar: prefs.showInSidebar !== false,
    lastTemplateSyncAt: prefs.lastTemplateSyncAt || null,
    lastWebhookAt: (lastWebhookRow?.data as any)?.receivedAt || lastWebhookRow?.createdAt?.toISOString() || null,
    lastConnectionTestAt: prefs.lastConnectionTestAt || null,
    lastConnectionTestOk: typeof prefs.lastConnectionTestOk === 'boolean' ? prefs.lastConnectionTestOk : null,
    hasAccessToken: Boolean(resolved.accessToken),
    hasAppSecret: Boolean(resolved.appSecret),
    hasVerifyToken: Boolean(resolved.verifyToken),
  };
}
