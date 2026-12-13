import nodemailer from 'nodemailer';
export async function sendProvider(channel:string,recipient:string,title:string,message:string,config:any){
 if(!config)throw new Error('CHANNEL_NOT_CONFIGURED: '+channel);
 if(!recipient)throw new Error('Recipient contact is missing');
 if(channel==='Email'){
  const transport=nodemailer.createTransport({host:config.host,port:Number(config.port||587),secure:!!config.secure,auth:config.user?{user:config.user,pass:config.password}:undefined,connectionTimeout:10000,socketTimeout:10000});
  const result=await transport.sendMail({from:config.from,to:recipient,subject:title,text:message});
  if(!result.accepted.length)throw new Error('Email provider did not accept recipient');
  return result.messageId;
 }
 if(channel!=='WhatsApp')throw new Error('Unknown delivery channel');
 const c=config;
 if(!c.apiVersion||!c.phoneNumberId||!c.token||!c.templateName)throw new Error('Configure WhatsApp version, phoneNumberId, token and approved templateName');
 const response=await fetch('https://graph.facebook.com/'+encodeURIComponent(c.apiVersion)+'/'+encodeURIComponent(c.phoneNumberId)+'/messages',{method:'POST',headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:recipient.replace(/\D/g,''),type:'template',template:{name:c.templateName,language:{code:c.language||'en'},components:[{type:'body',parameters:[{type:'text',text:message}]}]}}),signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw new Error('WhatsApp provider rejected delivery ('+response.status+')');
 const payload=await response.json() as any;return payload.messages?.[0]?.id||'';
}
