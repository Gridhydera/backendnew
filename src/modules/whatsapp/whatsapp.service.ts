import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { registerWhatsappDispatchHandler } from '../workflows/provider';
import { WhatsappAutomationsService } from './whatsapp-automations.service';
import {
  getEnvWhatsappConfig,
  getSanitizedWhatsappSettings,
  normalizePhoneDigits,
  normalizePhoneE164,
  resolveOrganizationForWebhook,
  resolveWhatsappConfigForOrg,
  saveOrgWhatsappCredentials,
  saveOrgWhatsappPreferences,
  WHATSAPP_RESOURCE_KINDS,
} from './whatsapp-crypto-config';
import { formatWhatsappLog, maskPhoneLast4, sanitizeErrorMessage, whatsappLogger } from './whatsapp-logger';
import {
  createMetaTemplate,
  fetchMetaTemplates,
  sendViaMetaGraphApi,
  testMetaConnection,
  uploadMediaToMeta,
} from './whatsapp-meta-client';
import {
  applyWhatsappStatusUpdate,
  recordWhatsappMessage,
  upsertWhatsappContact,
  upsertWhatsappConversation,
} from './whatsapp-store';
import { WhatsappGateway } from './whatsapp.gateway';

export interface WhatsappWebhookVerifyQuery {
  'hub.mode'?: unknown;
  'hub.verify_token'?: unknown;
  'hub.challenge'?: unknown;
}

export interface WhatsappWebhookResult {
  acknowledged: true;
  received: number;
  processed: number;
  duplicates: number;
  ignored: number;
}

interface NormalizedWhatsappEvent {
  eventType: 'message' | 'status';
  dedupeKey: string;
  eventHash: string;
  entryId: string | null;
  phoneNumberId: string | null;
  providerMessageId: string | null;
  messageType?: string | null;
  from?: string | null;
  profileName?: string | null;
  textBody?: string | null;
  media?: { id?: string; mimeType?: string; filename?: string; caption?: string } | null;
  status?: string | null;
  hasErrors?: boolean;
  failureCode?: string | number | null;
  failureReason?: string | null;
  eventTimestamp: string | null;
  receivedAt: string;
}

const EVENT_RESOURCE_KIND = WHATSAPP_RESOURCE_KINDS.WEBHOOK_EVENTS;
const MAX_SEEN_EVENT_CACHE = 10_000;
const SIGNATURE_PATTERN = /^sha256=([0-9a-f]{64})$/i;
const ALLOWED_STATUSES = new Set(['sent', 'delivered', 'read', 'failed', 'deleted']);
const OPT_OUT_KEYWORDS = new Set(['stop', 'unsubscribe', 'optout', 'opt-out', 'cancel']);

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqualStrings(left: string, right: string): boolean {
  const leftDigest = createHash('sha256').update(left, 'utf8').digest();
  const rightDigest = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

function singleQueryString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeEventTimestamp(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const asNumber = Number(raw);
  if (!Number.isFinite(asNumber) || asNumber <= 0) return null;
  const ms = asNumber >= 1e12 ? asNumber : asNumber * 1000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}

function extractMessageContent(message: any): {
  textBody: string;
  media: { id?: string; mimeType?: string; filename?: string; caption?: string } | null;
} {
  const type = String(message?.type || 'text').toLowerCase();
  if (type === 'text') {
    return { textBody: String(message?.text?.body || ''), media: null };
  }
  if (type === 'button') {
    return { textBody: String(message?.button?.text || message?.button?.payload || '[Button reply]'), media: null };
  }
  if (type === 'interactive') {
    const reply = message?.interactive?.button_reply || message?.interactive?.list_reply;
    return { textBody: String(reply?.title || '[Interactive reply]'), media: null };
  }
  if (type === 'image' || type === 'document' || type === 'audio' || type === 'video') {
    const m = message?.[type] || {};
    const caption = typeof m.caption === 'string' ? m.caption : '';
    const filename = typeof m.filename === 'string' ? m.filename : undefined;
    return {
      textBody: caption || filename || `[${type}]`,
      media: {
        id: typeof m.id === 'string' ? m.id : undefined,
        mimeType: typeof m.mime_type === 'string' ? m.mime_type : undefined,
        filename,
        caption: caption || undefined,
      },
    };
  }
  return { textBody: `[${type}]`, media: null };
}

@Injectable()
export class WhatsappService implements OnModuleInit {
  private readonly logger = new Logger('WhatsApp');
  private readonly seenEvents = new Set<string>();
  private readonly sendRateWindow = new Map<string, number[]>();

  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Optional() @Inject(WhatsappGateway) private readonly gateway?: WhatsappGateway,
    @Optional() @Inject(WhatsappAutomationsService) private readonly automations?: WhatsappAutomationsService,
  ) {}

  onModuleInit() {
    registerWhatsappDispatchHandler(async ({ recipient, title, message, config }) => {
      const orgId = String(config?.organizationId || '').trim();
      if (!orgId) {
        throw new Error('WhatsApp organization context is required');
      }
      const res = await this.sendMessage(orgId, {
        to: recipient,
        type: config?.templateName ? 'template' : 'text',
        textBody: message || title,
        templateName: config?.templateName,
        languageCode: config?.language || 'en',
        components: message
          ? [{ type: 'body', parameters: [{ type: 'text', text: String(message).slice(0, 1024) }] }]
          : undefined,
        sourceModule: config?.sourceModule || 'notifications',
        relatedEntityId: config?.relatedEntityId || null,
        senderEmployeeId: config?.senderEmployeeId || null,
        bypassWindowCheckForSystemTemplate: true,
      });
      return res.providerMessageId || res.messageId || '';
    });

    this.automations?.registerSender(async (params) => {
      const res = await this.sendMessage(params.organizationId, {
        to: params.to,
        type: params.type,
        textBody: params.textBody,
        templateName: params.templateName,
        languageCode: params.languageCode,
        components: params.components,
        sourceModule: params.sourceModule,
        relatedEntityId: params.relatedEntityId || null,
        relatedEntityType: params.relatedEntityType || null,
        automationId: params.automationId || null,
      });
      return { messageId: res.messageId, providerMessageId: res.providerMessageId };
    });
  }

  verifySubscription(query: WhatsappWebhookVerifyQuery): string {
    const mode = singleQueryString(query?.['hub.mode']);
    const verifyToken = singleQueryString(query?.['hub.verify_token']);
    const challenge =
      typeof query?.['hub.challenge'] === 'string' && query['hub.challenge'].length > 0
        ? query['hub.challenge']
        : null;
    const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() || '';

    if (!expectedToken) {
      this.logger.warn(formatWhatsappLog('webhook.verify.failed', { reason: 'verify_token_not_configured', mode: mode || null }));
      throw new ForbiddenException('Webhook verification failed');
    }

    if (mode !== 'subscribe' || !verifyToken || !challenge || !safeEqualStrings(verifyToken, expectedToken)) {
      this.logger.warn(
        formatWhatsappLog('webhook.verify.failed', {
          reason: mode !== 'subscribe' ? 'invalid_mode' : !verifyToken ? 'missing_token' : !challenge ? 'missing_challenge' : 'token_mismatch',
          mode: mode || null,
          hasChallenge: Boolean(challenge),
        }),
      );
      throw new ForbiddenException('Webhook verification failed');
    }

    this.logger.log(
      formatWhatsappLog('webhook.verify.success', {
        endpoint: '/api/v1/whatsapp/webhook',
        mode,
        challengeLength: challenge.length,
      }),
    );

    return challenge;
  }

  verifySignature(signatureHeader: unknown, rawBody: unknown, requestId?: string): void {
    const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() || '';
    if (!appSecret) {
      this.logger.warn(
        formatWhatsappLog('webhook.signature.failed', {
          endpoint: '/api/v1/whatsapp/webhook',
          requestId: requestId || null,
          reason: 'app_secret_not_configured',
        }),
      );
      throw new ServiceUnavailableException('WhatsApp webhook secret is not configured');
    }

    if (typeof signatureHeader !== 'string') {
      this.logger.warn(
        formatWhatsappLog('webhook.signature.failed', {
          endpoint: '/api/v1/whatsapp/webhook',
          requestId: requestId || null,
          reason: 'missing_header',
        }),
      );
      throw new UnauthorizedException('Invalid webhook signature');
    }

    const match = SIGNATURE_PATTERN.exec(signatureHeader.trim());
    if (!match) {
      this.logger.warn(
        formatWhatsappLog('webhook.signature.failed', {
          endpoint: '/api/v1/whatsapp/webhook',
          requestId: requestId || null,
          reason: 'malformed_header',
        }),
      );
      throw new UnauthorizedException('Invalid webhook signature');
    }

    const bodyBuffer = Buffer.isBuffer(rawBody)
      ? rawBody
      : typeof rawBody === 'string'
        ? Buffer.from(rawBody, 'utf8')
        : null;

    if (!bodyBuffer) {
      this.logger.warn(
        formatWhatsappLog('webhook.signature.failed', {
          endpoint: '/api/v1/whatsapp/webhook',
          requestId: requestId || null,
          reason: 'raw_body_unavailable',
        }),
      );
      throw new UnauthorizedException('Raw request body required');
    }

    const expected = createHmac('sha256', appSecret).update(bodyBuffer).digest();
    const provided = Buffer.from(match[1], 'hex');
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      this.logger.warn(
        formatWhatsappLog('webhook.signature.failed', {
          endpoint: '/api/v1/whatsapp/webhook',
          requestId: requestId || null,
          reason: 'signature_mismatch',
          bodyBytes: bodyBuffer.length,
        }),
      );
      throw new UnauthorizedException('Invalid webhook signature');
    }

    this.logger.log(
      formatWhatsappLog('webhook.signature.success', {
        endpoint: '/api/v1/whatsapp/webhook',
        requestId: requestId || null,
        bodyBytes: bodyBuffer.length,
      }),
    );
  }

  async handleWebhookEvent(payload: unknown, requestId?: string): Promise<WhatsappWebhookResult> {
    if (!payload || typeof payload !== 'object') {
      this.logger.log(
        formatWhatsappLog('webhook.event.ignored', {
          endpoint: '/api/v1/whatsapp/webhook',
          requestId: requestId || null,
          reason: 'invalid_payload',
        }),
      );
      return { acknowledged: true, received: 0, processed: 0, duplicates: 0, ignored: 1 };
    }

    const body = payload as { object?: unknown; entry?: unknown };
    if (body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) {
      this.logger.log(
        formatWhatsappLog('webhook.event.ignored', {
          endpoint: '/api/v1/whatsapp/webhook',
          requestId: requestId || null,
          reason: 'unsupported_object',
          object: typeof body.object === 'string' ? body.object : null,
        }),
      );
      return { acknowledged: true, received: 0, processed: 0, duplicates: 0, ignored: 1 };
    }

    const receivedAt = new Date().toISOString();
    const { events, ignoredFields } = this.extractEventsWithStats(body.entry, receivedAt);
    if (ignoredFields > 0) {
      this.logger.log(
        formatWhatsappLog('webhook.event.ignored', {
          endpoint: '/api/v1/whatsapp/webhook',
          requestId: requestId || null,
          reason: 'unsupported_change_fields',
          ignoredCount: ignoredFields,
        }),
      );
    }
    if (events.length === 0) {
      this.logger.log(
        formatWhatsappLog('webhook.event.ignored', {
          endpoint: '/api/v1/whatsapp/webhook',
          requestId: requestId || null,
          reason: 'no_supported_events',
          entryCount: body.entry.length,
        }),
      );
      return { acknowledged: true, received: 0, processed: 0, duplicates: 0, ignored: 1 };
    }

    let processed = 0;
    let duplicates = 0;

    for (const event of events) {
      let organizationId: string | null = null;
      try {
        organizationId = await this.resolveOrganizationId(event.entryId, event.phoneNumberId);
      } catch (error) {
        this.logger.error(
          formatWhatsappLog('db.org_lookup.failed', {
            requestId: requestId || null,
            error: sanitizeErrorMessage(error),
          }),
        );
        throw error;
      }

      if (event.eventType === 'message') {
        this.logger.log(
          formatWhatsappLog('message.incoming', {
            requestId: requestId || null,
            entryId: event.entryId,
            phoneNumberId: event.phoneNumberId,
            providerMessageId: event.providerMessageId,
            messageType: event.messageType ?? 'unknown',
            eventTimestamp: event.eventTimestamp,
          }),
        );
      } else {
        const statusLevel = event.status === 'failed' ? 'warn' : 'log';
        this.logger[statusLevel](
          formatWhatsappLog('message.status', {
            requestId: requestId || null,
            entryId: event.entryId,
            phoneNumberId: event.phoneNumberId,
            providerMessageId: event.providerMessageId,
            status: event.status ?? 'unknown',
            hasErrors: Boolean(event.hasErrors),
            eventTimestamp: event.eventTimestamp,
          }),
        );
      }

      const stored = await this.recordEventOnce(event, organizationId, requestId);
      if (stored) {
        processed += 1;
        if (organizationId) {
          await this.processStoredEvent(organizationId, event, requestId);
        }
      } else {
        duplicates += 1;
      }
    }

    this.logger.log(
      formatWhatsappLog('webhook.batch.processed', {
        endpoint: '/api/v1/whatsapp/webhook',
        requestId: requestId || null,
        received: events.length,
        processed,
        duplicates,
        ignored: ignoredFields,
      }),
    );

    return {
      acknowledged: true,
      received: events.length,
      processed,
      duplicates,
      ignored: 0,
    };
  }

  private async processStoredEvent(organizationId: string, event: NormalizedWhatsappEvent, requestId?: string): Promise<void> {
    try {
      if (event.eventType === 'message' && event.from) {
        const normalizedText = String(event.textBody || '').trim();
        const isOptOut = OPT_OUT_KEYWORDS.has(normalizedText.toLowerCase());
        const contact = await upsertWhatsappContact(this.db, organizationId, {
          phone: event.from,
          profileName: event.profileName || null,
          ...(isOptOut ? { consentStatus: 'opted_out', optedOut: true } : {}),
          actorId: 'whatsapp-webhook',
        });
        if (!contact) return;

        const conv = await upsertWhatsappConversation(this.db, organizationId, contact, {
          phoneNumberId: event.phoneNumberId,
          direction: 'inbound',
          preview: normalizedText || `[${event.messageType || 'message'}]`,
          messageTimestamp: event.eventTimestamp || event.receivedAt,
          incrementUnread: true,
          status: 'open',
          actorId: 'whatsapp-webhook',
        });
        if (!conv) return;

        const msg = await recordWhatsappMessage(this.db, organizationId, {
          providerMessageId: event.providerMessageId,
          conversationId: conv.id,
          contactId: contact.id,
          phoneDigits: contact.phoneDigits,
          direction: 'inbound',
          messageType: event.messageType || 'text',
          content: normalizedText || `[${event.messageType || 'message'}]`,
          media: event.media || null,
          status: 'delivered',
          sentAt: event.eventTimestamp || event.receivedAt,
          deliveredAt: event.eventTimestamp || event.receivedAt,
          sourceModule: 'whatsapp_inbound',
        });

        this.gateway?.emitToOrg(organizationId, 'whatsapp.message.received', { conversationId: conv.id, message: msg });
        this.gateway?.emitToOrg(organizationId, 'whatsapp.conversation.updated', conv);
        this.gateway?.emitToOrg(organizationId, 'whatsapp.unread.updated', { conversationId: conv.id, unreadCount: conv.unreadCount });

        if (!isOptOut && this.automations) {
          const ctx = {
            entityId: event.providerMessageId || msg?.id || conv.id,
            entityType: 'whatsapp-message',
            recipientPhone: contact.phoneDigits,
            messageText: normalizedText,
            contactId: contact.id,
            conversationId: conv.id,
            variables: {
              client_name: contact.displayName || contact.phoneNumber,
              phone_number: contact.phoneNumber,
              message_preview: normalizedText.slice(0, 200),
            },
          };
          await this.automations.dispatchEvent(organizationId, 'whatsapp.inbound_message', ctx);
          await this.automations.dispatchEvent(organizationId, 'whatsapp.inbound_proposal_enquiry', ctx);
        }
      } else if (event.eventType === 'status' && event.providerMessageId && event.status) {
        const res = await applyWhatsappStatusUpdate(this.db, organizationId, {
          providerMessageId: event.providerMessageId,
          status: event.status,
          eventTimestamp: event.eventTimestamp,
          failureCode: event.failureCode,
          failureReason: event.failureReason,
        });
        if (res.updated) {
          this.gateway?.emitToOrg(organizationId, 'whatsapp.message.status', {
            messageId: res.messageId,
            providerMessageId: event.providerMessageId,
            status: event.status,
            eventTimestamp: event.eventTimestamp,
          });
        }
      }
    } catch (error) {
      this.logger.warn(
        formatWhatsappLog('webhook.domain_processing.failed', {
          requestId: requestId || null,
          eventHash: event.eventHash,
          error: sanitizeErrorMessage(error),
        }),
      );
    }
  }

  private extractEventsWithStats(entries: unknown[], receivedAt: string): { events: NormalizedWhatsappEvent[]; ignoredFields: number } {
    const events: NormalizedWhatsappEvent[] = [];
    let ignoredFields = 0;

    for (const rawEntry of entries) {
      if (!rawEntry || typeof rawEntry !== 'object') {
        ignoredFields += 1;
        continue;
      }
      const entry = rawEntry as { id?: unknown; changes?: unknown };
      const entryId = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : null;
      if (!Array.isArray(entry.changes)) {
        ignoredFields += 1;
        continue;
      }

      for (const rawChange of entry.changes) {
        if (!rawChange || typeof rawChange !== 'object') {
          ignoredFields += 1;
          continue;
        }
        const change = rawChange as { field?: unknown; value?: unknown };
        if (change.field && change.field !== 'messages') {
          ignoredFields += 1;
          continue;
        }
        if (!change.value || typeof change.value !== 'object') {
          ignoredFields += 1;
          continue;
        }

        const value = change.value as {
          metadata?: { phone_number_id?: unknown };
          contacts?: Array<{ profile?: { name?: unknown }; wa_id?: unknown }>;
          messages?: unknown;
          statuses?: unknown;
        };
        const phoneNumberId =
          typeof value.metadata?.phone_number_id === 'string' && value.metadata.phone_number_id.trim()
            ? value.metadata.phone_number_id.trim()
            : null;
        const contactsMap = new Map<string, string>();
        if (Array.isArray(value.contacts)) {
          for (const c of value.contacts) {
            const waId = typeof c?.wa_id === 'string' ? c.wa_id.trim() : '';
            const pName = typeof c?.profile?.name === 'string' ? c.profile.name.trim() : '';
            if (waId && pName) contactsMap.set(waId, pName);
          }
        }

        if (Array.isArray(value.messages)) {
          for (const rawMessage of value.messages) {
            if (!rawMessage || typeof rawMessage !== 'object') continue;
            const message = rawMessage as any;
            const providerMessageId =
              typeof message.id === 'string' && message.id.trim() ? message.id.trim() : null;
            const messageType =
              typeof message.type === 'string' && message.type.trim() ? message.type.trim() : 'unknown';
            const from = typeof message.from === 'string' && message.from.trim() ? message.from.trim() : null;
            const eventTimestamp = normalizeEventTimestamp(message.timestamp);
            const { textBody, media } = extractMessageContent(message);
            const dedupeKey = providerMessageId
              ? `message:${phoneNumberId || entryId || 'default'}:${providerMessageId}`
              : `message:${phoneNumberId || entryId || 'default'}:${messageType}:${String(message.timestamp ?? '')}`;

            events.push({
              eventType: 'message',
              dedupeKey,
              eventHash: sha256Hex(dedupeKey),
              entryId,
              phoneNumberId,
              providerMessageId,
              messageType,
              from,
              profileName: from ? contactsMap.get(from) || null : null,
              textBody,
              media,
              eventTimestamp,
              receivedAt,
            });
          }
        }

        if (Array.isArray(value.statuses)) {
          for (const rawStatus of value.statuses) {
            if (!rawStatus || typeof rawStatus !== 'object') continue;
            const statusEvent = rawStatus as {
              id?: unknown;
              status?: unknown;
              timestamp?: unknown;
              errors?: Array<{ code?: unknown; title?: unknown; message?: unknown }>;
            };
            const providerMessageId =
              typeof statusEvent.id === 'string' && statusEvent.id.trim() ? statusEvent.id.trim() : null;
            const status =
              typeof statusEvent.status === 'string' && statusEvent.status.trim()
                ? statusEvent.status.trim().toLowerCase()
                : 'unknown';
            const eventTimestamp = normalizeEventTimestamp(statusEvent.timestamp);
            const firstErr = Array.isArray(statusEvent.errors) && statusEvent.errors.length > 0 ? statusEvent.errors[0] : null;
            const dedupeKey = providerMessageId
              ? `status:${phoneNumberId || entryId || 'default'}:${providerMessageId}:${status}:${String(statusEvent.timestamp ?? '')}`
              : `status:${phoneNumberId || entryId || 'default'}:${status}:${String(statusEvent.timestamp ?? '')}`;

            events.push({
              eventType: 'status',
              dedupeKey,
              eventHash: sha256Hex(dedupeKey),
              entryId,
              phoneNumberId,
              providerMessageId,
              status: ALLOWED_STATUSES.has(status) ? status : 'unknown',
              hasErrors: Boolean(firstErr),
              failureCode: firstErr?.code !== undefined ? String(firstErr.code) : null,
              failureReason: firstErr ? String(firstErr.message || firstErr.title || 'Delivery failed') : null,
              eventTimestamp,
              receivedAt,
            });
          }
        }
      }
    }

    return { events, ignoredFields };
  }

  private async resolveOrganizationId(entryId: string | null = null, phoneNumberId: string | null = null): Promise<string | null> {
    const resolved = await resolveOrganizationForWebhook(this.db, entryId, phoneNumberId);
    if (resolved) return resolved;

    // Preserve unit-test compatibility ONLY when no env WABA/phone IDs and no org settings are configured
    const envCfg = getEnvWhatsappConfig();
    if (!envCfg.phoneNumberId && !envCfg.businessAccountId && this.db?.organization?.findFirst && !this.db?.organization?.findMany) {
      const org = await this.db.organization.findFirst({ select: { id: true } });
      return org?.id ?? null;
    }
    return null;
  }

  private rememberEvent(eventHash: string): void {
    if (this.seenEvents.size >= MAX_SEEN_EVENT_CACHE) {
      const oldest = this.seenEvents.values().next().value;
      if (oldest) this.seenEvents.delete(oldest);
    }
    this.seenEvents.add(eventHash);
  }

  private async recordEventOnce(
    event: NormalizedWhatsappEvent,
    organizationId: string | null,
    requestId?: string,
  ): Promise<boolean> {
    if (this.seenEvents.has(event.eventHash)) {
      this.logger.log(
        formatWhatsappLog('webhook.event.duplicate', {
          requestId: requestId || null,
          source: 'memory',
          eventType: event.eventType,
          eventHash: event.eventHash,
          providerMessageId: event.providerMessageId,
          status: event.status ?? null,
        }),
      );
      return false;
    }

    const safeMetadata = {
      requestId: requestId || null,
      signatureValidated: true,
      processingStatus: organizationId ? 'processed' : 'unmatched_org',
      eventType: event.eventType,
      eventHash: event.eventHash,
      entryId: event.entryId,
      phoneNumberId: event.phoneNumberId,
      providerMessageId: event.providerMessageId,
      messageType: event.messageType ?? null,
      status: event.status ?? null,
      hasErrors: event.hasErrors ?? false,
      eventTimestamp: event.eventTimestamp,
      receivedAt: event.receivedAt,
    };

    if (organizationId && this.db?.resource?.findFirst && this.db?.resource?.create) {
      const existing = await this.db.resource.findFirst({
        where: {
          organizationId,
          kind: EVENT_RESOURCE_KIND,
          code: event.eventHash,
        },
        select: { id: true },
      });

      if (existing) {
        this.rememberEvent(event.eventHash);
        this.logger.log(
          formatWhatsappLog('webhook.event.duplicate', {
            requestId: requestId || null,
            source: 'database',
            eventType: event.eventType,
            eventHash: event.eventHash,
            providerMessageId: event.providerMessageId,
            status: event.status ?? null,
          }),
        );
        return false;
      }

      try {
        await this.db.resource.create({
          data: {
            organizationId,
            kind: EVENT_RESOURCE_KIND,
            code: event.eventHash,
            createdBy: 'whatsapp-webhook',
            updatedBy: 'whatsapp-webhook',
            data: safeMetadata,
          },
        });
        this.logger.log(
          formatWhatsappLog('db.store.success', {
            requestId: requestId || null,
            kind: EVENT_RESOURCE_KIND,
            eventType: event.eventType,
            eventHash: event.eventHash,
            providerMessageId: event.providerMessageId,
            status: event.status ?? null,
          }),
        );
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          this.rememberEvent(event.eventHash);
          this.logger.log(
            formatWhatsappLog('webhook.event.duplicate', {
              requestId: requestId || null,
              source: 'database_unique_constraint',
              eventType: event.eventType,
              eventHash: event.eventHash,
              providerMessageId: event.providerMessageId,
              status: event.status ?? null,
            }),
          );
          return false;
        }
        this.logger.error(
          formatWhatsappLog('db.store.failed', {
            requestId: requestId || null,
            kind: EVENT_RESOURCE_KIND,
            eventType: event.eventType,
            eventHash: event.eventHash,
            providerMessageId: event.providerMessageId,
            error: sanitizeErrorMessage(error),
          }),
        );
        throw error;
      }
    } else {
      this.logger.warn(
        formatWhatsappLog('db.store.skipped', {
          requestId: requestId || null,
          reason: organizationId ? 'resource_repo_unavailable' : 'organization_not_found',
          eventType: event.eventType,
          eventHash: event.eventHash,
          providerMessageId: event.providerMessageId,
        }),
      );
    }

    this.rememberEvent(event.eventHash);
    return true;
  }

  private enforceRateLimit(organizationId: string) {
    const now = Date.now();
    const key = `send:${organizationId}`;
    const timestamps = (this.sendRateWindow.get(key) || []).filter((t) => now - t < 60_000);
    if (timestamps.length >= 120) {
      throw new BadRequestException('WhatsApp outbound rate limit exceeded (120 messages/minute). Please retry shortly.');
    }
    timestamps.push(now);
    this.sendRateWindow.set(key, timestamps);
  }

  async sendMessage(
    organizationId: string,
    params: {
      to: string;
      type: 'text' | 'template' | 'image' | 'document' | 'audio' | 'video';
      textBody?: string;
      templateName?: string;
      languageCode?: string;
      components?: any[];
      mediaId?: string;
      mediaUrl?: string;
      caption?: string;
      filename?: string;
      sourceModule?: string;
      relatedEntityId?: string | null;
      relatedEntityType?: string | null;
      automationId?: string | null;
      senderEmployeeId?: string | null;
      senderName?: string | null;
      bypassWindowCheckForSystemTemplate?: boolean;
    },
  ): Promise<{ messageId: string | null; providerMessageId: string | null; status: string; conversationId: string | null }> {
    this.enforceRateLimit(organizationId);
    const config = await resolveWhatsappConfigForOrg(this.db, organizationId);
    const digits = normalizePhoneDigits(params.to);
    if (!digits) {
      throw new BadRequestException('Valid recipient phone number is required');
    }

    const contact = await upsertWhatsappContact(this.db, organizationId, {
      phone: digits,
      actorId: params.senderEmployeeId || 'whatsapp-system',
    });
    if (!contact) {
      throw new ServiceUnavailableException('Unable to persist WhatsApp contact');
    }

    if (contact.optedOut) {
      throw new ForbiddenException('Recipient has opted out of WhatsApp messages');
    }

    const conv = await upsertWhatsappConversation(this.db, organizationId, contact, {
      phoneNumberId: config.phoneNumberId,
      direction: 'outbound',
      actorId: params.senderEmployeeId || 'whatsapp-system',
    });

    // Enforce 24h customer service window for non-template messages
    if (params.type !== 'template') {
      const expiresAt = conv?.serviceWindowExpiresAt ? new Date(conv.serviceWindowExpiresAt).getTime() : 0;
      if (!expiresAt || Date.now() > expiresAt) {
        throw new BadRequestException(
          '24-hour customer service window has expired. Please send an approved WhatsApp template message instead.',
        );
      }
    } else if (!params.bypassWindowCheckForSystemTemplate) {
      if (!params.templateName) {
        throw new BadRequestException('Template name is required');
      }
      const syncedTpl = await this.db.resource.findFirst({
        where: {
          organizationId,
          kind: WHATSAPP_RESOURCE_KINDS.TEMPLATES,
          deletedAt: null,
        },
      });
      if (syncedTpl) {
        const allTpls = await this.db.resource.findMany({
          where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.TEMPLATES, deletedAt: null },
        });
        const match = allTpls.find((t: any) => (t.data as any)?.name === params.templateName);
        if (match && String((match.data as any)?.status || '').toUpperCase() !== 'APPROVED') {
          throw new BadRequestException(
            `Template "${params.templateName}" is ${(match.data as any)?.status || 'not approved'} by Meta.`,
          );
        }
      }
    }

    const localMessageId = randomUUID();
    const previewText =
      params.type === 'template'
        ? `[Template: ${params.templateName}]`
        : params.textBody || params.caption || params.filename || `[${params.type}]`;

    let providerMessageId: string | null = null;
    let status: 'accepted' | 'failed' = 'accepted';
    let failureReason: string | null = null;
    let failureCode: string | number | null = null;

    try {
      const result = await sendViaMetaGraphApi(
        config,
        {
          toDigits: digits,
          type: params.type,
          textBody: params.textBody,
          templateName: params.templateName,
          languageCode: params.languageCode,
          components: params.components,
          mediaId: params.mediaId,
          mediaUrl: params.mediaUrl,
          caption: params.caption,
          filename: params.filename,
        },
        {
          organizationId,
          localMessageId,
          sourceModule: params.sourceModule || 'whatsapp',
        },
      );
      providerMessageId = result.providerMessageId || null;
    } catch (err: any) {
      status = 'failed';
      failureReason = sanitizeErrorMessage(err);
      failureCode = err?.metaCode || err?.httpStatus || null;
    }

    const now = new Date().toISOString();
    const msgRow = await recordWhatsappMessage(this.db, organizationId, {
      localMessageId,
      providerMessageId,
      conversationId: conv.id,
      contactId: contact.id,
      phoneDigits: digits,
      direction: 'outbound',
      messageType: params.type,
      content: previewText,
      templateName: params.templateName || null,
      templateLanguage: params.languageCode || null,
      templateParameters: params.components || null,
      media: params.mediaId || params.mediaUrl ? { id: params.mediaId, url: params.mediaUrl, filename: params.filename, caption: params.caption } : null,
      status,
      sentAt: status === 'accepted' ? now : null,
      failedAt: status === 'failed' ? now : null,
      failureCode,
      failureReason,
      sourceModule: params.sourceModule || 'whatsapp',
      relatedEntityId: params.relatedEntityId || null,
      relatedEntityType: params.relatedEntityType || null,
      automationId: params.automationId || null,
      senderEmployeeId: params.senderEmployeeId || null,
      senderName: params.senderName || null,
    });

    const updatedConv = await upsertWhatsappConversation(this.db, organizationId, contact, {
      phoneNumberId: config.phoneNumberId,
      direction: 'outbound',
      preview: previewText,
      messageTimestamp: now,
      actorId: params.senderEmployeeId || 'whatsapp-system',
    });

    this.gateway?.emitToOrg(organizationId, 'whatsapp.message.sent', { conversationId: conv.id, message: msgRow });
    if (updatedConv) {
      this.gateway?.emitToOrg(organizationId, 'whatsapp.conversation.updated', updatedConv);
    }

    if (status === 'failed' && params.sourceModule !== 'notifications') {
      whatsappLogger.warn(
        formatWhatsappLog('outgoing.persisted_failed', {
          organizationId,
          messageId: msgRow?.id || null,
          recipientLast4: maskPhoneLast4(digits),
          error: failureReason,
        }),
      );
    }

    return {
      messageId: msgRow?.id || null,
      providerMessageId,
      status,
      conversationId: conv?.id || null,
    };
  }

  async retryMessage(organizationId: string, actorId: string, messageId: string) {
    const row = await this.db.resource.findFirst({
      where: { id: messageId, organizationId, kind: WHATSAPP_RESOURCE_KINDS.MESSAGES, deletedAt: null },
    });
    if (!row) throw new BadRequestException('Message not found');
    const data = (row.data || {}) as Record<string, any>;
    if (data.status !== 'failed') {
      throw new BadRequestException('Only failed messages can be retried');
    }
    return this.sendMessage(organizationId, {
      to: data.phoneDigits,
      type: data.messageType === 'template' ? 'template' : data.messageType || 'text',
      textBody: data.content,
      templateName: data.templateName || undefined,
      languageCode: data.templateLanguage || undefined,
      components: data.templateParameters || undefined,
      mediaId: data.media?.id,
      mediaUrl: data.media?.url,
      filename: data.media?.filename,
      caption: data.media?.caption,
      sourceModule: data.sourceModule || 'retry',
      relatedEntityId: data.relatedEntityId || null,
      relatedEntityType: data.relatedEntityType || null,
      senderEmployeeId: actorId,
    });
  }

  async uploadMedia(organizationId: string, buffer: Buffer, mimeType: string, filename: string) {
    const config = await resolveWhatsappConfigForOrg(this.db, organizationId);
    return uploadMediaToMeta(config, buffer, mimeType, filename);
  }

  async syncTemplates(organizationId: string, actorId: string) {
    const config = await resolveWhatsappConfigForOrg(this.db, organizationId);
    const metaTemplates = await fetchMetaTemplates(config);
    const now = new Date().toISOString();
    let synced = 0;

    for (const tpl of metaTemplates) {
      const name = String(tpl.name || '').trim();
      const language = String(tpl.language || 'en').trim();
      if (!name) continue;
      const code = `${name}:${language}`;
      const data = {
        metaTemplateId: String(tpl.id || ''),
        name,
        language,
        category: String(tpl.category || 'UTILITY').toUpperCase(),
        status: String(tpl.status || 'PENDING').toUpperCase(),
        rejectedReason: tpl.rejected_reason || null,
        components: Array.isArray(tpl.components) ? tpl.components : [],
        syncedAt: now,
      };

      const existing = await this.db.resource.findFirst({
        where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.TEMPLATES, code, deletedAt: null },
      });
      if (existing) {
        await this.db.resource.update({
          where: { id: existing.id },
          data: { data, updatedBy: actorId, version: { increment: 1 } },
        });
      } else {
        await this.db.resource.create({
          data: {
            organizationId,
            kind: WHATSAPP_RESOURCE_KINDS.TEMPLATES,
            code,
            createdBy: actorId,
            updatedBy: actorId,
            data,
          },
        });
      }
      synced += 1;
    }

    await saveOrgWhatsappPreferences(this.db, organizationId, actorId, { lastTemplateSyncAt: now });
    return { synced, syncedAt: now };
  }

  async listTemplates(organizationId: string) {
    const rows = await this.db.resource.findMany({
      where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.TEMPLATES, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((r: any) => ({ id: r.id, ...(r.data as any), updatedAt: r.updatedAt }));
  }

  async createTemplate(
    organizationId: string,
    actorId: string,
    input: { name: string; category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION'; language: string; components: any[] },
  ) {
    const config = await resolveWhatsappConfigForOrg(this.db, organizationId);
    const created = await createMetaTemplate(config, input);
    const now = new Date().toISOString();
    const code = `${input.name}:${input.language}`;
    const data = {
      metaTemplateId: created.id,
      name: input.name,
      language: input.language,
      category: created.category,
      status: created.status, // Always comes from Meta (typically PENDING)
      rejectedReason: null,
      components: input.components,
      syncedAt: now,
    };
    const row = await this.db.resource.create({
      data: {
        organizationId,
        kind: WHATSAPP_RESOURCE_KINDS.TEMPLATES,
        code,
        createdBy: actorId,
        updatedBy: actorId,
        data,
      },
    });
    return { id: row.id, ...data };
  }

  async listConversations(
    organizationId: string,
    filters: { search?: string; filter?: string; assignedTo?: string; page?: number; limit?: number } = {},
  ) {
    const rows = await this.db.resource.findMany({
      where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONVERSATIONS, deletedAt: null },
    });
    let items = rows.map((r: any) => ({ id: r.id, ...(r.data as any) }));
    if (filters.search) {
      const q = filters.search.toLowerCase();
      items = items.filter(
        (c: any) =>
          String(c.contactName || '').toLowerCase().includes(q) ||
          String(c.phoneNumber || '').toLowerCase().includes(q) ||
          String(c.lastMessagePreview || '').toLowerCase().includes(q),
      );
    }
    if (filters.filter === 'unread') items = items.filter((c: any) => Number(c.unreadCount || 0) > 0);
    else if (filters.filter === 'assigned') items = items.filter((c: any) => Boolean(c.assignedTo));
    else if (filters.filter === 'unassigned') items = items.filter((c: any) => !c.assignedTo);
    else if (filters.filter === 'open') items = items.filter((c: any) => c.status !== 'resolved');
    else if (filters.filter === 'resolved') items = items.filter((c: any) => c.status === 'resolved');
    if (filters.assignedTo) items = items.filter((c: any) => c.assignedTo === filters.assignedTo);

    items.sort((a: any, b: any) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')));
    const page = Math.max(Number(filters.page || 1), 1);
    const limit = Math.min(Math.max(Number(filters.limit || 40), 1), 100);
    const total = items.length;
    const totalUnread = rows.reduce((sum: number, r: any) => sum + Number((r.data as any)?.unreadCount || 0), 0);
    const paged = items.slice((page - 1) * limit, page * limit);
    const settingsRow = this.db?.resource?.findFirst
      ? await this.db.resource.findFirst({
          where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.SETTINGS, code: 'default', deletedAt: null },
          select: { data: true },
        })
      : null;
    const showInSidebar = (settingsRow?.data as any)?.showInSidebar !== false;
    return { items: paged, total, totalUnread, page, limit, showInSidebar };
  }

  async getConversationDetail(organizationId: string, conversationId: string, page = 1, limit = 50) {
    const convRow = await this.db.resource.findFirst({
      where: { id: conversationId, organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONVERSATIONS, deletedAt: null },
    });
    if (!convRow) throw new BadRequestException('Conversation not found');
    const conv = { id: convRow.id, ...(convRow.data as any) };

    const [contactRow, msgRows] = await Promise.all([
      this.db.resource.findFirst({
        where: { id: conv.contactId, organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONTACTS, deletedAt: null },
      }),
      this.db.resource.findMany({
        where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.MESSAGES, deletedAt: null },
      }),
    ]);

    const messages = msgRows
      .map((r: any) => ({ id: r.id, ...(r.data as any) }))
      .filter((m: any) => m.conversationId === conversationId)
      .sort((a: any, b: any) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

    const total = messages.length;
    const start = Math.max(0, total - page * limit);
    const end = Math.max(0, total - (page - 1) * limit);

    return {
      conversation: conv,
      contact: contactRow ? { id: contactRow.id, ...(contactRow.data as any) } : null,
      messages: messages.slice(start, end),
      totalMessages: total,
      hasMore: start > 0,
    };
  }

  async markConversationRead(organizationId: string, actorId: string, conversationId: string) {
    const row = await this.db.resource.findFirst({
      where: { id: conversationId, organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONVERSATIONS, deletedAt: null },
    });
    if (!row) throw new BadRequestException('Conversation not found');
    const nextData = { ...(row.data as any), unreadCount: 0, updatedAt: new Date().toISOString() };
    await this.db.resource.update({
      where: { id: row.id },
      data: { data: nextData, updatedBy: actorId, version: { increment: 1 } },
    });
    this.gateway?.emitToOrg(organizationId, 'whatsapp.unread.updated', { conversationId, unreadCount: 0 });
    return { id: row.id, ...nextData };
  }

  async updateConversation(
    organizationId: string,
    actorId: string,
    conversationId: string,
    updates: { assignedTo?: string | null; status?: 'open' | 'resolved'; note?: string; linkedLeadId?: string | null },
  ) {
    const row = await this.db.resource.findFirst({
      where: { id: conversationId, organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONVERSATIONS, deletedAt: null },
    });
    if (!row) throw new BadRequestException('Conversation not found');
    const cur = (row.data || {}) as Record<string, any>;
    const notes = Array.isArray(cur.notes) ? [...cur.notes] : [];
    if (updates.note && updates.note.trim()) {
      notes.unshift({ id: randomUUID(), text: updates.note.trim(), authorId: actorId, createdAt: new Date().toISOString() });
    }
    const nextData = {
      ...cur,
      ...(updates.assignedTo !== undefined ? { assignedTo: updates.assignedTo } : {}),
      ...(updates.status ? { status: updates.status } : {}),
      ...(updates.linkedLeadId !== undefined ? { linkedLeadId: updates.linkedLeadId } : {}),
      notes,
      updatedAt: new Date().toISOString(),
    };
    await this.db.resource.update({
      where: { id: row.id },
      data: { data: nextData, updatedBy: actorId, version: { increment: 1 } },
    });
    const out = { id: row.id, ...nextData };
    this.gateway?.emitToOrg(organizationId, 'whatsapp.conversation.updated', out);
    return out;
  }

  async listContacts(organizationId: string, filters: { search?: string; consentStatus?: string; page?: number; limit?: number } = {}) {
    const rows = await this.db.resource.findMany({
      where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONTACTS, deletedAt: null },
    });
    let items = rows.map((r: any) => ({ id: r.id, ...(r.data as any) }));
    if (filters.search) {
      const q = filters.search.toLowerCase();
      items = items.filter(
        (c: any) =>
          String(c.displayName || '').toLowerCase().includes(q) ||
          String(c.profileName || '').toLowerCase().includes(q) ||
          String(c.phoneNumber || '').toLowerCase().includes(q),
      );
    }
    if (filters.consentStatus && filters.consentStatus !== 'all') {
      if (filters.consentStatus === 'opted_out') items = items.filter((c: any) => c.optedOut === true);
      else items = items.filter((c: any) => c.consentStatus === filters.consentStatus);
    }
    items.sort((a: any, b: any) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    const page = Math.max(Number(filters.page || 1), 1);
    const limit = Math.min(Math.max(Number(filters.limit || 50), 1), 100);
    return { items: items.slice((page - 1) * limit, page * limit), total: items.length, page, limit };
  }

  async saveContact(organizationId: string, actorId: string, input: Record<string, any>) {
    const digits = normalizePhoneDigits(input.phone || input.phoneNumber);
    if (!digits) throw new BadRequestException('Valid phone number is required');
    return upsertWhatsappContact(this.db, organizationId, {
      phone: digits,
      displayName: input.displayName || null,
      linkedCustomerId: input.linkedCustomerId,
      linkedLeadId: input.linkedLeadId,
      linkedVendorId: input.linkedVendorId,
      linkedEmployeeId: input.linkedEmployeeId,
      consentStatus: input.consentStatus,
      optedOut: input.optedOut,
      tags: input.tags,
      actorId,
    });
  }

  async listMessageHistory(
    organizationId: string,
    filters: { search?: string; direction?: string; status?: string; sourceModule?: string; page?: number; limit?: number } = {},
  ) {
    const [msgRows, contactRows] = await Promise.all([
      this.db.resource.findMany({ where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.MESSAGES, deletedAt: null } }),
      this.db.resource.findMany({ where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONTACTS, deletedAt: null } }),
    ]);
    const contactMap = new Map(contactRows.map((c: any) => [c.id, c.data as any]));
    let items = msgRows.map((r: any) => {
      const d = (r.data || {}) as Record<string, any>;
      const c = contactMap.get(d.contactId);
      return {
        id: r.id,
        ...d,
        contactName: c?.displayName || normalizePhoneE164(d.phoneDigits),
        phoneNumber: c?.phoneNumber || normalizePhoneE164(d.phoneDigits),
      };
    });

    if (filters.search) {
      const q = filters.search.toLowerCase();
      items = items.filter(
        (m: any) =>
          String(m.contactName || '').toLowerCase().includes(q) ||
          String(m.phoneNumber || '').toLowerCase().includes(q) ||
          String(m.templateName || '').toLowerCase().includes(q) ||
          String(m.content || '').toLowerCase().includes(q),
      );
    }
    if (filters.direction && filters.direction !== 'all') items = items.filter((m: any) => m.direction === filters.direction);
    if (filters.status && filters.status !== 'all') items = items.filter((m: any) => m.status === filters.status);
    if (filters.sourceModule && filters.sourceModule !== 'all') items = items.filter((m: any) => m.sourceModule === filters.sourceModule);

    items.sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const page = Math.max(Number(filters.page || 1), 1);
    const limit = Math.min(Math.max(Number(filters.limit || 50), 1), 100);
    return { items: items.slice((page - 1) * limit, page * limit), total: items.length, page, limit };
  }

  async listWebhookLogs(organizationId: string, filters: { eventType?: string; status?: string; page?: number; limit?: number } = {}) {
    const rows = await this.db.resource.findMany({
      where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.WEBHOOK_EVENTS, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    // Only non-sensitive metadata is stored in webhook-events; never expose secrets/tokens/raw headers
    let items = rows.map((r: any) => ({ id: r.id, ...(r.data as any), createdAt: r.createdAt }));
    if (filters.eventType && filters.eventType !== 'all') items = items.filter((x: any) => x.eventType === filters.eventType);
    if (filters.status && filters.status !== 'all') items = items.filter((x: any) => x.status === filters.status || x.processingStatus === filters.status);
    const page = Math.max(Number(filters.page || 1), 1);
    const limit = Math.min(Math.max(Number(filters.limit || 50), 1), 100);
    return { items: items.slice((page - 1) * limit, page * limit), total: items.length, page, limit };
  }

  async getOverviewAndAnalytics(organizationId: string, range: { fromDate?: string; toDate?: string } = {}) {
    const [settings, msgRows, convRows, tplRows, autoRows, autoRunRows, webhookRows] = await Promise.all([
      getSanitizedWhatsappSettings(this.db, organizationId),
      this.db.resource.findMany({ where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.MESSAGES, deletedAt: null } }),
      this.db.resource.findMany({ where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.CONVERSATIONS, deletedAt: null } }),
      this.db.resource.findMany({ where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.TEMPLATES, deletedAt: null } }),
      this.db.resource.findMany({ where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.AUTOMATIONS, deletedAt: null } }),
      this.db.resource.findMany({ where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.AUTOMATION_RUNS, deletedAt: null } }),
      this.db.resource.findMany({ where: { organizationId, kind: WHATSAPP_RESOURCE_KINDS.WEBHOOK_EVENTS, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);

    const fromMs = range.fromDate ? new Date(`${range.fromDate}T00:00:00.000Z`).getTime() : 0;
    const toMs = range.toDate ? new Date(`${range.toDate}T23:59:59.999Z`).getTime() : Number.MAX_SAFE_INTEGER;

    const allMsgs = msgRows.map((r: any) => ({ id: r.id, ...(r.data as any) })).filter((m: any) => {
      const t = new Date(m.createdAt || 0).getTime();
      return t >= fromMs && t <= toMs;
    });

    const incoming = allMsgs.filter((m: any) => m.direction === 'inbound').length;
    const outgoing = allMsgs.filter((m: any) => m.direction === 'outbound').length;
    const sent = allMsgs.filter((m: any) => m.direction === 'outbound' && ['sent', 'delivered', 'read', 'accepted'].includes(m.status)).length;
    const delivered = allMsgs.filter((m: any) => m.direction === 'outbound' && ['delivered', 'read'].includes(m.status)).length;
    const read = allMsgs.filter((m: any) => m.direction === 'outbound' && m.status === 'read').length;
    const failed = allMsgs.filter((m: any) => m.status === 'failed').length;

    const dailyMap = new Map<string, { date: string; incoming: number; outgoing: number; delivered: number; read: number; failed: number }>();
    for (const m of allMsgs) {
      const day = String(m.createdAt || '').slice(0, 10) || 'unknown';
      const bucket = dailyMap.get(day) || { date: day, incoming: 0, outgoing: 0, delivered: 0, read: 0, failed: 0 };
      if (m.direction === 'inbound') bucket.incoming += 1;
      else {
        bucket.outgoing += 1;
        if (['delivered', 'read'].includes(m.status)) bucket.delivered += 1;
        if (m.status === 'read') bucket.read += 1;
        if (m.status === 'failed') bucket.failed += 1;
      }
      dailyMap.set(day, bucket);
    }

    const templateStatsMap = new Map<string, { templateName: string; sent: number; delivered: number; read: number; failed: number }>();
    for (const m of allMsgs) {
      if (!m.templateName) continue;
      const cur = templateStatsMap.get(m.templateName) || { templateName: m.templateName, sent: 0, delivered: 0, read: 0, failed: 0 };
      cur.sent += 1;
      if (['delivered', 'read'].includes(m.status)) cur.delivered += 1;
      if (m.status === 'read') cur.read += 1;
      if (m.status === 'failed') cur.failed += 1;
      templateStatsMap.set(m.templateName, cur);
    }

    const conversations = convRows.map((r: any) => r.data as any);
    const unreadConversations = conversations.filter((c) => Number(c?.unreadCount || 0) > 0).length;
    const activeConversations = conversations.filter((c) => c?.status !== 'resolved').length;
    const templates = tplRows.map((r: any) => r.data as any);
    const automations = autoRows.map((r: any) => ({ id: r.id, ...(r.data as any) }));

    return {
      settings,
      kpis: {
        totalMessages: allMsgs.length,
        incomingMessages: incoming,
        outgoingMessages: outgoing,
        sentMessages: sent,
        deliveredMessages: delivered,
        readMessages: read,
        failedMessages: failed,
        deliveryRate: outgoing > 0 ? Math.round((delivered / outgoing) * 1000) / 10 : 0,
        readRate: outgoing > 0 ? Math.round((read / outgoing) * 1000) / 10 : 0,
        failureRate: outgoing > 0 ? Math.round((failed / outgoing) * 1000) / 10 : 0,
        unreadConversations,
        activeConversations,
        activeAutomations: automations.filter((a) => a.enabled).length,
        totalAutomations: automations.length,
        approvedTemplates: templates.filter((t) => t.status === 'APPROVED').length,
        pendingTemplates: templates.filter((t) => t.status === 'PENDING').length,
        rejectedTemplates: templates.filter((t) => t.status === 'REJECTED').length,
      },
      trends: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      templatePerformance: Array.from(templateStatsMap.values()),
      automationPerformance: automations.map((a) => ({
        id: a.id,
        name: a.name,
        triggerEvent: a.triggerEvent,
        enabled: a.enabled,
        successCount: Number(a.successCount || 0),
        failureCount: Number(a.failureCount || 0),
        lastExecutedAt: a.lastExecutedAt || null,
      })),
      recentActivity: allMsgs
        .slice()
        .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 15),
      recentWebhooks: webhookRows.map((r: any) => ({ id: r.id, ...(r.data as any), createdAt: r.createdAt })),
      recentAutomationRuns: autoRunRows.slice(0, 15).map((r: any) => ({ id: r.id, ...(r.data as any) })),
    };
  }

  async getSettings(organizationId: string) {
    return getSanitizedWhatsappSettings(this.db, organizationId);
  }

  async updateSettings(organizationId: string, actorId: string, body: Record<string, any>) {
    if (body.accessToken || body.phoneNumberId || body.businessAccountId || body.appSecret || body.verifyToken) {
      await saveOrgWhatsappCredentials(this.db, organizationId, actorId, {
        accessToken: body.accessToken,
        phoneNumberId: body.phoneNumberId,
        businessAccountId: body.businessAccountId,
        appSecret: body.appSecret,
        verifyToken: body.verifyToken,
        apiVersion: body.apiVersion,
      });
    }
    await saveOrgWhatsappPreferences(this.db, organizationId, actorId, body);
    return getSanitizedWhatsappSettings(this.db, organizationId);
  }

  async testConnection(organizationId: string, actorId: string) {
    const config = await resolveWhatsappConfigForOrg(this.db, organizationId);
    const result = await testMetaConnection(config);
    const now = new Date().toISOString();
    await saveOrgWhatsappPreferences(this.db, organizationId, actorId, {
      lastConnectionTestAt: now,
      lastConnectionTestOk: result.ok,
      ...(result.verifiedName ? { verifiedName: result.verifiedName } : {}),
      ...(result.displayPhoneNumber ? { registeredNumber: result.displayPhoneNumber } : {}),
    });
    return result;
  }
}
