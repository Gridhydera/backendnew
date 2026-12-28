import {Body,Controller,Get,Inject,Module,Param,Post,Query,Req} from '@nestjs/common';
import {AuthService} from '../auth/auth.service';
import {TrackingService,TrackingActor} from './tracking.service';
import {TrackingGateway} from './tracking.gateway';

@Controller('api/v1/tracking')
export class TrackingController{
 constructor(@Inject(AuthService) private auth:AuthService,@Inject(TrackingService) private tracking:TrackingService,@Inject(TrackingGateway) private gateway:TrackingGateway){}
 private async actor(req:any):Promise<TrackingActor>{await this.auth.authenticate(req);return req.actor;}
 @Post('start') async start(@Req() req:any,@Body() body:any){const actor=await this.actor(req),session=await this.tracking.start(actor,body,req.headers);this.gateway.publishStatus(actor.organizationId,actor.employeeId!,'live');return {data:session};}
 @Post('stop') async stop(@Req() req:any){const actor=await this.actor(req),session=await this.tracking.stop(actor);this.gateway.publishStatus(actor.organizationId,actor.employeeId!,'offline');return {data:session};}
 @Get('status') async status(@Req() req:any){return {data:await this.tracking.status(await this.actor(req))};}
 @Post('locations') async location(@Req() req:any,@Body() body:any){return this.ingest(req,body);}
 @Post('locations/bulk') async bulk(@Req() req:any,@Body() body:any){return this.ingest(req,body);}
 private async ingest(req:any,body:any){const actor=await this.actor(req),result=await this.tracking.submit(actor,body);for(const point of result.points)this.gateway.publish(actor.organizationId,actor.employeeId!,point);const {points,...summary}=result;return {data:summary};}
 @Get('live') async live(@Req() req:any,@Query() query:any){return {data:await this.tracking.live(await this.actor(req),query)};}
 @Get('history/:employeeId') async history(@Req() req:any,@Param('employeeId') employeeId:string,@Query('date') date:string){return {data:await this.tracking.history(await this.actor(req),employeeId,date)};}
}
@Module({controllers:[TrackingController],providers:[TrackingService,TrackingGateway]})
export class TrackingModule{}
