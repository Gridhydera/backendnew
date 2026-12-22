import {Module,Global} from '@nestjs/common';
import {PrismaService} from './database/prisma.service';
import {StoreService} from './database/store.service';
import {AuthService} from './modules/auth/auth.service';
import {DispatcherService} from './common/dispatcher.service';
import {JobsService} from './modules/workflows/jobs.service';
import {featureModules} from './generated-modules';
import {TrackingModule} from './modules/live-tracking/tracking.module';
import {WhatsappModule} from './modules/whatsapp/whatsapp.module';
import {PeopleDeleteModule} from './modules/people-delete/people-delete.module';
import {ZohoProvisioningModule} from './modules/zoho-provisioning/zoho-provisioning.module';
import {DbBackupModule} from './modules/db-backup/db-backup.module';
@Global()
@Module({providers:[PrismaService,StoreService,AuthService,DispatcherService,JobsService],exports:[PrismaService,DispatcherService,AuthService]})
class InfrastructureModule{}
@Module({imports:[InfrastructureModule,...featureModules,TrackingModule,WhatsappModule,PeopleDeleteModule,ZohoProvisioningModule,DbBackupModule]})
export class AppModule{}
