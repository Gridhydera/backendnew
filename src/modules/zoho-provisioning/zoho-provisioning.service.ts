import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { AuthService, isAllowedEmailDomain, passwordHash } from '../auth/auth.service';
import { PROTECTED_ADMIN_EMAIL } from '../people-delete/people-delete.service';
import type { Actor } from '../../common/types';

export interface ZohoProvisionResult {
  status: 'provisioned' | 'linked' | 'already_provisioned';
  userId: string;
  employeeId: string;
  email: string;
  roleCode: string;
  active: boolean;
}

const normalizeEmail = (value: unknown) => String(value || '').trim().toLowerCase();

@Injectable()
export class ZohoProvisioningService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async provisionEmployee(actor: Actor, employeeId: string): Promise<ZohoProvisionResult> {
    if (!actor || actor.roleCode !== 'Admin') {
      throw new ForbiddenException('Only Admins can provision Zoho sign-in.');
    }

    const cleanId = String(employeeId || '').trim();
    if (!cleanId) {
      throw new BadRequestException('Employee ID is required.');
    }

    const settings = await this.auth.getSignInSettings(actor.organizationId);

    const runInTx = async (tx: any): Promise<ZohoProvisionResult> => {
      const employee = await tx.resource.findFirst({
        where: { id: cleanId, organizationId: actor.organizationId, kind: 'employees', deletedAt: null },
        select: { id: true, organizationId: true, active: true, data: true },
      });
      if (!employee) {
        throw new NotFoundException('Employee not found in your organization.');
      }
      if (employee.active === false) {
        throw new BadRequestException('Cannot enable Zoho sign-in for an inactive employee.');
      }

      const data = (employee.data || {}) as Record<string, any>;
      const email = normalizeEmail(data.workEmail);
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new BadRequestException('Employee does not have a valid work email.');
      }
      if (!isAllowedEmailDomain(email, settings.allowedDomains)) {
        throw new BadRequestException(`Work email must belong to an allowed domain (${settings.allowedDomains.join(', ')}).`);
      }

      const roles: any[] = tx.resource?.findMany
        ? await tx.resource.findMany({
            where: { organizationId: actor.organizationId, kind: 'roles', deletedAt: null },
            select: { id: true, code: true, data: true },
          })
        : [];
      const assignedRole = data.roleId ? roles.find((r) => r.id === data.roleId) : null;
      const resolvedRoleCode = String(assignedRole?.code || assignedRole?.data?.name || data.roleCode || 'Member').trim();

      let user = tx.user?.findFirst
        ? await tx.user.findFirst({ where: { organizationId: actor.organizationId, employeeId: employee.id } })
        : null;

      if (user && normalizeEmail(user.email) !== email) {
        throw new ConflictException('Linked Grid account email does not match this employee work email.');
      }

      if (!user) {
        let byEmail = typeof tx.$queryRaw === 'function'
          ? (await tx.$queryRaw`SELECT * FROM User WHERE LOWER(email)=LOWER(${email}) LIMIT 1`)?.[0] || null
          : await tx.user.findUnique({ where: { email } });

        if (!byEmail && typeof tx.$queryRaw === 'function') {
          byEmail = (await tx.$queryRaw`SELECT * FROM User WHERE LOWER(TRIM(email))=LOWER(${email}) LIMIT 1`)?.[0] || null;
        }

        if (byEmail) {
          if (byEmail.organizationId !== actor.organizationId) {
            throw new ConflictException('Email already belongs to another organization.');
          }
          if (byEmail.employeeId && byEmail.employeeId !== employee.id) {
            throw new ConflictException('This email is already linked to another employee.');
          }
          user = byEmail;
        }
      }

      if (user) {
        if (normalizeEmail(user.email) === PROTECTED_ADMIN_EMAIL) {
          return {
            status: 'already_provisioned',
            userId: user.id,
            employeeId: user.employeeId || employee.id,
            email: user.email,
            roleCode: user.roleCode,
            active: Boolean(user.active),
          };
        }

        const existingRoleCode = String(user.roleCode || '').trim();
        const nextEmployeeId = user.employeeId || employee.id;
        const nextRoleCode = existingRoleCode || resolvedRoleCode;
        const needsUpdate = !user.employeeId || !user.active || !existingRoleCode;
        if (needsUpdate) {
          user = await tx.user.update({
            where: { id: user.id },
            data: {
              employeeId: nextEmployeeId,
              active: true,
              roleCode: nextRoleCode,
            },
          });
        }
        const status: ZohoProvisionResult['status'] = needsUpdate ? 'linked' : 'already_provisioned';
        if (needsUpdate && tx.auditEvent?.create) {
          await tx.auditEvent.create({
            data: {
              organizationId: actor.organizationId,
              actorId: actor.id,
              moduleCode: 'employees',
              actionCode: 'PROVISION_ZOHO_SIGNIN',
              entityId: employee.id,
              changes: { status, userId: user.id, email, roleCode: nextRoleCode },
            },
          });
        }
        return {
          status,
          userId: user.id,
          employeeId: nextEmployeeId,
          email: user.email,
          roleCode: user.roleCode,
          active: Boolean(user.active),
        };
      }

      const created = await tx.user.create({
        data: {
          email,
          fullName: String(data.fullName || email),
          organizationId: actor.organizationId,
          employeeId: employee.id,
          passwordHash: passwordHash(randomBytes(32).toString('hex')),
          roleCode: resolvedRoleCode,
          active: true,
        },
      });

      if (tx.auditEvent?.create) {
        await tx.auditEvent.create({
          data: {
            organizationId: actor.organizationId,
            actorId: actor.id,
            moduleCode: 'employees',
            actionCode: 'PROVISION_ZOHO_SIGNIN',
            entityId: employee.id,
            changes: { status: 'provisioned', userId: created.id, email, roleCode: resolvedRoleCode },
          },
        });
      }

      return {
        status: 'provisioned',
        userId: created.id,
        employeeId: employee.id,
        email: created.email,
        roleCode: created.roleCode,
        active: true,
      };
    };

    return typeof this.db.$transaction === 'function'
      ? this.db.$transaction(runInTx, { timeout: 20000 })
      : runInTx(this.db);
  }
}
