import {Module,Global} from '@nestjs/common';
import {PrismaService} from './database/prisma.service';
import {StoreService} from './database/store.service';
import {AuthService} from './modules/auth/auth.service';
import {DispatcherService} from './common/dispatcher.service';
import {JobsService} from './modules/workflows/jobs.service';
import {featureModules} from './generated-modules';
@Global()
@Module({providers:[PrismaService,StoreService,AuthService,DispatcherService,JobsService],exports:[DispatcherService,AuthService]})
class InfrastructureModule{}
@Module({imports:[InfrastructureModule,...featureModules]})
export class AppModule{}
