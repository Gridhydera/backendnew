import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
@ApiTags("Audit and Trash")
@Controller('api/v1')
export class AuditAndTrashController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService){}
 @ApiOperation({"summary":"/api/v1/activity/export","description":"Export | Admin or explicitly authorised audit/trash scope"})
 @ApiResponse({"status":200,"description":"Export job"})
 @ApiBody({"schema":{"type":"object","description":"Export","properties":{"format":{"type":"string"},"filters":{"type":"object"},"sortBy":{"type":"string"},"sortOrder":{"type":"string"}},"required":["format"],"additionalProperties":false}})
 @Post("activity/export")
 @HttpCode(200)
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Audit and Trash","method":"POST","path":"/api/v1/activity/export","fields":"Export","response":"Export job","access":"Admin or explicitly authorised audit/trash scope"},req,res);}
 @ApiOperation({"summary":"/api/v1/activity","description":"Query: PageQuery, actorId, moduleCode, actionCode, entityType, entityId, fromDate, toDate | Admin or explicitly authorised audit/trash scope"})
 @ApiResponse({"status":200,"description":"Audit events"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("activity")
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Audit and Trash","method":"GET","path":"/api/v1/activity","fields":"Query: PageQuery, actorId, moduleCode, actionCode, entityType, entityId, fromDate, toDate","response":"Audit events","access":"Admin or explicitly authorised audit/trash scope"},req,res);}
 @ApiOperation({"summary":"/api/v1/trash","description":"Query: PageQuery, entityType, deletedBy, deletedFrom, deletedTo | Admin or explicitly authorised audit/trash scope"})
 @ApiResponse({"status":200,"description":"Trash entries and remaining retention"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("trash")
 async operation2(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Audit and Trash","method":"GET","path":"/api/v1/trash","fields":"Query: PageQuery, entityType, deletedBy, deletedFrom, deletedTo","response":"Trash entries and remaining retention","access":"Admin or explicitly authorised audit/trash scope"},req,res);}
 @ApiOperation({"summary":"/api/v1/activity/person/{employeeId}","description":"Query: fromDate*, toDate* | Admin or explicitly authorised audit/trash scope"})
 @ApiParam({"name":"employeeId","required":true})
 @ApiResponse({"status":200,"description":"Person activity history"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("activity/person/:employeeId")
 async operation3(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Audit and Trash","method":"GET","path":"/api/v1/activity/person/{employeeId}","fields":"Query: fromDate*, toDate*","response":"Person activity history","access":"Admin or explicitly authorised audit/trash scope"},req,res);}
 @ApiOperation({"summary":"/api/v1/trash/{id}/permanent","description":"Query: version* | Admin or explicitly authorised audit/trash scope"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Permanent deletion job or confirmation"})
 @Delete("trash/:id/permanent")
 async operation4(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Audit and Trash","method":"DELETE","path":"/api/v1/trash/{id}/permanent","fields":"Query: version*","response":"Permanent deletion job or confirmation","access":"Admin or explicitly authorised audit/trash scope"},req,res);}
 @ApiOperation({"summary":"/api/v1/trash/{id}/restore","description":"version* | Admin or explicitly authorised audit/trash scope"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Restored record and related-record results"})
 @ApiBody({"schema":{"type":"object","description":"version*","properties":{"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Post("trash/:id/restore")
 @HttpCode(200)
 async operation5(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Audit and Trash","method":"POST","path":"/api/v1/trash/{id}/restore","fields":"version*","response":"Restored record and related-record results","access":"Admin or explicitly authorised audit/trash scope"},req,res);}
 @ApiOperation({"summary":"/api/v1/activity/{id}","description":"Path: id | Admin or explicitly authorised audit/trash scope"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Audit event and redacted changes"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("activity/:id")
 async operation6(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Audit and Trash","method":"GET","path":"/api/v1/activity/{id}","fields":"Path: id","response":"Audit event and redacted changes","access":"Admin or explicitly authorised audit/trash scope"},req,res);}
 @ApiOperation({"summary":"/api/v1/trash/{id}","description":"Path: id | Admin or explicitly authorised audit/trash scope"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Deletion metadata and restorable related records"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("trash/:id")
 async operation7(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Audit and Trash","method":"GET","path":"/api/v1/trash/{id}","fields":"Path: id","response":"Deletion metadata and restorable related records","access":"Admin or explicitly authorised audit/trash scope"},req,res);}
}
@Module({controllers:[AuditAndTrashController]})
export class AuditAndTrashModule {}
