import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { formatWhatsappLog, sanitizeErrorMessage } from './whatsapp-logger';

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
  status?: string | null;
  hasErrors?: boolean;
  eventTimestamp: string | null;
  receivedAt: string;
}

const EVENT_RESOURCE_KIND = 'whatsapp-webhook-events';
const MAX_SEEN_EVENT_CACHE = 10_000;
const SIGNATURE_PATTERN = /^sha256=([0-9a-f]{64})$/i;
const ALLOWED_STATUSES = new Set(['sent', 'delivered', 'read', 'failed', 'deleted']);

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
  // Meta sends Unix timestamps in seconds; support ms if already >= 1e12.
  const ms = asNumber >= 1e12 ? asNumber : asNumber * 1000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}

@Injectable()
export class WhatsappService {
  private readonly logger = new Logger('WhatsApp');
  private readonly seenEvents = new Set<string>();

  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  verifySubscription(query: WhatsappWebhookVerifyQuery): string {
    const mode = singleQueryString(query?.['hub.mode']);
    const verifyToken = singleQueryString(query?.['hub.verify_token']);
    const challenge = typeof query?.['hub.challenge'] === 'string' && query['hub.challenge'].length > 0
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
    let organizationId: string | null = null;
    try {
      organizationId = await this.resolveOrganizationId();
    } catch (error) {
      this.logger.error(
        formatWhatsappLog('db.org_lookup.failed', {
          requestId: requestId || null,
          error: sanitizeErrorMessage(error),
        }),
      );
      throw error;
    }

    for (const event of events) {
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
          messages?: unknown;
          statuses?: unknown;
        };
        const phoneNumberId =
          typeof value.metadata?.phone_number_id === 'string' && value.metadata.phone_number_id.trim()
            ? value.metadata.phone_number_id.trim()
            : null;

        if (Array.isArray(value.messages)) {
          for (const rawMessage of value.messages) {
            if (!rawMessage || typeof rawMessage !== 'object') continue;
            const message = rawMessage as { id?: unknown; type?: unknown; timestamp?: unknown };
            const providerMessageId =
              typeof message.id === 'string' && message.id.trim() ? message.id.trim() : null;
            const messageType =
              typeof message.type === 'string' && message.type.trim() ? message.type.trim() : 'unknown';
            const eventTimestamp = normalizeEventTimestamp(message.timestamp);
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
              errors?: unknown;
            };
            const providerMessageId =
              typeof statusEvent.id === 'string' && statusEvent.id.trim() ? statusEvent.id.trim() : null;
            const status =
              typeof statusEvent.status === 'string' && statusEvent.status.trim()
                ? statusEvent.status.trim().toLowerCase()
                : 'unknown';
            const eventTimestamp = normalizeEventTimestamp(statusEvent.timestamp);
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
              hasErrors: Array.isArray(statusEvent.errors) && statusEvent.errors.length > 0,
              eventTimestamp,
              receivedAt,
            });
          }
        }
      }
    }

    return { events, ignoredFields };
  }

  private async resolveOrganizationId(): Promise<string | null> {
    if (!this.db?.organization?.findFirst) return null;
    const org = await this.db.organization.findFirst({ select: { id: true } });
    return org?.id || null;
  }

  private rememberEvent(eventHash: string): void {
    if (this.seenEvents.size >= MAX_SEEN_EVENT_CACHE) {
      const oldest = this.seenEvents.values().next().value;
      if (oldest) this.seenEvents.delete(oldest);
    }
    this.seenEvents.add(eventHash);
  }

  private async recordEventOnce(event: NormalizedWhatsappEvent, organizationId: string | null, requestId?: string): Promise<boolean> {
    if (this.seenEvents.has(event.eventHash)) {
      this.logger.log(
        formatWhatsappLog('webhook.event.duplicate', {
          requestId: requestId || null,
          source: 'memory_cache',
          eventType: event.eventType,
          eventHash: event.eventHash,
          providerMessageId: event.providerMessageId,
          status: event.status ?? null,
        }),
      );
      return false;
    }

    // Store only non-sensitive metadata (no message text, phone numbers, names, or credentials).
    const safeMetadata = {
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
}
