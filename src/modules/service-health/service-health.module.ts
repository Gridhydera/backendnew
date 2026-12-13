import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
@ApiTags("Service health")
@Controller('api/v1')
export class ServiceHealthController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService){}
 @ApiOperation({"summary":"/api/v1/health/ready","description":"— | Restricted operational access"})
 @ApiResponse({"status":200,"description":"Readiness status"})
 @Get("health/ready")
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Service health","method":"GET","path":"/api/v1/health/ready","fields":"—","response":"Readiness status","access":"Restricted operational access"},req,res);}
 @ApiOperation({"summary":"/api/v1/health/live","description":"— | No sensitive details"})
 @ApiResponse({"status":200,"description":"Liveness status"})
 @Get("health/live")
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Service health","method":"GET","path":"/api/v1/health/live","fields":"—","response":"Liveness status","access":"No sensitive details"},req,res);}
}
@Module({controllers:[ServiceHealthController]})
export class ServiceHealthModule {}
