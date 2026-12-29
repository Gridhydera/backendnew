import { Graph } from '../../common/graph';
import { Data } from '../../common/types';
import { emitWhatsappBusinessEvent } from '../whatsapp/whatsapp-event-bus';

export type NotificationEventKey =
  | 't_assign'
  | 't_remind'
  | 't_due'
  | 't_over'
  | 't_ment'
  | 'l_assign'
  | 'l_fu'
  | 'l_stage'
  | 'v_apply'
  | 'v_dec'
  | 'v_app'
  | 'a_late'
  | 'a_sig'
  | 'a_stop'
  | 'n_new'
  | 'n_unread';

export const URGENT_EVENT_KEYS = new Set<string>(['t_over', 'v_app', 'a_sig']);

export function isUrgentEvent(eventKey?: string | null, explicit?: boolean): boolean {
  if (typeof explicit === 'boolean') return explicit;
  return Boolean(eventKey && URGENT_EVENT_KEYS.has(eventKey));
}

export function isAppNotificationEnabled(g: Graph, eventKey: NotificationEventKey): boolean {
  const policy = g.setting('notifications');
  const rawEvents = Array.isArray(policy?.events) ? policy.events : [];
  if (!rawEvents.length) return true;
  const objRule = rawEvents.find((item: any) => item && typeof item === 'object' && item.key === eventKey);
  if (objRule) {
    if (typeof objRule.App === 'boolean') return objRule.App;
    if (Array.isArray(objRule.channels)) return objRule.channels.includes('App');
    return true;
  }
  const strRules = rawEvents.filter((item: any) => typeof item === 'string') as string[];
  if (strRules.length && !rawEvents.some((item: any) => item && typeof item === 'object')) {
    const hasPrefix = strRules.some((s) => s.includes('.'));
    if (hasPrefix) return strRules.includes(`${eventKey}.App`) || strRules.includes(eventKey);
    return strRules.includes(eventKey);
  }
  return true;
}

export function resolveManagerRecipients(g: Graph, employeeId?: string | null, includeAdmins = false): string[] {
  const emps = g.list('employees').filter((e) => e.active !== false && !e.deletedAt);
  const targets = new Set<string>();
  if (employeeId) {
    const emp = emps.find((e) => e.id === employeeId || e.userId === employeeId);
    if (emp?.reportingManagerId) {
      const mgr = emps.find((e) => e.id === emp.reportingManagerId && e.active !== false);
      if (mgr?.id) targets.add(mgr.id);
    }
  }
  if (!targets.size || includeAdmins) {
    for (const emp of emps) {
      if (String(emp.roleCode || '').toLowerCase() === 'admin') targets.add(emp.id);
    }
  }
  return [...targets];
}

export type NotifyEventOptions = {
  eventKey: NotificationEventKey;
  title: string;
  message: string;
  recipientIds: string[];
  entityType: string;
  entityId: string;
  type?: string;
  notificationType?: string;
  urgent?: boolean;
  commentId?: string;
  dedupeKey?: string;
  allowSelf?: boolean;
};

export function notifyEvent(g: Graph, opts: NotifyEventOptions): Data[] {
  if (!isAppNotificationEnabled(g, opts.eventKey)) return [];
  const selfIds = opts.allowSelf ? new Set<string>() : new Set([g.actor.id, g.actor.employeeId].filter(Boolean) as string[]);
  const emps = g.list('employees');
  const uniqueRecipients = [...new Set((opts.recipientIds || []).filter(Boolean).map(String))];
  const urgent = isUrgentEvent(opts.eventKey, opts.urgent);
  const created: Data[] = [];
  for (const recipientId of uniqueRecipients) {
    if (!opts.allowSelf) {
      if (selfIds.has(recipientId)) continue;
      const emp = emps.find((e) => e.id === recipientId || e.userId === recipientId);
      if (emp && (selfIds.has(emp.id) || (emp.userId && selfIds.has(emp.userId)))) continue;
    }
    const dedupeKey = opts.dedupeKey ? `${opts.dedupeKey}:${recipientId}` : undefined;
    if (dedupeKey && g.list('notifications').some((n) => n.dedupeKey === dedupeKey && !n.deletedAt)) continue;
    created.push(
      g.create('notifications', {
        title: opts.title,
        message: opts.message,
        recipientIds: [recipientId],
        entityType: opts.entityType,
        entityId: opts.entityId,
        eventKey: opts.eventKey,
        urgent,
        ...(opts.type ? { type: opts.type } : {}),
        ...(opts.notificationType ? { notificationType: opts.notificationType } : {}),
        ...(opts.commentId ? { commentId: opts.commentId } : {}),
        ...(dedupeKey ? { dedupeKey } : {}),
        ownerId: recipientId,
      }),
    );
  }
  const firstRecipientId = uniqueRecipients[0];
  const firstEmp = firstRecipientId ? emps.find((e) => e.id === firstRecipientId || e.userId === firstRecipientId) : null;
  emitWhatsappBusinessEvent(g.actor.organizationId, opts.eventKey, {
    entityId: String(opts.entityId || opts.dedupeKey || `${opts.eventKey}:${Date.now()}`),
    entityType: opts.entityType,
    recipientPhone: firstEmp?.phone || null,
    variables: {
      title: opts.title,
      message: opts.message,
      employee_name: firstEmp?.fullName || '',
    },
  });
  return created;
}
