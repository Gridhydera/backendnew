import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
@ApiTags("Authentication and current user")
@Controller('api/v1')
export class AuthenticationAndCurrentUserController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService){}
 @ApiOperation({"summary":"/api/v1/auth/password/forgot","description":"email* | Public for login/reset; otherwise signed-in user"})
 @ApiResponse({"status":200,"description":"Generic accepted response"})
 @ApiBody({"schema":{"type":"object","description":"email*","properties":{"email":{"type":"string"}},"required":["email"],"additionalProperties":false}})
 @Post("auth/password/forgot")
 @HttpCode(200)
 async operation0(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Authentication and current user","method":"POST","path":"/api/v1/auth/password/forgot","fields":"email*","response":"Generic accepted response","access":"Public for login/reset; otherwise signed-in user"},req,res);}
 @ApiOperation({"summary":"/api/v1/auth/password/change","description":"currentPassword*, newPassword* | Public for login/reset; otherwise signed-in user"})
 @ApiResponse({"status":200,"description":"Password change confirmation"})
 @ApiBody({"schema":{"type":"object","description":"currentPassword*, newPassword*","properties":{"currentPassword":{"type":"string"},"newPassword":{"type":"string"}},"required":["currentPassword","newPassword"],"additionalProperties":false}})
 @Post("auth/password/change")
 @HttpCode(200)
 async operation1(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Authentication and current user","method":"POST","path":"/api/v1/auth/password/change","fields":"currentPassword*, newPassword*","response":"Password change confirmation","access":"Public for login/reset; otherwise signed-in user"},req,res);}
 @ApiOperation({"summary":"/api/v1/auth/password/reset","description":"resetToken*, newPassword* | Public for login/reset; otherwise signed-in user"})
 @ApiResponse({"status":200,"description":"Password reset confirmation"})
 @ApiBody({"schema":{"type":"object","description":"resetToken*, newPassword*","properties":{"resetToken":{"type":"string"},"newPassword":{"type":"string"}},"required":["resetToken","newPassword"],"additionalProperties":false}})
 @Post("auth/password/reset")
 @HttpCode(200)
 async operation2(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Authentication and current user","method":"POST","path":"/api/v1/auth/password/reset","fields":"resetToken*, newPassword*","response":"Password reset confirmation","access":"Public for login/reset; otherwise signed-in user"},req,res);}
 @ApiOperation({"summary":"/api/v1/auth/sessions","description":"— | Public for login/reset; otherwise signed-in user"})
 @ApiResponse({"status":200,"description":"Current user sessions"})
 @Get("auth/sessions")
 async operation3(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Authentication and current user","method":"GET","path":"/api/v1/auth/sessions","fields":"—","response":"Current user sessions","access":"Public for login/reset; otherwise signed-in user"},req,res);}
 @ApiOperation({"summary":"/api/v1/auth/logout","description":"CSRF token header | Public for login/reset; otherwise signed-in user"})
 @ApiResponse({"status":200,"description":"Logged out (204)"})
 @ApiBody({"schema":{"type":"object","description":"CSRF token header","properties":{},"required":[],"additionalProperties":false}})
 @Post("auth/logout")
 @HttpCode(200)
 async operation4(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Authentication and current user","method":"POST","path":"/api/v1/auth/logout","fields":"CSRF token header","response":"Logged out (204)","access":"Public for login/reset; otherwise signed-in user"},req,res);}
 @ApiOperation({"summary":"/api/v1/auth/login","description":"email*, password* | Public for login/reset; otherwise signed-in user"})
 @ApiResponse({"status":200,"description":"User + permissions; secure session cookie"})
 @ApiBody({"schema":{"type":"object","description":"email*, password*","properties":{"email":{"type":"string"},"password":{"type":"string"}},"required":["email","password"],"additionalProperties":false}})
 @Post("auth/login")
 @HttpCode(200)
 async operation5(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Authentication and current user","method":"POST","path":"/api/v1/auth/login","fields":"email*, password*","response":"User + permissions; secure session cookie","access":"Public for login/reset; otherwise signed-in user"},req,res);}
 @ApiOperation({"summary":"/api/v1/auth/me","description":"— | Public for login/reset; otherwise signed-in user"})
 @ApiResponse({"status":200,"description":"Current user, permissions, preferences"})
 @Get("auth/me")
 async operation6(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Authentication and current user","method":"GET","path":"/api/v1/auth/me","fields":"—","response":"Current user, permissions, preferences","access":"Public for login/reset; otherwise signed-in user"},req,res);}
 @ApiOperation({"summary":"/api/v1/auth/sessions/{id}","description":"Path: id | Public for login/reset; otherwise signed-in user"})
 @ApiParam({"name":"id","required":true})
 @ApiResponse({"status":200,"description":"Session revoked (204)"})
 @Delete("auth/sessions/:id")
 async operation7(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle({"module":"Authentication and current user","method":"DELETE","path":"/api/v1/auth/sessions/{id}","fields":"Path: id","response":"Session revoked (204)","access":"Public for login/reset; otherwise signed-in user"},req,res);}
}
@Module({controllers:[AuthenticationAndCurrentUserController]})
export class AuthenticationAndCurrentUserModule {}
