import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../../database/prisma.service';
import type { Actor } from '../../common/types';

export const PROTECTED_ADMIN_EMAIL = 'test@clearenergy.ai';
export const DELETE_CONFIRMATION_WORD = 'DELETE';
const DEFAULT_BACKUP_MAX_AGE_HOURS = 24;

export interface PersonDependencyCounts {
  reportingSubordinates: number;
  reportingManagerOfProtectedAdmin: boolean;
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
}

export interface DeletePersonCheckResult {
  canDelete: boolean;
  canForceDelete: boolean;
  reason: string | null;
  recordType: 'linked-pair' | 'employee-only' | 'user-only';
  userId: string | null;
  employeeId: string | null;
  fullName: string;
  email: string;
  roleCode: string | null;
  isProtectedAdmin: boolean;
  isLastActiveAdmin: boolean;
  isSelf: boolean;
  backupVerified: boolean;
  backupMessage: string | null;
  dependencies: PersonDependencyCounts;
  totalDependencies: number;
  blockers: string[];
  sessionsToRevoke: number;
  resetTokensToRevoke: number;
  appTicketsToRevoke: number;
}

export interface DeletePersonRequestBody {
  confirm?: unknown;
  force?: unknown;
  expectedUserId?: unknown;
  expectedEmployeeId?: unknown;
}

export interface DeletePersonResult {
  deleted: true;
  forced: boolean;
  recordType: 'linked-pair' | 'employee-only' | 'user-only';
  userId: string | null;
  employeeId: string | null;
  fullName: string;
  email: string;
  revokedSessions: number;
  revokedResetTokens: number;
  revokedAppTickets: number;
  removedPersonalRecords: number;
  clearedManagerLinks: number;
}

function normalizeEmail(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

function isArrayContaining(arr: unknown, ids: Set<string>): boolean {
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

function emptyDependencies(): PersonDependencyCounts {
  return {
    reportingSubordinates: 0,
    reportingManagerOfProtectedAdmin: false,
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
  };
}

function sumDependencies(deps: PersonDependencyCounts): number {
  return (
    deps.reportingSubordinates +
    (deps.reportingManagerOfProtectedAdmin ? 1 : 0) +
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
    deps.reportingTimings +
    deps.visits +
    deps.locations +
    deps.trackingSessions +
    deps.otherResources +
    deps.auditEventsAsActor +
    deps.auditEventsAsEntity
  );
}

export function verifyProductionBackupStatus(): { ok: boolean; message: string | null } {
  const isProduction = process.env.NODE_ENV === 'production';
  const configuredPath = process.env.PEOPLE_DELETE_VERIFIED_BACKUP_PATH?.trim() || '';

  if (!configuredPath) {
    if (isProduction) {
      return {
        ok: false,
        message:
          'Permanent deletion is disabled until a recent verified database backup is configured (PEOPLE_DELETE_VERIFIED_BACKUP_PATH).',
      };
    }
    return { ok: true, message: null };
  }

  const fullPath = resolve(configuredPath);
  if (/[\\/](?:public|newfe[\\/]public|www|wwwroot)[\\/]/i.test(fullPath)) {
    return {
      ok: false,
      message: 'Configured backup file must be stored outside public web directories.',
    };
  }
  if (!existsSync(fullPath)) {
    return {
      ok: false,
      message: 'Configured database backup file does not exist.',
    };
  }

  const stat = statSync(fullPath);
  if (stat.size < 1024) {
    return {
      ok: false,
      message: 'Configured database backup file is empty or incomplete.',
    };
  }

  const maxAgeHoursRaw = Number(process.env.PEOPLE_DELETE_BACKUP_MAX_AGE_HOURS || DEFAULT_BACKUP_MAX_AGE_HOURS);
  const maxAgeHours = Number.isFinite(maxAgeHoursRaw) && maxAgeHoursRaw > 0 ? maxAgeHoursRaw : DEFAULT_BACKUP_MAX_AGE_HOURS;
  const ageMs = Date.now() - stat.mtimeMs;
  if (ageMs > maxAgeHours * 3600_000) {
    return {
      ok: false,
      message: `Configured database backup is older than ${maxAgeHours} hours. Take a fresh backup before deleting people.`,
    };
  }

  const contents = readFileSync(fullPath, 'utf8');
  for (const table of ['Organization', 'User', 'Resource']) {
    if (!new RegExp(`CREATE TABLE \`${table}\``, 'i').test(contents)) {
      return {
        ok: false,
        message: `Database backup verification failed: missing table "${table}".`,
      };
    }
  }
  if (!/INSERT INTO `/i.test(contents) || !contents.includes('Dump completed')) {
    return {
      ok: false,
      message: 'Database backup verification failed: missing data rows or completion footer.',
    };
  }

  return { ok: true, message: null };
}

@Injectable()
export class PeopleDeleteService {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  private assertAdmin(actor: Actor): void {
    if (!actor || actor.roleCode !== 'Admin') {
      throw new ForbiddenException('Only Admins can permanently delete people.');
    }
  }

  private async logAudit(
    dbClient: any,
    organizationId: string,
    actorId: string,
    actionCode: string,
    entityId: string | null,
    changes: Record<string, unknown>,
  ): Promise<void> {
    if (!dbClient?.auditEvent?.create || !organizationId) return;
    try {
      await dbClient.auditEvent.create({
        data: {
          organizationId,
          actorId: actorId || 'anonymous',
          moduleCode: 'employees',
          actionCode,
          entityId: entityId && entityId.length <= 36 ? entityId : null,
          changes: changes as any,
        },
      });
    } catch {
      // Never mask the primary security error with an audit logging failure on rejected attempts.
    }
  }

  private async inspectTarget(tx: any, actor: Actor, targetId: string): Promise<{
    check: DeletePersonCheckResult;
    user: any | null;
    employee: any | null;
    appTicketIds: string[];
  }> {
    const cleanId = String(targetId || '').trim();
    if (!cleanId) {
      throw new BadRequestException('Person ID is required.');
    }

    const orgId = actor.organizationId;
    const employees: any[] = tx.resource?.findMany
      ? await tx.resource.findMany({
          where: { organizationId: orgId, kind: 'employees' },
          select: {
            id: true,
            organizationId: true,
            kind: true,
            code: true,
            active: true,
            deletedAt: true,
            version: true,
            ownerId: true,
            parentId: true,
            data: true,
          },
        })
      : [];
    const users: any[] = tx.user?.findMany
      ? await tx.user.findMany({
          where: { organizationId: orgId },
          select: {
            id: true,
            organizationId: true,
            email: true,
            fullName: true,
            roleCode: true,
            employeeId: true,
            active: true,
          },
        })
      : [];

    let employee = employees.find((e) => e.id === cleanId) || null;
    let user: any | null = null;
    let ambiguousEmail = false;

    if (employee) {
      const empEmail = normalizeEmail((employee.data as any)?.workEmail);
      const linkedById = users.filter((u) => u.employeeId === employee.id);
      if (linkedById.length > 1) {
        ambiguousEmail = true;
        user = linkedById[0];
      } else if (linkedById.length === 1) {
        user = linkedById[0];
      } else if (empEmail) {
        const linkedByEmail = users.filter((u) => normalizeEmail(u.email) === empEmail);
        if (linkedByEmail.length > 1) {
          ambiguousEmail = true;
          user = linkedByEmail[0];
        } else if (linkedByEmail.length === 1 && !linkedByEmail[0].employeeId) {
          user = linkedByEmail[0];
        }
      }
    } else {
      user = users.find((u) => u.id === cleanId) || null;
      if (user) {
        const userEmail = normalizeEmail(user.email);
        if (user.employeeId) {
          employee = employees.find((e) => e.id === user.employeeId) || null;
        }
        if (!employee && userEmail) {
          const matchingEmps = employees.filter((e) => normalizeEmail((e.data as any)?.workEmail) === userEmail);
          if (matchingEmps.length > 1) {
            ambiguousEmail = true;
            employee = matchingEmps[0];
          } else if (matchingEmps.length === 1) {
            employee = matchingEmps[0];
          }
        }
      }
    }

    if (!user && !employee) {
      throw new NotFoundException('Person not found in your organization.');
    }

    const email = user?.email || String((employee?.data as any)?.workEmail || '');
    const fullName = user?.fullName || String((employee?.data as any)?.fullName || employee?.code || 'Unnamed member');
    const roleCode = user?.roleCode || (employee?.data as any)?.roleCode || null;
    const recordType: DeletePersonCheckResult['recordType'] =
      user && employee ? 'linked-pair' : user ? 'user-only' : 'employee-only';

    const ids = new Set<string>();
    if (user?.id) ids.add(user.id);
    if (employee?.id) ids.add(employee.id);

    const isProtectedAdmin =
      normalizeEmail(user?.email) === PROTECTED_ADMIN_EMAIL ||
      normalizeEmail((employee?.data as any)?.workEmail) === PROTECTED_ADMIN_EMAIL;

    const isSelf = Boolean(user?.id && user.id === actor.id) || Boolean(employee?.id && actor.employeeId && employee.id === actor.employeeId);

    const activeAdmins = users.filter((u) => u.active && u.roleCode === 'Admin');
    const isLastActiveAdmin = Boolean(
      user?.active && user.roleCode === 'Admin' && activeAdmins.length <= 1,
    );

    const backupStatus = verifyProductionBackupStatus();
    const deps = emptyDependencies();
    const appTicketIds: string[] = [];

    if (employee?.id) {
      const protectedEmpIds = new Set(
        employees
          .filter((e) => normalizeEmail((e.data as any)?.workEmail) === PROTECTED_ADMIN_EMAIL)
          .map((e) => e.id),
      );
      for (const u of users) {
        if (normalizeEmail(u.email) === PROTECTED_ADMIN_EMAIL && u.employeeId) {
          protectedEmpIds.add(u.employeeId);
        }
      }
      for (const other of employees) {
        if (other.id === employee.id || other.deletedAt) continue;
        if ((other.data as any)?.reportingManagerId === employee.id) {
          deps.reportingSubordinates += 1;
          if (protectedEmpIds.has(other.id)) {
            deps.reportingManagerOfProtectedAdmin = true;
          }
        }
      }
    }

    const resources: any[] = tx.resource?.findMany
      ? await tx.resource.findMany({
          where: { organizationId: orgId },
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

    for (const r of resources) {
      if (r.kind === 'employees') continue;
      const data = (r.data || {}) as any;

      if (r.kind === 'app-tickets') {
        if (user?.id && data.userId === user.id) appTicketIds.push(r.id);
        continue;
      }

      const directRef =
        ids.has(r.ownerId) ||
        ids.has(r.createdBy) ||
        ids.has(r.parentId) ||
        ids.has(data.ownerId) ||
        ids.has(data.employeeId) ||
        ids.has(data.userId) ||
        ids.has(data.decidedBy) ||
        ids.has(data.completedBy);

      if (r.kind === 'reporting-timings') {
        if (ids.has(data.employeeId) || ids.has(r.ownerId)) deps.reportingTimings += 1;
      } else if (r.kind === 'tasks') {
        if (directRef || isArrayContaining(data.assigneeIds, ids) || hasReceiptFor(data.readReceipts, ids)) deps.tasks += 1;
      } else if (r.kind === 'leads') {
        if (directRef) deps.leads += 1;
      } else if (r.kind === 'follow-ups') {
        if (directRef) deps.followUps += 1;
      } else if (r.kind === 'contact-logs') {
        if (directRef) deps.contactLogs += 1;
      } else if (r.kind === 'comments') {
        if (directRef || isArrayContaining(data.mentionedUserIds, ids)) deps.comments += 1;
      } else if (r.kind === 'notes') {
        if (directRef) deps.notes += 1;
      } else if (r.kind === 'reminders') {
        if (directRef || isArrayContaining(data.recipientIds, ids)) deps.reminders += 1;
      } else if (r.kind === 'notifications') {
        if (directRef || isArrayContaining(data.recipientIds, ids)) deps.notifications += 1;
      } else if (r.kind === 'announcements' || r.kind === 'announcement-recipients') {
        if (directRef || isArrayContaining(data.audienceUserIds, ids)) deps.announcements += 1;
      } else if (r.kind === 'attendance') {
        if (directRef) deps.attendance += 1;
      } else if (r.kind === 'attendance-regularisations') {
        if (directRef) deps.attendanceRegularisations += 1;
      } else if (r.kind === 'leave-requests') {
        if (directRef) deps.leaveRequests += 1;
      } else if (r.kind === 'comp-off-claims') {
        if (directRef) deps.compOffClaims += 1;
      } else if (r.kind === 'visits') {
        if (directRef) deps.visits += 1;
      } else if (r.kind === 'locations') {
        if (directRef) deps.locations += 1;
      } else if (
        r.kind !== 'settings' &&
        r.kind !== 'roles' &&
        r.kind !== 'whatsapp-webhook-events' &&
        !r.kind.startsWith('master:')
      ) {
        if (directRef) deps.otherResources += 1;
      }
    }

    if (employee?.id && tx.trackingSession?.count) {
      deps.trackingSessions = Number(
        await tx.trackingSession.count({
          where: { organizationId: orgId, employeeId: employee.id },
        }),
      );
    }

    if (tx.auditEvent?.count) {
      const idList = [...ids];
      if (idList.length > 0) {
        deps.auditEventsAsActor = Number(
          await tx.auditEvent.count({
            where: { organizationId: orgId, actorId: { in: idList } },
          }),
        );
        deps.auditEventsAsEntity = Number(
          await tx.auditEvent.count({
            where: { organizationId: orgId, entityId: { in: idList } },
          }),
        );
      }
    }

    const sessionsToRevoke =
      user?.id && tx.session?.count ? Number(await tx.session.count({ where: { userId: user.id } })) : 0;
    const resetTokensToRevoke =
      user?.id && tx.passwordResetToken?.count
        ? Number(await tx.passwordResetToken.count({ where: { userId: user.id } }))
        : 0;

    const totalDependencies = sumDependencies(deps);
    const blockers: string[] = [];

    if (isProtectedAdmin) {
      blockers.push(`Protected Grid Admin (${PROTECTED_ADMIN_EMAIL}) cannot be permanently deleted.`);
    }
    if (isSelf) {
      blockers.push('You cannot permanently delete your own signed-in account.');
    }
    if (isLastActiveAdmin) {
      blockers.push('Cannot permanently delete the last active Admin in this organization.');
    }
    if (ambiguousEmail) {
      blockers.push('Multiple User or Employee records share this email; resolve duplicates before deleting.');
    }
    if (!backupStatus.ok && backupStatus.message) {
      blockers.push(backupStatus.message);
    }
    if (deps.reportingManagerOfProtectedAdmin) {
      blockers.push(`Referenced as reporting manager by protected Admin (${PROTECTED_ADMIN_EMAIL}).`);
    }
    if (deps.reportingSubordinates > 0) {
      blockers.push(`Assigned as reporting manager for ${deps.reportingSubordinates} active employee(s).`);
    }
    const businessCount =
      totalDependencies -
      deps.reportingSubordinates -
      (deps.reportingManagerOfProtectedAdmin ? 1 : 0) -
      deps.auditEventsAsActor -
      deps.auditEventsAsEntity;
    if (businessCount > 0) {
      blockers.push(
        `Has ${businessCount} linked business/schedule record(s). Reassign or preserve history before deleting.`,
      );
    }
    if (deps.auditEventsAsActor > 0 || deps.auditEventsAsEntity > 0) {
      blockers.push(
        `Has ${deps.auditEventsAsActor + deps.auditEventsAsEntity} historical audit event(s). Audit history is preserved and blocks permanent deletion.`,
      );
    }

    const canDelete = blockers.length === 0;
    const canForceDelete =
      !isProtectedAdmin &&
      !isSelf &&
      !isLastActiveAdmin &&
      !ambiguousEmail &&
      backupStatus.ok;
    return {
      check: {
        canDelete,
        canForceDelete,
        reason: canDelete ? null : blockers[0],
        recordType,
        userId: user?.id || null,
        employeeId: employee?.id || null,
        fullName,
        email,
        roleCode,
        isProtectedAdmin,
        isLastActiveAdmin,
        isSelf,
        backupVerified: backupStatus.ok,
        backupMessage: backupStatus.message,
        dependencies: deps,
        totalDependencies,
        blockers,
        sessionsToRevoke,
        resetTokensToRevoke,
        appTicketsToRevoke: appTicketIds.length,
      },
      user,
      employee,
      appTicketIds,
    };
  }

  async checkDelete(actor: Actor, targetId: string): Promise<DeletePersonCheckResult> {
    this.assertAdmin(actor);
    const { check } = await this.inspectTarget(this.db, actor, targetId);
    return check;
  }

  async permanentlyDelete(
    actor: Actor,
    targetId: string,
    body: DeletePersonRequestBody = {},
  ): Promise<DeletePersonResult> {
    try {
      this.assertAdmin(actor);
    } catch (error) {
      await this.logAudit(this.db, actor?.organizationId || '', actor?.id || 'anonymous', 'DELETE_PERSON_REJECTED', null, {
        targetId,
        reason: 'unauthorized_non_admin',
      });
      throw error;
    }

    const confirmWord = typeof body?.confirm === 'string' ? body.confirm : '';
    if (confirmWord !== DELETE_CONFIRMATION_WORD) {
      await this.logAudit(this.db, actor.organizationId, actor.id, 'DELETE_PERSON_REJECTED', null, {
        targetId,
        reason: 'missing_or_invalid_confirmation',
      });
      throw new BadRequestException(`Type ${DELETE_CONFIRMATION_WORD} to confirm permanent deletion.`);
    }

    const runInTx = async (tx: any): Promise<DeletePersonResult> => {
      if (typeof tx.$queryRaw === 'function') {
        try {
          await tx.$queryRaw`SELECT id FROM Organization WHERE id = ${actor.organizationId} FOR UPDATE`;
        } catch {
          // Proceed safely when running against test doubles without SQL row locks.
        }
      }

      const { check, user, employee, appTicketIds } = await this.inspectTarget(tx, actor, targetId);

      // Verify exact immutable IDs when supplied by the UI to prevent stale/retargeted deletes.
      if (body?.expectedUserId !== undefined && body.expectedUserId !== check.userId) {
        throw new ConflictException('Record changed since confirmation dialog opened (user ID mismatch). Reload and try again.');
      }
      if (body?.expectedEmployeeId !== undefined && body.expectedEmployeeId !== check.employeeId) {
        throw new ConflictException('Record changed since confirmation dialog opened (employee ID mismatch). Reload and try again.');
      }

      if (check.isProtectedAdmin) {
        throw new ForbiddenException(`Protected Grid Admin (${PROTECTED_ADMIN_EMAIL}) cannot be permanently deleted.`);
      }
      if (check.isSelf) {
        throw new ConflictException('You cannot permanently delete your own signed-in account.');
      }
      if (check.isLastActiveAdmin) {
        throw new ConflictException('Cannot permanently delete the last active Admin in this organization.');
      }
      if (!check.backupVerified) {
        throw new ConflictException(check.backupMessage || 'Verified recent database backup is required before permanent deletion.');
      }
      if (!check.backupVerified) {
        throw new ConflictException(check.backupMessage || 'Verified recent database backup is required before permanent deletion.');
      }
      const force = body?.force === true;
      if (!check.canDelete && !(force && check.canForceDelete)) {
        throw new ConflictException({
          code: 'PERSON_DELETE_BLOCKED',
          message: check.blockers[0] || 'This person cannot be permanently deleted because dependencies exist.',
          blockers: check.blockers,
          dependencies: check.dependencies,
        });
      }

      let revokedSessions = 0;
      let revokedResetTokens = 0;
      let revokedAppTickets = 0;
      let removedPersonalRecords = 0;
      let clearedManagerLinks = 0;

      if (force) {
        const ids = new Set<string>();
        if (user?.id) ids.add(user.id);
        if (employee?.id) ids.add(employee.id);
        const personalKinds = new Set([
          'reporting-timings',
          'attendance',
          'attendance-regularisations',
          'leave-requests',
          'comp-off-claims',
          'announcement-recipients',
        ]);
        const singleOwnerKinds = new Set(['notifications', 'reminders']);

        if (tx.resource?.findMany && tx.resource?.deleteMany) {
          const allOrgResources: any[] = await tx.resource.findMany({
            where: { organizationId: actor.organizationId },
            select: { id: true, kind: true, ownerId: true, data: true },
          });
          const personalIdsToDelete: string[] = [];
          for (const r of allOrgResources) {
            if (r.kind === 'employees') continue;
            const data = (r.data || {}) as any;
            if (personalKinds.has(r.kind)) {
              if (ids.has(data.employeeId) || ids.has(r.ownerId)) personalIdsToDelete.push(r.id);
            } else if (singleOwnerKinds.has(r.kind)) {
              const recipients = Array.isArray(data.recipientIds) ? data.recipientIds : [];
              const onlyTarget = recipients.length > 0 && recipients.every((rid: unknown) => typeof rid === 'string' && ids.has(rid));
              if (onlyTarget || (recipients.length === 0 && ids.has(r.ownerId))) {
                personalIdsToDelete.push(r.id);
              }
            } else if (r.kind === 'jobs' && ['account-email', 'channel-test'].includes(String(data.type || '')) && ids.has(r.ownerId)) {
              personalIdsToDelete.push(r.id);
            }
          }
          if (personalIdsToDelete.length > 0) {
            const res = await tx.resource.deleteMany({
              where: { id: { in: personalIdsToDelete }, organizationId: actor.organizationId },
            });
            removedPersonalRecords += Number(res?.count || 0);
          }

          // Clear reportingManagerId on any remaining employees pointing to the deleted person.
          if (employee?.id && tx.resource?.update) {
            const subordinates = allOrgResources.filter(
              (r) => r.kind === 'employees' && r.id !== employee.id && (r.data as any)?.reportingManagerId === employee.id,
            );
            for (const sub of subordinates) {
              const nextData = { ...((sub.data || {}) as Record<string, unknown>), reportingManagerId: null };
              await tx.resource.update({
                where: { id: sub.id },
                data: { data: nextData, version: { increment: 1 }, updatedBy: actor.id },
              });
              clearedManagerLinks += 1;
            }
          }
        }

        if (employee?.id && tx.trackingSession?.deleteMany) {
          const res = await tx.trackingSession.deleteMany({
            where: { organizationId: actor.organizationId, employeeId: employee.id },
          });
          removedPersonalRecords += Number(res?.count || 0);
        }
      }

      if (user?.id) {
        if (tx.session?.deleteMany) {
          const res = await tx.session.deleteMany({ where: { userId: user.id } });
          revokedSessions = Number(res?.count || 0);
        }
        if (tx.passwordResetToken?.deleteMany) {
          const res = await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
          revokedResetTokens = Number(res?.count || 0);
        }
        if (appTicketIds.length > 0 && tx.resource?.deleteMany) {
          const res = await tx.resource.deleteMany({
            where: { id: { in: appTicketIds }, organizationId: actor.organizationId, kind: 'app-tickets' },
          });
          revokedAppTickets = Number(res?.count || 0);
        }
      }

      if (user?.id) {
        await tx.user.delete({ where: { id: user.id } });
      }
      if (employee?.id) {
        await tx.resource.delete({ where: { id: employee.id } });
      }

      // Post-condition invariants: keep >= 1 active Admin and keep protected Admin intact.
      if (tx.user?.count) {
        const remainingAdmins = await tx.user.count({
          where: { organizationId: actor.organizationId, roleCode: 'Admin', active: true },
        });
        if (remainingAdmins < 1) {
          throw new ConflictException('Permanent deletion rolled back: at least one active Admin must remain.');
        }
      }

      await this.logAudit(
        tx,
        actor.organizationId,
        actor.id,
        'DELETE_PERSON_PERMANENT',
        employee?.id || user?.id || null,
        {
          recordType: check.recordType,
          forced: force,
          deletedUserId: check.userId,
          deletedEmployeeId: check.employeeId,
          email: check.email,
          fullName: check.fullName,
          revokedSessions,
          revokedResetTokens,
          revokedAppTickets,
          removedPersonalRecords,
          clearedManagerLinks,
        },
      );

      return {
        deleted: true,
        forced: force,
        recordType: check.recordType,
        userId: check.userId,
        employeeId: check.employeeId,
        fullName: check.fullName,
        email: check.email,
        revokedSessions,
        revokedResetTokens,
        revokedAppTickets,
        removedPersonalRecords,
        clearedManagerLinks,
      };
    };

    try {
      return typeof this.db.$transaction === 'function'
        ? await this.db.$transaction(runInTx, { timeout: 20000 })
        : await runInTx(this.db);
    } catch (error: any) {
      await this.logAudit(this.db, actor.organizationId, actor.id, 'DELETE_PERSON_REJECTED', null, {
        targetId,
        reason: String(error?.message || 'delete_failed').slice(0, 200),
      });
      throw error;
    }
  }
}
