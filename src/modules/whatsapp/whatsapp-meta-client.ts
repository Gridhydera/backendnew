import { ResolvedWhatsappConfig } from './whatsapp-crypto-config';
import { formatWhatsappLog, maskPhoneLast4, sanitizeErrorMessage, whatsappLogger } from './whatsapp-logger';

export interface MetaSendPayload {
  toDigits: string;
  type: 'text' | 'template' | 'image' | 'document' | 'audio' | 'video';
  textBody?: string;
  templateName?: string;
  languageCode?: string;
  components?: any[];
  mediaId?: string;
  mediaUrl?: string;
  caption?: string;
  filename?: string;
}

export interface MetaSendResult {
  providerMessageId: string;
  waId: string | null;
  rawStatus: string;
}

export async function sendViaMetaGraphApi(
  config: ResolvedWhatsappConfig,
  payload: MetaSendPayload,
  contextMeta: { organizationId: string; localMessageId?: string; sourceModule?: string } = { organizationId: '' },
): Promise<MetaSendResult> {
  if (!config.configured || !config.accessToken || !config.phoneNumberId) {
    throw new Error('CHANNEL_NOT_CONFIGURED: WhatsApp');
  }

  const version = config.apiVersion || 'v25.0';
  const url = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(config.phoneNumberId)}/messages`;
  const body: Record<string, any> = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: payload.toDigits,
    type: payload.type,
  };

  if (payload.type === 'text') {
    body.text = { preview_url: false, body: String(payload.textBody || '').slice(0, 4096) };
  } else if (payload.type === 'template') {
    body.template = {
      name: payload.templateName,
      language: { code: payload.languageCode || 'en' },
      ...(Array.isArray(payload.components) && payload.components.length > 0 ? { components: payload.components } : {}),
    };
  } else if (payload.type === 'image' || payload.type === 'document' || payload.type === 'audio' || payload.type === 'video') {
    const mediaObj: Record<string, any> = payload.mediaId ? { id: payload.mediaId } : { link: payload.mediaUrl };
    if (payload.caption && (payload.type === 'image' || payload.type === 'document' || payload.type === 'video')) {
      mediaObj.caption = payload.caption.slice(0, 1024);
    }
    if (payload.filename && payload.type === 'document') {
      mediaObj.filename = payload.filename;
    }
    body[payload.type] = mediaObj;
  }

  whatsappLogger.log(
    formatWhatsappLog('outgoing.request', {
      organizationId: contextMeta.organizationId || null,
      localMessageId: contextMeta.localMessageId || null,
      sourceModule: contextMeta.sourceModule || null,
      type: payload.type,
      templateName: payload.templateName || null,
      recipientLast4: maskPhoneLast4(payload.toDigits),
      phoneNumberId: config.phoneNumberId,
    }),
  );

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 300) };
  }

  if (!res.ok) {
    const errMsg = json?.error?.message || `HTTP ${res.status}`;
    const errCode = json?.error?.code || res.status;
    whatsappLogger.warn(
      formatWhatsappLog('outgoing.failed', {
        organizationId: contextMeta.organizationId || null,
        localMessageId: contextMeta.localMessageId || null,
        status: res.status,
        errorCode: errCode,
        error: sanitizeErrorMessage(errMsg),
      }),
    );
    const err: any = new Error(`WhatsApp API error (${errCode}): ${errMsg}`);
    err.metaCode = errCode;
    err.httpStatus = res.status;
    throw err;
  }

  const providerMessageId = String(json?.messages?.[0]?.id || '');
  const waId = json?.contacts?.[0]?.wa_id ? String(json.contacts[0].wa_id) : null;
  whatsappLogger.log(
    formatWhatsappLog('outgoing.response', {
      organizationId: contextMeta.organizationId || null,
      localMessageId: contextMeta.localMessageId || null,
      providerMessageId: providerMessageId || null,
      status: res.status,
      messageStatus: json?.messages?.[0]?.message_status || 'accepted',
    }),
  );

  return {
    providerMessageId,
    waId,
    rawStatus: String(json?.messages?.[0]?.message_status || 'accepted'),
  };
}

export async function uploadMediaToMeta(
  config: ResolvedWhatsappConfig,
  buffer: Buffer,
  mimeType: string,
  filename: string,
): Promise<{ mediaId: string }> {
  if (!config.configured || !config.accessToken || !config.phoneNumberId) {
    throw new Error('CHANNEL_NOT_CONFIGURED: WhatsApp');
  }
  const version = config.apiVersion || 'v25.0';
  const url = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(config.phoneNumberId)}/media`;
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mimeType);
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
  form.append('file', blob, filename || 'attachment');

  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.accessToken}` },
    body: form,
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || !json?.id) {
    throw new Error(json?.error?.message || `Meta media upload failed (${res.status})`);
  }
  return { mediaId: String(json.id) };
}

export async function fetchMetaTemplates(
  config: ResolvedWhatsappConfig,
): Promise<any[]> {
  if (!config.accessToken || !config.businessAccountId) {
    throw new Error('WHATSAPP_WABA_NOT_CONFIGURED');
  }
  const version = config.apiVersion || 'v25.0';
  const templates: any[] = [];
  let nextUrl: string | null = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(config.businessAccountId)}/message_templates?limit=100`;
  let pages = 0;

  while (nextUrl && pages < 10) {
    pages += 1;
    const res = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${config.accessToken}` },
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error?.message || `Meta template fetch failed (${res.status})`);
    }
    if (Array.isArray(json?.data)) {
      templates.push(...json.data);
    }
    nextUrl = typeof json?.paging?.next === 'string' ? json.paging.next : null;
  }
  return templates;
}

export async function createMetaTemplate(
  config: ResolvedWhatsappConfig,
  payload: {
    name: string;
    category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
    language: string;
    components: any[];
    allowCategoryChange?: boolean;
  },
): Promise<{ id: string; status: string; category: string }> {
  if (!config.accessToken || !config.businessAccountId) {
    throw new Error('WHATSAPP_WABA_NOT_CONFIGURED');
  }
  const version = config.apiVersion || 'v25.0';
  const url = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(config.businessAccountId)}/message_templates`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: payload.name,
      category: payload.category,
      language: payload.language,
      components: payload.components,
      ...(payload.allowCategoryChange !== undefined ? { allow_category_change: payload.allowCategoryChange } : {}),
    }),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `Meta template creation failed (${res.status})`);
  }
  return {
    id: String(json.id || ''),
    status: String(json.status || 'PENDING').toUpperCase(),
    category: String(json.category || payload.category).toUpperCase(),
  };
}

export async function testMetaConnection(
  config: ResolvedWhatsappConfig,
): Promise<{ ok: boolean; verifiedName: string | null; displayPhoneNumber: string | null; qualityRating: string | null; error?: string }> {
  if (!config.accessToken || !config.phoneNumberId) {
    return { ok: false, verifiedName: null, displayPhoneNumber: null, qualityRating: null, error: 'WhatsApp credentials not configured' };
  }
  const version = config.apiVersion || 'v25.0';
  const url = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(config.phoneNumberId)}?fields=verified_name,display_phone_number,quality_rating`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${config.accessToken}` },
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        verifiedName: null,
        displayPhoneNumber: null,
        qualityRating: null,
        error: json?.error?.message || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      verifiedName: json?.verified_name || null,
      displayPhoneNumber: json?.display_phone_number || null,
      qualityRating: json?.quality_rating || null,
    };
  } catch (err: any) {
    return {
      ok: false,
      verifiedName: null,
      displayPhoneNumber: null,
      qualityRating: null,
      error: sanitizeErrorMessage(err),
    };
  }
}
