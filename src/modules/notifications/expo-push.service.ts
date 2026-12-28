import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Actor } from '../../common/types';

export type ExpoPushItem = {
  title: string;
  body: string;
  recipientIds: string[];
  data?: Record<string, unknown>;
  channelId?: 'default' | 'urgent';
  priority?: 'default' | 'high';
};

export function pushChannelForEvent(eventKey?: string | null, urgent?: boolean): 'default' | 'urgent' {
  if (urgent) return 'urgent';
  if (eventKey && ['t_over', 'v_app', 'a_sig'].includes(eventKey)) return 'urgent';
  return 'default';
}

function maskTokenSuffix(token: string): string {
  const clean = String(token || '').trim();
  if (clean.length <= 10) return '****';
  return `…${clean.slice(-8)}`;
}

export type DeviceMetadata = {
  deviceId: string | null;
  platform: string;
  deviceName: string | null;
  model: string | null;
  manufacturer: string | null;
  osVersion: string | null;
  appVersion: string | null;
  appBuild: string | null;
};

function cleanMetaStr(value: unknown, maxLen = 191): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.slice(0, maxLen);
}

function headerStr(headers: Record<string, any> | undefined, name: string): string | null {
  if (!headers) return null;
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return cleanMetaStr(raw[0]);
  return cleanMetaStr(raw);
}

function sanitizeRealDeviceId(raw: unknown): string | null {
  const cleaned = cleanMetaStr(raw, 191);
  if (!cleaned) return null;
  if (['android', 'ios', 'web', 'unknown', 'field-batch'].includes(cleaned.toLowerCase())) return null;
  return cleaned;
}

export function extractDeviceMetadata(
  body: Record<string, any> | undefined,
  headers?: Record<string, any>,
): DeviceMetadata {
  const src = (body?.device && typeof body.device === 'object' ? body.device : body) || {};
  const platformRaw = cleanMetaStr(src.platform ?? headerStr(headers, 'x-device-platform'), 32)?.toLowerCase() || 'unknown';
  const platform = ['ios', 'android', 'web'].includes(platformRaw) ? platformRaw : 'unknown';
  const deviceId = sanitizeRealDeviceId(src.deviceId) || sanitizeRealDeviceId(headerStr(headers, 'x-device-id'));
  return {
    deviceId,
    platform,
    deviceName: cleanMetaStr(src.deviceName ?? headerStr(headers, 'x-device-name'), 120),
    model: cleanMetaStr(src.model ?? headerStr(headers, 'x-device-model'), 120),
    manufacturer: cleanMetaStr(src.manufacturer ?? headerStr(headers, 'x-device-manufacturer'), 120),
    osVersion: cleanMetaStr(src.osVersion ?? headerStr(headers, 'x-device-os-version'), 64),
    appVersion: cleanMetaStr(src.appVersion ?? headerStr(headers, 'x-app-version'), 64),
    appBuild: cleanMetaStr(src.appBuild ?? headerStr(headers, 'x-app-build'), 64),
  };
}

export async function upsertDeviceRecord(
  db: any,
  actor: Actor,
  meta: DeviceMetadata,
  extra: { pushTokenId?: string | null; lastSignInAt?: string; lastTrackingAt?: string } = {},
) {
  if (!meta.deviceId || !db?.resource?.findFirst) return null;
  try {
    const nowIso = new Date().toISOString();
    const existing = await db.resource.findFirst({
      where: {
        organizationId: actor.organizationId,
        kind: 'devices',
        code: meta.deviceId,
        deletedAt: null,
      },
      select: { id: true, data: true },
    });
    const prevData = (existing?.data || {}) as Record<string, any>;
    const mergedData = {
      ...prevData,
      deviceId: meta.deviceId,
      userId: actor.id,
      employeeId: actor.employeeId || prevData.employeeId || null,
      platform: meta.platform !== 'unknown' ? meta.platform : (prevData.platform || 'unknown'),
      deviceName: meta.deviceName ?? prevData.deviceName ?? null,
      model: meta.model ?? prevData.model ?? null,
      manufacturer: meta.manufacturer ?? prevData.manufacturer ?? null,
      osVersion: meta.osVersion ?? prevData.osVersion ?? null,
      appVersion: meta.appVersion ?? prevData.appVersion ?? null,
      appBuild: meta.appBuild ?? prevData.appBuild ?? null,
      ...(extra.pushTokenId !== undefined ? { pushTokenId: extra.pushTokenId } : {}),
      ...(extra.lastSignInAt ? { lastSignInAt: extra.lastSignInAt } : {}),
      ...(extra.lastTrackingAt ? { lastTrackingAt: extra.lastTrackingAt } : {}),
      lastSeenAt: nowIso,
      updatedAt: nowIso,
    };
    if (existing) {
      await db.resource.update({
        where: { id: existing.id },
        data: {
          ownerId: actor.id,
          updatedBy: actor.id,
          active: true,
          data: mergedData,
          version: { increment: 1 },
        },
      });
      return existing.id;
    }
    const created = await db.resource.create({
      data: {
        organizationId: actor.organizationId,
        kind: 'devices',
        code: meta.deviceId,
        ownerId: actor.id,
        createdBy: actor.id,
        updatedBy: actor.id,
        active: true,
        data: mergedData,
      },
      select: { id: true },
    });
    return created.id;
  } catch (err: any) {
    console.warn(`[devices] upsert failed: ${err?.message || err}`);
    return null;
  }
}

export async function listRegisteredDevices(
  db: any,
  actor: Actor,
  query: { all?: string; employeeId?: string } = {},
) {
  const isAdmin = actor.roleCode === 'Admin';
  const wantAll = isAdmin && String(query.all || '').toLowerCase() === 'true';
  const requestedEmployeeId = isAdmin && query.employeeId ? String(query.employeeId).trim() : '';

  const rows = await db.resource.findMany({
    where: {
      organizationId: actor.organizationId,
      kind: 'devices',
      deletedAt: null,
    },
    select: { id: true, ownerId: true, active: true, data: true, updatedAt: true },
  });

  const matching = rows.filter((row: any) => {
    const d = (row.data || {}) as { userId?: string; employeeId?: string | null };
    if (wantAll) return true;
    if (requestedEmployeeId) return d.employeeId === requestedEmployeeId || d.userId === requestedEmployeeId || row.ownerId === requestedEmployeeId;
    return row.ownerId === actor.id || d.userId === actor.id || (actor.employeeId && d.employeeId === actor.employeeId);
  });

  const devices = matching
    .map((row: any) => {
      const d = (row.data || {}) as Record<string, any>;
      return {
        id: row.id,
        deviceId: d.deviceId || null,
        userId: d.userId || row.ownerId || null,
        employeeId: d.employeeId || null,
        platform: d.platform || 'unknown',
        deviceName: d.deviceName || null,
        model: d.model || null,
        manufacturer: d.manufacturer || null,
        osVersion: d.osVersion || null,
        appVersion: d.appVersion || null,
        appBuild: d.appBuild || null,
        pushTokenId: d.pushTokenId || null,
        lastSignInAt: d.lastSignInAt || null,
        lastTrackingAt: d.lastTrackingAt || null,
        lastSeenAt: d.lastSeenAt || d.updatedAt || row.updatedAt || null,
        active: Boolean(row.active),
      };
    })
    .sort((a: any, b: any) => String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || '')));

  return { count: devices.length, devices };
}

export async function getPushTokenStatus(
  db: any,
  actor: Actor,
  query: { all?: string; employeeId?: string } = {},
) {
  const isAdmin = actor.roleCode === 'Admin';
  const wantAll = isAdmin && String(query.all || '').toLowerCase() === 'true';
  const requestedEmployeeId = isAdmin && query.employeeId ? String(query.employeeId).trim() : '';

  const rows = await db.resource.findMany({
    where: {
      organizationId: actor.organizationId,
      kind: 'push-tokens',
      deletedAt: null,
    },
    select: { id: true, ownerId: true, active: true, data: true, updatedAt: true },
  });

  const matching = rows.filter((row: any) => {
    const d = (row.data || {}) as { userId?: string; employeeId?: string | null };
    if (wantAll) return true;
    if (requestedEmployeeId) return d.employeeId === requestedEmployeeId || d.userId === requestedEmployeeId || row.ownerId === requestedEmployeeId;
    return row.ownerId === actor.id || d.userId === actor.id || (actor.employeeId && d.employeeId === actor.employeeId);
  });

  const devices = matching.map((row: any) => {
    const d = (row.data || {}) as Record<string, any>;
    return {
      id: row.id,
      userId: d.userId || row.ownerId || null,
      employeeId: d.employeeId || null,
      deviceId: d.deviceId || null,
      platform: d.platform || 'unknown',
      deviceName: d.deviceName || null,
      model: d.model || null,
      manufacturer: d.manufacturer || null,
      osVersion: d.osVersion || null,
      appVersion: d.appVersion || null,
      appBuild: d.appBuild || null,
      active: Boolean(row.active),
      updatedAt: d.updatedAt || row.updatedAt || null,
      tokenSuffix: maskTokenSuffix(d.token || ''),
    };
  });

  const activeCount = devices.filter((d: any) => d.active).length;
  return {
    connected: activeCount > 0,
    activeCount,
    totalCount: devices.length,
    workerEnabled: process.env.RUN_WORKER !== 'false',
    expoAccessTokenConfigured: Boolean(process.env.EXPO_ACCESS_TOKEN),
    devices,
  };
}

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
  body: Record<string, any>,
  headers?: Record<string, any>,
) {
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  if (!isValidExpoPushToken(token)) {
    throw new BadRequestException('Valid Expo push token is required');
  }
  const meta = extractDeviceMetadata(body, headers);
  const code = tokenCode(token);
  const data = {
    token,
    userId: actor.id,
    employeeId: actor.employeeId || null,
    platform: meta.platform,
    deviceId: meta.deviceId,
    deviceName: meta.deviceName,
    model: meta.model,
    manufacturer: meta.manufacturer,
    osVersion: meta.osVersion,
    appVersion: meta.appVersion,
    appBuild: meta.appBuild,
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

  let pushTokenId: string;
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
    pushTokenId = existing.id;
  } else {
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
    pushTokenId = created.id;
  }

  if (meta.deviceId) {
    await upsertDeviceRecord(db, actor, meta, { pushTokenId });
  }
  return { registered: true, id: pushTokenId, deviceId: meta.deviceId };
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
      select: { id: true, ownerId: true, data: true },
    });
    if (!rows.length) return { sent: 0, failed: 0 };

    const messages: Array<Record<string, unknown>> = [];
    const tokenRowByToken = new Map<string, string>();
    for (const row of rows) {
      const d = (row.data || {}) as { token?: string };
      if (d.token && row.id) tokenRowByToken.set(d.token, row.id);
    }
    for (const item of items) {
      const targetIds = new Set((item.recipientIds || []).filter(Boolean));
      if (!targetIds.size) continue;
      const seenTokens = new Set<string>();
      const channelId = item.channelId || pushChannelForEvent(String(item.data?.eventKey || ''), Boolean(item.data?.urgent));
      const priority = item.priority || 'high';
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
          channelId,
          priority,
          title: item.title,
          body: item.body,
          data: item.data || {},
        });
      }
    }

    if (!messages.length) return { sent: 0, failed: 0 };
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    if (process.env.EXPO_ACCESS_TOKEN) {
      headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    }
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100);
      try {
        const res = await fetchImpl(EXPO_PUSH_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify(chunk),
          signal: AbortSignal.timeout(5000),
        });
        if (!res || res.ok === false) {
          console.warn(`[expo-push] HTTP failure status=${res?.status ?? 'unknown'} count=${chunk.length}`);
          failed += chunk.length;
          continue;
        }
        const payload = await res.json?.().catch(() => null);
        const tickets = Array.isArray(payload?.data) ? payload.data : null;
        if (tickets) {
          for (let j = 0; j < tickets.length; j += 1) {
            const ticket = tickets[j];
            if (ticket?.status === 'error') {
              failed += 1;
              const code = ticket?.details?.error || 'unknown';
              const targetToken = String(chunk[j]?.to || '');
              console.warn(`[expo-push] ticket error code=${code} token=${maskTokenSuffix(targetToken)} message=${ticket?.message || ''}`);
              if (code === 'DeviceNotRegistered' && targetToken && db?.resource?.update) {
                const rowId = tokenRowByToken.get(targetToken);
                if (rowId) {
                  await db.resource.update({ where: { id: rowId }, data: { active: false } }).catch(() => undefined);
                }
              }
            } else {
              sent += 1;
            }
          }
        } else {
          sent += chunk.length;
        }
      } catch (err: any) {
        console.warn(`[expo-push] send error count=${chunk.length} message=${err?.message || err}`);
        failed += chunk.length;
      }
    }
    return { sent, failed };
  } catch (err: any) {
    console.warn(`[expo-push] unexpected error message=${err?.message || err}`);
    return { sent: 0, failed: 0 };
  }
}
