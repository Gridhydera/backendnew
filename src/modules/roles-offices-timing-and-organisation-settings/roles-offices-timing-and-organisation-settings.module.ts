import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,Body,UseInterceptors,HttpCode,ForbiddenException} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
import {AuthService} from '../auth/auth.service';
@ApiTags("Roles, offices, timing and organisation settings")
@Controller('api/v1')
export class RolesOfficesTimingAndOrganisationSettingsController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService,@Inject(AuthService) private auth:AuthService){}
 @ApiOperation({summary:'/api/v1/users',description:'Paginated employee account access list | Admin'})
 @ApiResponse({status:200,description:'Employees with linked account, assigned role, status and manager/office references'})
 @ApiQuery({name:'page',required:false,type:'number'})
 @ApiQuery({name:'pageSize',required:false,type:'number'})
 @ApiQuery({name:'search',required:false,type:'string'})
 @ApiQuery({name:'active',required:false,type:'boolean'})
 @Get('users')
 async operationUsers(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({module:'Roles, offices, timing and organisation settings',method:'GET',path:'/api/v1/users',fields:'Query: PageQuery + module filters',response:'Paginated employee account access list',access:'Admin'},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/notifications","description":"— | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Notification events, channels and quiet-hour settings"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("settings/notifications")
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/settings/notifications","fields":"—","response":"Notification events, channels and quiet-hour settings","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/notifications","description":"events[]*, quietHoursEnabled, quietFrom, quietUntil, urgentBypass, digestEnabled, digestTime, version* | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Updated notification settings"})
 @ApiBody({"schema":{"type":"object","description":"events[]*, quietHoursEnabled, quietFrom, quietUntil, urgentBypass, digestEnabled, digestTime, version*","properties":{"events":{"type":"array","items":{"type":"object"}},"quietHoursEnabled":{"type":"boolean"},"quietFrom":{"type":"string"},"quietUntil":{"type":"string"},"urgentBypass":{"type":"boolean"},"digestEnabled":{"type":"boolean"},"digestTime":{"type":"string"},"version":{"type":"integer"}},"required":["events","version"],"additionalProperties":false}})
 @Put("settings/notifications")
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PUT","path":"/api/v1/settings/notifications","fields":"events[]*, quietHoursEnabled, quietFrom, quietUntil, urgentBypass, digestEnabled, digestTime, version*","response":"Updated notification settings","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/organisation","description":"— | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Organisation settings"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("settings/organisation")
 async operation2(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/settings/organisation","fields":"—","response":"Organisation settings","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/organisation","description":"name, legalName, website, address, timezone, currencyId, dateFormat, timeFormat, logoFileId, version* | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Updated organisation"})
 @ApiBody({"schema":{"type":"object","description":"name, legalName, website, address, timezone, currencyId, dateFormat, timeFormat, logoFileId, version*","properties":{"name":{"type":"string"},"legalName":{"type":"string"},"website":{"type":"string"},"address":{"type":"string"},"timezone":{"type":"string"},"currencyId":{"type":"string"},"dateFormat":{"type":"string"},"timeFormat":{"type":"string"},"logoFileId":{"type":"string"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("settings/organisation")
 async operation3(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PATCH","path":"/api/v1/settings/organisation","fields":"name, legalName, website, address, timezone, currencyId, dateFormat, timeFormat, logoFileId, version*","response":"Updated organisation","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/leave-policy","description":"Query: leaveTypeId, effectiveOn | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Leave policies"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("settings/leave-policy")
 async operation4(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/settings/leave-policy","fields":"Query: leaveTypeId, effectiveOn","response":"Leave policies","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/field-policy","description":"— | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Customer geofence, signal-gap, stop thresholds and phone location interval"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("settings/field-policy")
 async operation5(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/settings/field-policy","fields":"—","response":"Customer geofence, signal-gap, stop thresholds and phone location interval","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/field-policy","description":"siteRadiusMetres, unplannedStopMinutes, stopNotificationMinutes, missingSignalMinutes, locationRetentionDays, locationIntervalMinutes, version* | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Updated field policy"})
 @ApiBody({"schema":{"type":"object","description":"siteRadiusMetres, unplannedStopMinutes, stopNotificationMinutes, missingSignalMinutes, locationRetentionDays, locationIntervalMinutes, version*","properties":{"siteRadiusMetres":{"type":"string"},"unplannedStopMinutes":{"type":"string"},"stopNotificationMinutes":{"type":"string"},"missingSignalMinutes":{"type":"string"},"locationRetentionDays":{"type":"string"},"locationIntervalMinutes":{"type":"integer"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Put("settings/field-policy")
 async operation6(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PUT","path":"/api/v1/settings/field-policy","fields":"siteRadiusMetres, unplannedStopMinutes, stopNotificationMinutes, missingSignalMinutes, locationRetentionDays, locationIntervalMinutes, version*","response":"Updated field policy","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/permissions/catalog","description":"— | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Module/action/scope definitions"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("permissions/catalog")
 async operation7(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/permissions/catalog","fields":"—","response":"Module/action/scope definitions","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/numbering","description":"— | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Document numbering rules"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("settings/numbering")
 async operation8(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/settings/numbering","fields":"—","response":"Document numbering rules","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/reporting-timings","description":"Query: employeeId, officeId, effectiveOn | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Employee timing rules"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("reporting-timings")
 async operation9(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/reporting-timings","fields":"Query: employeeId, officeId, effectiveOn","response":"Employee timing rules","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({summary:'/api/v1/reporting-timings/check',description:'Query: employeeId, date, checkIn, checkOut | Read permission for Reporting timings'})
 @ApiResponse({status:200,description:'Effective schedule and shared attendance timing calculation'})
 @ApiQuery({name:'employeeId',required:true,type:'string'})
 @ApiQuery({name:'date',required:true,type:'string'})
 @ApiQuery({name:'checkIn',required:false,type:'string'})
 @ApiQuery({name:'checkOut',required:false,type:'string'})
 @Get('reporting-timings/check')
 async operationTimingCheck(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({module:'Roles, offices, timing and organisation settings',method:'GET',path:'/api/v1/reporting-timings/check',fields:'Query: employeeId, date, checkIn, checkOut',response:'Effective schedule and attendance calculation',access:'Reporting timings read'},req,res);}
 @ApiOperation({summary:'/api/v1/reporting-timings/history',description:'Query: page, pageSize | Reporting timings read permission'})
 @ApiResponse({status:200,description:'Persisted timing change history'})
 @ApiQuery({name:'page',required:false,type:'number'})
 @ApiQuery({name:'pageSize',required:false,type:'number'})
 @Get('reporting-timings/history')
 async operationTimingHistory(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({module:'Roles, offices, timing and organisation settings',method:'GET',path:'/api/v1/reporting-timings/history',fields:'Query: PageQuery',response:'Persisted timing audit history',access:'Reporting timings read'},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/channels","description":"— | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Channel settings and credential-configured flags; no secrets"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("settings/channels")
 async operation10(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/settings/channels","fields":"—","response":"Channel settings and credential-configured flags; no secrets","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/channels","description":"senderName, fromEmail, replyToEmail, footer, whatsappEnabled, whatsappBusinessId, sendingWindow, language, templateMappings, version* | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Non-secret settings"})
 @ApiBody({"schema":{"type":"object","description":"senderName, fromEmail, replyToEmail, footer, whatsappEnabled, whatsappBusinessId, sendingWindow, language, templateMappings, version*","properties":{"senderName":{"type":"string"},"fromEmail":{"type":"string"},"replyToEmail":{"type":"string"},"footer":{"type":"string"},"whatsappEnabled":{"type":"boolean"},"whatsappBusinessId":{"type":"string"},"sendingWindow":{"type":"string"},"language":{"type":"string"},"templateMappings":{"type":"object"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("settings/channels")
 async operation11(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PATCH","path":"/api/v1/settings/channels","fields":"senderName, fromEmail, replyToEmail, footer, whatsappEnabled, whatsappBusinessId, sendingWindow, language, templateMappings, version*","response":"Non-secret settings","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/history","description":"Query: page, pageSize, section, fromDate, toDate | Admin; timing reads and office lookup scoped as required"})
 @ApiResponse({"status":200,"description":"Configuration change history"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("settings/history")
 async operation12(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/settings/history","fields":"Query: page, pageSize, section, fromDate, toDate","response":"Configuration change history","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/offices","description":"Query: PageQuery + module filters | Admin"})
 @ApiResponse({"status":200,"description":"Paginated Office list"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("offices")
 async operation13(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/offices","fields":"Query: PageQuery + module filters","response":"Paginated Office list","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/offices","description":"Body: Office | Admin"})
 @ApiResponse({"status":200,"description":"Office (201)"})
 @ApiBody({"schema":{"type":"object","description":"Body: Office","properties":{"name":{"type":"string"},"address":{"type":"string"},"city":{"type":"string"},"stateId":{"type":"string"},"latitude":{"type":"string"},"longitude":{"type":"string"},"geofenceRadiusMetres":{"type":"string"},"allowOutsideCheckIn":{"type":"boolean"},"timezone":{"type":"string"},"active":{"type":"boolean"}},"required":["name","address"],"additionalProperties":false}})
 @Post("offices")
 @HttpCode(200)
 async operation14(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"POST","path":"/api/v1/offices","fields":"Body: Office","response":"Office (201)","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/roles","description":"Query: PageQuery + module filters | Admin"})
 @ApiResponse({"status":200,"description":"Paginated Role list"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("roles")
 async operation15(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/roles","fields":"Query: PageQuery + module filters","response":"Paginated Role list","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/roles","description":"Body: name*, description, baseRoleId | Admin"})
 @ApiResponse({"status":200,"description":"Role (201)"})
 @ApiBody({"schema":{"type":"object","description":"Body: name*, description, baseRoleId","properties":{"name":{"type":"string"},"description":{"type":"string"},"baseRoleId":{"type":"string"}},"required":["name"],"additionalProperties":false}})
 @Post("roles")
 @HttpCode(200)
 async operation16(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"POST","path":"/api/v1/roles","fields":"Body: name*, description, baseRoleId","response":"Role (201)","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/channels/{channel}/credentials","description":"provider*, credentialValues* | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"channel","required":true})
 @ApiResponse({"status":200,"description":"Credential configured acknowledgement; never echoes secret"})
 @ApiBody({"schema":{"type":"object","description":"provider*, credentialValues*","properties":{"provider":{"type":"string"},"credentialValues":{"type":"object"}},"required":["provider","credentialValues"],"additionalProperties":false}})
 @Put("settings/channels/:channel/credentials")
 async operation17(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PUT","path":"/api/v1/settings/channels/{channel}/credentials","fields":"provider*, credentialValues*","response":"Credential configured acknowledgement; never echoes secret","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/leave-policy/{leaveTypeId}","description":"annualEntitlement*, accrualMethod*, carryForwardLimit, allowHalfDay, noticeDays, maxConsecutiveDays, approvalRoleId, escalationDays, appealEnabled, appealDays, maxAppeals, effectiveFrom*, version | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"leaveTypeId","required":true})
 @ApiResponse({"status":200,"description":"Leave policy version"})
 @ApiBody({"schema":{"type":"object","description":"annualEntitlement*, accrualMethod*, carryForwardLimit, allowHalfDay, noticeDays, maxConsecutiveDays, approvalRoleId, escalationDays, appealEnabled, appealDays, maxAppeals, effectiveFrom*, version","properties":{"annualEntitlement":{"type":"string"},"accrualMethod":{"type":"string"},"carryForwardLimit":{"type":"string"},"allowHalfDay":{"type":"boolean"},"noticeDays":{"type":"string"},"maxConsecutiveDays":{"type":"string"},"approvalRoleId":{"type":"string"},"escalationDays":{"type":"string"},"appealEnabled":{"type":"boolean"},"appealDays":{"type":"string"},"maxAppeals":{"type":"string"},"effectiveFrom":{"type":"string"},"version":{"type":"integer"}},"required":["annualEntitlement","accrualMethod","effectiveFrom"],"additionalProperties":false}})
 @Put("settings/leave-policy/:leaveTypeId")
 async operation18(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PUT","path":"/api/v1/settings/leave-policy/{leaveTypeId}","fields":"annualEntitlement*, accrualMethod*, carryForwardLimit, allowHalfDay, noticeDays, maxConsecutiveDays, approvalRoleId, escalationDays, appealEnabled, appealDays, maxAppeals, effectiveFrom*, version","response":"Leave policy version","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/numbering/{documentType}","description":"prefix*, padding*, nextSequence, version* | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"documentType","required":true})
 @ApiResponse({"status":200,"description":"Updated numbering rule"})
 @ApiBody({"schema":{"type":"object","description":"prefix*, padding*, nextSequence, version*","properties":{"prefix":{"type":"string"},"padding":{"type":"string"},"nextSequence":{"type":"string"},"version":{"type":"integer"}},"required":["prefix","padding","version"],"additionalProperties":false}})
 @Put("settings/numbering/:documentType")
 async operation19(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PUT","path":"/api/v1/settings/numbering/{documentType}","fields":"prefix*, padding*, nextSequence, version*","response":"Updated numbering rule","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/settings/channels/{channel}/test","description":"recipient*, templateCode, testVariables | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"channel","required":true})
 @ApiResponse({"status":200,"description":"Delivery test job"})
 @ApiBody({"schema":{"type":"object","description":"recipient*, templateCode, testVariables","properties":{"recipient":{"type":"string"},"templateCode":{"type":"string"},"testVariables":{"type":"object"}},"required":["recipient"],"additionalProperties":false}})
 @Post("settings/channels/:channel/test")
 @HttpCode(200)
 async operation20(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"POST","path":"/api/v1/settings/channels/{channel}/test","fields":"recipient*, templateCode, testVariables","response":"Delivery test job","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/employees/{id}/revoke-sessions","description":"reason | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Revoked session count"})
 @ApiBody({"schema":{"type":"object","description":"reason","properties":{"reason":{"type":"string"}},"required":[],"additionalProperties":false}})
 @Post("employees/:id/revoke-sessions")
 @HttpCode(200)
 async operation21(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"POST","path":"/api/v1/employees/{id}/revoke-sessions","fields":"reason","response":"Revoked session count","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/reporting-timings/{employeeId}","description":"Timing except employeeId from path | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"employeeId","required":true})
 @ApiResponse({"status":200,"description":"Effective timing version"})
 @ApiBody({"schema":{"type":"object","description":"Timing except employeeId from path","properties":{"startTime":{"type":"string"},"endTime":{"type":"string"},"graceMinutes":{"type":"string"},"workingDays":{"type":"array","items":{"type":"object"}},"effectiveFrom":{"type":"string"},"version":{"type":"integer"}},"required":["startTime","endTime","graceMinutes","workingDays","effectiveFrom"],"additionalProperties":false}})
 @Put("reporting-timings/:employeeId")
 async operation22(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PUT","path":"/api/v1/reporting-timings/{employeeId}","fields":"Timing except employeeId from path","response":"Effective timing version","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({summary:'/api/v1/reporting-timings',description:'Bulk update explicitly selected timing fields for employees; Admin'})
 @ApiResponse({status:200,description:'Transactional timing schedules and notification count'})
 @ApiBody({schema:{type:'object',required:['effectiveFrom','updates'],properties:{effectiveFrom:{type:'string',format:'date'},updates:{type:'array',items:{type:'object',required:['employeeId','version','changes'],properties:{employeeId:{type:'string'},version:{type:'integer',minimum:0},changes:{type:'object',properties:{startTime:{type:'string'},endTime:{type:'string'},graceMinutes:{type:'integer'},workingDays:{type:'array',items:{type:'integer'}}}}}}}},additionalProperties:false}})
 @Put('reporting-timings')
 async operationTimingBulk(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({module:'Roles, offices, timing and organisation settings',method:'PUT',path:'/api/v1/reporting-timings',fields:'Bulk reporting timing update',response:'Transactional schedule updates',access:'Admin'},req,res);}
 @ApiOperation({"summary":"/api/v1/roles/{id}/permissions","description":"Path: id | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Permission matrix"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("roles/:id/permissions")
 async operation23(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/roles/{id}/permissions","fields":"Path: id","response":"Permission matrix","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/roles/{id}/permissions","description":"permissions[]* (Permission), version* | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Updated permission matrix"})
 @ApiBody({"schema":{"type":"object","description":"permissions[]* (Permission), version*","properties":{"permissions":{"type":"array","items":{"type":"object"}},"actions":{"type":"array","items":{"type":"object"}},"scope":{"type":"string"},"version":{"type":"integer"}},"required":["permissions","actions","scope","version"],"additionalProperties":false}})
 @Put("roles/:id/permissions")
 async operation24(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PUT","path":"/api/v1/roles/{id}/permissions","fields":"permissions[]* (Permission), version*","response":"Updated permission matrix","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/employees/{id}/access","description":"roleId*, reportingManagerId, active, version* | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"User access settings"})
 @ApiBody({"schema":{"type":"object","description":"roleId*, reportingManagerId, active, version*","properties":{"roleId":{"type":"string"},"reportingManagerId":{"type":"string"},"active":{"type":"boolean"},"version":{"type":"integer"}},"required":["roleId","version"],"additionalProperties":false}})
 @Patch("employees/:id/access")
 async operation25(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PATCH","path":"/api/v1/employees/{id}/access","fields":"roleId*, reportingManagerId, active, version*","response":"User access settings","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/employees/{id}/invite","description":"— | Admin; timing reads and office lookup scoped as required"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Invitation delivery job"})
 @ApiBody({"schema":{"type":"object","description":"—","properties":{},"required":[],"additionalProperties":false}})
 @Post("employees/:id/invite")
 @HttpCode(200)
 async operation26(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"POST","path":"/api/v1/employees/{id}/invite","fields":"—","response":"Invitation delivery job","access":"Admin; timing reads and office lookup scoped as required"},req,res);}
 @ApiOperation({"summary":"/api/v1/offices/{id}","description":"Path: id | Admin"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Office"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("offices/:id")
 async operation27(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/offices/{id}","fields":"Path: id","response":"Office","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/offices/{id}","description":"Path: id; Body: editable Office fields + version* | Admin"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Office"})
 @ApiBody({"schema":{"type":"object","description":"Path: id; Body: editable Office fields + version*","properties":{"name":{"type":"string"},"address":{"type":"string"},"city":{"type":"string"},"stateId":{"type":"string"},"latitude":{"type":"string"},"longitude":{"type":"string"},"geofenceRadiusMetres":{"type":"string"},"allowOutsideCheckIn":{"type":"boolean"},"timezone":{"type":"string"},"active":{"type":"boolean"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("offices/:id")
 async operation28(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PATCH","path":"/api/v1/offices/{id}","fields":"Path: id; Body: editable Office fields + version*","response":"Office","access":"Admin"},req,res);}
 @ApiOperation({summary:'/api/v1/offices/{id}',description:'Path: id; Query: version* | Admin'})
 @ApiParam({name:'id',required:true})
 @ApiQuery({name:'version',required:true,type:'number'})
 @ApiResponse({status:200,description:'Soft-deleted Office'})
 @Delete('offices/:id')
 async operationOfficeDelete(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({module:'Roles, offices, timing and organisation settings',method:'DELETE',path:'/api/v1/offices/{id}',fields:'Path: id; Query: version*',response:'Soft-deleted Office',access:'Admin'},req,res);}
 @ApiOperation({"summary":"/api/v1/roles/{id}","description":"Path: id | Admin"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Role"})
 @ApiQuery({"name":"page","required":false,"type":"number"})
 @ApiQuery({"name":"pageSize","required":false,"type":"number"})
 @ApiQuery({"name":"search","required":false,"type":"string"})
 @ApiQuery({"name":"sortBy","required":false,"type":"string"})
 @ApiQuery({"name":"sortOrder","required":false,"type":"string"})
 @Get("roles/:id")
 async operation29(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"GET","path":"/api/v1/roles/{id}","fields":"Path: id","response":"Role","access":"Admin"},req,res);}
 @ApiOperation({"summary":"/api/v1/roles/{id}","description":"Path: id; Body: editable name*, description, baseRoleId fields + version* | Admin"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Role"})
 @ApiBody({"schema":{"type":"object","description":"Path: id; Body: editable name*, description, baseRoleId fields + version*","properties":{"name":{"type":"string"},"description":{"type":"string"},"baseRoleId":{"type":"string"},"version":{"type":"integer"}},"required":["version"],"additionalProperties":false}})
 @Patch("roles/:id")
 async operation30(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Roles, offices, timing and organisation settings","method":"PATCH","path":"/api/v1/roles/{id}","fields":"Path: id; Body: editable name*, description, baseRoleId fields + version*","response":"Role","access":"Admin"},req,res);}
 @Get("settings/signin")
 async getSignInSettings(@Req() req:any){
  await this.auth.authenticate(req,false);
  if(req.actor?.roleCode!=='Admin')throw new ForbiddenException('Admin access required');
  const settings=await this.auth.getSignInSettings(req.actor.organizationId);
  const cfg=await this.auth.publicAuthConfig();
  return {data:{signInWith:cfg.authMode==='zoho_only'?'Zoho only':'Zoho + Admin fallback',authMode:cfg.authMode,zohoConfigured:cfg.zohoConfigured,zohoAccountsUrl:cfg.zohoAccountsUrl,allowedDomains:settings.allowedDomains,webIdleMinutes:settings.webIdleMinutes}};
 }
 @Put("settings/signin")
 async updateSignInSettings(@Req() req:any,@Body() body:any){
  await this.auth.authenticate(req,false);
  if(req.actor?.roleCode!=='Admin')throw new ForbiddenException('Admin access required');
  const saved=await this.auth.saveSignInSettings(req.actor.organizationId,req.actor.id,body?.allowedDomains,body?.webIdleMinutes);
  return {data:saved};
 }
}
@Module({controllers:[RolesOfficesTimingAndOrganisationSettingsController]})
export class RolesOfficesTimingAndOrganisationSettingsModule {}
