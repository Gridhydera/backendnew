import { Injectable, Inject, Optional, forwardRef, BadRequestException, ForbiddenException, ServiceUnavailableException, NotImplementedException } from '@nestjs/common';
import { StoreService } from '../database/store.service';
import { PrismaService } from '../database/prisma.service';
import { hashToken, passwordHash, isAllowedEmailDomain } from '../modules/auth/auth.service';
import { REQUIRED_EMAIL_DOMAIN } from '../modules/auth/zoho-oidc.service';
import { randomBytes } from 'node:crypto';
import { verifyWebhook } from '../modules/workflows/provider-webhooks';
import { formatWhatsappLog, sanitizeErrorMessage, whatsappLogger } from '../modules/whatsapp/whatsapp-logger';
import { AuthService } from '../modules/auth/auth.service';
import { Operation, Data } from './types';
import { validateBody, listResult } from './input';
import { Graph, required, changedVersion, today, plusDays } from './graph';
import { zonedTime } from './clock';
import { execute, taskCreate } from '../modules/workflows/engine';
import { fieldSummary } from '../modules/workflows/field';
import { trackingPoint } from '../modules/live-tracking/tracking.service';
import { leadExportRows, LEAD_EXPORT_COLUMNS } from '../modules/workflows/structured-exports';
import { vendorExportRows, VENDOR_EXPORT_COLUMNS, exportComparativeExcel, exportPurchaseOrderPdf } from '../modules/workflows/vendor-export';
import { projectLeadCalculation } from '../modules/leads/leads.service';
import { createTaskOnce } from '../modules/workflows/task-idempotency';
import { assertAccess, canSee, redact, checkOperation } from '../modules/workflows/access';
import { storedFile, uploadDirectory, exportFile, importPreview, importCommit } from '../modules/workflows/files';
import { exportProposalDocument } from '../modules/proposals/proposal-export';
import { encrypt, decrypt } from '../modules/workflows/secrets';
import { sendProvider } from '../modules/workflows/provider';
import { emitWhatsappBusinessEvent } from '../modules/whatsapp/whatsapp-event-bus';
import { runReport } from '../modules/workflows/reports';
import { exportFormattedReport } from '../modules/workflows/report-export';
import { JobsService } from '../modules/workflows/jobs.service';
import { ExpoPushItem, extractDeviceMetadata, pushChannelForEvent, sendExpoPushMessages, upsertDeviceRecord } from '../modules/notifications/expo-push.service';
import fs from 'node:fs/promises';
import path from 'node:path';
import catalogue from '../../docs/Grid-Backend-API-Catalog.json';
import definitions from '../../assets/report-definitions.json';
const TODAY_KINDS = ['roles', 'employees', 'leads', 'tasks', 'leave-requests', 'reporting-timings', 'attendance', 'holidays', 'attendance-regularisations', 'item-requests', 'inventory-movements', 'announcements', 'visits', 'offices', 'items', 'proposals', 'comp-off-claims', 'price-bases', 'priority-rules', 'reminders', 'master:lead-types', 'master:lead-stages', 'master:item-categories', 'master:item-subcategories', 'master:units', 'master:tax-rates', 'master:leave-types', 'master:task-priorities', 'master:states', 'master:fuels', 'master:equipment-types', 'master:cylinder-types', 'master:biomass-types'];
const DASHBOARD_KINDS = ['roles', 'employees', 'offices', 'leads', 'tasks', 'proposals', 'visits', 'leave-requests', 'reporting-timings', 'attendance', 'holidays', 'attendance-regularisations', 'comp-off-claims', 'item-requests', 'inventory-movements', 'price-bases', 'priority-rules', 'master:lead-types', 'master:lead-stages', 'master:states', 'master:leave-types', 'master:fuels', 'master:units', 'master:equipment-types', 'master:cylinder-types', 'master:biomass-types'];
const FORM_OPTION_KINDS = ['roles', 'follow-up-rules', 'master:lead-types', 'master:lead-sources', 'master:lead-stages', 'master:plant-types', 'master:equipment-types', 'master:plant-equipment-mappings', 'master:fuels', 'master:units', 'master:brands', 'master:cylinder-types', 'master:retail-business-types', 'master:biomass-types'];
const FIELD_SUMMARY_KINDS = ['roles', 'settings', 'employees', 'offices', 'visits', 'locations', 'leads', 'tasks', 'follow-ups', 'proposals', 'master:visit-outcomes', 'reporting-timings', 'attendance', 'holidays', 'leave-requests', 'attendance-regularisations'];

function kindsForOperation(route: string, method: string, masterType?: string): string[] | null {
  if (route === '/today' && method === 'GET') return TODAY_KINDS;
  if (route === '/dashboard' && method === 'GET') return DASHBOARD_KINDS;
  if (route === '/leads/form-options' && method === 'GET') return FORM_OPTION_KINDS;
  if (route === '/leads/summary' && method === 'GET') return ['roles', 'employees', 'leads', 'price-bases', 'priority-rules', 'master:lead-types', 'master:lead-stages', 'master:fuels', 'master:units', 'master:cylinder-types'];
  if (route === '/leads' && method === 'GET') return ['roles', 'employees', 'leads', 'price-bases', 'priority-rules', 'master:lead-types', 'master:lead-stages', 'master:fuels', 'master:units', 'master:cylinder-types'];
  if (route === '/leads/check-duplicate' && method === 'GET') return ['roles', 'leads'];
  if (route === '/leads/estimate-preview' && method === 'POST') return ['roles', 'price-bases', 'priority-rules', 'master:lead-types', 'master:lead-stages', 'master:units', 'master:fuels', 'master:equipment-types', 'master:cylinder-types', 'master:biomass-types'];
  if (route === '/follow-ups' && method === 'GET') return ['roles', 'employees', 'tasks', 'leads'];
  if ((route === '/tasks' || route === '/tasks/calendar' || route === '/tasks/timeline') && method === 'GET') return ['roles', 'employees', 'tasks', 'leads', 'master:task-statuses', 'master:task-priorities'];
  if (route === '/tasks/summary' && method === 'GET') return ['roles', 'employees', 'tasks', 'leads', 'master:task-statuses'];
  if ((route === '/tasks/{id}' && method === 'GET') || (route === '/tasks/{id}/read' && method === 'POST')) return ['roles', 'employees', 'tasks', 'leads'];
  if ((route === '/comments' || route === '/reminders') && method === 'GET') return ['roles', 'employees', 'comments', 'reminders', 'tasks', 'leads', 'vendors', 'proposals', 'leave-requests'];
  if (['/employees', '/users'].includes(route) && method === 'GET') return ['roles', 'employees', 'offices'];
  if (route === '/offices' && method === 'GET') return ['roles', 'offices'];
  if (route === '/roles' && method === 'GET') return ['roles'];
  if (route === '/permissions/catalog' && method === 'GET') return ['roles'];
  if (route === '/masters/types' && method === 'GET') return ['roles'];
  if (route === '/masters/{masterType}' && method === 'GET' && masterType) return ['roles', 'master:' + masterType];
  if (route === '/settings/field-policy' && method === 'GET') return ['roles', 'settings'];
  if ((route === '/field/day-report' || route === '/field/performance') && method === 'GET') return FIELD_SUMMARY_KINDS;
  if (route === '/field/live' && method === 'GET') return ['roles', 'settings', 'employees', 'locations', 'visits'];
  if (route === '/field/routes/{employeeId}' && method === 'GET') return ['roles', 'settings', 'employees', 'locations', 'visits', 'leads', 'master:visit-outcomes'];
  if (route === '/vendors' && method === 'GET') return ['roles', 'employees', 'vendors', 'master:vendor-types', 'master:vendor-categories'];
  if (route === '/vendors/{id}' && method === 'GET') return ['roles', 'employees', 'vendors'];
  if (route === '/vendors/{id}/quotes' && method === 'GET') return ['roles', 'employees', 'vendors', 'quotes'];
  if (route === '/vendors/{id}/documents' && method === 'GET') return ['roles', 'employees', 'vendors', 'vendor-documents'];
  if (route === '/vendors/{id}/contacts' && method === 'GET') return ['roles', 'employees', 'vendors', 'vendor-contacts'];
  if (route === '/vendors/{id}/bank-details' && method === 'GET') return ['roles', 'employees', 'vendors'];
  if (route === '/vendors/{id}/performance' && method === 'GET') return ['roles', 'employees', 'vendors', 'quotes', 'purchase-orders', 'po-ratings'];
  if (route === '/quotes/{id}' && method === 'GET') return ['roles', 'employees', 'vendors', 'quotes'];
  if ((route === '/items' || route === '/item-requests') && method === 'GET') return ['roles', 'employees', 'items', 'item-requests', 'master:item-categories', 'master:item-subcategories', 'master:units', 'master:tax-rates'];
  if ((route === '/items/{id}' || route === '/items/{id}/quotes' || route === '/items/{id}/requests' || route === '/items/{id}/stock') && method === 'GET') return ['roles', 'employees', 'items', 'quotes', 'item-requests', 'inventory-movements', 'reorder-levels', 'warehouses'];
  if ((route === '/inventory/summary' || route === '/inventory/stock' || route === '/inventory/serials') && method === 'GET') return ['roles', 'employees', 'items', 'inventory-movements', 'reorder-levels', 'warehouses'];
  if ((route === '/inventory/ledger' || route === '/inventory/movements/{id}' || route === '/inventory/serials/{serialId}/history') && method === 'GET') return ['roles', 'employees', 'items', 'inventory-movements', 'warehouses'];
  if (route === '/inventory/reorder-levels' && method === 'GET') return ['roles', 'employees', 'items', 'reorder-levels', 'warehouses'];
  if (route === '/inventory/customer-stock/{leadId}' && method === 'GET') return ['roles', 'employees', 'leads', 'items', 'inventory-movements'];
  if ((route === '/warehouses' || route === '/warehouses/{id}') && method === 'GET') return ['roles', 'employees', 'warehouses'];
  if ((route === '/purchase-orders' || route === '/purchase-orders/{id}') && method === 'GET') return ['roles', 'employees', 'purchase-orders', 'vendors', 'po-ratings'];
  if ((route === '/price-bases' || route === '/price-bases/effective' || route === '/price-bases/{id}') && method === 'GET') return ['roles', 'price-bases'];
  if ((route === '/attendance' || route === '/attendance/summary') && method === 'GET') return ['roles', 'employees', 'offices', 'reporting-timings', 'attendance', 'holidays', 'leave-requests', 'attendance-regularisations'];
  if (route === '/comp-off/claims' && method === 'GET') return ['roles', 'employees', 'comp-off-claims'];
  if ((route === '/visits' || route === '/visits/{id}') && method === 'GET') return ['roles', 'employees', 'visits', 'leads'];
  if (route === '/organisation/chart' && method === 'GET') return ['roles', 'employees', 'offices', 'master:designations'];
  if (route === '/notes' && method === 'GET') return ['roles', 'employees', 'notes'];
  if (route === '/follow-up-rules' && method === 'GET') return ['roles', 'follow-up-rules'];
  if (route === '/priority-rules' && method === 'GET') return ['roles', 'priority-rules'];
  if (route === '/proposal-templates' && method === 'GET') return ['roles', 'employees', 'proposal-templates'];
  if (route === '/document-templates' && method === 'GET') return ['roles', 'employees', 'document-templates'];
  if (route === '/notification-templates' && method === 'GET') return ['roles', 'employees', 'notification-templates'];
  if (['/settings/channels', '/settings/leave-policy', '/settings/notifications', '/settings/numbering', '/settings/organisation'].includes(route) && method === 'GET') return ['roles', 'settings', 'leave-policies'];
  if ((route === '/leads/{id}' || route === '/leads/{id}/estimate' || route === '/leads/{id}/score' || route === '/leads/{id}/timeline' || route === '/leads/{id}/tasks' || route === '/leads/{id}/follow-ups' || route === '/leads/{id}/contact-logs') && method === 'GET') return ['roles', 'employees', 'leads', 'tasks', 'follow-ups', 'contact-logs', 'price-bases', 'priority-rules', 'master:lead-types', 'master:lead-stages', 'master:fuels', 'master:units', 'master:equipment-types', 'master:cylinder-types', 'master:biomass-types', 'master:lead-types'];
  if (route === '/proposals' && method === 'GET') return ['roles', 'employees', 'leads', 'proposals', 'proposal-versions', 'proposal-templates'];
  if ((route === '/leave/requests' || route === '/leave/appeals' || route === '/leave/requests/{id}' || route === '/leave/balances' || route === '/leave/calendar' || route === '/leave/monthly-report') && method === 'GET') return ['roles', 'employees', 'leave-requests', 'holidays', 'leave-policies', 'comp-off-claims', 'reporting-timings', 'master:leave-types'];
  if (route === '/announcements' && method === 'GET') return ['roles', 'employees', 'announcements', 'announcement-recipients'];
  if (route === '/notifications' && method === 'GET') return ['roles', 'employees', 'notifications'];
  if (route === '/holidays' && method === 'GET') return ['roles', 'holidays'];
  if (route === '/reporting-timings' && method === 'GET') return ['roles', 'employees', 'offices', 'reporting-timings'];
  if ((route === '/activity' || route === '/activity/{id}') && method === 'GET') return ['roles', 'employees'];
  if (route === '/activity/export' && method === 'POST') return ['roles', 'employees'];
  return null;
}

export function normalizeEmail(value: unknown) { return String(value || '').trim().toLowerCase(); }

export function assertAllowedWorkEmail(email: string, allowedDomains: string[] = [REQUIRED_EMAIL_DOMAIN]) {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Enter a valid work email');
  if (!isAllowedEmailDomain(email, allowedDomains)) throw new BadRequestException(`Work email must belong to an allowed domain (${allowedDomains.join(', ')})`);
}

async function findExistingUserByEmail(tx: any, email: string, organizationId?: string) {
  const normalized = normalizeEmail(email);
  if (!normalized || !tx?.user) return null;
  if (typeof tx.user.findUnique === 'function') {
    const exact = await tx.user.findUnique({ where: { email: normalized } });
    if (exact) return exact;
  }
  if (typeof tx.$queryRaw === 'function' && !organizationId) {
    const rows = await tx.$queryRaw`SELECT * FROM User WHERE LOWER(TRIM(email))=LOWER(${normalized}) LIMIT 1`;
    if (Array.isArray(rows) && rows[0]) return rows[0];
  }
  if (typeof tx.user.findMany === 'function') {
    const where = organizationId ? { organizationId } : undefined;
    const rows = await tx.user.findMany(where ? { where } : {});
    return rows.find((u: any) => normalizeEmail(u.email) === normalized) || null;
  }
  return null;
}

function pairEmployeesAndUsers(employees: any[], accounts: any[]) {
  const activeEmployees = employees.filter((e: any) => !e.deletedAt);
  const empById = new Map<string, any>(activeEmployees.map((e: any) => [e.id, e]));
  const userByEmployeeId = new Map<string, any>();
  const unmatchedUsers: any[] = [];
  for (const user of accounts) {
    if (user.employeeId && empById.has(user.employeeId) && !userByEmployeeId.has(user.employeeId)) {
      userByEmployeeId.set(user.employeeId, user);
    } else {
      unmatchedUsers.push(user);
    }
  }
  const unmatchedEmpByEmail = new Map<string, any>();
  for (const emp of activeEmployees) {
    if (userByEmployeeId.has(emp.id)) continue;
    const email = normalizeEmail(emp.workEmail);
    if (email && !unmatchedEmpByEmail.has(email)) unmatchedEmpByEmail.set(email, emp);
  }
  const userOnly: any[] = [];
  for (const user of unmatchedUsers) {
    const email = normalizeEmail(user.email);
    const empMatch = email ? unmatchedEmpByEmail.get(email) : undefined;
    if (empMatch && !userByEmployeeId.has(empMatch.id)) {
      userByEmployeeId.set(empMatch.id, user);
      unmatchedEmpByEmail.delete(email);
    } else {
      userOnly.push(user);
    }
  }
  return { activeEmployees, userByEmployeeId, userOnly };
}

export function buildCombinedUserRows(employees: any[], accounts: any[]) {
  const { activeEmployees, userByEmployeeId, userOnly } = pairEmployeesAndUsers(employees, accounts);
  const rows: any[] = activeEmployees.map((employee: any) => {
    const user: any = userByEmployeeId.get(employee.id);
    return { id: user?.id || employee.id, userId: user?.id || null, employeeId: employee.id, employeeCode: employee.code || '', fullName: user?.fullName || employee.fullName, email: user?.email || employee.workEmail || '', roleCode: user?.roleCode || employee.roleCode || null, roleId: employee.roleId || null, reportingManagerId: employee.reportingManagerId || null, officeId: employee.officeId || null, active: user ? user.active : false, employeeActive: employee.active !== false, accountStatus: user ? (user.active ? 'active' : 'inactive') : 'not_invited', employeeVersion: employee.version, isUserOnly: false };
  });
  for (const user of userOnly) {
    rows.push({ id: user.id, userId: user.id, employeeId: null, employeeCode: '', fullName: user.fullName || user.email, email: user.email, roleCode: user.roleCode || null, roleId: null, reportingManagerId: null, officeId: null, active: Boolean(user.active), employeeActive: true, accountStatus: user.active ? 'active' : 'inactive', employeeVersion: null, isUserOnly: true });
  }
  return rows;
}

export function buildCombinedEmployeeRows(employees: any[], accounts: any[], roles: any[] = []) {
  const { activeEmployees, userByEmployeeId, userOnly } = pairEmployeesAndUsers(employees, accounts);
  const rows: any[] = activeEmployees.map((employee: any) => {
    const user: any = userByEmployeeId.get(employee.id);
    return { ...employee, userId: user?.id || null, employeeId: employee.id, email: user?.email || employee.workEmail || '', workEmail: employee.workEmail || user?.email || '', roleCode: user?.roleCode || employee.roleCode || null, accountActive: user ? Boolean(user.active) : false, accountStatus: user ? (user.active ? 'active' : 'inactive') : 'not_invited', hasEmployeeRecord: true, isUserOnly: false };
  });
  for (const user of userOnly) {
    const roleKey = String(user.roleCode || '').trim().toLowerCase();
    const matchedRole = roleKey ? roles.find((r: any) => [r.code, r.name].some((val: any) => String(val || '').trim().toLowerCase() === roleKey)) : undefined;
    const createdAt = user.createdAt instanceof Date ? user.createdAt.toISOString() : (user.createdAt || new Date().toISOString());
    if (!rows.some((row: any) => row.id === user.id || row.userId === user.id)) {
      rows.push({ id: user.id, kind: 'employees', userId: user.id, employeeId: null, hasEmployeeRecord: false, isUserOnly: true, code: '', fullName: user.fullName || user.email, name: user.fullName || user.email, workEmail: user.email, email: user.email, roleId: matchedRole?.id || null, roleCode: user.roleCode || null, officeId: null, reportingManagerId: null, active: Boolean(user.active), accountActive: Boolean(user.active), accountStatus: user.active ? 'active' : 'inactive', version: 1, createdAt, updatedAt: createdAt, deletedAt: null });
    }
  }
  return rows;
}

export function decorateOwnerNames(result: any, route: string, employees: any[] = [], accounts: any[] = []) {
  const personById = new Map<string, string>();
  for (const emp of employees) {
    const name = String(emp.fullName || emp.name || '').trim();
    if (!name) continue;
    if (emp.id) personById.set(emp.id, name);
    if (emp.userId) personById.set(emp.userId, name);
  }
  for (const account of accounts) {
    const name = String(account.fullName || '').trim();
    if (!name) continue;
    if (account.id && !personById.has(account.id)) personById.set(account.id, name);
    if (account.employeeId && !personById.has(account.employeeId)) personById.set(account.employeeId, name);
  }
  const resolveName = (id: any) => (id ? personById.get(String(id)) || null : null);
  const decorateLead = (lead: Data) => {
    if (!lead || typeof lead !== 'object') return lead;
    return { ...lead, ownerName: lead.ownerId ? (resolveName(lead.ownerId) || lead.ownerName || null) : null };
  };
  const decorateTask = (task: Data) => {
    if (!task || typeof task !== 'object') return task;
    const assigneeIds = Array.isArray(task.assigneeIds) ? task.assigneeIds : [];
    return {
      ...task,
      ownerName: task.ownerId ? (resolveName(task.ownerId) || task.ownerName || null) : null,
      assigneeNames: assigneeIds.map((id: string) => resolveName(id)).filter(Boolean),
      ...(task.lead && typeof task.lead === 'object' ? { lead: decorateLead(task.lead) } : {}),
    };
  };
  if (route === '/today' && result && typeof result === 'object') {
    const decorateAttendanceRow = (row: Data) => {
      if (!row?.result?.markedAbsent || row.result.markedAbsentByName || !row.result.markedAbsentBy) return row;
      return { ...row, result: { ...row.result, markedAbsentByName: resolveName(row.result.markedAbsentBy) || null } };
    };
    const decorateItemRequest = (req: Data) => {
      if (!req || typeof req !== 'object') return req;
      const resolved = resolveName(req.ownerId || req.createdBy) || req.submittedByName || req.requesterName || null;
      return { ...req, requesterName: resolved, submittedByName: req.submittedByName || resolved };
    };
    return {
      ...result,
      dueFollowups: Array.isArray(result.dueFollowups) ? result.dueFollowups.map(decorateLead) : result.dueFollowups,
      myFollowups: Array.isArray(result.myFollowups) ? result.myFollowups.map(decorateLead) : result.myFollowups,
      leadRows: Array.isArray(result.leadRows) ? result.leadRows.map(decorateLead) : result.leadRows,
      dueTasks: Array.isArray(result.dueTasks) ? result.dueTasks.map(decorateTask) : result.dueTasks,
      myTasks: Array.isArray(result.myTasks) ? result.myTasks.map(decorateTask) : result.myTasks,
      absences: Array.isArray(result.absences) ? result.absences.map(decorateAttendanceRow) : result.absences,
      attendance: Array.isArray(result.attendance) ? result.attendance.map(decorateAttendanceRow) : result.attendance,
      pendingItemRequests: Array.isArray(result.pendingItemRequests) ? result.pendingItemRequests.map(decorateItemRequest) : result.pendingItemRequests,
    };
  }
  if (route === '/leads' || route === '/leads/{id}') {
    if (Array.isArray(result)) return result.map(decorateLead);
    if (Array.isArray(result?.data)) return { ...result, data: result.data.map(decorateLead) };
    if (result?.kind === 'leads') return decorateLead(result);
  }
  if (route === '/follow-ups') {
    if (Array.isArray(result)) return result.map(decorateTask);
    if (Array.isArray(result?.data)) return { ...result, data: result.data.map(decorateTask) };
  }
  return result;
}

export function validateEmployeeHierarchy(g: Graph, employeeId: string | null, b: Data, existing?: Data) {
  if (b.reportingManagerId) {
    const manager = g.get('employees', b.reportingManagerId);
    if (manager.active === false) throw new BadRequestException('Reporting manager must be an active employee');
    if (employeeId && manager.id === employeeId) throw new BadRequestException('An employee cannot report to themselves');
    if (employeeId) {
      const visited = new Set<string>([employeeId]);
      let cursor: any = manager;
      while (cursor?.reportingManagerId) {
        if (visited.has(cursor.reportingManagerId)) throw new BadRequestException('Circular reporting relationship is not allowed');
        visited.add(cursor.reportingManagerId);
        cursor = g.list('employees').find(e => e.id === cursor.reportingManagerId);
      }
    }
  }
  if (b.departmentId) g.get('master:departments', b.departmentId);
  if (b.designationId) g.get('master:designations', b.designationId);
  if (b.employmentTypeId) g.get('master:employment-types', b.employmentTypeId);
  const effectiveDesigId = b.designationId !== undefined ? b.designationId : existing?.designationId;
  const effectiveDeptId = b.departmentId !== undefined ? b.departmentId : existing?.departmentId;
  if (effectiveDesigId) {
    const desig = g.get('master:designations', effectiveDesigId);
    if (desig.departmentId && desig.departmentId !== effectiveDeptId) {
      throw new BadRequestException('Selected designation does not belong to the selected department');
    }
  }
}

@Injectable()
export class DispatcherService {
  constructor(@Inject(AuthService) private auth: AuthService, @Inject(StoreService) private store: StoreService, @Inject(PrismaService) private db: PrismaService, @Optional() @Inject(forwardRef(() => JobsService)) private jobs?: JobsService) { }
  async handle(op: Operation, req: any, res: any) {
    const route = op.path.slice(7);
    if (route === '/health/live') return { status: 'ok' };
    if (route === '/health/ready') { try { await this.db.$queryRaw`SELECT 1`; return { status: 'ready' }; } catch { throw new ServiceUnavailableException('Database unavailable'); } }
    if (route.startsWith('/webhooks/')) {
      const channel = route.split('/')[2];
      const isWa = channel === 'whatsapp';
      if (isWa) {
        whatsappLogger.log(formatWhatsappLog('webhook.post.received', {
          endpoint: '/api/v1/webhooks/whatsapp',
          requestId: req?.requestId || null,
          contentLength: Buffer.isBuffer(req?.rawBody) ? req.rawBody.length : null,
          hasSignatureHeader: typeof req?.headers?.['x-hub-signature-256'] === 'string',
        }));
      }
      verifyWebhook(channel, req);
      const events = isWa ? (req.body.entry || []).flatMap((e: any) => (e.changes || []).flatMap((c: any) => c.value?.statuses || [])) : [req.body];
      let updated = 0;
      let ignored = 0;
      if (isWa && events.length === 0) {
        whatsappLogger.log(formatWhatsappLog('webhook.event.ignored', {
          endpoint: '/api/v1/webhooks/whatsapp',
          requestId: req?.requestId || null,
          reason: 'no_status_events',
        }));
      }
      try {
        for (const event of events) {
          const messageId = event.id || event.messageId;
          if (!messageId) {
            ignored++;
            if (isWa) {
              whatsappLogger.log(formatWhatsappLog('webhook.event.ignored', {
                endpoint: '/api/v1/webhooks/whatsapp',
                requestId: req?.requestId || null,
                reason: 'missing_message_id',
              }));
            }
            continue;
          }
          const status = event.status;
          if (isWa) {
            const level = status === 'failed' ? 'warn' : 'log';
            whatsappLogger[level](formatWhatsappLog('message.status', {
              endpoint: '/api/v1/webhooks/whatsapp',
              requestId: req?.requestId || null,
              providerMessageId: String(messageId),
              status: typeof status === 'string' ? status : 'unknown',
              hasErrors: Array.isArray(event.errors) && event.errors.length > 0,
            }));
          }
          const records = await this.db.resource.findMany({ where: { kind: 'notification-deliveries' } });
          let matched = 0;
          for (const record of records) {
            const data = record.data as Data;
            if (data.providerMessageId !== messageId) continue;
            if (!['sent', 'delivered', 'read', 'failed', 'bounced'].includes(status)) {
              ignored++;
              if (isWa) {
                whatsappLogger.log(formatWhatsappLog('webhook.event.ignored', {
                  endpoint: '/api/v1/webhooks/whatsapp',
                  requestId: req?.requestId || null,
                  providerMessageId: String(messageId),
                  reason: 'unsupported_status',
                  status: typeof status === 'string' ? status : null,
                }));
              }
              continue;
            }
            await this.db.resource.update({ where: { id: record.id }, data: { data: { ...data, status, providerUpdatedAt: new Date().toISOString() }, version: { increment: 1 } } });
            updated++;
            matched++;
            if (isWa) {
              whatsappLogger.log(formatWhatsappLog('db.delivery_status.updated', {
                endpoint: '/api/v1/webhooks/whatsapp',
                requestId: req?.requestId || null,
                deliveryId: record.id,
                providerMessageId: String(messageId),
                status,
              }));
            }
          }
          if (isWa && matched === 0 && ['sent', 'delivered', 'read', 'failed', 'bounced'].includes(status)) {
            ignored++;
            whatsappLogger.log(formatWhatsappLog('webhook.event.ignored', {
              endpoint: '/api/v1/webhooks/whatsapp',
              requestId: req?.requestId || null,
              providerMessageId: String(messageId),
              reason: 'no_matching_delivery',
              status,
            }));
          }
        }
      } catch (error) {
        if (isWa) {
          whatsappLogger.error(formatWhatsappLog('db.delivery_status.failed', {
            endpoint: '/api/v1/webhooks/whatsapp',
            requestId: req?.requestId || null,
            error: sanitizeErrorMessage(error),
          }));
        }
        throw error;
      }
      if (isWa) {
        whatsappLogger.log(formatWhatsappLog('webhook.batch.processed', {
          endpoint: '/api/v1/webhooks/whatsapp',
          requestId: req?.requestId || null,
          received: events.length,
          updated,
          ignored,
        }));
      }
      return { acknowledged: true, updated };
    }
    const publicAuth = ['/auth/login', '/auth/password/forgot', '/auth/password/reset'];
    if (!publicAuth.includes(route)) await this.auth.authenticate(req, route === '/auth/me');
    if (route.startsWith('/auth/')) return { data: await this.auth.handle(route, op.method, req, res) };
    const b = validateBody(op, req.body || {}, req.params.masterType), p = req.params || {}, q = req.query || {};
    const readOnly = (op.method === 'GET' && !route.endsWith('/challan')) || ['/leads/estimate-preview', '/proposals/calculation-preview', '/proposals/sizing-preview'].includes(route);
    const kinds = kindsForOperation(route, op.method, p.masterType);
    return (this.store.run as any)(req.actor, !readOnly, async (g: Graph) => {
      checkOperation(g, op);
      if (((readOnly && kinds?.includes('locations')) || route === '/field/export') && (this.db as any)?.trackingLocation?.findMany) {
        const trackingRows = await (this.db as any).trackingLocation.findMany({
          where: { organizationId: g.actor.organizationId },
          include: { session: { select: { employeeId: true, deviceId: true } } },
          orderBy: { capturedAt: 'asc' },
        });
        const seen = new Set(g.rows.filter(r => r.kind === 'locations').map(r => `${r.employeeId}|${new Date(r.timestamp || r.createdAt).getTime()}`));
        for (const row of trackingRows) {
          const empId = row.session?.employeeId;
          if (!empId) continue;
          const ts = new Date(row.capturedAt);
          const key = `${empId}|${ts.getTime()}`;
          if (seen.has(key)) continue;
          seen.add(key);
          g.rows.push({
            id: row.id,
            kind: 'locations',
            parentId: null,
            ownerId: empId,
            employeeId: empId,
            code: null,
            version: 1,
            active: true,
            deletedAt: null,
            timestamp: ts.toISOString(),
            capturedAt: ts.toISOString(),
            latitude: Number(row.latitude),
            longitude: Number(row.longitude),
            accuracyMetres: row.accuracyMetres ?? null,
            speedMetresPerSecond: row.speedMetresPerSecond ?? null,
            headingDegrees: row.headingDegrees ?? null,
            sessionId: row.sessionId,
            deviceId: row.session?.deviceId || null,
            createdAt: (row.createdAt instanceof Date ? row.createdAt : ts).toISOString(),
            updatedAt: (row.createdAt instanceof Date ? row.createdAt : ts).toISOString(),
          } as any);
        }
      }
      for (const key of ['fileId', 'photoFileId', 'signatureFileId', 'voiceFileId', 'avatarFileId', 'logoFileId']) {
        if (b[key] && route !== '/files') assertAccess(g, g.get('files', b[key]));
      }
      for (const fid of b.attachmentIds || []) assertAccess(g, g.get('files', fid));
      let result: any;
      if (route === '/tasks' && op.method === 'POST') {
        result = createTaskOnce(g, b, req.headers?.['idempotency-key'], taskCreate);
      } else if (route === '/field/location-batches' && op.method === 'POST') {
        required(b, 'points'); if (b.points.length > 1000) throw new BadRequestException('At most 1000 points');
        const employeeId = g.actor.employeeId;
        if (employeeId && g.transaction?.trackingSession && g.transaction?.trackingLocation) {
          const parsed = b.points.map((point: Data) => trackingPoint({ ...point, capturedAt: point.timestamp || point.capturedAt }));
          let session = await g.transaction.trackingSession.findFirst({ where: { organizationId: g.actor.organizationId, employeeId, status: 'active' } });
          const devMeta = extractDeviceMetadata(b, req.headers);
          const resolvedBatchDeviceId = devMeta.deviceId || String(b.deviceId || 'field-batch').slice(0, 191) || null;
          if (!session) {
            const now = new Date();
            session = await g.transaction.trackingSession.create({ data: { organizationId: g.actor.organizationId, employeeId, deviceId: resolvedBatchDeviceId, startedAt: now, endedAt: now, status: 'stopped' } });
          }
          if (devMeta.deviceId) {
            await upsertDeviceRecord(this.db, g.actor, devMeta, { lastTrackingAt: new Date().toISOString() });
          }
          const created = await g.transaction.trackingLocation.createMany({ data: parsed.map((pt: any) => ({ ...pt, organizationId: g.actor.organizationId, sessionId: session.id })), skipDuplicates: true });
          result = { accepted: created.count, duplicates: parsed.length - created.count };
        } else {
          const rows = b.points.map((point: Data) => g.create('locations', { ...point, employeeId: g.actor.employeeId, ownerId: g.actor.employeeId || g.actor.id, deviceId: b.deviceId }));
          result = { accepted: rows.length };
        }
      } else if (route === '/employees' && op.method === 'POST') {
        g.admin();
        const { employeeCode, canSignIn: _ignoredCanSignIn, password, ...employeeFields } = b;
        const email = normalizeEmail(employeeFields.workEmail);
        const settings = await this.auth.getSignInSettings(g.actor.organizationId);
        assertAllowedWorkEmail(email, settings.allowedDomains);
        const passwordLoginEnabled = process.env.ENABLE_PASSWORD_LOGIN === 'true';
        if (password && !passwordLoginEnabled) throw new BadRequestException('Passwords are disabled; members sign in with Zoho');
        if (password !== undefined && password !== null && String(password).length > 0 && String(password).length < 8) {
          throw new BadRequestException('Password must be at least 8 characters');
        }
        if (g.list('employees').some((employee: any) => normalizeEmail(employee.workEmail) === email)) throw new BadRequestException('An employee with this work email already exists');
        const code = typeof employeeCode === 'string' ? employeeCode.trim() : '';
        if (code && g.list('employees', undefined, true).some((employee: any) => employee.code === code)) throw new BadRequestException('Employee code is already in use');
        const existingAccount = await findExistingUserByEmail(g.transaction, email);
        if (existingAccount) throw new BadRequestException('This email already has a Grid account');
        validateEmployeeHierarchy(g, null, employeeFields);
        const role = g.get('roles', employeeFields.roleId);
        const employee = g.create('employees', { ...employeeFields, workEmail: email, code: code || null });
        if (!g.list('reporting-timings').some(t => t.employeeId === employee.id)) g.create('reporting-timings', { employeeId: employee.id, ownerId: employee.id, startTime: '09:30', endTime: '18:30', graceMinutes: 15, workingDays: [1, 2, 3, 4, 5, 6], effectiveFrom: today(g.timezone) });
        const effectiveHash = passwordLoginEnabled && password
          ? passwordHash(String(password))
          : passwordHash(randomBytes(32).toString('hex'));
        const createdUser = await g.transaction.user.create({ data: { email, fullName: employee.fullName, organizationId: g.actor.organizationId, employeeId: employee.id, passwordHash: effectiveHash, roleCode: role.code || role.name, active: true } });
        result = { ...employee, userId: createdUser.id, roleCode: createdUser.roleCode, accountActive: true, accountStatus: 'active' };
      } else if (route === '/employees' && op.method === 'GET') {
        const accounts = g.transaction?.user?.findMany
          ? await g.transaction.user.findMany({ where: { organizationId: g.actor.organizationId }, select: { id: true, email: true, fullName: true, roleCode: true, employeeId: true, active: true, createdAt: true }, orderBy: { fullName: 'asc' } })
          : [];
        const combined = buildCombinedEmployeeRows(g.list('employees'), accounts, g.list('roles'));
        result = listResult(combined.filter((row: any) => canSee(g, row)), q);
      } else if (route === '/users' && op.method === 'GET') {
        g.admin();
        const accounts = await g.transaction.user.findMany({ where: { organizationId: g.actor.organizationId }, select: { id: true, email: true, fullName: true, roleCode: true, employeeId: true, active: true, createdAt: true }, orderBy: { fullName: 'asc' } });
        result = listResult(buildCombinedUserRows(g.list('employees'), accounts), q);
      } else if (route === '/files' && op.method === 'POST') {
        if (!req.file) throw new BadRequestException('file is required'); required(b, 'purpose');
        if (b.entityType && b.entityId) assertAccess(g, g.get(b.entityType, b.entityId));
        const allowed = ['application/pdf', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/png', 'image/jpeg', 'image/webp', 'audio/mpeg', 'audio/webm', 'audio/wav', 'video/mp4', 'video/webm', 'video/quicktime'];
        if (!allowed.includes(req.file.mimetype)) throw new BadRequestException('Unsupported file type');
        result = await storedFile(g, path.basename(req.file.originalname), req.file.mimetype, req.file.buffer);
        g.update(result, { purpose: b.purpose, entityType: b.entityType, entityId: b.entityId }, false);
      } else if (route.startsWith('/files/') && p.id) {
        const f = g.get('files', p.id); assertAccess(g, f);
        if (op.method === 'DELETE') { g.remove(f); result = { deleted: true }; }
        else if (route.endsWith('/download')) {
          const filename = path.join(uploadDirectory(), f.storageName);
          const bytes = await fs.readFile(filename);
          res.setHeader('Content-Type', f.mimeType);
          res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(f.originalName));
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Cache-Control', 'private, no-store'); res.send(bytes); return undefined;
        } else if (route.endsWith('/preview')) {
          if (!/^(image|audio|video)\//.test(String(f.mimeType || ''))) throw new BadRequestException('This file type cannot be previewed');
          const filename = path.join(uploadDirectory(), f.storageName);
          const bytes = await fs.readFile(filename);
          res.setHeader('Content-Type', f.mimeType);
          res.setHeader('Content-Disposition', 'inline; filename="' + path.basename(f.originalName).replace(/["\\\r\n]/g, '_') + '"');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Cache-Control', 'private, no-store'); res.send(bytes); return undefined;
        } else result = f;
      } else if (route.includes('/import/preview')) result = await importPreview(g, route.split('/')[1], b);
      else if (route.includes('/import/commit')) result = importCommit(g, route.split('/')[1], b);
      else if (route.endsWith('/import/template')) {
        const fields = route.startsWith('/leads') ? Object.keys(catalogue.fieldGroups).includes('Lead') ? catalogue.fieldGroups.Lead.split(',').map(x => x.trim().replace(/\*/g, '')) : [] : ['name', 'vendorTypeId', 'categoryIds'];
        res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', 'attachment; filename="import-template.csv"'); res.send(fields.join(',')); return;
      } else if (route.startsWith('/activity') || route.endsWith('/timeline') && route.startsWith('/leads/') || route.endsWith('/history') && route.startsWith('/masters/') || route === '/settings/history' || route === '/reporting-timings/history') {
        const where: any = { organizationId: g.actor.organizationId };
        if (p.id && route.startsWith('/leads/')) { assertAccess(g, g.get('leads', p.id)); where.entityId = p.id; }
        if (p.id && route.startsWith('/masters/')) { g.admin(); where.entityId = p.id; }
        if (route === '/settings/history') { g.admin(); where.moduleCode = 'settings'; }
        if (route === '/reporting-timings/history') where.moduleCode = 'reporting-timings';
        if (route.startsWith('/activity')) g.approval('activity');
        const filterSrc = route.endsWith('/export') ? { ...q, ...(b.filters || {}), fromDate: b.fromDate || b.date || q.fromDate || (b.filters as any)?.fromDate, toDate: b.toDate || b.date || q.toDate || (b.filters as any)?.toDate, officeId: b.officeId || q.officeId || (b.filters as any)?.officeId, actorId: b.actorId || q.actorId || (b.filters as any)?.actorId, roleCode: b.roleCode || q.roleCode || (b.filters as any)?.roleCode, search: b.search || q.search || (b.filters as any)?.search, moduleCode: b.moduleCode || q.moduleCode || (b.filters as any)?.moduleCode, actionCode: b.actionCode || q.actionCode || (b.filters as any)?.actionCode, entityId: b.entityId || q.entityId || (b.filters as any)?.entityId, sortOrder: b.sortOrder || q.sortOrder } : q;
        const fromDate = filterSrc.fromDate ? String(filterSrc.fromDate) : '';
        const toDate = filterSrc.toDate ? String(filterSrc.toDate) : '';
        if (fromDate && !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) throw new BadRequestException('Invalid fromDate');
        if (toDate && !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) throw new BadRequestException('Invalid toDate');
        if (fromDate && toDate && fromDate > toDate) throw new BadRequestException('fromDate must be on or before toDate');
        if (fromDate || toDate) {
          where.createdAt = {};
          if (fromDate) where.createdAt.gte = new Date(zonedTime(fromDate, '00:00', g.timezone));
          if (toDate) where.createdAt.lt = new Date(zonedTime(plusDays(toDate, 1), '00:00', g.timezone));
        }
        const allEmps = g.list('employees');
        const expandActorIds = (id: string): string[] => {
          const matched = allEmps.filter((e: any) => e.id === id || e.userId === id);
          const ids = new Set<string>([id]);
          for (const emp of matched) { if (emp.id) ids.add(emp.id); if (emp.userId) ids.add(emp.userId); }
          return [...ids];
        };
        let allowedActorIds: string[] | null = null;
        if (filterSrc.officeId) {
          const officeEmpIds = allEmps.filter(e => e.officeId === filterSrc.officeId).map(e => e.id);
          const linkedUsers = officeEmpIds.length && g.transaction?.user?.findMany
            ? await g.transaction.user.findMany({ where: { organizationId: g.actor.organizationId, employeeId: { in: officeEmpIds } }, select: { id: true } })
            : [];
          allowedActorIds = [...new Set([...officeEmpIds, ...linkedUsers.map((u: any) => u.id)])];
        }
        if (filterSrc.roleCode && String(filterSrc.roleCode).toLowerCase() !== 'all') {
          const roleNorm = String(filterSrc.roleCode).trim().toLowerCase();
          const roleRows = g.list('roles');
          const roleById = new Map(roleRows.map((r: any) => [r.id, String(r.code || r.name || '').toLowerCase()]));
          const roleEmps = allEmps.filter((e: any) => String(e.roleCode || roleById.get(e.roleId) || '').toLowerCase() === roleNorm);
          const roleIds = new Set<string>();
          for (const emp of roleEmps) { if (emp.id) roleIds.add(emp.id); if (emp.userId) roleIds.add(emp.userId); }
          if (g.transaction?.user?.findMany) {
            const roleUsers = await g.transaction.user.findMany({ where: { organizationId: g.actor.organizationId }, select: { id: true, roleCode: true } });
            for (const u of roleUsers) if (String(u.roleCode || '').toLowerCase() === roleNorm) roleIds.add(u.id);
          }
          allowedActorIds = allowedActorIds === null ? [...roleIds] : allowedActorIds.filter(id => roleIds.has(id));
        }
        const requestedActor = filterSrc.actorId || p.employeeId;
        if (requestedActor) {
          const expanded = expandActorIds(String(requestedActor));
          const finalIds = allowedActorIds !== null ? expanded.filter(id => allowedActorIds!.includes(id)) : expanded;
          where.actorId = finalIds.length === 1 ? finalIds[0] : { in: finalIds.length ? finalIds : ['__no_matching_actor__'] };
        } else if (allowedActorIds !== null) {
          where.actorId = { in: allowedActorIds.length ? allowedActorIds : ['__no_matching_actor__'] };
        }
        if (filterSrc.moduleCode && String(filterSrc.moduleCode) !== 'All') where.moduleCode = filterSrc.moduleCode;
        if (filterSrc.actionCode && String(filterSrc.actionCode) !== 'All') where.actionCode = filterSrc.actionCode;
        if (filterSrc.entityId) where.entityId = filterSrc.entityId;
        if (p.id && route === '/activity/{id}') where.id = p.id;
        let rows = await g.transaction.auditEvent.findMany({ where, orderBy: { createdAt: filterSrc.sortOrder === 'asc' ? 'asc' : 'desc' }, take: 10000 });
        if (route === '/reporting-timings/history') rows = rows.filter((e: any) => { const employee = allEmps.find(x => x.id === (e.changes as Data)?.employeeId); return e.actionCode === 'timing-change' && !!employee && canSee(g, employee); });
        if (filterSrc.search && String(filterSrc.search).trim()) {
          const qLower = String(filterSrc.search).trim().toLowerCase();
          const nameById = new Map<string, string>();
          for (const emp of allEmps) {
            if (emp.id) nameById.set(emp.id, String(emp.fullName || emp.name || ''));
            if (emp.userId) nameById.set(emp.userId, String(emp.fullName || emp.name || ''));
          }
          rows = rows.filter((e: any) => `${nameById.get(e.actorId) || e.actorId || ''} ${e.moduleCode || ''} ${e.actionCode || ''} ${e.entityId || ''} ${JSON.stringify(e.changes || {})}`.toLowerCase().includes(qLower));
        }
        const sanitizedRows = redact(g, rows);
        if (p.id && route === '/activity/{id}') {
          if (!sanitizedRows.length) throw new BadRequestException('Activity entry not found');
          result = sanitizedRows[0];
        } else if (route.endsWith('/export')) {
          g.events.push({ moduleCode: 'activity', actionCode: 'export', entityId: null, changes: { format: b.format || 'csv', rowCount: sanitizedRows.length, filters: { fromDate: fromDate || undefined, toDate: toDate || undefined, actorId: requestedActor || undefined, roleCode: filterSrc.roleCode || undefined, moduleCode: filterSrc.moduleCode || undefined, actionCode: filterSrc.actionCode || undefined, officeId: filterSrc.officeId || undefined, search: filterSrc.search || undefined } } });
          result = await exportFile(g, 'Activity', sanitizedRows, b.format);
        } else {
          result = listResult(sanitizedRows, { ...q, ...filterSrc, officeId: undefined, roleCode: undefined, search: undefined });
        }
      } else if (route === '/reports') result = definitions.filter(x => x.no !== 17 || g.actor.roleCode === 'Admin').map(x => ({ id: String(x.no), name: x.title, description: x.sub }));
      else if (route.startsWith('/reports/')) {
        const def = definitions.find(x => String(x.no) === p.reportId); if (!def) throw new BadRequestException('Unknown report');
        if (route.endsWith('/definition')) result = def;
        else {
          let auditRows: Data[] | undefined;
          if (p.reportId === '12') {
            g.approval('reports');
            const events = await g.transaction.auditEvent.findMany({ where: { organizationId: g.actor.organizationId }, take: 10000, orderBy: { createdAt: 'desc' } });
            const empByUser = new Map(g.list('employees').map((emp: any) => [emp.userId || emp.id, emp.fullName]));
            const strip = (val: any): any => { if (!val || typeof val !== 'object') return val; if (Array.isArray(val)) return val.map(strip); const out: Data = {}; for (const [k, v] of Object.entries(val)) { if (/password|secret|token|credential|hash|key|bank|netoff|margin/i.test(k)) continue; out[k] = strip(v); } return out; };
            auditRows = events.map((e: any, i: number) => ({ sno: i + 1, ts: e.createdAt.toISOString(), d: e.createdAt.toISOString().slice(0, 10), u: empByUser.get(e.actorId) || e.actorId, mod: e.moduleCode, a: e.actionCode, rec: e.entityId, desc: JSON.stringify(strip(e.changes)), dev: 'API' }));
          }
          const run = runReport(g, p.reportId, b, auditRows);
          result = route.endsWith('/export') ? await exportFormattedReport(g, run, b.format) : run;
        }
      } else if (route === '/settings/organisation' && op.method === 'PATCH') {
        g.admin();
        if (b.timezone) { try { new Intl.DateTimeFormat('en', { timeZone: b.timezone }).format(new Date()); } catch { throw new BadRequestException('Invalid timezone'); } }
        await g.transaction.organization.update({ where: { id: g.actor.organizationId }, data: { name: b.name, timezone: b.timezone } });
        if (b.timezone) g.timezone = b.timezone;
        const setting = g.setting('organisation');
        result = setting.id ? g.update(setting as any, b) : g.create('settings', { ...b, code: 'organisation' });
      } else if (route === '/settings/channels' && op.method === 'GET') {
        g.admin();
        const ch = g.setting('channels');
        const emailCred = g.setting('channel-credentials:Email');
        const waCred = g.setting('channel-credentials:WhatsApp');
        const zbCred = g.setting('channel-credentials:ZohoBooks');
        const envSmtp = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
        const emailConfigured = Boolean(emailCred?.encryptedCredentials || emailCred?.secret || envSmtp);
        const whatsappConfigured = Boolean(waCred?.encryptedCredentials || waCred?.secret);
        const zohoBooksConfigured = Boolean(zbCred?.encryptedCredentials);
        result = {
          ...ch,
          configured: { Email: emailConfigured, WhatsApp: whatsappConfigured, ZohoBooks: zohoBooksConfigured },
          emailConfigured,
          emailProvider: emailCred?.provider || ch?.emailProvider || (envSmtp ? 'smtp' : ''),
          emailHost: emailCred?.host || ch?.emailHost || '',
          emailPort: emailCred?.port || ch?.emailPort || '',
          emailSecure: emailCred?.secure ?? ch?.emailSecure ?? true,
          emailUser: emailCred?.user || ch?.emailUser || '',
          whatsappConfigured,
          whatsappPhoneNumberId: waCred?.phoneNumberId || ch?.whatsappPhoneNumberId || '',
          zohoBooksConfigured,
          zohoBooksRegion: zbCred?.region || 'in',
          zohoBooksOrganizationId: zbCred?.organizationId || '',
          zohoBooksClientId: zbCred?.clientId || '',
        };
      } else if (route.includes('/credentials')) {
        g.admin();
        const rawChannel = String(p.channel || '').toLowerCase();
        const channelName = rawChannel === 'email' ? 'Email' : rawChannel === 'whatsapp' ? 'WhatsApp' : (rawChannel === 'zoho_books' || rawChannel === 'zohobooks') ? 'ZohoBooks' : '';
        if (!channelName) throw new BadRequestException('channel must be Email, WhatsApp or zoho_books');
        if (!b.credentialValues || typeof b.credentialValues !== 'object') throw new BadRequestException('credentialValues required');
        const provider = String(b.provider || (channelName === 'Email' ? 'smtp' : channelName === 'ZohoBooks' ? 'zoho_books' : 'whatsapp_cloud')).trim().toLowerCase();
        const section = 'channel-credentials:' + channelName;
        const existing = g.setting(section);
        let existingSecret: any = {};
        if (existing?.encryptedCredentials || existing?.secret) {
          try { existingSecret = decrypt(existing.encryptedCredentials || existing.secret) || {}; } catch { existingSecret = {}; }
        }
        const channelsSetting = g.setting('channels');
        if (channelName === 'ZohoBooks') {
          const vals = b.credentialValues;
          const region = String(vals.region || existingSecret.region || 'in').trim().toLowerCase() === 'com' ? 'com' : 'in';
          const organizationId = String(vals.organizationId || existingSecret.organizationId || '').trim();
          const clientId = String(vals.clientId || existingSecret.clientId || '').trim();
          const clientSecret = String(vals.clientSecret || existingSecret.clientSecret || '').trim();
          const refreshToken = String(vals.refreshToken || existingSecret.refreshToken || '').trim();
          if (!organizationId || !clientId) throw new BadRequestException('Zoho Books Organization ID and Client ID are required');
          if (!clientSecret || !refreshToken) throw new BadRequestException('Zoho Client Secret and Refresh Token are required');
          const encryptedCredentials = encrypt({ region, organizationId, clientId, clientSecret, refreshToken });
          const data = { code: section, provider: 'zoho_books', region, organizationId, clientId, encryptedCredentials };
          if (existing.id) g.update(existing as any, data, false); else g.create('settings', data);
          result = { configured: true, channel: 'zoho_books', region, organizationId, clientId };
        } else if (channelName === 'Email') {
          const isZoho = provider === 'zoho_mail' || provider === 'zoho';
          const vals = b.credentialValues;
          const host = String(vals.host || (isZoho ? 'smtp.zoho.in' : existingSecret.host || '')).trim();
          const port = Number(vals.port || (isZoho ? 465 : existingSecret.port || 587));
          const secure = vals.secure !== undefined ? Boolean(vals.secure) : port === 465;
          const user = String(vals.user || vals.username || vals.email || existingSecret.user || '').trim();
          const password = String(vals.password || vals.appPassword || existingSecret.password || '').trim();
          const from = String(vals.from || vals.fromEmail || channelsSetting?.fromEmail || existingSecret.from || user || '').trim();
          if (!host || !from) throw new BadRequestException('host and from email are required');
          if (user && !password) throw new BadRequestException('SMTP password or Zoho App Password is required');
          const encryptedCredentials = encrypt({ provider, host, port, secure, user, password, from });
          const data = { code: section, provider, host, port, secure, user, from, encryptedCredentials };
          if (existing.id) g.update(existing as any, data, false); else g.create('settings', data);
          const meta = { emailConfigured: true, emailProvider: provider, emailHost: host, emailPort: port, emailSecure: secure, emailUser: user };
          if (channelsSetting.id) g.update(channelsSetting as any, meta, false); else g.create('settings', { ...meta, code: 'channels' });
          result = { configured: true, channel: channelName, provider, host, port, secure, user, from };
        } else {
          required(b.credentialValues, 'apiVersion', 'phoneNumberId', 'token', 'templateName');
          const encryptedCredentials = encrypt(b.credentialValues);
          const data = { code: section, provider, phoneNumberId: b.credentialValues.phoneNumberId, encryptedCredentials };
          if (existing.id) g.update(existing as any, data, false); else g.create('settings', data);
          if (channelsSetting.id) g.update(channelsSetting as any, { whatsappConfigured: true, whatsappPhoneNumberId: b.credentialValues.phoneNumberId }, false);
          result = { configured: true, channel: channelName };
        }
      } else if (route === '/settings/channels/{channel}/test') {
        g.admin();
        const rawChannel = String(p.channel || '').toLowerCase();
        if (rawChannel === 'zoho_books' || rawChannel === 'zohobooks') {
          const cred = g.setting('channel-credentials:ZohoBooks');
          let zb: any = null;
          if (cred?.encryptedCredentials) { try { zb = decrypt(cred.encryptedCredentials); } catch { zb = null; } }
          if (!zb?.organizationId || !zb?.clientId || !zb?.clientSecret || !zb?.refreshToken) {
            throw new BadRequestException('Configure Zoho Books credentials before syncing');
          }
          const dc = zb.region === 'com' ? 'com' : 'in';
          const tokenUrl = `https://accounts.zoho.${dc}/oauth/v2/token`;
          const tokenRes = await fetch(tokenUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              refresh_token: zb.refreshToken,
              client_id: zb.clientId,
              client_secret: zb.clientSecret,
              grant_type: 'refresh_token',
            }),
            signal: AbortSignal.timeout(15000),
          });
          const tokenJson: any = await tokenRes.json().catch(() => ({}));
          if (!tokenRes.ok || !tokenJson?.access_token) {
            throw new BadRequestException(tokenJson?.error || 'Could not obtain Zoho Books access token');
          }
          const apiBase = `https://www.zohoapis.${dc}/books/v3`;
          const itemsRes = await fetch(`${apiBase}/items?organization_id=${encodeURIComponent(zb.organizationId)}&per_page=200`, {
            headers: { Authorization: `Zoho-oauthtoken ${tokenJson.access_token}` },
            signal: AbortSignal.timeout(20000),
          });
          const itemsJson: any = await itemsRes.json().catch(() => ({}));
          if (!itemsRes.ok || !Array.isArray(itemsJson?.items)) {
            throw new BadRequestException(itemsJson?.message || `Zoho Books items fetch failed (${itemsRes.status})`);
          }
          const defaultCat = g.list('master:item-categories')[0]?.id || '';
          const defaultSub = g.list('master:item-subcategories').find((s: any) => s.categoryId === defaultCat)?.id || g.list('master:item-subcategories')[0]?.id || '';
          const defaultUnit = g.list('master:units')[0]?.id || '';
          const existingItems = g.list('items');
          let created = 0;
          let updated = 0;
          for (const zi of itemsJson.items) {
            const name = String(zi.name || '').trim();
            if (!name) continue;
            const match = existingItems.find((e: any) => (zi.item_id && e.zohoItemId === String(zi.item_id)) || (zi.sku && e.sku === String(zi.sku)) || String(e.name || '').trim().toLowerCase() === name.toLowerCase());
            const payload = {
              name,
              zohoItemId: zi.item_id ? String(zi.item_id) : undefined,
              sku: zi.sku ? String(zi.sku) : undefined,
              hsnCode: zi.hsn_or_sac ? String(zi.hsn_or_sac) : undefined,
              purchaseCost: Number(zi.purchase_rate || zi.rate || 0),
              sellingPrice: Number(zi.rate || 0),
              description: zi.description ? String(zi.description) : undefined,
              active: zi.status ? zi.status === 'active' : true,
            };
            if (match) {
              g.update(match as any, payload, false);
              updated += 1;
            } else if (defaultCat && defaultSub && defaultUnit) {
              g.create('items', { ...payload, categoryId: defaultCat, subcategoryId: defaultSub, unitId: defaultUnit });
              created += 1;
            }
          }
          result = { synced: true, totalFetched: itemsJson.items.length, created, updated };
        } else {
        const channelName = rawChannel === 'email' ? 'Email' : rawChannel === 'whatsapp' ? 'WhatsApp' : '';
        if (!channelName) throw new BadRequestException('Unknown channel');
        const actorEmail = g.actor.employeeId ? (g.list('employees').find((e: any) => e.id === g.actor.employeeId)?.workEmail || '') : '';
        const recipient = String(b.recipient || actorEmail || '').trim();
        if (!recipient) throw new BadRequestException('recipient is required');
        const cred = g.setting('channel-credentials:' + channelName);
        let config: any = null;
        if (cred?.encryptedCredentials || cred?.secret) {
          try { config = decrypt(cred.encryptedCredentials || cred.secret); } catch { config = null; }
        }
        if (!config && channelName === 'Email' && process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
          const port = Number(process.env.SMTP_PORT || 587);
          config = { host: process.env.SMTP_HOST, port, secure: process.env.SMTP_SECURE === 'true' || port === 465, user: process.env.SMTP_USER, password: process.env.SMTP_PASS, from: process.env.SMTP_FROM || process.env.SMTP_USER };
        }
        if (!config) throw new BadRequestException(`Configure ${channelName} credentials before sending a test message`);
        const ch = g.setting('channels');
        if (channelName === 'Email') {
          const rawFrom = ch?.fromEmail || config.from || config.user;
          const senderName = ch?.senderName ? String(ch.senderName).replace(/"/g, '') : '';
          config = { ...config, from: senderName && rawFrom && !String(rawFrom).includes('<') ? `"${senderName}" <${rawFrom}>` : rawFrom };
        }
        try {
          const messageId = await sendProvider(channelName, recipient, String(b.subject || 'Clear Energy Grid — Test Email'), String(b.message || `This is a test ${channelName} message from Clear Energy Grid.`), config);
          result = { sent: true, channel: rawChannel, recipient, messageId: messageId || null };
        } catch (err: any) {
          throw new BadRequestException(err?.message || `${channelName} delivery failed`);
        }
        }
      } else if ((route === '/employees/{id}' || route === '/employees/{id}/profile' || route === '/employees/{id}/attendance' || route === '/employees/{id}/leave-balances') && op.method === 'GET') {
        const existingEmployee = g.list('employees').find((e: any) => e.id === p.id || e.code === p.id);
        if (existingEmployee) {
          assertAccess(g, existingEmployee);
          if (route === '/employees/{id}/attendance') result = { data: g.list('attendance').filter(x => canSee(g, x) && x.employeeId === existingEmployee.id) };
          else if (route === '/employees/{id}/leave-balances') result = execute(g, op, p, b, q);
          else {
            const accounts = g.transaction?.user?.findMany
              ? await g.transaction.user.findMany({ where: { organizationId: g.actor.organizationId }, select: { id: true, email: true, fullName: true, roleCode: true, employeeId: true, active: true, createdAt: true } })
              : [];
            result = buildCombinedEmployeeRows([existingEmployee], accounts, g.list('roles')).find((row: any) => row.id === existingEmployee.id) || existingEmployee;
          }
        } else if (g.transaction?.user?.findMany) {
          const accounts = await g.transaction.user.findMany({ where: { organizationId: g.actor.organizationId }, select: { id: true, email: true, fullName: true, roleCode: true, employeeId: true, active: true, createdAt: true } });
          const synthetic = buildCombinedEmployeeRows(g.list('employees'), accounts, g.list('roles')).find((row: any) => row.isUserOnly && row.id === p.id);
          if (!synthetic) g.get('employees', p.id);
          assertAccess(g, synthetic);
          if (route === '/employees/{id}/attendance') result = { data: [] };
          else if (route === '/employees/{id}/leave-balances') result = [];
          else result = synthetic;
        } else {
          result = await execute(g, op, p, b, q);
        }
      } else if (route === '/employees/{id}/status' && op.method === 'PATCH') {
        const employee = g.get('employees', p.id); assertAccess(g, employee); changedVersion(employee, b);
        const user = await g.transaction.user.findFirst({ where: { organizationId: g.actor.organizationId, employeeId: p.id } });
        if (user) {
          g.admin();
          if (user.roleCode === 'Admin' && b.active === false) { const count = await g.transaction.user.count({ where: { organizationId: g.actor.organizationId, roleCode: 'Admin', active: true } }); if (count <= 1) throw new BadRequestException('Keep at least one active Admin'); }
          await g.transaction.user.update({ where: { id: user.id }, data: { active: b.active } });
          if (b.active === false) { await g.transaction.session.deleteMany({ where: { userId: user.id } }); await g.transaction.passwordResetToken.deleteMany({ where: { userId: user.id } }); }
        }
        result = g.update(employee, b, false);
      } else if (route === '/employees/{id}/invite') {
        g.admin(); const employee = g.get('employees', p.id); required(employee, 'workEmail'); if (employee.active === false) throw new BadRequestException('Cannot invite an inactive employee');
        const email = normalizeEmail(employee.workEmail);
        const settings = await this.auth.getSignInSettings(g.actor.organizationId);
        assertAllowedWorkEmail(email, settings.allowedDomains);
        let user = await findExistingUserByEmail(g.transaction, email);
        if (user && user.organizationId !== g.actor.organizationId) throw new BadRequestException('Email already belongs to another organisation');
        if (user && user.employeeId && user.employeeId !== employee.id) throw new BadRequestException('This email is already linked to another employee');
        if (!user) {
          const assignedRole = employee.roleId ? g.get('roles', employee.roleId) : null;
          user = await g.transaction.user.create({ data: { email, fullName: employee.fullName, organizationId: g.actor.organizationId, employeeId: employee.id, passwordHash: passwordHash(randomBytes(32).toString('hex')), roleCode: assignedRole?.code || assignedRole?.name || 'Member' } });
        } else if (!user.employeeId) {
          user = await g.transaction.user.update({ where: { id: user.id }, data: { employeeId: employee.id } });
        }
        result = g.create('jobs', { type: 'account-email', status: 'queued', ownerId: g.actor.employeeId || g.actor.id, payload: { recipient: email, title: 'Your Clear Energy Grid account is ready', encryptedMessage: encrypt(`Your Grid account is active for ${email}. Sign in using your @${REQUIRED_EMAIL_DOMAIN} Zoho account.`) } });
        g.event('invite', employee, { signInMethod: 'zoho', signInInvitation: 'queued' });
      } else if (route === '/employees/{id}/revoke-sessions') {
        g.admin();
        const existingEmployee = g.list('employees').find((e: any) => e.id === p.id || e.code === p.id);
        const user = existingEmployee
          ? await g.transaction.user.findFirst({ where: { organizationId: g.actor.organizationId, employeeId: existingEmployee.id } })
          : await g.transaction.user.findFirst({ where: { organizationId: g.actor.organizationId, id: p.id } });
        if (!existingEmployee && !user) g.get('employees', p.id);
        result = { revoked: user ? (await g.transaction.session.deleteMany({ where: { userId: user.id } })).count : 0 };
        if (existingEmployee) g.event('revoke-sessions', existingEmployee, { sessionsRevoked: result.revoked });
      } else if (route === '/employees/{id}/access') {
        g.admin(); const employee = g.get('employees', p.id); const user = await g.transaction.user.findFirst({ where: { organizationId: g.actor.organizationId, employeeId: p.id } });
        if (!user) throw new BadRequestException('Employee does not have an account');
        const role = g.get('roles', b.roleId); changedVersion(employee, b);
        validateEmployeeHierarchy(g, employee.id, b, employee);
        if (user.roleCode === 'Admin' && (b.active === false || (role.code || role.name) !== 'Admin')) {
          const count = await g.transaction.user.count({ where: { organizationId: g.actor.organizationId, roleCode: 'Admin', active: true } });
          if (count <= 1) throw new BadRequestException('Keep at least one active Admin');
        }
        await g.transaction.user.update({ where: { id: user.id }, data: { roleCode: role.code || role.name, active: b.active ?? user.active } });
        if (b.active === false) { await g.transaction.session.deleteMany({ where: { userId: user.id } }); await g.transaction.passwordResetToken.deleteMany({ where: { userId: user.id } }); }
        result = g.update(employee, b, false);
      } else if (route === '/jobs/{jobId}/retry') {
        g.admin(); const job = g.get('jobs', p.jobId); changedVersion(job, b);
        if (!['blocked', 'failed'].includes(job.status)) throw new BadRequestException('Retry only a blocked or failed job');
        result = g.update(job, { status: 'queued', error: null, payload: { ...job.payload, scheduledAt: undefined }, version: b.version });
      } else if (route.startsWith('/jobs/') || route.startsWith('/notification-deliveries/')) {
        const r = g.get(route.startsWith('/jobs/') ? 'jobs' : 'notification-deliveries', p.jobId || p.id); assertAccess(g, r);
        result = { ...r, payload: undefined };
      } else if (route === '/quote-comparisons/export') {
        const rows = execute(g, op, p, b, q);
        if ((b.format || 'xlsx') === 'xlsx') {
          result = await exportComparativeExcel(g, rows, b.quantities || {}, b.asOfDate || '');
        } else {
          result = await exportFile(g, 'Quote comparison', redact(g, rows), b.format);
        }
      } else if (route === '/field/export' && op.method === 'POST') {
        const fromDate = String(b.fromDate || b.date || today(g.timezone));
        const toDate = String(b.toDate || b.date || fromDate);
        if (fromDate > toDate) throw new BadRequestException('fromDate must be on or before toDate');
        const employeeId = b.employeeId || (b.filters as any)?.employeeId;
        const officeId = b.officeId || (b.filters as any)?.officeId;
        const managerId = b.managerId || (b.filters as any)?.managerId;
        if (b.reportType === 'check-ins') {
          const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: g.timezone });
          const employeesById = new Map(g.list('employees').map(e => [e.id, e]));
          const leadsById = new Map(g.list('leads').map(l => [l.id, l]));
          const outcomesById = new Map(g.list('master:visit-outcomes').map(o => [o.id, o]));
          const nextStepsById = new Map(g.list('master:next-step-types').map(n => [n.id, n]));
          const visitRows = g.list('visits')
            .filter(v => canSee(g, v) && v.checkInAt)
            .filter(v => { const d = fmt.format(new Date(v.checkInAt)); return d >= fromDate && d <= toDate; })
            .filter(v => !employeeId || v.employeeId === employeeId)
            .filter(v => !officeId || employeesById.get(v.employeeId)?.officeId === officeId)
            .filter(v => !managerId || employeesById.get(v.employeeId)?.reportingManagerId === managerId)
            .map(v => {
              const emp = employeesById.get(v.employeeId);
              const lead = leadsById.get(v.leadId);
              const mins = v.checkOutAt ? Math.max(0, Math.round((Date.parse(v.checkOutAt) - Date.parse(v.checkInAt)) / 60000)) : null;
              return {
                Date: fmt.format(new Date(v.checkInAt)),
                Member: emp?.fullName || v.employeeId,
                LeadId: lead?.code || v.leadId,
                Customer: lead?.companyName || lead?.name || v.leadId,
                City: lead?.city || '',
                CheckIn: v.checkInAt,
                CheckOut: v.checkOutAt || '',
                MinutesOnSite: mins ?? '',
                MetresFromPin: v.distanceMetres != null ? Math.round(Number(v.distanceMetres)) : '',
                Inside200m: v.insideRadius ? 'Yes' : 'No',
                ReasonOutside: v.outsideRadiusReason || '',
                Outcome: outcomesById.get(v.outcomeId)?.name || v.outcomeId || '',
                NextStep: nextStepsById.get(v.nextStepTypeId)?.name || v.nextStepText || '',
              };
            });
          result = await exportFile(g, 'field-check-ins', visitRows, b.format, ['Date', 'Member', 'LeadId', 'Customer', 'City', 'CheckIn', 'CheckOut', 'MinutesOnSite', 'MetresFromPin', 'Inside200m', 'ReasonOutside', 'Outcome', 'NextStep']);
        } else {
          const summary = fieldSummary(g, { fromDate, toDate, employeeId, officeId, managerId });
          const exportRows = summary.map((row: Data) => ({
            Member: row.name,
            FromDate: row.fromDate,
            ToDate: row.toDate,
            CheckIn: row.attendance?.checkInAt || '',
            CheckOut: row.attendance?.checkOutAt || '',
            AttendanceStatus: row.attendance?.status || '',
            Visits: row.visits,
            CompletedVisits: row.completedVisits,
            Inside200m: row.insideRadius,
            MinutesAtCustomers: Math.round(Number(row.minutesAtCustomers || 0) * 10) / 10,
            TravelMinutes: Math.round(Number(row.travelMinutes || 0) * 10) / 10,
            DistanceKm: Math.round(Number(row.recordedDistanceKm || 0) * 100) / 100,
            TasksDone: Number(row.tasksDone || 0),
            TasksOverdue: Number(row.tasksOverdue || 0),
            FollowUpsMissed: Number(row.followUpsMissed || 0),
            UnplannedStops: Array.isArray(row.unplannedStops) ? row.unplannedStops.length : 0,
            MissingSignal: row.missingSignal ? 'Yes' : 'No',
            Manager: row.managerName || '',
          }));
          result = await exportFile(g, b.reportType === 'performance' ? 'field-performance' : 'field-day-report', exportRows, b.format, ['Member', 'FromDate', 'ToDate', 'CheckIn', 'CheckOut', 'AttendanceStatus', 'Visits', 'CompletedVisits', 'Inside200m', 'MinutesAtCustomers', 'TravelMinutes', 'DistanceKm', 'TasksDone', 'TasksOverdue', 'FollowUpsMissed', 'UnplannedStops', 'MissingSignal', 'Manager']);
        }
      } else if (route.endsWith('/export')) {
        const root = route.split('/')[1];
        const kind = root === 'field' ? 'visits' : root === 'leave' ? 'leave-requests' : root === 'inventory' ? 'inventory-movements' : root;
        const rows = g.list(kind).filter(r => canSee(g, r));
        if (root === 'vendors') {
          const todayLabel = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: g.timezone || 'Asia/Kolkata' }).format(new Date()).replace(/\s+/g, '-');
          result = await exportFile(g, `Grid_vendors_and_quotes_${todayLabel}`, vendorExportRows(g), b.format, VENDOR_EXPORT_COLUMNS);
        } else {
          const collected: Data[] = []; let page = 1, total = 0;
          do { const chunk = listResult(rows, { ...(b.filters || {}), sortBy: b.sortBy, sortOrder: b.sortOrder, page, pageSize: 200 }); collected.push(...chunk.data); total = chunk.meta.total; page++; } while (collected.length < total);
          result = await exportFile(g, root, root === 'leads' ? leadExportRows(g, redact(g, collected.map(lead => projectLeadCalculation(g, lead)))) : collected, b.format, root === 'leads' ? LEAD_EXPORT_COLUMNS : undefined);
        }
      } else if ((route.endsWith('/documents') && (route.startsWith('/proposals/') || route.startsWith('/purchase-orders/'))) || route.endsWith('/challan')) {
        const kind = route.startsWith('/proposals') ? 'proposals' : route.startsWith('/purchase-orders') ? 'purchase-orders' : 'inventory-movements';
        const r = g.get(kind, p.id); assertAccess(g, r);
        if (kind === 'proposals') {
          result = await exportProposalDocument(g, r, b.format || 'pdf');
          emitWhatsappBusinessEvent(g.actor.organizationId, 'proposal.document_generated', {
            entityId: r.id,
            entityType: 'proposals',
            variables: {
              company_name: r.companyName || '',
              client_name: r.attention || r.companyName || '',
              proposal_number: r.code || r.id,
              proposal_title: r.title || r.companyName || 'LPG Proposal',
            },
          });
        } else if (kind === 'purchase-orders' && (b.format || 'pdf') === 'pdf') {
          result = await exportPurchaseOrderPdf(g, r);
        } else {
          result = await exportFile(g, r.code || r.challanNumber || kind, [redact(Object.assign(Object.create(g), { actor: { ...g.actor, roleCode: 'Member' } }), r)], b.format || 'pdf');
        }
      } else {
        if (route === '/employees/{id}' && op.method === 'PATCH') {
          const existing = g.get('employees', p.id); assertAccess(g, existing);
          if (b.workEmail !== undefined) {
            const nextEmail = normalizeEmail(b.workEmail);
            const currentEmail = normalizeEmail(existing.workEmail);
            const settings = await this.auth.getSignInSettings(g.actor.organizationId);
            assertAllowedWorkEmail(nextEmail, settings.allowedDomains);
            if (nextEmail !== currentEmail) g.admin();
            if (g.list('employees').some((emp: any) => emp.id !== existing.id && normalizeEmail(emp.workEmail) === nextEmail)) throw new BadRequestException('An employee with this work email already exists');
            const existingByEmail = await findExistingUserByEmail(g.transaction, nextEmail);
            if (existingByEmail && existingByEmail.employeeId !== existing.id) throw new BadRequestException('This email already has a Grid account');
            b.workEmail = nextEmail;
            const linkedUser = await g.transaction.user.findFirst({ where: { organizationId: g.actor.organizationId, employeeId: existing.id } });
            if (linkedUser && normalizeEmail(linkedUser.email) !== nextEmail) {
              await g.transaction.user.update({ where: { id: linkedUser.id }, data: { email: nextEmail } });
            }
          }
          if (b.roleId !== undefined && b.roleId !== existing.roleId) {
            g.admin();
            const nextRole = g.get('roles', b.roleId);
            const linkedUser = await g.transaction.user.findFirst({ where: { organizationId: g.actor.organizationId, employeeId: existing.id } });
            if (linkedUser) {
              const nextRoleCode = nextRole.code || nextRole.name;
              if (linkedUser.roleCode === 'Admin' && nextRoleCode !== 'Admin') {
                const count = await g.transaction.user.count({ where: { organizationId: g.actor.organizationId, roleCode: 'Admin', active: true } });
                if (count <= 1) throw new BadRequestException('Keep at least one active Admin');
              }
              await g.transaction.user.update({ where: { id: linkedUser.id }, data: { roleCode: nextRoleCode } });
            }
          }
          validateEmployeeHierarchy(g, p.id, b, existing);
        }
        const beforeNotifIds = op.method !== 'GET' ? new Set(g.list('notifications').map((n: any) => n.id)) : null;
        result = await execute(g, op, p, b, q);
        if (beforeNotifIds) {
          const pushItems: ExpoPushItem[] = [];
          for (const row of g.rows) {
            if (g.dirty.has(row.id) && row.kind === 'notifications' && !row.deletedAt && !beforeNotifIds.has(row.id) && Array.isArray(row.recipientIds) && row.recipientIds.length) {
              const pushEntityType = row.entityType === 'reporting-timings' ? 'employees' : row.entityType;
              pushItems.push({
                title: row.title || 'Grid notification',
                body: String(row.message || '').replace(/\*\*/g, '').trim(),
                recipientIds: row.recipientIds,
                channelId: pushChannelForEvent(row.eventKey, Boolean(row.urgent)),
                priority: 'high',
                data: {
                  entityType: pushEntityType,
                  entityId: row.entityId,
                  ...(row.entityType === 'reporting-timings' ? { eventType: 'reporting-timings' } : {}),
                  ...(row.eventKey ? { eventKey: row.eventKey } : {}),
                  ...(row.urgent ? { urgent: true } : {}),
                  ...(row.type ? { type: row.type } : {}),
                  ...(row.commentId ? { commentId: row.commentId } : {}),
                  ...(row.notificationType ? { notificationType: row.notificationType } : {}),
                },
              });
            }
          }
          if (pushItems.length) {
            setImmediate(() => { void sendExpoPushMessages(this.db, g.actor.organizationId, pushItems); });
          }
          if (route === '/reminders' && op.method === 'POST' && b.scheduleType === 'now' && this.jobs) {
            setImmediate(() => { void this.jobs!.tick(); });
          }
        }
      }
      if (op.method === 'GET' && (route === '/inventory/ledger' || route === '/inventory/movements/{id}')) {
        const prefixMap: Record<string, string> = { open: 'OPN', grn: 'GRN', issue: 'ISS', xfer: 'XFR', adj: 'ADJ', ret: 'RET' };
        const allMoves = [...g.list('inventory-movements', undefined, true)].sort((a: Data, b: Data) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
        const seqByType = new Map<string, number>();
        const docById = new Map<string, string>();
        for (const mv of allMoves) {
          const t = String(mv.type || 'mov');
          const prefix = prefixMap[t] || t.toUpperCase().slice(0, 3);
          const existingDoc = String(mv.documentNumber || '').trim();
          if (existingDoc) {
            docById.set(mv.id, existingDoc);
            const m = existingDoc.match(new RegExp(`^${prefix}-(\\d+)$`, 'i'));
            if (m) seqByType.set(t, Math.max(seqByType.get(t) || 0, Number(m[1])));
          } else {
            const next = (seqByType.get(t) || 0) + 1;
            seqByType.set(t, next);
            docById.set(mv.id, `${prefix}-${String(next).padStart(4, '0')}`);
          }
        }
        const attachDoc = (row: Data) => (row && row.id ? { ...row, documentNumber: row.documentNumber || docById.get(row.id) || null } : row);
        if (Array.isArray(result)) result = result.map(attachDoc);
        else if (Array.isArray(result?.data)) result = { ...result, data: result.data.map(attachDoc) };
        else if (result?.id) result = attachDoc(result);
      }
      if (op.method === 'GET' && (route === '/vendors' || route === '/vendors/{id}')) {
        const allVendors = [...g.list('vendors', undefined, true)].sort((a: Data, b: Data) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
        const codeById = new Map<string, string>();
        let seq = 1;
        for (const row of allVendors) {
          const existingCode = String(row.code || '').trim();
          if (existingCode && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(existingCode)) {
            codeById.set(row.id, existingCode);
            const m = existingCode.match(/^V-(\d+)$/i);
            if (m) seq = Math.max(seq, Number(m[1]) + 1);
          } else {
            codeById.set(row.id, `V-${String(seq++).padStart(4, '0')}`);
          }
        }
        const attachCode = (row: Data) => (row && row.id ? { ...row, code: codeById.get(row.id) || row.code || null } : row);
        if (Array.isArray(result)) result = result.map(attachCode);
        else if (Array.isArray(result?.data)) result = { ...result, data: result.data.map(attachCode) };
        else if (result?.kind === 'vendors' || result?.id) result = attachCode(result);
      }
      if (op.method === 'GET' && (route === '/today' || route === '/leads' || route === '/leads/{id}' || route === '/follow-ups')) {
        const accounts = g.transaction?.user?.findMany
          ? await g.transaction.user.findMany({ where: { organizationId: g.actor.organizationId }, select: { id: true, fullName: true, employeeId: true } })
          : [];
        result = decorateOwnerNames(result, route, g.list('employees'), accounts);
      }
      if (op.method === 'GET' && (route.startsWith('/tasks') || route === '/trash' && q.kind === 'tasks')) {
        const rows = Array.isArray(result) ? result : Array.isArray(result?.data) ? result.data : result?.kind === 'tasks' ? [result] : [];
        const ids = [...new Set(rows.map((row: Data) => row.createdBy).filter(Boolean))];
        const creators = ids.length && g.transaction?.user?.findMany ? await g.transaction.user.findMany({ where: { organizationId: g.actor.organizationId, id: { in: ids } }, select: { id: true, fullName: true } }) : [];
        const names = new Map(creators.map((user: any) => [user.id, user.fullName]));
        const decorate = (task: Data) => ({ ...task, createdByName: task.createdByName || names.get(task.createdBy) || (task.createdBy === g.actor.id ? g.actor.fullName : null) });
        if (Array.isArray(result)) result = result.map(decorate); else if (Array.isArray(result?.data)) result = { ...result, data: result.data.map(decorate) }; else if (result?.kind === 'tasks') result = decorate(result);
      }
      if (op.method === 'POST' && route.endsWith('/export') && !route.startsWith('/activity/')) {
        const exportModule = route.split('/')[1] || 'system';
        g.events.push({ moduleCode: exportModule, actionCode: 'export', entityId: p.id || null, changes: { format: b.format || 'csv', route } });
      }
      if (op.method === 'POST') {
        if (result?.kind === 'jobs') res.status(202);
        else if (op.response.includes('(201)') || /^\/(leads|tasks|vendors|items|employees|offices|warehouses|roles|announcements|comments|proposals|proposal-templates|document-templates|notification-templates|notes|reminders|price-bases|priority-rules|holidays|item-requests|purchase-orders)$/.test(route)) res.status(201);
      }
      const output = redact(g, result);
      return output?.meta && Array.isArray(output.data) ? output : { data: output };
    }, kinds);
  }
}
