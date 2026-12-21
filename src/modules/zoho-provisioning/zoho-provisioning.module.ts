import { Module } from '@nestjs/common';
import { ZohoProvisioningController } from './zoho-provisioning.controller';
import { ZohoProvisioningService } from './zoho-provisioning.service';

@Module({
  controllers: [ZohoProvisioningController],
  providers: [ZohoProvisioningService],
  exports: [ZohoProvisioningService],
})
export class ZohoProvisioningModule {}
