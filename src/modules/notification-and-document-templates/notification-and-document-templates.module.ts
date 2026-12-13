import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
@ApiTags("Notification and document templates")
@Controller('api/v1')
export class NotificationAndDocumentTemplatesController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService){}
 @ApiOperation({"summary":"/api/v1/notification-templates","description":"Query: PageQuery + module filters | Admin"})
 @ApiResponse({"status":200,"description":"Paginated Notification template list"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("notification-templates")
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Notification and document templates","method":"GET","path":"/api/v1/notification-templates","fields":"Query: PageQuery + module filters","response":"Paginated Notification template list","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/notification-templates","description":"Body: code*, name*, channel*, subject, content*, variableDefinitions, providerTemplateId, language, active | Admin"})
 @ApiResponse({"status":200,"description":"Notification template (201)"})
 @ApiBody({"schema":{"type":"object","description":"Body: code*, name*, channel*, subject, content*, variableDefinitions, providerTemplateId, language, active","properties":{"code":{"type":"string"},"name":{"type":"string"},"channel":{"type":"string"},"subject":{"type":"string"},"content":{"type":"string"},"variableDefinitions":{"type":"object"},"providerTemplateId":{"type":"string"},"language":{"type":"string"},"active":{"type":"boolean"}},"required":["code","name","channel","content"],"additionalProperties":false}})
 @Post("notification-templates")
 @HttpCode(200)
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Notification and document templates","method":"POST","path":"/api/v1/notification-templates","fields":"Body: code*, name*, channel*, subject, content*, variableDefinitions, providerTemplateId, language, active","response":"Notification template (201)","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/document-templates","description":"Query: PageQuery + module filters | Admin"})
 @ApiResponse({"status":200,"description":"Paginated Document template list"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("document-templates")
 async operation2(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Notification and document templates","method":"GET","path":"/api/v1/document-templates","fields":"Query: PageQuery + module filters","response":"Paginated Document template list","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/document-templates","description":"Body: code*, name*, documentType*, sections[]*, branding, header, footer, active | Admin"})
 @ApiResponse({"status":200,"description":"Document template (201)"})
 @ApiBody({"schema":{"type":"object","description":"Body: code*, name*, documentType*, sections[]*, branding, header, footer, active","properties":{"code":{"type":"string"},"name":{"type":"string"},"documentType":{"type":"string"},"sections":{"type":"array","items":{"type":"object"}},"branding":{"type":"object"},"header":{"type":"object"},"footer":{"type":"object"},"active":{"type":"boolean"}},"required":["code","name","documentType","sections"],"additionalProperties":false}})
 @Post("document-templates")
 @HttpCode(200)
 async operation3(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Notification and document templates","method":"POST","path":"/api/v1/document-templates","fields":"Body: code*, name*, documentType*, sections[]*, branding, header, footer, active","response":"Document template (201)","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/notification-templates/{id}","description":"Path: id | Admin"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Notification template"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("notification-templates/:id")
 async operation4(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Notification and document templates","method":"GET","path":"/api/v1/notification-templates/{id}","fields":"Path: id","response":"Notification template","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/notification-templates/{id}","description":"Path: id; Body: editable code*, name*, channel*, subject, content*, variableDefinitions, providerTemplateId, language, active fields + version* | Admin"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Notification template"})
 @ApiBody({"schema":{"type":"object","description":"Path: id; Body: editable code*, name*, channel*, subject, content*, variableDefinitions, providerTemplateId, language, active fields + version*","properties":{"code":{"type":"string"},"name":{"type":"string"},"channel":{"type":"string"},"subject":{"type":"string"},"content":{"type":"string"},"variableDefinitions":{"type":"object"},"providerTemplateId":{"type":"string"},"language":{"type":"string"},"active":{"type":"boolean"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("notification-templates/:id")
 async operation5(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Notification and document templates","method":"PATCH","path":"/api/v1/notification-templates/{id}","fields":"Path: id; Body: editable code*, name*, channel*, subject, content*, variableDefinitions, providerTemplateId, language, active fields + version*","response":"Notification template","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/document-templates/{id}","description":"Path: id | Admin"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Document template"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("document-templates/:id")
 async operation6(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Notification and document templates","method":"GET","path":"/api/v1/document-templates/{id}","fields":"Path: id","response":"Document template","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/document-templates/{id}","description":"Path: id; Body: editable code*, name*, documentType*, sections[]*, branding, header, footer, active fields + version* | Admin"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Document template"})
 @ApiBody({"schema":{"type":"object","description":"Path: id; Body: editable code*, name*, documentType*, sections[]*, branding, header, footer, active fields + version*","properties":{"code":{"type":"string"},"name":{"type":"string"},"documentType":{"type":"string"},"sections":{"type":"array","items":{"type":"object"}},"branding":{"type":"object"},"header":{"type":"object"},"footer":{"type":"object"},"active":{"type":"boolean"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("document-templates/:id")
 async operation7(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Notification and document templates","method":"PATCH","path":"/api/v1/document-templates/{id}","fields":"Path: id; Body: editable code*, name*, documentType*, sections[]*, branding, header, footer, active fields + version*","response":"Document template","access":"Admin"},req,res);}
}
@Module({controllers:[NotificationAndDocumentTemplatesController]})
export class NotificationAndDocumentTemplatesModule {}
