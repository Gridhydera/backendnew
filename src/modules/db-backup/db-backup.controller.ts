import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import * as fs from 'node:fs';
import { AuthService } from '../auth/auth.service';
import { DbBackupService } from './db-backup.service';

@ApiTags('Admin Database Backup (Temporary)')
@Controller('api/v1/admin/db-backup')
export class DbBackupController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(DbBackupService) private readonly dbBackup: DbBackupService,
  ) {}

  @ApiOperation({
    summary: 'Check temporary database backup feature status (Admin-only)',
  })
  @ApiResponse({ status: 200, description: 'Backup feature status' })
  @ApiResponse({ status: 403, description: 'Admin access required' })
  @Get('status')
  async status(@Req() req: any) {
    await this.auth.authenticate(req);
    return { data: this.dbBackup.getStatus(req.actor) };
  }

  @ApiOperation({
    summary: 'Download full MySQL database backup as .sql (Temporary Admin-only)',
    description: 'Requires ENABLE_DB_BACKUP_DOWNLOAD=true, Admin role, CSRF token, and confirm="DOWNLOAD".',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        confirm: { type: 'string', enum: ['DOWNLOAD'] },
      },
      required: ['confirm'],
      additionalProperties: false,
    },
  })
  @ApiResponse({ status: 200, description: 'SQL dump file attachment' })
  @ApiResponse({ status: 400, description: 'Missing or invalid confirmation' })
  @ApiResponse({ status: 403, description: 'Admin access required or feature disabled' })
  @ApiResponse({ status: 409, description: 'Concurrent backup already in progress' })
  @Post('download')
  @HttpCode(200)
  async download(
    @Req() req: any,
    @Res() res: any,
    @Body() body: { confirm?: unknown },
  ): Promise<void> {
    await this.auth.authenticate(req);
    const backup = await this.dbBackup.createBackupForDownload(req.actor, body?.confirm);

    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${backup.filename}"`);
    res.setHeader('Content-Length', String(backup.sizeBytes));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    const stream = fs.createReadStream(backup.filePath);
    let completed = false;

    const finalize = async (succeeded: boolean, errorReason?: string) => {
      await backup.cleanup();
      if (succeeded) {
        await this.dbBackup.logAudit(req.actor.organizationId, req.actor.id, 'DB_BACKUP_DOWNLOADED', {
          database: backup.database,
          filename: backup.filename,
          sizeBytes: backup.sizeBytes,
          durationMs: backup.durationMs,
        });
      } else if (errorReason) {
        await this.dbBackup.logAudit(req.actor.organizationId, req.actor.id, 'DB_BACKUP_FAILED', {
          reason: errorReason,
          filename: backup.filename,
        });
      }
    };

    res.on('finish', () => {
      if (completed) return;
      completed = true;
      void finalize(true);
    });

    res.on('close', () => {
      if (completed) return;
      completed = true;
      stream.destroy();
      void finalize(false, 'client_connection_closed');
    });

    stream.on('error', (err) => {
      if (!completed) {
        completed = true;
        void finalize(false, err?.message || 'stream_read_error');
      }
      if (!res.headersSent) {
        res.status(500).json({ error: { message: 'Failed to stream database backup.' } });
      } else {
        res.destroy(err);
      }
    });

    stream.pipe(res);
  }
}
