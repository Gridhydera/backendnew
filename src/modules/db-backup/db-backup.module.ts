import { Module } from '@nestjs/common';
import { DbBackupController } from './db-backup.controller';
import { DbBackupService } from './db-backup.service';

@Module({
  controllers: [DbBackupController],
  providers: [DbBackupService],
  exports: [DbBackupService],
})
export class DbBackupModule {}
