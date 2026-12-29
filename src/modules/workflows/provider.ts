import nodemailer from 'nodemailer';
import {formatWhatsappLog,maskPhoneLast4,sanitizeErrorMessage,whatsappLogger} from '../whatsapp/whatsapp-logger';
type WhatsappDispatchHandler=(params:{recipient:string;title:string;message:string;config:any})=>Promise<string>;
let whatsappDispatchHandler:WhatsappDispatchHandler|null=null;
export function registerWhatsappDispatchHandler(handler:WhatsappDispatchHandler|null){whatsappDispatchHandler=handler;}
export async function sendProvider(channel:string,recipient:string,title:string,message:string,config:any){
 if(!config&&channel!=='WhatsApp')throw new Error('CHANNEL_NOT_CONFIGURED: '+channel);
 if(!recipient)throw new Error('Recipient contact is missing');
 if(channel==='Email'){
  const transport=nodemailer.createTransport({host:config.host,port:Number(config.port||587),secure:!!config.secure,auth:config.user?{user:config.user,pass:config.password}:undefined,connectionTimeout:10000,socketTimeout:10000});
  const result=await transport.sendMail({from:config.from,to:recipient,subject:title,text:message});
  if(!result.accepted.length)throw new Error('Email provider did not accept recipient');
  return result.messageId;
 }
 if(channel!=='WhatsApp')throw new Error('Unknown delivery channel');
 if(whatsappDispatchHandler&&(config?.organizationId||config?.useCentralizedService)){
  return whatsappDispatchHandler({recipient,title,message,config});
 }
 if(!config)throw new Error('CHANNEL_NOT_CONFIGURED: '+channel);
 const c=config;
 if(!c.apiVersion||!c.phoneNumberId||!c.token||!c.templateName){
  whatsappLogger.warn(formatWhatsappLog('message.outgoing.config_missing',{hasApiVersion:Boolean(c.apiVersion),hasPhoneNumberId:Boolean(c.phoneNumberId),hasToken:Boolean(c.token),hasTemplateName:Boolean(c.templateName)}));
  throw new Error('Configure WhatsApp version, phoneNumberId, token and approved templateName');
 }
 const requestMeta={apiVersion:c.apiVersion,phoneNumberId:c.phoneNumberId,templateName:c.templateName,language:c.language||'en',recipientLast4:maskPhoneLast4(recipient),messageLength:String(message||'').length};
 whatsappLogger.log(formatWhatsappLog('message.outgoing.request',requestMeta));
 let response:Response;
 try{
  response=await fetch('https://graph.facebook.com/'+encodeURIComponent(c.apiVersion)+'/'+encodeURIComponent(c.phoneNumberId)+'/messages',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:recipient.replace(/\D/g,''),type:'template',template:{name:c.templateName,language:{code:c.language||'en'},components:[{type:'body',parameters:[{type:'text',text:message}]}]}}),signal:AbortSignal.timeout(10000)});
 }catch(error){
  whatsappLogger.error(formatWhatsappLog('message.outgoing.error',{...requestMeta,error:sanitizeErrorMessage(error)}));
  throw error;
 }
 if(!response.ok){
  let providerErrorCode:string|number|null=null;
  let providerErrorType:string|null=null;
  try{const errJson=await response.json() as any;providerErrorCode=errJson?.error?.code??null;providerErrorType=errJson?.error?.type??null;}catch{}
  whatsappLogger.error(formatWhatsappLog('message.outgoing.response',{...requestMeta,ok:false,httpStatus:response.status,providerErrorCode,providerErrorType}));
  throw new Error('WhatsApp provider rejected delivery ('+response.status+')');
 }
 const payload=await response.json() as any;
 const providerMessageId=payload.messages?.[0]?.id||'';
 whatsappLogger.log(formatWhatsappLog('message.outgoing.response',{...requestMeta,ok:true,httpStatus:response.status,providerMessageId:providerMessageId||null}));
 return providerMessageId;
}
