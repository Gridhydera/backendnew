import { Module } from '@nestjs/common';
import { WhatsappAutomationsService } from './whatsapp-automations.service';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappManagementController } from './whatsapp-management.controller';
import { WhatsappGateway } from './whatsapp.gateway';
import { WhatsappService } from './whatsapp.service';

@Module({
  controllers: [WhatsappController, WhatsappManagementController],
  providers: [WhatsappService, WhatsappAutomationsService, WhatsappGateway],
  exports: [WhatsappService, WhatsappAutomationsService],
})
export class WhatsappModule {}
