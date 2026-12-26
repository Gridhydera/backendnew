import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Actor } from '../../common/types';

export type ExpoPushItem = {
  title: string;
  body: string;
  recipientIds: string[];
  data?: Record<string, unknown>;
};

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export function isValidExpoPushToken(token: unknown): token is string {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  return (
    trimmed.length >= 16 &&
    trimmed.length <= 255 &&
    (trimmed.startsWith('ExponentPushToken[') || trimmed.startsWith('ExpoPushToken[')) &&
    trimmed.endsWith(']')
  );
}

function tokenCode(token: string): string {
  return createHash('sha256').update(token.trim()).digest('hex').slice(0, 48);
}

export async function registerPushToken(
  db: any,
  actor: Actor,
  body: { token?: unknown; platform?: unknown },
) {
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  if (!isValidExpoPushToken(token)) {
    throw new BadRequestException('Valid Expo push token is required');
  }
  const platform =
    typeof body?.platform === 'string' && ['ios', 'android', 'web'].includes(body.platform.toLowerCase())
      ? body.platform.toLowerCase()
      : 'unknown';
  const code = tokenCode(token);
  const data = {
    token,
    userId: actor.id,
    employeeId: actor.employeeId || null,
    platform,
    updatedAt: new Date().toISOString(),
  };

  const existing = await db.resource.findFirst({
    where: {
      organizationId: actor.organizationId,
      kind: 'push-tokens',
      code,
      deletedAt: null,
    },
    select: { id: true },
  });

  if (existing) {
    await db.resource.update({
      where: { id: existing.id },
      data: {
        ownerId: actor.id,
        updatedBy: actor.id,
        active: true,
        data,
        version: { increment: 1 },
      },
    });
    return { registered: true, id: existing.id };
  }

  const created = await db.resource.create({
    data: {
      organizationId: actor.organizationId,
      kind: 'push-tokens',
      code,
      ownerId: actor.id,
      createdBy: actor.id,
      updatedBy: actor.id,
      active: true,
      data,
    },
    select: { id: true },
  });
  return { registered: true, id: created.id };
}

export async function unregisterPushToken(db: any, actor: Actor, tokenRaw: unknown) {
  const token = typeof tokenRaw === 'string' ? tokenRaw.trim() : '';
  if (!token) throw new BadRequestException('token is required');
  const code = tokenCode(token);
  await db.resource.deleteMany({
    where: {
      organizationId: actor.organizationId,
      kind: 'push-tokens',
      code,
      ownerId: actor.id,
    },
  });
  return { unregistered: true };
}

export async function sendExpoPushMessages(
  db: any,
  organizationId: string,
  items: ExpoPushItem[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ sent: number; failed: number }> {
  if (!items.length || !db?.resource?.findMany) return { sent: 0, failed: 0 };
  try {
    const rows = await db.resource.findMany({
      where: {
        organizationId,
        kind: 'push-tokens',
        active: true,
        deletedAt: null,
      },
      select: { ownerId: true, data: true },
    });
    if (!rows.length) return { sent: 0, failed: 0 };

    const messages: Array<Record<string, unknown>> = [];
    for (const item of items) {
      const targetIds = new Set((item.recipientIds || []).filter(Boolean));
      if (!targetIds.size) continue;
      const seenTokens = new Set<string>();
      for (const row of rows) {
        const d = (row.data || {}) as { token?: string; userId?: string; employeeId?: string | null };
        if (!d.token || !isValidExpoPushToken(d.token) || seenTokens.has(d.token)) continue;
        const matches =
          (d.userId && targetIds.has(d.userId)) ||
          (d.employeeId && targetIds.has(d.employeeId)) ||
          (row.ownerId && targetIds.has(row.ownerId));
        if (!matches) continue;
        seenTokens.add(d.token);
        messages.push({
          to: d.token,
          sound: 'default',
          title: item.title,
          body: item.body,
          data: item.data || {},
        });
      }
    }

    if (!messages.length) return { sent: 0, failed: 0 };
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100);
      try {
        const res = await fetchImpl(EXPO_PUSH_URL, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(chunk),
          signal: AbortSignal.timeout(5000),
        });
        if (!res || res.ok === false) {
          failed += chunk.length;
          continue;
        }
        const payload = await res.json?.().catch(() => null);
        const tickets = Array.isArray(payload?.data) ? payload.data : null;
        if (tickets) {
          for (const ticket of tickets) {
            if (ticket?.status === 'error') failed += 1;
            else sent += 1;
          }
        } else {
          sent += chunk.length;
        }
      } catch {
        failed += chunk.length;
      }
    }
    return { sent, failed };
  } catch {
    return { sent: 0, failed: 0 };
  }
}
