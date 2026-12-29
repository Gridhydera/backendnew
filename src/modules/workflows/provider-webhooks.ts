import {UnauthorizedException,ServiceUnavailableException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {formatWhatsappLog,whatsappLogger} from '../whatsapp/whatsapp-logger';
export function verifyWebhook(channel:string,req:any){
 const isWa=channel==='whatsapp';
 const secret=process.env[isWa?'WHATSAPP_APP_SECRET':'EMAIL_WEBHOOK_SECRET'];
 if(!secret){
  if(isWa)whatsappLogger.warn(formatWhatsappLog('webhook.signature.failed',{endpoint:'/api/v1/webhooks/whatsapp',requestId:req?.requestId||null,reason:'app_secret_not_configured'}));
  throw new ServiceUnavailableException('Webhook verification secret not configured');
 }
 const given=String(req.headers[isWa?'x-hub-signature-256':'x-grid-signature']||'').replace(/^sha256=/,'');
 const raw=req.rawBody;
 if(!raw){
  if(isWa)whatsappLogger.warn(formatWhatsappLog('webhook.signature.failed',{endpoint:'/api/v1/webhooks/whatsapp',requestId:req?.requestId||null,reason:'raw_body_unavailable'}));
  throw new UnauthorizedException('Raw request body required');
 }
 const expected=createHmac('sha256',secret).update(raw).digest();
 let signature:Buffer;
 try{signature=Buffer.from(given,'hex');}catch{
  if(isWa)whatsappLogger.warn(formatWhatsappLog('webhook.signature.failed',{endpoint:'/api/v1/webhooks/whatsapp',requestId:req?.requestId||null,reason:'malformed_header'}));
  throw new UnauthorizedException();
 }
 if(signature.length!==expected.length||!timingSafeEqual(signature,expected)){
  if(isWa)whatsappLogger.warn(formatWhatsappLog('webhook.signature.failed',{endpoint:'/api/v1/webhooks/whatsapp',requestId:req?.requestId||null,reason:'signature_mismatch'}));
  throw new UnauthorizedException('Webhook signature invalid');
 }
 if(isWa)whatsappLogger.log(formatWhatsappLog('webhook.signature.success',{endpoint:'/api/v1/webhooks/whatsapp',requestId:req?.requestId||null,bodyBytes:Buffer.isBuffer(raw)?raw.length:String(raw).length}));
}
