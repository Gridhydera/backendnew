import { Logger } from '@nestjs/common';

export const whatsappLogger = new Logger('WhatsApp');

const SENSITIVE_KEY_PATTERN = /(token|secret|password|authorization|auth|signature|challenge|body|text|message|content|phone|recipient|from|wa_id|name|email)/i;

export function maskPhoneLast4(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return `****${digits.slice(-4)}`;
}

export function sanitizeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  return raw
    .replace(/Bearer\s+[^\s'"]+/gi, 'Bearer [redacted]')
    .replace(/(?:access_token|verify_token|app_secret|token|secret)=([^&\s'"]+)/gi, '$1=[redacted]')
    .replace(/\b\d{10,15}\b/g, (match) => `****${match.slice(-4)}`)
    .slice(0, 300);
}

export function formatWhatsappLog(event: string, meta: Record<string, unknown> = {}): string {
  const safeMeta: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (value === undefined) continue;
    if (key === 'recipientLast4' || key === 'messageLength' || key === 'messageType' || key === 'providerMessageId' || key === 'phoneNumberId' || key === 'templateName') {
      safeMeta[key] = value;
      continue;
    }
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    safeMeta[key] = value;
  }
  return JSON.stringify({ event, ...safeMeta });
}
