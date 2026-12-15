import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
@ApiTags("Tasks and follow-ups")
@Controller('api/v1')
export class TasksAndFollowUpsController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService){}
 @ApiOperation({"summary":"/api/v1/tasks/calendar","description":"Query: fromDate*, toDate*, assigneeId | Module permission"})
 @ApiResponse({"status":200,"description":"Tasks grouped by due date"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("tasks/calendar")
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"GET","path":"/api/v1/tasks/calendar","fields":"Query: fromDate*, toDate*, assigneeId","response":"Tasks grouped by due date","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/timeline","description":"Query: fromDate*, toDate*, assigneeId | Module permission"})
 @ApiResponse({"status":200,"description":"Timeline task records"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("tasks/timeline")
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"GET","path":"/api/v1/tasks/timeline","fields":"Query: fromDate*, toDate*, assigneeId","response":"Timeline task records","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/summary","description":"Query: assigneeId, priorityId, statusId, leadId, dueFrom, dueTo | Module permission"})
 @ApiResponse({"status":200,"description":"Filtered task counts"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("tasks/summary")
 async operation2(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"GET","path":"/api/v1/tasks/summary","fields":"Query: assigneeId, priorityId, statusId, leadId, dueFrom, dueTo","response":"Filtered task counts","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/export","description":"Export | Module permission"})
 @ApiResponse({"status":200,"description":"Export job"})
 @ApiBody({"schema":{"type":"object","description":"Export","properties":{"format":{"type":"string"},"filters":{"type":"object"},"sortBy":{"type":"string"},"sortOrder":{"type":"string"}},"required":["format"],"additionalProperties":false}})
 @Post("tasks/export")
 @HttpCode(200)
 async operation3(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"POST","path":"/api/v1/tasks/export","fields":"Export","response":"Export job","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/follow-ups","description":"Query: PageQuery, ownerId, leadId, dueFrom, dueTo, overdueOnly | Module permission"})
 @ApiResponse({"status":200,"description":"Cross-lead follow-up listing"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("follow-ups")
 async operation4(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"GET","path":"/api/v1/follow-ups","fields":"Query: PageQuery, ownerId, leadId, dueFrom, dueTo, overdueOnly","response":"Cross-lead follow-up listing","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks","description":"Query: PageQuery + module filters | Module permission"})
 @ApiResponse({"status":200,"description":"Paginated Task list"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("tasks")
 async operation5(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"GET","path":"/api/v1/tasks","fields":"Query: PageQuery + module filters","response":"Paginated Task list","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks","description":"Body: Task | Module permission"})
 @ApiResponse({"status":200,"description":"Task (201)"})
 @ApiBody({"schema":{"type":"object","description":"Body: Task","properties":{"taskTypeId":{"type":"string"},"title":{"type":"string"},"assigneeIds":{"type":"array","items":{"type":"string"}},"priorityId":{"type":"string"},"dueDate":{"type":"string"},"leadId":{"type":"string"},"description":{"type":"string"},"attachmentIds":{"type":"array","items":{"type":"string"}}},"required":["title","assigneeIds","priorityId","dueDate"],"additionalProperties":false}})
 @Post("tasks")
 @HttpCode(200)
 async operation6(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"POST","path":"/api/v1/tasks","fields":"Body: Task","response":"Task (201)","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/{id}/assignees","description":"assigneeIds[]*, version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Task assignments"})
 @ApiBody({"schema":{"type":"object","description":"assigneeIds[]*, version*","properties":{"assigneeIds":{"type":"array","items":{"type":"string"}},"version":{"type":"integer"}},"required":["assigneeIds","version"],"additionalProperties":false}})
 @Put("tasks/:id/assignees")
 async operation7(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"PUT","path":"/api/v1/tasks/{id}/assignees","fields":"assigneeIds[]*, version*","response":"Task assignments","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/{id}/due-date","description":"dueDate*, reason, version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Task + linked lead follow-up"})
 @ApiBody({"schema":{"type":"object","description":"dueDate*, reason, version*","properties":{"dueDate":{"type":"string"},"reason":{"type":"string"},"version":{"type":"integer"}},"required":["dueDate","version"],"additionalProperties":false}})
 @Patch("tasks/:id/due-date")
 async operation8(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"PATCH","path":"/api/v1/tasks/{id}/due-date","fields":"dueDate*, reason, version*","response":"Task + linked lead follow-up","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/{id}/complete","description":"note, version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Completed task + next automatic follow-up, if applicable"})
 @ApiBody({"schema":{"type":"object","description":"note, version*","properties":{"note":{"type":"string"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Post("tasks/:id/complete")
 @HttpCode(200)
 async operation9(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"POST","path":"/api/v1/tasks/{id}/complete","fields":"note, version*","response":"Completed task + next automatic follow-up, if applicable","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/{id}/status","description":"statusId*, note, version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Task + related lead updates"})
 @ApiBody({"schema":{"type":"object","description":"statusId*, note, version*","properties":{"statusId":{"type":"string"},"note":{"type":"string"},"version":{"type":"integer"}},"required":["statusId","version"],"additionalProperties":false}})
 @Patch("tasks/:id/status")
 async operation10(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"PATCH","path":"/api/v1/tasks/{id}/status","fields":"statusId*, note, version*","response":"Task + related lead updates","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/{id}","description":"Path: id | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Task"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("tasks/:id")
 async operation11(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"GET","path":"/api/v1/tasks/{id}","fields":"Path: id","response":"Task","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/{id}/read","description":"Record the authenticated viewer's read receipt for a permitted task; requires task read permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Updated task read receipts"})
 @Post("tasks/:id/read")
 async operation14(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"POST","path":"/api/v1/tasks/{id}/read","fields":"Path: id; no body","response":"Updated task read receipts","access":"Task read permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/{id}","description":"Path: id; Body: editable Task fields + version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Task"})
 @ApiBody({"schema":{"type":"object","description":"Path: id; Body: editable Task fields + version*","properties":{"taskTypeId":{"type":"string"},"title":{"type":"string"},"assigneeIds":{"type":"array","items":{"type":"string"}},"priorityId":{"type":"string"},"dueDate":{"type":"string"},"leadId":{"type":"string"},"description":{"type":"string"},"attachmentIds":{"type":"array","items":{"type":"string"}},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("tasks/:id")
 async operation12(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"PATCH","path":"/api/v1/tasks/{id}","fields":"Path: id; Body: editable Task fields + version*","response":"Task","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/tasks/{id}","description":"Path: id; Query: version*; no body | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Trash entry"})
 @Delete("tasks/:id")
 async operation13(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Tasks and follow-ups","method":"DELETE","path":"/api/v1/tasks/{id}","fields":"Path: id; Query: version*; no body","response":"Trash entry","access":"Module permission"},req,res);}
}
@Module({controllers:[TasksAndFollowUpsController]})
export class TasksAndFollowUpsModule {}
