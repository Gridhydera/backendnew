import 'dotenv/config';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../src/database/prisma.service';

export const PROTECTED_ADMIN_EMAIL = 'test@clearenergy.ai';

export type CleanupMode = 'deactivate' | 'permanent-delete';

export interface DependencySummary {
  sessions: number;
  passwordResetTokens: number;
  appTickets: number;
  reportingSubordinates: number;
  tasks: number;
  leads: number;
  followUps: number;
  contactLogs: number;
  comments: number;
  notes: number;
  reminders: number;
  notifications: number;
  announcements: number;
  attendance: number;
  attendanceRegularisations: number;
  leaveRequests: number;
  compOffClaims: number;
  reportingTimings: number;
  visits: number;
  locations: number;
  trackingSessions: number;
  otherResources: number;
  auditEventsAsActor: number;
  auditEventsAsEntity: number;
  reportingManagerOfProtectedAdmin: boolean;
  totalBusinessDependencies: number;
}

export interface CleanupCandidate {
  key: string;
  organizationId: string;
  recordType: 'linked-pair' | 'user-only' | 'employee-only';
  userId: string | null;
  employeeId: string | null;
  email: string;
  fullName: string;
  roleCode: string | null;
  employeeCode: string | null;
  userActive: boolean | null;
  employeeActive: boolean | null;
  employeeDeletedAt: string | null;
  employeeVersion: number | null;
  reportingManagerId: string | null;
  alreadyCleaned: boolean;
  dependencies: DependencySummary;
  blockers: string[];
  proposedAction: 'deactivate-and-soft-delete' | 'deactivate-user-only' | 'soft-delete-employee-only' | 'permanent-delete' | 'skip-already-cleaned' | 'blocked';
}

export interface ForeignOrgRecord {
  organizationId: string;
  recordType: 'user' | 'employee';
  id: string;
  email: string;
  fullName: string;
  roleCode: string | null;
  active: boolean;
  deletedAt: string | null;
}

export interface CleanupPlan {
  generatedAt: string;
  mode: CleanupMode;
  targetOrganization: { id: string; name: string; timezone: string } | null;
  protectedAdmin: {
    email: string;
    found: boolean;
    active: boolean;
    roleCode: string | null;
    userId: string | null;
    organizationId: string | null;
    employeeId: string | null;
    employeeDeletedAt: string | null;
    sessionCount: number;
    issues: string[];
  };
  otherOrganizations: Array<{ id: string; name: string }>;
  otherOrganizationRecords: ForeignOrgRecord[];
  candidates: CleanupCandidate[];
  summary: {
    totalUsersInTargetOrg: number;
    totalEmployeesInTargetOrg: number;
    softDeletedEmployeesInTargetOrg: number;
    candidatesCount: number;
    actionableCount: number;
    blockedCount: number;
    alreadyCleanedCount: number;
    foreignOrgRecordsCount: number;
    remainingActiveAdminsAfterCleanup: number;
  };
  planHash: string;
  fatalBlockers: string[];
}

export interface BuildPlanOptions {
  organizationId?: string;
  protectedAdminEmail?: string;
  expectedAdminUserId?: string;
  mode?: CleanupMode;
  allowDeactivateWithDependencies?: boolean;
}

export interface ExecuteCleanupOptions extends BuildPlanOptions {
  dryRun?: boolean;
  confirmExecute?: boolean;
  confirmPermanentDelete?: boolean;
  approvedPlanHash?: string;
  approvedIds?: string[];
  actorId?: string;
}

export interface ExecuteCleanupResult {
  executed: boolean;
  mode: CleanupMode;
  planHash: string;
  organizationId: string;
  protectedAdminUserId: string;
  deactivatedUserIds: string[];
  softDeletedEmployeeIds: string[];
  permanentlyDeletedUserIds: string[];
  permanentlyDeletedEmployeeIds: string[];
  revokedSessionsCount: number;
  revokedResetTokensCount: number;
  revokedAppTicketsCount: number;
  skippedAlreadyCleanedKeys: string[];
  remainingActiveAdmins: number;
}

export function normalizeEmail(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

function isArrayWith(arr: unknown, ids: Set<string>): boolean {
  return Array.isArray(arr) && arr.some((item) => typeof item === 'string' && ids.has(item));
}

function hasReceiptFor(arr: unknown, ids: Set<string>): boolean {
  return (
    Array.isArray(arr) &&
    arr.some(
      (item: any) =>
        item &&
        typeof item === 'object' &&
        (ids.has(item.readerId) || ids.has(item.userId) || ids.has(item.employeeId)),
    )
  );
}

function emptyDeps(): DependencySummary {
  return {
    sessions: 0,
    passwordResetTokens: 0,
    appTickets: 0,
    reportingSubordinates: 0,
    tasks: 0,
    leads: 0,
    followUps: 0,
    contactLogs: 0,
    comments: 0,
    notes: 0,
    reminders: 0,
    notifications: 0,
    announcements: 0,
    attendance: 0,
    attendanceRegularisations: 0,
    leaveRequests: 0,
    compOffClaims: 0,
    reportingTimings: 0,
    visits: 0,
    locations: 0,
    trackingSessions: 0,
    otherResources: 0,
    auditEventsAsActor: 0,
    auditEventsAsEntity: 0,
    reportingManagerOfProtectedAdmin: false,
    totalBusinessDependencies: 0,
  };
}

function computeTotalBusinessDeps(deps: DependencySummary): number {
  return (
    deps.tasks +
    deps.leads +
    deps.followUps +
    deps.contactLogs +
    deps.comments +
    deps.notes +
    deps.reminders +
    deps.notifications +
    deps.announcements +
    deps.attendance +
    deps.attendanceRegularisations +
    deps.leaveRequests +
    deps.compOffClaims +
    deps.visits +
    deps.locations +
    deps.trackingSessions +
    deps.otherResources +
    (deps.reportingManagerOfProtectedAdmin ? 1 : 0)
  );
}

function pairUsersAndEmployees(users: any[], employees: any[]) {
  const empById = new Map<string, any>(employees.map((e) => [e.id, e]));
  const pairedEmpIds = new Set<string>();
  const pairedUserIds = new Set<string>();
  const pairs: Array<{ user: any | null; employee: any | null }> = [];

  // Pass 1: explicit user.employeeId link (including soft-deleted employee rows so nothing is missed).
  for (const user of users) {
    if (user.employeeId && empById.has(user.employeeId) && !pairedEmpIds.has(user.employeeId)) {
      pairedUserIds.add(user.id);
      pairedEmpIds.add(user.employeeId);
      pairs.push({ user, employee: empById.get(user.employeeId) });
    }
  }

  // Pass 2: email match among remaining records.
  const remainingEmpByEmail = new Map<string, any>();
  for (const emp of employees) {
    if (pairedEmpIds.has(emp.id)) continue;
    const email = normalizeEmail((emp.data as any)?.workEmail);
    if (email && !remainingEmpByEmail.has(email)) {
      remainingEmpByEmail.set(email, emp);
    }
  }

  for (const user of users) {
    if (pairedUserIds.has(user.id)) continue;
    const email = normalizeEmail(user.email);
    const emp = email ? remainingEmpByEmail.get(email) : undefined;
    if (emp && !pairedEmpIds.has(emp.id)) {
      pairedUserIds.add(user.id);
      pairedEmpIds.add(emp.id);
      remainingEmpByEmail.delete(email);
      pairs.push({ user, employee: emp });
    } else {
      pairedUserIds.add(user.id);
      pairs.push({ user, employee: null });
    }
  }

  // Pass 3: employee-only rows with no matching user account.
  for (const emp of employees) {
    if (pairedEmpIds.has(emp.id)) continue;
    pairs.push({ user: null, employee: emp });
  }

  return pairs;
}

function stableHashPlan(planData: unknown): string {
  return createHash('sha256').update(JSON.stringify(planData), 'utf8').digest('hex');
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export async function buildCleanupPlan(db: any, options: BuildPlanOptions = {}): Promise<CleanupPlan> {
  const mode: CleanupMode = options.mode || 'deactivate';
  const protectedEmail = normalizeEmail(options.protectedAdminEmail || PROTECTED_ADMIN_EMAIL);
  const allowDeactivateWithDeps = Boolean(options.allowDeactivateWithDependencies);
  const fatalBlockers: string[] = [];

  const organizations: any[] = await db.organization.findMany({
    select: { id: true, name: true, timezone: true },
    orderBy: { createdAt: 'asc' },
  });
  const allUsers: any[] = await db.user.findMany({
    select: {
      id: true,
      organizationId: true,
      email: true,
      fullName: true,
      roleCode: true,
      employeeId: true,
      active: true,
      createdAt: true,
    },
    orderBy: [{ organizationId: 'asc' }, { email: 'asc' }],
  });
  const allEmployees: any[] = await db.resource.findMany({
    where: { kind: 'employees' },
    select: {
      id: true,
      organizationId: true,
      code: true,
      active: true,
      deletedAt: true,
      version: true,
      ownerId: true,
      parentId: true,
      data: true,
      createdAt: true,
    },
    orderBy: [{ organizationId: 'asc' }, { id: 'asc' }],
  });

  const matchingAdminUsers = allUsers.filter((u) => normalizeEmail(u.email) === protectedEmail);
  let targetOrg: { id: string; name: string; timezone: string } | null = null;

  if (options.organizationId) {
    targetOrg = organizations.find((o) => o.id === options.organizationId) || null;
    if (!targetOrg) {
      fatalBlockers.push(`Specified organizationId "${options.organizationId}" does not exist.`);
    }
  } else if (matchingAdminUsers.length === 1) {
    targetOrg = organizations.find((o) => o.id === matchingAdminUsers[0].organizationId) || null;
  } else if (organizations.length === 1) {
    targetOrg = organizations[0];
  } else if (organizations.length > 1) {
    fatalBlockers.push('Multiple organizations found; specify --organization-id explicitly.');
  } else {
    fatalBlockers.push('No organization exists in the database.');
  }

  const protectedAdminIssues: string[] = [];
  let protectedUser: any | null = null;
  let protectedEmployee: any | null = null;

  if (matchingAdminUsers.length === 0) {
    protectedAdminIssues.push(`Protected Admin "${protectedEmail}" was NOT found in the database.`);
  } else if (matchingAdminUsers.length > 1) {
    protectedAdminIssues.push(
      `Multiple users matched protected Admin email "${protectedEmail}" (${matchingAdminUsers.map((u) => u.id).join(', ')}).`,
    );
  } else {
    protectedUser = matchingAdminUsers[0];
    if (targetOrg && protectedUser.organizationId !== targetOrg.id) {
      protectedAdminIssues.push(
        `Protected Admin "${protectedEmail}" belongs to organization "${protectedUser.organizationId}", not target "${targetOrg.id}".`,
      );
    }
    if (!protectedUser.active) {
      protectedAdminIssues.push(`Protected Admin "${protectedEmail}" is NOT active.`);
    }
    if (protectedUser.roleCode !== 'Admin') {
      protectedAdminIssues.push(
        `Protected Admin "${protectedEmail}" has role "${protectedUser.roleCode}", expected "Admin".`,
      );
    }
    if (options.expectedAdminUserId && protectedUser.id !== options.expectedAdminUserId) {
      protectedAdminIssues.push(
        `Protected Admin userId mismatch: expected "${options.expectedAdminUserId}", found "${protectedUser.id}".`,
      );
    }
  }

  if (protectedUser && targetOrg) {
    const orgEmployees = allEmployees.filter((e) => e.organizationId === targetOrg!.id);
    protectedEmployee =
      (protectedUser.employeeId ? orgEmployees.find((e) => e.id === protectedUser.employeeId) : null) ||
      orgEmployees.find((e) => normalizeEmail((e.data as any)?.workEmail) === protectedEmail) ||
      null;
    if (protectedEmployee && (protectedEmployee.deletedAt || protectedEmployee.active === false)) {
      protectedAdminIssues.push(
        `Protected Admin's linked Employee (${protectedEmployee.id}) is inactive or soft-deleted.`,
      );
    }
  }

  fatalBlockers.push(...protectedAdminIssues);

  const otherOrganizations = targetOrg
    ? organizations.filter((o) => o.id !== targetOrg!.id).map((o) => ({ id: o.id, name: o.name }))
    : [];
  const otherOrganizationRecords: ForeignOrgRecord[] = [];
  if (targetOrg) {
    for (const u of allUsers) {
      if (u.organizationId !== targetOrg.id) {
        otherOrganizationRecords.push({
          organizationId: u.organizationId,
          recordType: 'user',
          id: u.id,
          email: u.email,
          fullName: u.fullName,
          roleCode: u.roleCode,
          active: Boolean(u.active),
          deletedAt: null,
        });
      }
    }
    for (const e of allEmployees) {
      if (e.organizationId !== targetOrg.id) {
        otherOrganizationRecords.push({
          organizationId: e.organizationId,
          recordType: 'employee',
          id: e.id,
          email: String((e.data as any)?.workEmail || ''),
          fullName: String((e.data as any)?.fullName || e.code || e.id),
          roleCode: (e.data as any)?.roleCode || null,
          active: e.active !== false,
          deletedAt: toIso(e.deletedAt),
        });
      }
    }
  }

  const targetUsers = targetOrg ? allUsers.filter((u) => u.organizationId === targetOrg!.id) : [];
  const targetEmployees = targetOrg ? allEmployees.filter((e) => e.organizationId === targetOrg!.id) : [];

  const sessions: any[] = targetOrg && db.session?.findMany
    ? await db.session.findMany({
        where: { userId: { in: targetUsers.map((u) => u.id) } },
        select: { id: true, userId: true },
      })
    : [];
  const resetTokens: any[] = targetOrg && db.passwordResetToken?.findMany
    ? await db.passwordResetToken.findMany({
        where: { userId: { in: targetUsers.map((u) => u.id) } },
        select: { id: true, userId: true },
      })
    : [];
  const trackingSessions: any[] = targetOrg && db.trackingSession?.findMany
    ? await db.trackingSession.findMany({
        where: { organizationId: targetOrg.id },
        select: { id: true, employeeId: true },
      })
    : [];
  const orgResources: any[] = targetOrg && db.resource?.findMany
    ? await db.resource.findMany({
        where: { organizationId: targetOrg.id },
        select: {
          id: true,
          kind: true,
          parentId: true,
          ownerId: true,
          createdBy: true,
          updatedBy: true,
          deletedAt: true,
          data: true,
        },
      })
    : [];
  const auditEvents: any[] = targetOrg && db.auditEvent?.findMany
    ? await db.auditEvent.findMany({
        where: { organizationId: targetOrg.id },
        select: { id: true, actorId: true, entityId: true },
      })
    : [];

  const sessionCountByUser = new Map<string, number>();
  for (const s of sessions) sessionCountByUser.set(s.userId, (sessionCountByUser.get(s.userId) || 0) + 1);
  const resetCountByUser = new Map<string, number>();
  for (const t of resetTokens) resetCountByUser.set(t.userId, (resetCountByUser.get(t.userId) || 0) + 1);
  const trackingCountByEmp = new Map<string, number>();
  for (const ts of trackingSessions) trackingCountByEmp.set(ts.employeeId, (trackingCountByEmp.get(ts.employeeId) || 0) + 1);
  const auditActorCount = new Map<string, number>();
  const auditEntityCount = new Map<string, number>();
  for (const ev of auditEvents) {
    if (ev.actorId) auditActorCount.set(ev.actorId, (auditActorCount.get(ev.actorId) || 0) + 1);
    if (ev.entityId) auditEntityCount.set(ev.entityId, (auditEntityCount.get(ev.entityId) || 0) + 1);
  }

  const protectedAdminReportingManagerId =
    protectedEmployee && typeof (protectedEmployee.data as any)?.reportingManagerId === 'string'
      ? (protectedEmployee.data as any).reportingManagerId
      : null;

  const nonEmployeeResources = orgResources.filter((r) => r.kind !== 'employees');
  const pairs = pairUsersAndEmployees(targetUsers, targetEmployees);
  const candidates: CleanupCandidate[] = [];

  for (const pair of pairs) {
    const isProtectedUser = protectedUser && pair.user?.id === protectedUser.id;
    const isProtectedEmp = protectedEmployee && pair.employee?.id === protectedEmployee.id;
    const isProtectedEmail =
      normalizeEmail(pair.user?.email) === protectedEmail ||
      normalizeEmail((pair.employee?.data as any)?.workEmail) === protectedEmail;
    if (isProtectedUser || isProtectedEmp || isProtectedEmail) continue;

    const ids = new Set<string>();
    if (pair.user?.id) ids.add(pair.user.id);
    if (pair.employee?.id) ids.add(pair.employee.id);

    const deps = emptyDeps();
    if (pair.user?.id) {
      deps.sessions = sessionCountByUser.get(pair.user.id) || 0;
      deps.passwordResetTokens = resetCountByUser.get(pair.user.id) || 0;
    }
    if (pair.employee?.id) {
      deps.trackingSessions = trackingCountByEmp.get(pair.employee.id) || 0;
      deps.reportingSubordinates = targetEmployees.filter(
        (e) =>
          !ids.has(e.id) &&
          !e.deletedAt &&
          (e.data as any)?.reportingManagerId === pair.employee.id,
      ).length;
      if (protectedAdminReportingManagerId && protectedAdminReportingManagerId === pair.employee.id) {
        deps.reportingManagerOfProtectedAdmin = true;
      }
    }

    for (const id of ids) {
      deps.auditEventsAsActor += auditActorCount.get(id) || 0;
      deps.auditEventsAsEntity += auditEntityCount.get(id) || 0;
    }

    for (const r of nonEmployeeResources) {
      const data = (r.data || {}) as any;
      const directOwnerOrCreator =
        ids.has(r.ownerId) || ids.has(r.createdBy) || ids.has(r.parentId) || ids.has(data.ownerId) || ids.has(data.employeeId) || ids.has(data.userId) || ids.has(data.decidedBy) || ids.has(data.completedBy);

      if (r.kind === 'app-tickets') {
        if (ids.has(data.userId)) deps.appTickets += 1;
        continue;
      }
      if (r.kind === 'reporting-timings') {
        if (ids.has(data.employeeId) || ids.has(r.ownerId)) deps.reportingTimings += 1;
        continue;
      }
      if (r.kind === 'tasks') {
        if (directOwnerOrCreator || isArrayWith(data.assigneeIds, ids) || hasReceiptFor(data.readReceipts, ids)) deps.tasks += 1;
      } else if (r.kind === 'leads') {
        if (directOwnerOrCreator) deps.leads += 1;
      } else if (r.kind === 'follow-ups') {
        if (directOwnerOrCreator) deps.followUps += 1;
      } else if (r.kind === 'contact-logs') {
        if (directOwnerOrCreator) deps.contactLogs += 1;
      } else if (r.kind === 'comments') {
        if (directOwnerOrCreator || isArrayWith(data.mentionedUserIds, ids)) deps.comments += 1;
      } else if (r.kind === 'notes') {
        if (directOwnerOrCreator) deps.notes += 1;
      } else if (r.kind === 'reminders') {
        if (directOwnerOrCreator || isArrayWith(data.recipientIds, ids)) deps.reminders += 1;
      } else if (r.kind === 'notifications') {
        if (directOwnerOrCreator || isArrayWith(data.recipientIds, ids)) deps.notifications += 1;
      } else if (r.kind === 'announcements' || r.kind === 'announcement-recipients') {
        if (directOwnerOrCreator || isArrayWith(data.audienceUserIds, ids)) deps.announcements += 1;
      } else if (r.kind === 'attendance') {
        if (directOwnerOrCreator) deps.attendance += 1;
      } else if (r.kind === 'attendance-regularisations') {
        if (directOwnerOrCreator) deps.attendanceRegularisations += 1;
      } else if (r.kind === 'leave-requests') {
        if (directOwnerOrCreator) deps.leaveRequests += 1;
      } else if (r.kind === 'comp-off-claims') {
        if (directOwnerOrCreator) deps.compOffClaims += 1;
      } else if (r.kind === 'visits') {
        if (directOwnerOrCreator) deps.visits += 1;
      } else if (r.kind === 'locations') {
        if (directOwnerOrCreator) deps.locations += 1;
      } else if (r.kind !== 'settings' && r.kind !== 'roles' && r.kind !== 'whatsapp-webhook-events' && !r.kind.startsWith('master:')) {
        if (directOwnerOrCreator) deps.otherResources += 1;
      }
    }

    deps.totalBusinessDependencies = computeTotalBusinessDeps(deps);

    const recordType: CleanupCandidate['recordType'] =
      pair.user && pair.employee ? 'linked-pair' : pair.user ? 'user-only' : 'employee-only';
    const userActive = pair.user ? Boolean(pair.user.active) : null;
    const employeeActive = pair.employee ? pair.employee.active !== false : null;
    const employeeDeletedAt = pair.employee ? toIso(pair.employee.deletedAt) : null;
    const employeeVersion = pair.employee ? Number(pair.employee.version ?? 1) : null;

    const alreadyCleaned =
      mode === 'deactivate' &&
      (pair.user ? !userActive && deps.sessions === 0 && deps.passwordResetTokens === 0 && deps.appTickets === 0 : true) &&
      (pair.employee ? !employeeActive && employeeDeletedAt !== null : true);

    const blockers: string[] = [];
    if (deps.reportingManagerOfProtectedAdmin) {
      blockers.push('Referenced as reportingManagerId by the protected Admin.');
    }
    if (deps.totalBusinessDependencies > 0 && !deps.reportingManagerOfProtectedAdmin) {
      blockers.push(`Has ${deps.totalBusinessDependencies} business record dependency/dependencies.`);
    }
    if (mode === 'permanent-delete' && (deps.auditEventsAsActor > 0 || deps.auditEventsAsEntity > 0)) {
      blockers.push(
        `Has historical audit events (actor=${deps.auditEventsAsActor}, entity=${deps.auditEventsAsEntity}); permanent delete forbidden.`,
      );
    }
    if (mode === 'permanent-delete' && deps.reportingSubordinates > 0) {
      blockers.push(`Referenced as reportingManagerId by ${deps.reportingSubordinates} active employee(s).`);
    }

    let proposedAction: CleanupCandidate['proposedAction'];
    if (alreadyCleaned) {
      proposedAction = 'skip-already-cleaned';
    } else if (
      blockers.length > 0 &&
      (mode === 'permanent-delete' || !allowDeactivateWithDeps || deps.reportingManagerOfProtectedAdmin)
    ) {
      proposedAction = 'blocked';
    } else if (mode === 'permanent-delete') {
      proposedAction = 'permanent-delete';
    } else if (recordType === 'linked-pair') {
      proposedAction = 'deactivate-and-soft-delete';
    } else if (recordType === 'user-only') {
      proposedAction = 'deactivate-user-only';
    } else {
      proposedAction = 'soft-delete-employee-only';
    }

    candidates.push({
      key: `${pair.user?.id || 'no-user'}|${pair.employee?.id || 'no-emp'}`,
      organizationId: targetOrg!.id,
      recordType,
      userId: pair.user?.id || null,
      employeeId: pair.employee?.id || null,
      email: pair.user?.email || String((pair.employee?.data as any)?.workEmail || ''),
      fullName: pair.user?.fullName || String((pair.employee?.data as any)?.fullName || pair.employee?.code || ''),
      roleCode: pair.user?.roleCode || (pair.employee?.data as any)?.roleCode || null,
      employeeCode: pair.employee?.code || null,
      userActive,
      employeeActive,
      employeeDeletedAt,
      employeeVersion,
      reportingManagerId: (pair.employee?.data as any)?.reportingManagerId || null,
      alreadyCleaned,
      dependencies: deps,
      blockers,
      proposedAction,
    });
  }

  candidates.sort((a, b) => a.key.localeCompare(b.key));

  const activeAdminsInOrg = targetUsers.filter((u) => u.active && u.roleCode === 'Admin');
  const activeAdminIdsRemoved = new Set(
    candidates
      .filter(
        (c) =>
          c.userId &&
          c.userActive &&
          c.roleCode === 'Admin' &&
          c.proposedAction !== 'blocked' &&
          c.proposedAction !== 'skip-already-cleaned',
      )
      .map((c) => c.userId!),
  );
  const remainingActiveAdminsAfterCleanup = activeAdminsInOrg.filter(
    (u) => !activeAdminIdsRemoved.has(u.id),
  ).length;

  if (remainingActiveAdminsAfterCleanup < 1) {
    fatalBlockers.push('Cleanup would leave zero active Admin users in the target organization.');
  }

  const hashPayload = {
    mode,
    organizationId: targetOrg?.id || null,
    protectedAdminUserId: protectedUser?.id || null,
    protectedAdminEmployeeId: protectedEmployee?.id || null,
    candidates: candidates.map((c) => ({
      key: c.key,
      userId: c.userId,
      employeeId: c.employeeId,
      userActive: c.userActive,
      employeeActive: c.employeeActive,
      employeeDeletedAt: c.employeeDeletedAt,
      employeeVersion: c.employeeVersion,
      dependencies: c.dependencies,
    })),
  };

  const actionableCount = candidates.filter(
    (c) => c.proposedAction !== 'blocked' && c.proposedAction !== 'skip-already-cleaned',
  ).length;
  const blockedCount = candidates.filter((c) => c.proposedAction === 'blocked').length;
  const alreadyCleanedCount = candidates.filter((c) => c.proposedAction === 'skip-already-cleaned').length;

  return {
    generatedAt: new Date().toISOString(),
    mode,
    targetOrganization: targetOrg,
    protectedAdmin: {
      email: protectedEmail,
      found: Boolean(protectedUser),
      active: Boolean(protectedUser?.active),
      roleCode: protectedUser?.roleCode || null,
      userId: protectedUser?.id || null,
      organizationId: protectedUser?.organizationId || null,
      employeeId: protectedEmployee?.id || null,
      employeeDeletedAt: protectedEmployee ? toIso(protectedEmployee.deletedAt) : null,
      sessionCount: protectedUser ? sessionCountByUser.get(protectedUser.id) || 0 : 0,
      issues: protectedAdminIssues,
    },
    otherOrganizations,
    otherOrganizationRecords,
    candidates,
    summary: {
      totalUsersInTargetOrg: targetUsers.length,
      totalEmployeesInTargetOrg: targetEmployees.length,
      softDeletedEmployeesInTargetOrg: targetEmployees.filter((e) => e.deletedAt !== null).length,
      candidatesCount: candidates.length,
      actionableCount,
      blockedCount,
      alreadyCleanedCount,
      foreignOrgRecordsCount: otherOrganizationRecords.length,
      remainingActiveAdminsAfterCleanup,
    },
    planHash: stableHashPlan(hashPayload),
    fatalBlockers,
  };
}

export async function executeCleanupPlan(
  db: any,
  options: ExecuteCleanupOptions = {},
): Promise<ExecuteCleanupResult> {
  const mode: CleanupMode = options.mode || 'deactivate';
  if (options.dryRun !== false || options.confirmExecute !== true) {
    throw new Error('Refusing to mutate database: dry-run is default. Pass dryRun=false and confirmExecute=true.');
  }
  if (mode === 'permanent-delete' && options.confirmPermanentDelete !== true) {
    throw new Error('Permanent delete requires separate explicit approval (confirmPermanentDelete=true).');
  }
  if (!options.approvedPlanHash || !/^[0-9a-f]{64}$/i.test(options.approvedPlanHash)) {
    throw new Error('Execution requires the exact approvedPlanHash from a reviewed dry-run report.');
  }
  if (!Array.isArray(options.approvedIds) || options.approvedIds.length === 0) {
    throw new Error('Execution requires an explicit non-empty approvedIds allowlist.');
  }

  const approvedSet = new Set(options.approvedIds.map((id) => String(id).trim()).filter(Boolean));
  const runInTx = async (tx: any): Promise<ExecuteCleanupResult> => {
    const plan = await buildCleanupPlan(tx, options);
    if (plan.fatalBlockers.length > 0) {
      throw new Error(`Cleanup aborted due to fatal blocker(s): ${plan.fatalBlockers.join(' | ')}`);
    }
    if (!plan.targetOrganization || !plan.protectedAdmin.userId) {
      throw new Error('Cleanup aborted: target organization or protected Admin could not be verified.');
    }
    if (plan.planHash !== options.approvedPlanHash) {
      throw new Error(
        `Cleanup aborted: database state changed since approved dry run (expected hash ${options.approvedPlanHash}, got ${plan.planHash}).`,
      );
    }

    // Never allow protected Admin IDs or unknown / cross-org IDs in the allowlist.
    if (approvedSet.has(plan.protectedAdmin.userId)) {
      throw new Error('Cleanup aborted: protected Admin userId cannot be included in approvedIds.');
    }
    if (plan.protectedAdmin.employeeId && approvedSet.has(plan.protectedAdmin.employeeId)) {
      throw new Error('Cleanup aborted: protected Admin employeeId cannot be included in approvedIds.');
    }

    const allowedCandidateIds = new Set<string>();
    for (const c of plan.candidates) {
      if (c.userId) allowedCandidateIds.add(c.userId);
      if (c.employeeId) allowedCandidateIds.add(c.employeeId);
    }
    for (const id of approvedSet) {
      if (!allowedCandidateIds.has(id)) {
        throw new Error(`Cleanup aborted: unknown, protected, or cross-organization ID in approvedIds: ${id}`);
      }
    }

    const selected = plan.candidates.filter(
      (c) => (c.userId && approvedSet.has(c.userId)) || (c.employeeId && approvedSet.has(c.employeeId)),
    );

    // Ensure every approved linked pair stays coherent (both sides included when linked).
    for (const c of selected) {
      if (c.proposedAction === 'blocked') {
        throw new Error(`Cleanup aborted: candidate ${c.key} (${c.email}) is blocked: ${c.blockers.join('; ')}`);
      }
      if (c.userId && c.employeeId && c.proposedAction !== 'skip-already-cleaned') {
        if (!approvedSet.has(c.userId) || !approvedSet.has(c.employeeId)) {
          throw new Error(
            `Cleanup aborted: linked User/Employee pair ${c.key} must approve both userId and employeeId together.`,
          );
        }
      }
    }

    const now = new Date();
    const deactivatedUserIds: string[] = [];
    const softDeletedEmployeeIds: string[] = [];
    const permanentlyDeletedUserIds: string[] = [];
    const permanentlyDeletedEmployeeIds: string[] = [];
    const skippedAlreadyCleanedKeys: string[] = [];
    let revokedSessionsCount = 0;
    let revokedResetTokensCount = 0;
    let revokedAppTicketsCount = 0;
    const actorId = options.actorId || plan.protectedAdmin.userId;

    for (const c of selected) {
      if (c.proposedAction === 'skip-already-cleaned') {
        skippedAlreadyCleanedKeys.push(c.key);
        continue;
      }

      if (c.userId) {
        if (tx.session?.deleteMany) {
          const res = await tx.session.deleteMany({ where: { userId: c.userId } });
          revokedSessionsCount += Number(res?.count || 0);
        }
        if (tx.passwordResetToken?.deleteMany) {
          const res = await tx.passwordResetToken.deleteMany({ where: { userId: c.userId } });
          revokedResetTokensCount += Number(res?.count || 0);
        }
        if (tx.resource?.findMany && tx.resource?.deleteMany) {
          const tickets = await tx.resource.findMany({
            where: { organizationId: plan.targetOrganization.id, kind: 'app-tickets' },
            select: { id: true, data: true },
          });
          const ticketIds = tickets.filter((t: any) => t.data?.userId === c.userId).map((t: any) => t.id);
          if (ticketIds.length > 0) {
            const res = await tx.resource.deleteMany({
              where: { id: { in: ticketIds }, organizationId: plan.targetOrganization.id },
            });
            revokedAppTicketsCount += Number(res?.count || 0);
          }
        }
      }

      if (mode === 'permanent-delete') {
        if (c.userId) {
          await tx.user.delete({ where: { id: c.userId } });
          permanentlyDeletedUserIds.push(c.userId);
        }
        if (c.employeeId) {
          await tx.resource.delete({ where: { id: c.employeeId } });
          permanentlyDeletedEmployeeIds.push(c.employeeId);
        }
      } else {
        if (c.userId && c.userActive) {
          await tx.user.update({
            where: { id: c.userId },
            data: { active: false, lockedUntil: null },
          });
          deactivatedUserIds.push(c.userId);
        }
        if (c.employeeId && (c.employeeActive || c.employeeDeletedAt === null)) {
          await tx.resource.update({
            where: { id: c.employeeId },
            data: {
              active: false,
              deletedAt: now,
              updatedBy: actorId,
              version: { increment: 1 },
            },
          });
          softDeletedEmployeeIds.push(c.employeeId);
        }
      }
    }

    // Post-condition invariant: protected Admin MUST remain active and Admin.
    const adminAfter = await tx.user.findUnique({
      where: { id: plan.protectedAdmin.userId },
      select: { id: true, email: true, organizationId: true, roleCode: true, active: true },
    });
    if (
      !adminAfter ||
      normalizeEmail(adminAfter.email) !== normalizeEmail(plan.protectedAdmin.email) ||
      adminAfter.organizationId !== plan.targetOrganization.id ||
      adminAfter.roleCode !== 'Admin' ||
      !adminAfter.active
    ) {
      throw new Error('Cleanup rolled back: protected Admin post-condition failed.');
    }

    const remainingActiveAdmins = await tx.user.count({
      where: { organizationId: plan.targetOrganization.id, roleCode: 'Admin', active: true },
    });
    if (remainingActiveAdmins < 1) {
      throw new Error('Cleanup rolled back: zero active Admins remain.');
    }

    if (tx.auditEvent?.create) {
      await tx.auditEvent.create({
        data: {
          organizationId: plan.targetOrganization.id,
          actorId,
          moduleCode: 'people-cleanup',
          actionCode: mode === 'permanent-delete' ? 'CLEANUP_PERMANENT_DELETE' : 'CLEANUP_DEACTIVATED',
          entityId: null,
          changes: {
            mode,
            planHash: plan.planHash,
            protectedAdminUserId: plan.protectedAdmin.userId,
            deactivatedUserIds,
            softDeletedEmployeeIds,
            permanentlyDeletedUserIds,
            permanentlyDeletedEmployeeIds,
            revokedSessionsCount,
            revokedResetTokensCount,
            revokedAppTicketsCount,
            skippedAlreadyCleanedKeys,
            remainingActiveAdmins,
          },
        },
      });
    }

    return {
      executed: true,
      mode,
      planHash: plan.planHash,
      organizationId: plan.targetOrganization.id,
      protectedAdminUserId: plan.protectedAdmin.userId,
      deactivatedUserIds,
      softDeletedEmployeeIds,
      permanentlyDeletedUserIds,
      permanentlyDeletedEmployeeIds,
      revokedSessionsCount,
      revokedResetTokensCount,
      revokedAppTicketsCount,
      skippedAlreadyCleanedKeys,
      remainingActiveAdmins,
    };
  };

  return typeof db.$transaction === 'function' ? db.$transaction(runInTx, { timeout: 30000 }) : runInTx(db);
}

export function verifyBackupFile(backupFilePath: string): void {
  const fullPath = resolve(backupFilePath);
  if (/[\\/](?:public|newfe[\\/]public|www|wwwroot)[\\/]/i.test(fullPath)) {
    throw new Error(`Backup file must be stored outside public web directories: ${fullPath}`);
  }
  if (!existsSync(fullPath)) {
    throw new Error(`Backup file not found: ${fullPath}`);
  }
  const stat = statSync(fullPath);
  if (stat.size < 1024) {
    throw new Error(`Backup file is unexpectedly small (${stat.size} bytes): ${fullPath}`);
  }
  const contents = readFileSync(fullPath, 'utf8');
  for (const table of ['Organization', 'User', 'Resource']) {
    const pattern = new RegExp(`CREATE TABLE \`${table}\``, 'i');
    if (!pattern.test(contents)) {
      throw new Error(`Backup verification failed: missing expected table "${table}".`);
    }
  }
  if (!/INSERT INTO `/i.test(contents)) {
    throw new Error('Backup verification failed: dump contains no INSERT INTO data statements.');
  }
  if (!contents.includes('Dump completed')) {
    throw new Error('Backup verification failed: missing expected marker "Dump completed".');
  }
}

function parseArg(prefix: string): string | undefined {
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const target = new URL(url);
  if (!['mysql:', 'mariadb:'].includes(target.protocol)) {
    throw new Error('DATABASE_URL must target MySQL');
  }

  const modeRaw = parseArg('--mode=') || 'deactivate';
  if (modeRaw !== 'deactivate' && modeRaw !== 'permanent-delete') {
    throw new Error('Invalid --mode value. Use --mode=deactivate or --mode=permanent-delete');
  }
  const mode: CleanupMode = modeRaw;
  const execute = process.argv.includes('--execute');
  const confirmPermanentDelete = process.argv.includes('--confirm-permanent-delete');
  const allowDeactivateWithDependencies = process.argv.includes('--allow-deactivate-with-dependencies');
  const allowRemote = process.argv.includes('--allow-remote');
  const organizationId = parseArg('--organization-id=');
  const expectedAdminUserId = parseArg('--expected-admin-user-id=');
  const approvedPlanHash = parseArg('--approved-plan-hash=');
  const approvedIdsRaw = parseArg('--approved-ids=');
  const backupFile = parseArg('--backup-file=');

  const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(target.hostname.toLowerCase());
  if (!isLocal && execute && !allowRemote) {
    throw new Error('Refusing --execute against non-local database without explicit --allow-remote flag.');
  }

  console.info(
    `[people-cleanup] target=${target.hostname}:${target.port || 3306}/${decodeURIComponent(target.pathname.slice(1))} mode=${mode} action=${execute ? 'EXECUTE' : 'DRY_RUN'}`,
  );

  const db = new PrismaService();
  await db.$connect();
  try {
    if (!execute) {
      const plan = await buildCleanupPlan(db, {
        organizationId,
        expectedAdminUserId,
        mode,
        allowDeactivateWithDependencies,
      });
      console.log(JSON.stringify(plan, null, 2));
      if (plan.fatalBlockers.length > 0) {
        process.exitCode = 2;
      }
      return;
    }

    if (!backupFile) {
      throw new Error('Execution requires --backup-file=<verified-mysqldump-path>.');
    }
    verifyBackupFile(backupFile);

    const approvedIds = (approvedIdsRaw || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const result = await executeCleanupPlan(db, {
      organizationId,
      expectedAdminUserId,
      mode,
      allowDeactivateWithDependencies,
      dryRun: false,
      confirmExecute: true,
      confirmPermanentDelete,
      approvedPlanHash,
      approvedIds,
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[people-cleanup] ${err?.message || err}`);
    process.exitCode = 1;
  });
}
