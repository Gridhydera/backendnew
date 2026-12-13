import {UnauthorizedException,ServiceUnavailableException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
export function verifyWebhook(channel:string,req:any){
 const secret=process.env[channel==='whatsapp'?'WHATSAPP_APP_SECRET':'EMAIL_WEBHOOK_SECRET'];
 if(!secret)throw new ServiceUnavailableException('Webhook verification secret not configured');
 const given=String(req.headers[channel==='whatsapp'?'x-hub-signature-256':'x-grid-signature']||'').replace(/^sha256=/,'');
 const raw=req.rawBody;
 if(!raw)throw new UnauthorizedException('Raw request body required');
 const expected=createHmac('sha256',secret).update(raw).digest();
 let signature:Buffer;try{signature=Buffer.from(given,'hex');}catch{throw new UnauthorizedException();}
 if(signature.length!==expected.length||!timingSafeEqual(signature,expected))throw new UnauthorizedException('Webhook signature invalid');
}
