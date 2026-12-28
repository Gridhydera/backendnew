import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
import {AuthService} from '../auth/auth.service';
import {PrismaService} from '../../database/prisma.service';
import {getPushTokenStatus,listRegisteredDevices,registerPushToken,unregisterPushToken} from '../notifications/expo-push.service';
@ApiTags("Comments, notes, files and reminders")
@Controller('api/v1')
export class CommentsNotesFilesAndRemindersController {
 constructor(
  @Inject(DispatcherService) private dispatcher:DispatcherService,
  @Inject(AuthService) private auth:AuthService,
  @Inject(PrismaService) private db:PrismaService,
 ){}
 @ApiOperation({"summary":"/api/v1/webhooks/whatsapp","description":"Provider-specific signed payload | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiResponse({"status":200,"description":"Acknowledgement"})
 @ApiBody({"schema":{"type":"object","description":"Provider-specific signed payload","properties":{},"required":[],"additionalProperties":false}})
 @Post("webhooks/whatsapp")
 @HttpCode(200)
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"POST","path":"/api/v1/webhooks/whatsapp","fields":"Provider-specific signed payload","response":"Acknowledgement","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/webhooks/email","description":"Provider-specific signed payload | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiResponse({"status":200,"description":"Acknowledgement"})
 @ApiBody({"schema":{"type":"object","description":"Provider-specific signed payload","properties":{},"required":[],"additionalProperties":false}})
 @Post("webhooks/email")
 @HttpCode(200)
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"POST","path":"/api/v1/webhooks/email","fields":"Provider-specific signed payload","response":"Acknowledgement","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/notifications","description":"Query: PageQuery, unreadOnly | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiResponse({"status":200,"description":"Current user notifications"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("notifications")
 async operation2(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/notifications","fields":"Query: PageQuery, unreadOnly","response":"Current user notifications","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/reminders","description":"Reminder | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiResponse({"status":200,"description":"Reminder + schedule/delivery job references"})
 @ApiBody({"schema":{"type":"object","description":"Reminder","properties":{"entityType":{"type":"string"},"entityId":{"type":"string"},"recipientIds":{"type":"array","items":{"type":"string"}},"channels":{"type":"array","items":{"type":"object"}},"message":{"type":"string"},"scheduleType":{"type":"string"},"scheduledAt":{"type":"string"},"repeatTime":{"type":"string"},"repeatUntil":{"type":"string"}},"required":["entityType","entityId","recipientIds","channels","message","scheduleType"],"additionalProperties":false}})
 @Post("reminders")
 @HttpCode(200)
 async operation3(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"POST","path":"/api/v1/reminders","fields":"Reminder","response":"Reminder + schedule/delivery job references","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/reminders","description":"Query: PageQuery, entityType, entityId, status, scheduledFrom, scheduledTo | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiResponse({"status":200,"description":"Reminders"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("reminders")
 async operation4(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/reminders","fields":"Query: PageQuery, entityType, entityId, status, scheduledFrom, scheduledTo","response":"Reminders","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/comments","description":"Query: PageQuery + module filters | Module permission"})
 @ApiResponse({"status":200,"description":"Paginated Comment list"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("comments")
 async operation5(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/comments","fields":"Query: PageQuery + module filters","response":"Paginated Comment list","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/comments","description":"Body: Comment | Module permission"})
 @ApiResponse({"status":200,"description":"Comment (201)"})
 @ApiBody({"schema":{"type":"object","description":"Body: Comment","properties":{"entityType":{"type":"string"},"entityId":{"type":"string"},"text":{"type":"string"},"parentCommentId":{"type":"string"},"mentionedUserIds":{"type":"array","items":{"type":"string"}},"attachmentIds":{"type":"array","items":{"type":"string"}},"voiceFileId":{"type":"string"},"internal":{"type":"boolean"}},"required":["entityType","entityId"],"additionalProperties":false}})
 @Post("comments")
 @HttpCode(200)
 async operation6(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"POST","path":"/api/v1/comments","fields":"Body: Comment","response":"Comment (201)","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/notes","description":"entityType*, entityId*, text*, attachmentIds[], internal | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiResponse({"status":200,"description":"Note"})
 @ApiBody({"schema":{"type":"object","description":"entityType*, entityId*, text*, attachmentIds[], internal","properties":{"entityType":{"type":"string"},"entityId":{"type":"string"},"text":{"type":"string"},"attachmentIds":{"type":"array","items":{"type":"string"}},"internal":{"type":"boolean"}},"required":["entityType","entityId","text"],"additionalProperties":false}})
 @Post("notes")
 @HttpCode(200)
 async operation7(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"POST","path":"/api/v1/notes","fields":"entityType*, entityId*, text*, attachmentIds[], internal","response":"Note","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/notes","description":"Query: entityType*, entityId*, page, pageSize | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiResponse({"status":200,"description":"Permitted notes"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("notes")
 async operation8(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/notes","fields":"Query: entityType*, entityId*, page, pageSize","response":"Permitted notes","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/files","description":"Multipart: file*, purpose*, entityType, entityId | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiResponse({"status":200,"description":"FileMetadata (201)"})
 @ApiConsumes('multipart/form-data')
 @UseInterceptors(FileInterceptor('file',{limits:{fileSize:10*1024*1024}}))
 @ApiBody({"schema":{"type":"object","description":"Multipart: file*, purpose*, entityType, entityId","properties":{"file":{"type":"string","format":"binary"},"purpose":{"type":"string"},"entityType":{"type":"string"},"entityId":{"type":"string"}},"required":["file","purpose"],"additionalProperties":false}})
 @Post("files")
 @HttpCode(200)
 async operation9(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"POST","path":"/api/v1/files","fields":"Multipart: file*, purpose*, entityType, entityId","response":"FileMetadata (201)","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/notification-deliveries/{id}","description":"Path: id | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Permitted delivery status"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("notification-deliveries/:id")
 async operation10(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/notification-deliveries/{id}","fields":"Path: id","response":"Permitted delivery status","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/comments/{id}/reactions","description":"reactionCode* | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Reaction state"})
 @ApiBody({"schema":{"type":"object","description":"reactionCode*","properties":{"reactionCode":{"type":"string"}},"required":["reactionCode"],"additionalProperties":false}})
 @Post("comments/:id/reactions")
 @HttpCode(200)
 async operation11(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"POST","path":"/api/v1/comments/{id}/reactions","fields":"reactionCode*","response":"Reaction state","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/notifications/{id}/read","description":"— | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Read acknowledgement"})
 @ApiBody({"schema":{"type":"object","description":"—","properties":{},"required":[],"additionalProperties":false}})
 @Post("notifications/:id/read")
 @HttpCode(200)
 async operation12(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"POST","path":"/api/v1/notifications/{id}/read","fields":"—","response":"Read acknowledgement","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/reminders/{id}/cancel","description":"reason, version* | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Cancelled future schedule"})
 @ApiBody({"schema":{"type":"object","description":"reason, version*","properties":{"reason":{"type":"string"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Post("reminders/:id/cancel")
 @HttpCode(200)
 async operation13(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"POST","path":"/api/v1/reminders/{id}/cancel","fields":"reason, version*","response":"Cancelled future schedule","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/files/{id}/download","description":"Path: id | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Authorised stream or short-lived download URL"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("files/:id/download")
 async operation14(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/files/{id}/download","fields":"Path: id","response":"Authorised stream or short-lived download URL","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/comments/{id}/pin","description":"pinned*, version* | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Pinned comment state"})
 @ApiBody({"schema":{"type":"object","description":"pinned*, version*","properties":{"pinned":{"type":"boolean"},"version":{"type":"integer"}},"required":["pinned","version"],"additionalProperties":false}})
 @Patch("comments/:id/pin")
 async operation15(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"PATCH","path":"/api/v1/comments/{id}/pin","fields":"pinned*, version*","response":"Pinned comment state","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/reminders/{id}","description":"Path: id | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Reminder with schedule and delivery history"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("reminders/:id")
 async operation16(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/reminders/{id}","fields":"Path: id","response":"Reminder with schedule and delivery history","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/reminders/{id}","description":"message, channels[], recipientIds[], scheduledAt, repeatTime, repeatUntil, version* | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Updated pending schedule"})
 @ApiBody({"schema":{"type":"object","description":"message, channels[], recipientIds[], scheduledAt, repeatTime, repeatUntil, version*","properties":{"message":{"type":"string"},"channels":{"type":"array","items":{"type":"object"}},"recipientIds":{"type":"array","items":{"type":"string"}},"scheduledAt":{"type":"string"},"repeatTime":{"type":"string"},"repeatUntil":{"type":"string"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("reminders/:id")
 async operation17(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"PATCH","path":"/api/v1/reminders/{id}","fields":"message, channels[], recipientIds[], scheduledAt, repeatTime, repeatUntil, version*","response":"Updated pending schedule","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/comments/{id}","description":"Path: id | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Comment"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("comments/:id")
 async operation18(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/comments/{id}","fields":"Path: id","response":"Comment","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/comments/{id}","description":"Path: id; Body: editable Comment fields + version* | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Comment"})
 @ApiBody({"schema":{"type":"object","description":"Path: id; Body: editable Comment fields + version*","properties":{"entityType":{"type":"string"},"entityId":{"type":"string"},"text":{"type":"string"},"parentCommentId":{"type":"string"},"mentionedUserIds":{"type":"array","items":{"type":"string"}},"attachmentIds":{"type":"array","items":{"type":"string"}},"voiceFileId":{"type":"string"},"internal":{"type":"boolean"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("comments/:id")
 async operation19(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"PATCH","path":"/api/v1/comments/{id}","fields":"Path: id; Body: editable Comment fields + version*","response":"Comment","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/comments/{id}","description":"Path: id; Query: version*; no body | Module permission"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Trash entry"})
 @Delete("comments/:id")
 async operation20(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"DELETE","path":"/api/v1/comments/{id}","fields":"Path: id; Query: version*; no body","response":"Trash entry","access":"Module permission"},req,res);}
 @ApiOperation({"summary":"/api/v1/notes/{id}","description":"text, attachmentIds[], version* | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Note"})
 @ApiBody({"schema":{"type":"object","description":"text, attachmentIds[], version*","properties":{"text":{"type":"string"},"attachmentIds":{"type":"array","items":{"type":"string"}},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("notes/:id")
 async operation21(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"PATCH","path":"/api/v1/notes/{id}","fields":"text, attachmentIds[], version*","response":"Note","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/notes/{id}","description":"Query: version* | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Note trash entry"})
 @Delete("notes/:id")
 async operation22(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"DELETE","path":"/api/v1/notes/{id}","fields":"Query: version*","response":"Note trash entry","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/files/{id}","description":"Path: id | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Inline image or video preview"})
 @Get("files/:id/preview")
 async operationPreview(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/files/{id}/preview","fields":"Path: id","response":"Inline image or video preview","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/files/{id}","description":"Path: id | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"FileMetadata"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("files/:id")
 async operation23(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"GET","path":"/api/v1/files/{id}","fields":"Path: id","response":"FileMetadata","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/files/{id}","description":"Path: id | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"File marked deleted, subject to references"})
 @Delete("files/:id")
 async operation24(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"DELETE","path":"/api/v1/files/{id}","fields":"Path: id","response":"File marked deleted, subject to references","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @ApiOperation({"summary":"/api/v1/comments/{id}/reactions/{reactionCode}","description":"Path: id, reactionCode | Parent-record access; private notes limited; webhooks verify provider signature"})
 @ApiParam({"name":"id","required":true})
 @ApiParam({"name":"reactionCode","required":true})
 @ApiResponse({"status":200,"description":"Own reaction removed"})
 @Delete("comments/:id/reactions/:reactionCode")
 async operation25(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Comments, notes, files and reminders","method":"DELETE","path":"/api/v1/comments/{id}/reactions/{reactionCode}","fields":"Path: id, reactionCode","response":"Own reaction removed","access":"Parent-record access; private notes limited; webhooks verify provider signature"},req,res);}
 @Get("devices")
 async listDevices(@Req() req:any){
  await this.auth.authenticate(req,false);
  return {data:await listRegisteredDevices(this.db,req.actor,req.query||{})};
 }
 @Get("notifications/push-token/status")
 async pushTokenStatus(@Req() req:any){
  await this.auth.authenticate(req,false);
  return {data:await getPushTokenStatus(this.db,req.actor,req.query||{})};
 }
 @Post("notifications/push-token")
 @HttpCode(200)
 async registerPush(@Req() req:any){
  await this.auth.authenticate(req,false);
  return {data:await registerPushToken(this.db,req.actor,req.body||{},req.headers)};
 }
 @Delete("notifications/push-token")
 async unregisterPush(@Req() req:any){
  await this.auth.authenticate(req,false);
  return {data:await unregisterPushToken(this.db,req.actor,req.body?.token||req.query?.token)};
 }
}
@Module({controllers:[CommentsNotesFilesAndRemindersController]})
export class CommentsNotesFilesAndRemindersModule {}
