import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,Query,Body,UseInterceptors,HttpCode,BadRequestException} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';
import {DispatcherService} from '../../common/dispatcher.service';
import {AuthService} from '../auth/auth.service';
import {getZohoConfigDiagnostics,readZohoConfig} from '../auth/zoho-oidc.service';
@ApiTags("Authentication and current user")
@Controller('api/v1')
export class AuthenticationAndCurrentUserController {
 constructor(@Inject(DispatcherService) private dispatcher:DispatcherService,@Inject(AuthService) private auth:AuthService){}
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
 @Get("auth/config")
 async authConfig(){return {data:await this.auth.publicAuthConfig()};}
 @Get(["auth/zoho", "auth/zoho/start"])
 async zohoStart(@Query('platform') platform:string,@Query('returnTo') returnTo:string,@Res() res:any){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  try{
   const {url,cookieValue}=await this.auth.startZohoAuth(platform,returnTo);
   res.cookie('grid_oauth',cookieValue,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/api/v1/auth/zoho',maxAge:10*60_000});
   return res.redirect(302,url);
  }catch(error:any){
   console.error('[zoho:start] Failed to initiate Zoho OAuth:',JSON.stringify({message:error?.message||'Unknown error',diagnostics:getZohoConfigDiagnostics()}));
   res.clearCookie('grid_oauth',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/api/v1/auth/zoho'});
   return res.redirect(302,`${readZohoConfig().webUrl}/login?error=failed`);
  }
 }
 @Get("auth/zoho/callback")
 async zohoCallback(@Query() query:any,@Req() req:any,@Res() res:any){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  let result;
  try{
   result=await this.auth.completeZohoCallback(query,req.cookies?.grid_oauth,{ip:req.ip,userAgent:req.headers?.['user-agent']});
  }catch(error:any){
   console.error('[zoho:callback] Unexpected Zoho OAuth callback error:',JSON.stringify({message:error?.message||'Unknown error'}));
   res.clearCookie('grid_oauth',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/api/v1/auth/zoho'});
   return res.redirect(302,`${readZohoConfig().webUrl}/login?error=failed`);
  }
  res.clearCookie('grid_oauth',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/api/v1/auth/zoho'});
  if(!result.ok){
   const params=new URLSearchParams({error:result.reason,domain:result.domain});
   const target=result.platform==='APP'?`${result.cfg.appRedirectUri}?${params}`:`${result.cfg.webUrl}/login?${params}`;
   return res.redirect(302,target);
  }
  if(result.platform==='APP'){
   return res.redirect(302,`${result.cfg.appRedirectUri}?${new URLSearchParams({ticket:result.ticket!})}`);
  }
  res.cookie('grid_session',result.token,{...this.auth.webSessionCookieOptions(),maxAge:result.ttlMs});
  return res.redirect(302,`${result.cfg.webUrl}${result.returnTo}`);
 }
 @Post("auth/app/exchange")
 @HttpCode(200)
 async exchangeAppTicket(@Body() body:any,@Req() req:any){return {data:await this.auth.exchangeAppTicket(body?.ticket,body,req.headers)};}
}
@Module({controllers:[AuthenticationAndCurrentUserController]})
export class AuthenticationAndCurrentUserModule {}
