import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
@ApiTags("Announcements")
@Controller('api/v1')
export class AnnouncementsController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService){}
 @ApiOperation({"summary":"/api/v1/announcements","description":"Query: PageQuery + module filters | Module permission"})
 @ApiResponse({"status":200,"description":"Paginated Announcement list"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("announcements")
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"GET","path":"/api/v1/announcements","fields":"Query: PageQuery + module filters","response":"Paginated Announcement list","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements","description":"Body: Announcement | Module permission"})
 @ApiResponse({"status":200,"description":"Announcement (201)"})
 @ApiBody({"schema":{"type":"object","description":"Body: Announcement","properties":{"title":{"type":"string"},"content":{"type":"string"},"audienceType":{"type":"string"},"audienceUserIds":{"type":"array","items":{"type":"string"}},"audienceOfficeIds":{"type":"array","items":{"type":"string"}},"audienceRoleIds":{"type":"array","items":{"type":"string"}},"channels":{"type":"array","items":{"type":"object"}},"scheduledAt":{"type":"string"},"attachmentIds":{"type":"array","items":{"type":"string"}},"remindUnreadAfterHours":{"type":"string"}},"required":["title","content","audienceType","channels"],"additionalProperties":false}})
 @Post("announcements")
 @HttpCode(200)
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"POST","path":"/api/v1/announcements","fields":"Body: Announcement","response":"Announcement (201)","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}/cancel-schedule","description":"version* | Admin publishing; audience members can read/acknowledge"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Draft announcement"})
 @ApiBody({"schema":{"type":"object","description":"version*","properties":{"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Post("announcements/:id/cancel-schedule")
 @HttpCode(200)
 async operation2(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"POST","path":"/api/v1/announcements/{id}/cancel-schedule","fields":"version*","response":"Draft announcement","access":"Admin publishing; audience members can read/acknowledge"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}/remind-unread","description":"channels[]*, message | Admin publishing; audience members can read/acknowledge"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Reminder jobs"})
 @ApiBody({"schema":{"type":"object","description":"channels[]*, message","properties":{"channels":{"type":"array","items":{"type":"object"}},"message":{"type":"string"}},"required":["channels"],"additionalProperties":false}})
 @Post("announcements/:id/remind-unread")
 @HttpCode(200)
 async operation3(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"POST","path":"/api/v1/announcements/{id}/remind-unread","fields":"channels[]*, message","response":"Reminder jobs","access":"Admin publishing; audience members can read/acknowledge"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}/read-status","description":"Query: PageQuery, read | Admin publishing; audience members can read/acknowledge"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Recipient read statuses"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("announcements/:id/read-status")
 async operation4(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"GET","path":"/api/v1/announcements/{id}/read-status","fields":"Query: PageQuery, read","response":"Recipient read statuses","access":"Admin publishing; audience members can read/acknowledge"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}/deliveries","description":"Query: channel, status | Admin publishing; audience members can read/acknowledge"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Channel delivery statuses"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("announcements/:id/deliveries")
 async operation5(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"GET","path":"/api/v1/announcements/{id}/deliveries","fields":"Query: channel, status","response":"Channel delivery statuses","access":"Admin publishing; audience members can read/acknowledge"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}/schedule","description":"scheduledAt*, version* | Admin publishing; audience members can read/acknowledge"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Scheduled announcement"})
 @ApiBody({"schema":{"type":"object","description":"scheduledAt*, version*","properties":{"scheduledAt":{"type":"string"},"version":{"type":"integer"}},"required":["scheduledAt","version"],"additionalProperties":false}})
 @Post("announcements/:id/schedule")
 @HttpCode(200)
 async operation6(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"POST","path":"/api/v1/announcements/{id}/schedule","fields":"scheduledAt*, version*","response":"Scheduled announcement","access":"Admin publishing; audience members can read/acknowledge"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}/publish","description":"version* | Admin publishing; audience members can read/acknowledge"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Published announcement + delivery jobs"})
 @ApiBody({"schema":{"type":"object","description":"version*","properties":{"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Post("announcements/:id/publish")
 @HttpCode(200)
 async operation7(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"POST","path":"/api/v1/announcements/{id}/publish","fields":"version*","response":"Published announcement + delivery jobs","access":"Admin publishing; audience members can read/acknowledge"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}/read","description":"— | Admin publishing; audience members can read/acknowledge"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Read acknowledgement"})
 @ApiBody({"schema":{"type":"object","description":"—","properties":{},"required":[],"additionalProperties":false}})
 @Post("announcements/:id/read")
 @HttpCode(200)
 async operation8(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"POST","path":"/api/v1/announcements/{id}/read","fields":"—","response":"Read acknowledgement","access":"Admin publishing; audience members can read/acknowledge"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}","description":"Path: id | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Announcement"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("announcements/:id")
 async operation9(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"GET","path":"/api/v1/announcements/{id}","fields":"Path: id","response":"Announcement","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}","description":"Path: id; Body: editable Announcement fields + version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Announcement"})
 @ApiBody({"schema":{"type":"object","description":"Path: id; Body: editable Announcement fields + version*","properties":{"title":{"type":"string"},"content":{"type":"string"},"audienceType":{"type":"string"},"audienceUserIds":{"type":"array","items":{"type":"string"}},"audienceOfficeIds":{"type":"array","items":{"type":"string"}},"audienceRoleIds":{"type":"array","items":{"type":"string"}},"channels":{"type":"array","items":{"type":"object"}},"scheduledAt":{"type":"string"},"attachmentIds":{"type":"array","items":{"type":"string"}},"remindUnreadAfterHours":{"type":"string"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("announcements/:id")
 async operation10(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"PATCH","path":"/api/v1/announcements/{id}","fields":"Path: id; Body: editable Announcement fields + version*","response":"Announcement","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/announcements/{id}","description":"Path: id; Query: version*; no body | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Trash entry"})
 @Delete("announcements/:id")
 async operation11(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Announcements","method":"DELETE","path":"/api/v1/announcements/{id}","fields":"Path: id; Query: version*; no body","response":"Trash entry","access":"Module permission"},req,res);}
}
@Module({controllers:[AnnouncementsController]})
export class AnnouncementsModule {}
