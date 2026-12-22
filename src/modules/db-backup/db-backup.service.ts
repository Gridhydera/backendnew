import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Actor } from '../../common/types';
import { PrismaService } from '../../database/prisma.service';

export interface DbConnectionConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

export interface BackupPreparationResult {
  filePath: string;
  filename: string;
  sizeBytes: number;
  database: string;
  durationMs: number;
  cleanup: () => Promise<void>;
}

export type MysqldumpRunner = (
  config: DbConnectionConfig,
  outputFilePath: string,
  timeoutMs: number,
) => Promise<void>;

const BACKUP_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

export function parseDatabaseUrl(rawUrl = process.env.DATABASE_URL): DbConnectionConfig {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new InternalServerErrorException('Database configuration is unavailable.');
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new InternalServerErrorException('Database configuration is invalid.');
  }
  if (!['mysql:', 'mariadb:'].includes(url.protocol)) {
    throw new InternalServerErrorException('Database configuration must use MySQL.');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  const user = decodeURIComponent(url.username || '');
  const password = decodeURIComponent(url.password || '');
  if (!url.hostname || !database || !user) {
    throw new InternalServerErrorException('Database connection parameters are incomplete.');
  }
  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    user,
    password,
    database,
  };
}

export function formatBackupFilename(database: string, now = new Date()): string {
  const safeDb = database.replace(/[^a-zA-Z0-9_-]/g, '_') || 'database';
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
  ].join('-') +
    '_' +
    [pad(now.getUTCHours()), pad(now.getUTCMinutes()), pad(now.getUTCSeconds())].join('-');
  return `${safeDb}_backup_${stamp}.sql`;
}

export function sanitizeProcessError(raw: string): string {
  return String(raw || 'Database export failed.')
    .replace(/(?:mysql|mariadb):\/\/[^\s'"`]+/gi, '[DATABASE_URL redacted]')
    .replace(/--password=[^\s]+/gi, '--password=[redacted]')
    .replace(/\b(MYSQL_PWD|password|user(?:name)?)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .slice(0, 400);
}

export async function runMysqldump(
  config: DbConnectionConfig,
  outputFilePath: string,
  timeoutMs = BACKUP_TIMEOUT_MS,
): Promise<void> {
  const bin = process.env.MYSQLDUMP_PATH?.trim() || 'mysqldump';
  const args = [
    `--host=${config.host}`,
    `--port=${config.port}`,
    `--user=${config.user}`,
    '--single-transaction',
    '--routines',
    '--triggers',
    '--events',
    '--quick',
    `--result-file=${outputFilePath}`,
    config.database,
  ];

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let stderr = '';
    const child = spawn(bin, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        // Pass password via environment variable so it never appears in process arguments.
        MYSQL_PWD: config.password,
      },
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error('mysqldump timed out.'));
    }, timeoutMs);

    child.stderr?.on('data', (chunk: Buffer | string) => {
      if (stderr.length < 2048) {
        stderr += String(chunk);
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(sanitizeProcessError(stderr || `mysqldump exited with code ${code}`)));
      }
    });
  });
}

@Injectable()
export class DbBackupService {
  private activeBackup: { startedAt: number; actorId: string } | null = null;
  private readonly dumpRunner: MysqldumpRunner;

  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
  ) {
    this.dumpRunner = runMysqldump;
  }

  isEnabled(): boolean {
    return process.env.ENABLE_DB_BACKUP_DOWNLOAD === 'true';
  }

  isBackupInProgress(): boolean {
    return this.activeBackup !== null;
  }

  assertAdmin(actor: Actor | undefined): asserts actor is Actor {
    if (!actor || actor.roleCode !== 'Admin') {
      throw new ForbiddenException('Only Admins can access database backups.');
    }
  }

  async logAudit(
    organizationId: string,
    actorId: string,
    actionCode: string,
    changes: Record<string, unknown>,
  ): Promise<void> {
    if (!this.db?.auditEvent?.create || !organizationId) return;
    try {
      await this.db.auditEvent.create({
        data: {
          organizationId,
          actorId: actorId || 'anonymous',
          moduleCode: 'system',
          actionCode,
          entityId: null,
          changes: changes as any,
        },
      });
    } catch {
      // Never mask primary security or operational errors with audit log failures.
    }
  }

  getStatus(actor: Actor | undefined): { enabled: boolean; inProgress: boolean } {
    this.assertAdmin(actor);
    return {
      enabled: this.isEnabled(),
      inProgress: this.isBackupInProgress(),
    };
  }

  async createBackupForDownload(
    actor: Actor | undefined,
    confirm: unknown,
    runner: MysqldumpRunner = this.dumpRunner,
  ): Promise<BackupPreparationResult> {
    try {
      this.assertAdmin(actor);
    } catch (err) {
      await this.logAudit(actor?.organizationId || '', actor?.id || 'anonymous', 'DB_BACKUP_REJECTED', {
        reason: 'unauthorized_non_admin',
      });
      throw err;
    }

    if (!this.isEnabled()) {
      await this.logAudit(actor.organizationId, actor.id, 'DB_BACKUP_REJECTED', {
        reason: 'feature_disabled',
      });
      throw new ForbiddenException('Database backup download is disabled.');
    }

    if (confirm !== 'DOWNLOAD') {
      await this.logAudit(actor.organizationId, actor.id, 'DB_BACKUP_REJECTED', {
        reason: 'confirmation_required',
      });
      throw new BadRequestException('Explicit confirmation ("DOWNLOAD") is required.');
    }

    if (this.activeBackup) {
      await this.logAudit(actor.organizationId, actor.id, 'DB_BACKUP_REJECTED', {
        reason: 'concurrent_backup_in_progress',
      });
      throw new ConflictException('A database backup is already in progress. Please wait for it to finish.');
    }

    this.activeBackup = { startedAt: Date.now(), actorId: actor.id };
    const tempFilePath = path.join(os.tmpdir(), `grid-db-backup-${randomUUID()}.sql`);
    let cleaned = false;

    const cleanup = async () => {
      if (cleaned) return;
      cleaned = true;
      this.activeBackup = null;
      await fs.promises.unlink(tempFilePath).catch(() => {});
    };

    try {
      const dbConfig = parseDatabaseUrl();
      const startedAt = Date.now();
      await runner(dbConfig, tempFilePath, BACKUP_TIMEOUT_MS);

      const stat = await fs.promises.stat(tempFilePath);
      if (!stat.isFile() || stat.size === 0) {
        throw new Error('Generated database backup file is empty.');
      }

      const filename = formatBackupFilename(dbConfig.database);
      const durationMs = Date.now() - startedAt;

      return {
        filePath: tempFilePath,
        filename,
        sizeBytes: stat.size,
        database: dbConfig.database,
        durationMs,
        cleanup,
      };
    } catch (error: any) {
      await cleanup();
      const reason = sanitizeProcessError(error?.message || 'Database export failed.');
      await this.logAudit(actor.organizationId, actor.id, 'DB_BACKUP_FAILED', {
        reason,
      });
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      throw new InternalServerErrorException('Database backup failed. Check server logs and mysqldump availability.');
    }
  }
}
