import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
@ApiTags("Visits and Field Activity")
@Controller('api/v1')
export class VisitsAndFieldActivityController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService){}
 @ApiOperation({"summary":"/api/v1/field/location-batches","description":"points[]* each timestamp*, latitude*, longitude*, accuracyMetres, speedMetresPerSecond, visitId, deviceId | Module permission"})
 @ApiResponse({"status":200,"description":"Accepted/rejected point counts"})
 @ApiBody({"schema":{"type":"object","description":"points[]* each timestamp*, latitude*, longitude*, accuracyMetres, speedMetresPerSecond, visitId, deviceId","properties":{"points":{"type":"array","minItems":1,"maxItems":1000,"items":{"type":"object","required":["timestamp","latitude","longitude"],"properties":{"timestamp":{"type":"string","format":"date-time"},"latitude":{"type":"number","minimum":-90,"maximum":90},"longitude":{"type":"number","minimum":-180,"maximum":180},"accuracyMetres":{"type":"number","minimum":0},"speedMetresPerSecond":{"type":"number","minimum":0},"visitId":{"type":"string"}},"additionalProperties":false}},"deviceId":{"type":"string"}},"required":["points"],"additionalProperties":false}})
 @Post("field/location-batches")
 @HttpCode(200)
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"POST","path":"/api/v1/field/location-batches","fields":"points[]* each timestamp*, latitude*, longitude*, accuracyMetres, speedMetresPerSecond, visitId, deviceId","response":"Accepted/rejected point counts","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/field/performance","description":"Query: fromDate*, toDate*, employeeId, officeId, managerId | Module permission"})
 @ApiResponse({"status":200,"description":"Field performance aggregates"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("field/performance")
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"GET","path":"/api/v1/field/performance","fields":"Query: fromDate*, toDate*, employeeId, officeId, managerId","response":"Field performance aggregates","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/field/day-report","description":"Query: date*, employeeId, officeId, managerId | Module permission"})
 @ApiResponse({"status":200,"description":"Daily field summary"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("field/day-report")
 async operation2(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"GET","path":"/api/v1/field/day-report","fields":"Query: date*, employeeId, officeId, managerId","response":"Daily field summary","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/visits/check-in","description":"leadId*, latitude*, longitude*, accuracyMetres, outsideRadiusReason, objective | Module permission"})
 @ApiResponse({"status":200,"description":"Visit with server check-in time and measured distance"})
 @ApiBody({"schema":{"type":"object","description":"leadId*, latitude*, longitude*, accuracyMetres, outsideRadiusReason, objective","properties":{"leadId":{"type":"string"},"latitude":{"type":"string"},"longitude":{"type":"string"},"accuracyMetres":{"type":"string"},"outsideRadiusReason":{"type":"string"},"objective":{"type":"string"}},"required":["leadId","latitude","longitude"],"additionalProperties":false}})
 @Post("visits/check-in")
 @HttpCode(200)
 async operation3(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"POST","path":"/api/v1/visits/check-in","fields":"leadId*, latitude*, longitude*, accuracyMetres, outsideRadiusReason, objective","response":"Visit with server check-in time and measured distance","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/field/export","description":"Export + date or fromDate/toDate | Module permission"})
 @ApiResponse({"status":200,"description":"Export job"})
 @ApiBody({"schema":{"type":"object","description":"Export + date or fromDate/toDate","properties":{"format":{"type":"string"},"filters":{"type":"object"},"sortBy":{"type":"string"},"sortOrder":{"type":"string"},"date":{"type":"string"}},"required":["format"],"additionalProperties":false}})
 @Post("field/export")
 @HttpCode(200)
 async operation4(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"POST","path":"/api/v1/field/export","fields":"Export + date or fromDate/toDate","response":"Export job","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/field/live","description":"Query: employeeId, officeId, stateId | Module permission"})
 @ApiResponse({"status":200,"description":"Latest permitted staff locations and signal ages"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("field/live")
 async operation5(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"GET","path":"/api/v1/field/live","fields":"Query: employeeId, officeId, stateId","response":"Latest permitted staff locations and signal ages","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/visits","description":"Query: PageQuery, employeeId, leadId, fromDate, toDate | Module permission"})
 @ApiResponse({"status":200,"description":"Visits"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("visits")
 async operation6(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"GET","path":"/api/v1/visits","fields":"Query: PageQuery, employeeId, leadId, fromDate, toDate","response":"Visits","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/field/routes/{employeeId}","description":"Query: fromDate*, toDate* | Module permission"})
 @ApiParam({"name":"employeeId","required":true})
 @ApiResponse({"status":200,"description":"Location points, visits, travel and stops"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("field/routes/:employeeId")
 async operation7(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"GET","path":"/api/v1/field/routes/{employeeId}","fields":"Query: fromDate*, toDate*","response":"Location points, visits, travel and stops","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/leads/{id}/site-location","description":"latitude*, longitude*, address, accuracyMetres, version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Lead site pin"})
 @ApiBody({"schema":{"type":"object","description":"latitude*, longitude*, address, accuracyMetres, version*","properties":{"latitude":{"type":"string"},"longitude":{"type":"string"},"address":{"type":"string"},"accuracyMetres":{"type":"string"},"version":{"type":"integer"}},"required":["latitude","longitude","version"],"additionalProperties":false}})
 @Put("leads/:id/site-location")
 async operation8(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"PUT","path":"/api/v1/leads/{id}/site-location","fields":"latitude*, longitude*, address, accuracyMetres, version*","response":"Lead site pin","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/visits/{id}/check-out","description":"latitude, longitude, accuracyMetres, locationUnavailableReason, version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Closed visit + linked lead/task changes"})
 @ApiBody({"schema":{"type":"object","description":"latitude, longitude, accuracyMetres, locationUnavailableReason, version*","properties":{"latitude":{"type":"string"},"longitude":{"type":"string"},"accuracyMetres":{"type":"string"},"locationUnavailableReason":{"type":"string"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Post("visits/:id/check-out")
 @HttpCode(200)
 async operation9(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"POST","path":"/api/v1/visits/{id}/check-out","fields":"latitude, longitude, accuracyMetres, locationUnavailableReason, version*","response":"Closed visit + linked lead/task changes","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/visits/{id}/outcome","description":"outcomeId*, objectiveResult*, nextStepTypeId, nextStepText, followUpDate, notes, attachmentIds[], version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Visit outcome"})
 @ApiBody({"schema":{"type":"object","description":"outcomeId*, objectiveResult*, nextStepTypeId, nextStepText, followUpDate, notes, attachmentIds[], version*","properties":{"outcomeId":{"type":"string"},"objectiveResult":{"type":"string"},"nextStepTypeId":{"type":"string"},"nextStepText":{"type":"string"},"followUpDate":{"type":"string"},"notes":{"type":"string"},"attachmentIds":{"type":"array","items":{"type":"string"}},"version":{"type":"integer"}},"required":["outcomeId","objectiveResult","version"],"additionalProperties":false}})
 @Patch("visits/:id/outcome")
 async operation10(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"PATCH","path":"/api/v1/visits/{id}/outcome","fields":"outcomeId*, objectiveResult*, nextStepTypeId, nextStepText, followUpDate, notes, attachmentIds[], version*","response":"Visit outcome","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/visits/{id}","description":"Path: id | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Visit with outcome, attachments and timeline"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("visits/:id")
 async operation11(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Visits and Field Activity","method":"GET","path":"/api/v1/visits/{id}","fields":"Path: id","response":"Visit with outcome, attachments and timeline","access":"Module permission"},req,res);}
}
@Module({controllers:[VisitsAndFieldActivityController]})
export class VisitsAndFieldActivityModule {}
