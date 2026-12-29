import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import {
  normalizePhoneDigits,
  normalizePhoneE164,
  phoneMatchKey,
  WHATSAPP_RESOURCE_KINDS,
} from './whatsapp-crypto-config';

export type WhatsappDeliveryStatus = 'queued' | 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';

const STATUS_RANK: Record<string, number> = {
  queued: 1,
  accepted: 2,
  sent: 3,
  delivered: 4,
  read: 5,
};

export function isHigherOrEqualStatus(current: string | null | undefined, incoming: string): boolean {
  const curRank = STATUS_RANK[String(current || '').toLowerCase()] || 0;
  const incRank = STATUS_RANK[String(incoming || '').toLowerCase()] || 0;
  return incRank >= curRank;
}

export async function matchGridRecordsByPhone(
  db: PrismaService,
  organizationId: string,
  phoneRaw: string,
): Promise<{
  linkedLeadId: string | null;
  linkedLeadName: string | null;
  linkedVendorId: string | null;
  linkedVendorName: string | null;
  linkedEmployeeId: string | null;
  linkedEmployeeName: string | null;
}> {
  const key = phoneMatchKey(phoneRaw);
  if (!key || !db?.resource?.findMany) {
    return {
      linkedLeadId: null,
      linkedLeadName: null,
      linkedVendorId: null,
      linkedVendorName: null,
      linkedEmployeeId: null,
      linkedEmployeeName: null,
    };
  }

  const [leads, vendors, employees] = await Promise.all([
    db.resource.findMany({ where: { organizationId, kind: 'leads', deletedAt: null }, select: { id: true, data: true } }),
    db.resource.findMany({ where: { organizationId, kind: 'vendors', deletedAt: null }, select: { id: true, data: true } }),
    db.resource.findMany({ where: { organizationId, kind: 'employees', deletedAt: null }, select: { id: true, data: true } }),
  ]);

  const leadMatches = leads.filter((l: any) => phoneMatchKey(l.data?.phone) === key || phoneMatchKey(l.data?.whatsapp) === key);
  const vendorMatches = vendors.filter((v: any) => phoneMatchKey(v.data?.phone) === key || phoneMatchKey(v.data?.altPhone) === key);
  const empMatches = employees.filter((e: any) => phoneMatchKey(e.data?.phone) === key);

  // Only auto-link when unambiguous (exactly 1 match)
  const lead = leadMatches.length === 1 ? leadMatches[0] : null;
  const vendor = vendorMatches.length === 1 ? vendorMatches[0] : null;
  const emp = empMatches.length === 1 ? empMatches[0] : null;

  return {
    linkedLeadId: lead?.id || null,
    linkedLeadName: lead ? String((lead.data as any)?.company || (lead.data as any)?.contactName || '') : null,
    linkedVendorId: vendor?.id || null,
    linkedVendorName: vendor ? String((vendor.data as any)?.name || '') : null,
    linkedEmployeeId: emp?.id || null,
    linkedEmployeeName: emp ? String((emp.data as any)?.name || '') : null,
  };
}

export async function upsertWhatsappContact(
  db: PrismaService,
  organizationId: string,
  input: {
    phone: string;
    displayName?: string | null;
    profileName?: string | null;
    linkedCustomerId?: string | null;
    linkedLeadId?: string | null;
    linkedVendorId?: string | null;
    linkedEmployeeId?: string | null;
    consentStatus?: 'unknown' | 'opted_in' | 'opted_out';
    optedOut?: boolean;
    tags?: string[];
    actorId?: string;
  },
): Promise<any | null> {
  if (!db?.resource?.findFirst || !db?.resource?.create) return null;
  const digits = normalizePhoneDigits(input.phone);
  if (!digits) return null;
  const e164 = normalizePhoneE164(digits);
  const actor = input.actorId || 'whatsapp-system';
  const now = new Date().toISOString();

  const existing = await db.resource.findFirst({
    where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONTACTS, code: digits, deletedAt: null },
  });

  if (existing) {
    const cur = (existing.data || {}) as Record<string, any>;
    const nextData = {
      ...cur,
      phoneDigits: digits,
      phoneNumber: e164,
      displayName: input.displayName || cur.displayName || input.profileName || cur.profileName || e164,
      profileName: input.profileName || cur.profileName || null,
      linkedCustomerId: input.linkedCustomerId !== undefined ? input.linkedCustomerId : cur.linkedCustomerId || null,
      linkedLeadId: input.linkedLeadId !== undefined ? input.linkedLeadId : cur.linkedLeadId || null,
      linkedVendorId: input.linkedVendorId !== undefined ? input.linkedVendorId : cur.linkedVendorId || null,
      linkedEmployeeId: input.linkedEmployeeId !== undefined ? input.linkedEmployeeId : cur.linkedEmployeeId || null,
      consentStatus: input.consentStatus || cur.consentStatus || 'unknown',
      optedOut: input.optedOut !== undefined ? input.optedOut : Boolean(cur.optedOut),
      optedOutAt: input.optedOut === true ? now : input.optedOut === false ? null : cur.optedOutAt || null,
      tags: Array.isArray(input.tags) ? input.tags : Array.isArray(cur.tags) ? cur.tags : [],
      updatedAt: now,
    };
    if (db.resource.update) {
      const updated = await db.resource.update({
        where: { id: existing.id },
        data: { data: nextData, updatedBy: actor, version: { increment: 1 } },
      });
      return { id: updated.id, ...nextData };
    }
    return { id: existing.id, ...nextData };
  }

  const matched = await matchGridRecordsByPhone(db, organizationId, digits);
  const data = {
    phoneDigits: digits,
    phoneNumber: e164,
    displayName: input.displayName || input.profileName || matched.linkedLeadName || matched.linkedVendorName || matched.linkedEmployeeName || e164,
    profileName: input.profileName || null,
    linkedCustomerId: input.linkedCustomerId || null,
    linkedLeadId: input.linkedLeadId || matched.linkedLeadId,
    linkedVendorId: input.linkedVendorId || matched.linkedVendorId,
    linkedEmployeeId: input.linkedEmployeeId || matched.linkedEmployeeId,
    consentStatus: input.consentStatus || 'unknown',
    optedOut: Boolean(input.optedOut),
    optedOutAt: input.optedOut ? now : null,
    tags: Array.isArray(input.tags) ? input.tags : [],
    createdAt: now,
    updatedAt: now,
  };

  try {
    const created = await db.resource.create({
      data: {
        organizationId,
        kind: WHATSAPP_RESOURCE_KINDS.CONTACTS,
        code: digits,
        createdBy: actor,
        updatedBy: actor,
        data,
      },
    });
    return { id: created.id, ...data };
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const retry = await db.resource.findFirst({
        where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONTACTS, code: digits, deletedAt: null },
      });
      return retry ? { id: retry.id, ...(retry.data as any) } : null;
    }
    throw err;
  }
}

export async function upsertWhatsappConversation(
  db: PrismaService,
  organizationId: string,
  contact: { id: string; phoneDigits: string; phoneNumber: string; displayName?: string | null; linkedLeadId?: string | null; linkedVendorId?: string | null; linkedEmployeeId?: string | null; linkedCustomerId?: string | null },
  opts: {
    phoneNumberId?: string | null;
    direction?: 'inbound' | 'outbound';
    preview?: string | null;
    messageTimestamp?: string;
    incrementUnread?: boolean;
    resetUnread?: boolean;
    assignedTo?: string | null;
    status?: 'open' | 'resolved';
    actorId?: string;
  } = {},
): Promise<any | null> {
  if (!db?.resource?.findFirst || !db?.resource?.create) return null;
  const code = contact.id;
  const now = opts.messageTimestamp || new Date().toISOString();
  const actor = opts.actorId || 'whatsapp-system';

  const existing = await db.resource.findFirst({
    where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONVERSATIONS, code, deletedAt: null },
  });

  if (existing) {
    const cur = (existing.data || {}) as Record<string, any>;
    const lastInboundAt = opts.direction === 'inbound' ? now : cur.lastInboundAt || null;
    const serviceWindowExpiresAt = lastInboundAt
      ? new Date(new Date(lastInboundAt).getTime() + 24 * 60 * 60 * 1000).toISOString()
      : cur.serviceWindowExpiresAt || null;
    const nextUnread = opts.resetUnread
      ? 0
      : opts.incrementUnread
        ? Number(cur.unreadCount || 0) + 1
        : Number(cur.unreadCount || 0);

    const nextData = {
      ...cur,
      contactId: contact.id,
      phoneDigits: contact.phoneDigits,
      phoneNumber: contact.phoneNumber,
      contactName: contact.displayName || cur.contactName || contact.phoneNumber,
      phoneNumberId: opts.phoneNumberId || cur.phoneNumberId || null,
      assignedTo: opts.assignedTo !== undefined ? opts.assignedTo : cur.assignedTo || null,
      status: opts.status || (opts.direction === 'inbound' ? 'open' : cur.status || 'open'),
      unreadCount: nextUnread,
      lastMessagePreview: opts.preview !== undefined ? String(opts.preview || '').slice(0, 180) : cur.lastMessagePreview || '',
      lastMessageAt: opts.preview !== undefined ? now : cur.lastMessageAt || now,
      lastMessageDirection: opts.direction || cur.lastMessageDirection || 'outbound',
      lastInboundAt,
      serviceWindowExpiresAt,
      linkedCustomerId: contact.linkedCustomerId ?? cur.linkedCustomerId ?? null,
      linkedLeadId: contact.linkedLeadId ?? cur.linkedLeadId ?? null,
      linkedVendorId: contact.linkedVendorId ?? cur.linkedVendorId ?? null,
      linkedEmployeeId: contact.linkedEmployeeId ?? cur.linkedEmployeeId ?? null,
      updatedAt: new Date().toISOString(),
    };
    if (db.resource.update) {
      const updated = await db.resource.update({
        where: { id: existing.id },
        data: { data: nextData, updatedBy: actor, version: { increment: 1 } },
      });
      return { id: updated.id, ...nextData };
    }
    return { id: existing.id, ...nextData };
  }

  const lastInboundAt = opts.direction === 'inbound' ? now : null;
  const serviceWindowExpiresAt = lastInboundAt
    ? new Date(new Date(lastInboundAt).getTime() + 24 * 60 * 60 * 1000).toISOString()
    : null;
  const data = {
    contactId: contact.id,
    phoneDigits: contact.phoneDigits,
    phoneNumber: contact.phoneNumber,
    contactName: contact.displayName || contact.phoneNumber,
    phoneNumberId: opts.phoneNumberId || null,
    assignedTo: opts.assignedTo || null,
    status: opts.status || 'open',
    unreadCount: opts.incrementUnread ? 1 : 0,
    lastMessagePreview: String(opts.preview || '').slice(0, 180),
    lastMessageAt: now,
    lastMessageDirection: opts.direction || 'outbound',
    lastInboundAt,
    serviceWindowExpiresAt,
    linkedCustomerId: contact.linkedCustomerId || null,
    linkedLeadId: contact.linkedLeadId || null,
    linkedVendorId: contact.linkedVendorId || null,
    linkedEmployeeId: contact.linkedEmployeeId || null,
    notes: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  try {
    const created = await db.resource.create({
      data: {
        organizationId,
        kind: WHATSAPP_RESOURCE_KINDS.CONVERSATIONS,
        code,
        createdBy: actor,
        updatedBy: actor,
        data,
      },
    });
    return { id: created.id, ...data };
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const retry = await db.resource.findFirst({
        where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONVERSATIONS, code, deletedAt: null },
      });
      return retry ? { id: retry.id, ...(retry.data as any) } : null;
    }
    throw err;
  }
}

export async function recordWhatsappMessage(
  db: PrismaService,
  organizationId: string,
  input: {
    localMessageId?: string;
    providerMessageId?: string | null;
    conversationId: string;
    contactId: string;
    phoneDigits: string;
    direction: 'inbound' | 'outbound';
    messageType: string;
    content: string;
    templateName?: string | null;
    templateLanguage?: string | null;
    templateParameters?: any;
    media?: { id?: string; url?: string; mimeType?: string; filename?: string; caption?: string } | null;
    status: WhatsappDeliveryStatus;
    sentAt?: string | null;
    deliveredAt?: string | null;
    readAt?: string | null;
    failedAt?: string | null;
    failureCode?: string | number | null;
    failureReason?: string | null;
    sourceModule?: string | null;
    relatedEntityId?: string | null;
    relatedEntityType?: string | null;
    automationId?: string | null;
    senderEmployeeId?: string | null;
    senderName?: string | null;
  },
): Promise<any | null> {
  if (!db?.resource?.create) return null;
  const localMessageId = input.localMessageId || randomUUID();
  const code = input.providerMessageId || localMessageId;
  const now = new Date().toISOString();
  const data = {
    localMessageId,
    providerMessageId: input.providerMessageId || null,
    conversationId: input.conversationId,
    contactId: input.contactId,
    phoneDigits: input.phoneDigits,
    direction: input.direction,
    messageType: input.messageType,
    content: input.content,
    templateName: input.templateName || null,
    templateLanguage: input.templateLanguage || null,
    templateParameters: input.templateParameters || null,
    media: input.media || null,
    status: input.status,
    sentAt: input.sentAt || (input.direction === 'inbound' ? now : null),
    deliveredAt: input.deliveredAt || null,
    readAt: input.readAt || null,
    failedAt: input.failedAt || null,
    failureCode: input.failureCode || null,
    failureReason: input.failureReason || null,
    sourceModule: input.sourceModule || 'whatsapp',
    relatedEntityId: input.relatedEntityId || null,
    relatedEntityType: input.relatedEntityType || null,
    automationId: input.automationId || null,
    senderEmployeeId: input.senderEmployeeId || null,
    senderName: input.senderName || null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    const created = await db.resource.create({
      data: {
        organizationId,
        kind: WHATSAPP_RESOURCE_KINDS.MESSAGES,
        code,
        ownerId: input.senderEmployeeId || null,
        parentId: input.conversationId,
        createdBy: input.senderEmployeeId || 'whatsapp-system',
        updatedBy: input.senderEmployeeId || 'whatsapp-system',
        data,
      },
    });
    return { id: created.id, ...data };
  } catch (err: any) {
    if (err?.code === 'P2002' && db.resource.findFirst) {
      const existing = await db.resource.findFirst({
        where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.MESSAGES, code, deletedAt: null },
      });
      return existing ? { id: existing.id, ...(existing.data as any) } : null;
    }
    throw err;
  }
}

export async function applyWhatsappStatusUpdate(
  db: PrismaService,
  organizationId: string,
  params: {
    providerMessageId: string;
    status: string;
    eventTimestamp: string | null;
    failureCode?: string | number | null;
    failureReason?: string | null;
  },
): Promise<{ updated: boolean; messageId: string | null }> {
  if (!db?.resource?.findMany || !db?.resource?.update) {
    return { updated: false, messageId: null };
  }
  const ts = params.eventTimestamp || new Date().toISOString();
  const normalizedStatus = String(params.status || '').toLowerCase();

  const existingByCode = await db.resource.findFirst({
    where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.MESSAGES, code: params.providerMessageId, deletedAt: null },
  });

  let target = existingByCode;
  if (!target) {
    const allMsgs = await db.resource.findMany({
      where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.MESSAGES, deletedAt: null },
    });
    target = allMsgs.find((m: any) => (m.data as any)?.providerMessageId === params.providerMessageId) || null;
  }

  if (!target) {
    return { updated: false, messageId: null };
  }

  const cur = (target.data || {}) as Record<string, any>;
  const next: Record<string, any> = { ...cur, updatedAt: new Date().toISOString() };

  if (normalizedStatus === 'failed') {
    // Do not downgrade already delivered/read messages if a spurious failure arrives
    if (!['delivered', 'read'].includes(String(cur.status || '').toLowerCase())) {
      next.status = 'failed';
    }
    next.failedAt = cur.failedAt || ts;
    next.failureCode = params.failureCode ?? cur.failureCode ?? null;
    next.failureReason = params.failureReason || cur.failureReason || 'Delivery failed';
  } else if (STATUS_RANK[normalizedStatus]) {
    if (isHigherOrEqualStatus(cur.status, normalizedStatus)) {
      next.status = normalizedStatus;
    }
    if (normalizedStatus === 'sent' && !cur.sentAt) next.sentAt = ts;
    if (normalizedStatus === 'delivered' && !cur.deliveredAt) next.deliveredAt = ts;
    if (normalizedStatus === 'read' && !cur.readAt) next.readAt = ts;
  }

  await db.resource.update({
    where: { id: target.id },
    data: { data: next, updatedBy: 'whatsapp-webhook', version: { increment: 1 } },
  });

  return { updated: true, messageId: target.id };
}
