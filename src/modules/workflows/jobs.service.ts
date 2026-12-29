import {Injectable,Inject,OnModuleInit,OnModuleDestroy} from '@nestjs/common';
import {sendProvider} from './provider';
import {PrismaService} from '../../database/prisma.service';
import {StoreService} from '../../database/store.service';
import {Actor,Data} from '../../common/types';
import {decrypt} from './secrets';
import {zonedTime} from '../../common/clock';
import {today,plusDays} from '../../common/graph';
import {publish} from './workflow.service';
import {stageOf} from '../leads/leads.service';
import {ExpoPushItem,pushChannelForEvent,sendExpoPushMessages} from '../notifications/expo-push.service';
import {formatWhatsappLog,sanitizeErrorMessage,whatsappLogger} from '../whatsapp/whatsapp-logger';
import {emitWhatsappBusinessEvent,executeWhatsappAutomationJob} from '../whatsapp/whatsapp-event-bus';
@Injectable()
export class JobsService implements OnModuleInit,OnModuleDestroy{
 private timer?:NodeJS.Timeout;private busy=false;private lastProposalCheckAt=0;
 constructor(@Inject(PrismaService) private db:PrismaService,@Inject(StoreService) private store:StoreService){}
 onModuleInit(){if(process.env.RUN_WORKER!=='false'){this.timer=setInterval(()=>void this.tick(),10000);this.timer.unref();}}
 onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
 async tick(){
  if(this.busy)return;this.busy=true;
  try{
   for(const org of await this.db.organization.findMany()){
    if(this.db.resource?.findMany){
     const nowIso=new Date().toISOString();
     const jobRows=await this.db.resource.findMany({where:{organizationId:org.id,kind:'jobs',deletedAt:null},select:{data:true}});
     const hasRunnable=jobRows.some((row:any)=>{
      const j=row.data||{};
      return (j.status==='queued'&&(!j.payload?.scheduledAt||j.payload.scheduledAt<=nowIso))||(j.status==='running'&&j.leaseUntil<nowIso);
     });
     if(Date.now()-this.lastProposalCheckAt>15*60*1000){
      this.lastProposalCheckAt=Date.now();
      const todayKey=nowIso.slice(0,10);
      const proposals=await this.db.resource.findMany({where:{organizationId:org.id,kind:'proposals',deletedAt:null},select:{id:true,data:true}});
      for(const p of proposals){
       const d=(p.data||{}) as any;
       if(d.validUntil&&String(d.validUntil).slice(0,10)<todayKey&&d.status!=='expired'&&d.status!=='approved'){
        emitWhatsappBusinessEvent(org.id,'proposal.expired',{entityId:`${p.id}:${todayKey}`,entityType:'proposals',variables:{company_name:d.companyName||'',client_name:d.attention||d.companyName||'',proposal_number:d.code||p.id,expiry_date:String(d.validUntil).slice(0,10)}});
       }
       if(d.followUpDate&&String(d.followUpDate).slice(0,10)<=todayKey&&!['approved','rejected','expired'].includes(String(d.status||''))){
        emitWhatsappBusinessEvent(org.id,'proposal.follow_up_due',{entityId:`${p.id}:${todayKey}`,entityType:'proposals',variables:{company_name:d.companyName||'',client_name:d.attention||d.companyName||'',proposal_number:d.code||p.id}});
       }
      }
     }
     if(!hasRunnable)continue;
    }
    const actor:Actor={id:'system',organizationId:org.id,employeeId:null,roleCode:'Admin',fullName:'System'};
    const job=await this.store.run(actor,true,g=>{
     const now=new Date().toISOString();
     const selected=g.list('jobs').find(j=>(j.status==='queued'&&(!j.payload?.scheduledAt||j.payload.scheduledAt<=now))||(j.status==='running'&&j.leaseUntil<now));
     if(!selected)return null;
     const notificationPolicy=g.setting('notifications');
     if(notificationPolicy.quietHoursEnabled&&['reminder','announcement','remind-unread'].includes(selected.type)){
      const localTime=new Intl.DateTimeFormat('en-GB',{timeZone:g.timezone,hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());
      const from=notificationPolicy.quietFrom||'21:00',to=notificationPolicy.quietUntil||'08:00';
      const quiet=from>to?(localTime>=from||localTime<to):(localTime>=from&&localTime<to);
      if(quiet){
       const urgentBypass=notificationPolicy.urgentBypass!==false;
       let isUrgentJob=false;
       if(urgentBypass&&selected.type==='reminder'&&selected.payload?.reminderId){
        const rem=g.list('reminders').find(x=>x.id===selected.payload.reminderId);
        isUrgentJob=Boolean(rem?.urgent||['t_over','v_app','a_sig'].includes(String(rem?.eventKey||'')));
       }
       if(!isUrgentJob){
        const date=from>to&&localTime>=from?plusDays(today(g.timezone),1):today(g.timezone);
        g.update(selected,{payload:{...selected.payload,scheduledAt:zonedTime(date,to,g.timezone)}},false);return null;
       }
      }
     }
     if(selected.payload?.scheduledAt&&selected.payload.scheduledAt>now)return null;
     return g.update(selected,{status:'running',attempts:Number(selected.attempts||0)+1,leaseUntil:new Date(Date.now()+120000).toISOString()},false);
    });
    if(!job)continue;
    try{
     if(job.type==='channel-test'){
      const config=await this.store.run(actor,false,g=>{const c=g.setting('channel-credentials:'+job.payload.channel);return c.encryptedCredentials?decrypt(c.encryptedCredentials):null;});
      const enrichedConfig=job.payload.channel==='WhatsApp'?{...(config||{}),organizationId:actor.organizationId,sourceModule:'settings_test',relatedEntityId:job.id}:config;
      const providerMessageId=await sendProvider(job.payload.channel,job.payload.recipient,'Grid channel test',job.payload.message||'Grid delivery test',enrichedConfig);
      await this.store.run(actor,true,g=>g.update(g.get('jobs',job.id),{status:'completed',providerMessageId,completedAt:new Date().toISOString()},false));continue;
     }
     if(job.type==='account-email'){
      const config=await this.store.run(actor,false,g=>{const c=g.setting('channel-credentials:Email');return c.encryptedCredentials?decrypt(c.encryptedCredentials):null;});
      if(!config)throw new Error('CHANNEL_NOT_CONFIGURED: Email');
      const providerMessageId=await sendProvider('Email',job.payload.recipient,job.payload.title,decrypt(job.payload.encryptedMessage),config);
      await this.store.run(actor,true,g=>g.update(g.get('jobs',job.id),{status:'completed',completedAt:new Date().toISOString(),payload:{recipient:job.payload.recipient},providerMessageId},false));continue;
     }
     if(job.type==='scheduled-announcement'){
      await this.store.run(actor,true,g=>{const a=g.get('announcements',job.payload.announcementId);if(a.status==='scheduled')publish(g,a.id,{version:a.version});g.update(g.get('jobs',job.id),{status:'completed'},false);});continue;
     }
     if(job.type==='whatsapp-automation'){
      await executeWhatsappAutomationJob(actor.organizationId,job.payload||{});
      await this.store.run(actor,true,g=>g.update(g.get('jobs',job.id),{status:'completed',completedAt:new Date().toISOString()},false));continue;
     }
     if(!['reminder','announcement','remind-unread'].includes(job.type))throw new Error('Job handler not configured: '+job.type);
     const pushItems:ExpoPushItem[]=[];
     const deliveries=await this.store.run(actor,true,g=>{
      const root=job.type==='reminder'?g.get('reminders',job.payload.reminderId):g.get('announcements',job.payload.announcementId);
      if(root.status==='cancelled'||root.status==='stopped')return [];
      if(job.type==='reminder'){
       const parent=g.rows.find(x=>x.id===root.entityId&&x.kind===root.entityType);
       const isClosedLead=parent&&root.entityType==='leads'&&parent.stageId&&stageOf(g,parent.stageId)?.closesLead;
       if(parent&&(parent.deletedAt||parent.status==='done'||parent.status==='completed'||isClosedLead)){
        g.update(root,{status:'stopped'},false);return [];
       }
      }
      const recipients=job.type==='reminder'?root.recipientIds:g.list('announcement-recipients',root.id).filter(x=>job.type!=='remind-unread'||!x.readAt).map(x=>x.employeeId);
      const pending:Data[]=[];
      const activeChannels=Array.isArray(job.payload?.channels)&&job.payload.channels.length?job.payload.channels:(root.channels||[]);
      const bodyMessage=job.type==='remind-unread'&&job.payload?.message?job.payload.message:(root.message||root.content||'');
      const entityType=root.entityType||(job.type==='reminder'?'tasks':'announcements');
      const entityId=root.entityId||root.id;
      for(const recipientId of recipients)for(const channel of activeChannels){
       const key=job.id+':'+recipientId+':'+channel;
       const previous=g.list('notification-deliveries').find(x=>x.code===key);
       if(previous&&['accepted','delivered','read'].includes(previous.status))continue;
       const employee=g.list('employees').find(x=>x.id===recipientId||x.userId===recipientId);
       const config=g.setting('channel-credentials:'+channel);
       const delivery=previous||g.create('notification-deliveries',{code:key,channel,recipientId,status:'pending',ownerId:recipientId},root.id);
       if(channel==='App'){
        const title=root.title||(job.type==='reminder'?'Reminder':'Announcement');
        const eventKey=root.eventKey||(job.type==='remind-unread'?'n_unread':job.type==='announcement'?'n_new':(entityType==='leads'?'l_fu':'t_remind'));
        const notifType=job.type==='reminder'?'reminder':'announcement';
        const urgent=Boolean(root.urgent||['t_over','v_app','a_sig'].includes(eventKey));
        g.create('notifications',{title,message:bodyMessage,recipientIds:[recipientId],entityId,entityType,eventKey,type:notifType,notificationType:notifType,urgent,ownerId:recipientId});
        g.update(delivery,{status:'delivered'},false);
        pushItems.push({title,body:String(bodyMessage).replace(/\*\*/g,'').trim(),recipientIds:[recipientId],channelId:pushChannelForEvent(eventKey,urgent),priority:'high',data:{entityType,entityId,eventKey,type:notifType,...(urgent?{urgent:true}:{})}});
       }
       else{
        let decrypted:any=null;
        const enc=config.encryptedCredentials||config.secret;
        if(enc){try{decrypted=decrypt(enc);}catch{decrypted=null;}}
        if(!decrypted&&channel==='Email'&&process.env.SMTP_HOST&&process.env.SMTP_USER&&process.env.SMTP_PASS){
         const port=Number(process.env.SMTP_PORT||587);
         decrypted={host:process.env.SMTP_HOST,port,secure:process.env.SMTP_SECURE==='true'||port===465,user:process.env.SMTP_USER,password:process.env.SMTP_PASS,from:process.env.SMTP_FROM||process.env.SMTP_USER};
        }
        pending.push({id:delivery.id,channel,recipient:channel==='Email'?employee?.workEmail:employee?.phone,message:bodyMessage,title:root.title||'Grid reminder',config:decrypted,templateCode:root.templateCode});
       }
      }
      return pending;
     });
     if(pushItems.length){void sendExpoPushMessages(this.db,org.id,pushItems);}
     for(const delivery of deliveries){
      try{
       const enrichedConfig=delivery.channel==='WhatsApp'?{...(delivery.config||{}),organizationId:actor.organizationId,sourceModule:'notifications',relatedEntityId:delivery.notificationId||delivery.id,eventKey:delivery.eventKey||null}:delivery.config;
       const providerId=await sendProvider(delivery.channel,delivery.recipient,delivery.title,delivery.message,enrichedConfig);
       await this.store.run(actor,true,g=>g.update(g.get('notification-deliveries',delivery.id),{status:'accepted',providerMessageId:providerId},false));
       if(delivery.channel==='WhatsApp'){
        whatsappLogger.log(formatWhatsappLog('db.delivery.saved',{deliveryId:delivery.id,providerMessageId:providerId||null,status:'accepted'}));
       }
      }catch(channelErr:any){
       const safeErr=sanitizeErrorMessage(channelErr);
       try{
        await this.store.run(actor,true,g=>g.update(g.get('notification-deliveries',delivery.id),{status:'failed',error:String(channelErr?.message||channelErr).slice(0,200)},false));
        if(delivery.channel==='WhatsApp'){
         whatsappLogger.warn(formatWhatsappLog('db.delivery.saved',{deliveryId:delivery.id,status:'failed',error:safeErr}));
        }
       }catch(dbErr:any){
        if(delivery.channel==='WhatsApp'){
         whatsappLogger.error(formatWhatsappLog('db.delivery.failed',{deliveryId:delivery.id,error:sanitizeErrorMessage(dbErr)}));
        }
       }
      }
     }
     await this.store.run(actor,true,g=>{
      const current=g.get('jobs',job.id);
      const rem=job.type==='reminder'?g.get('reminders',job.payload.reminderId):null;
      if(rem&&rem.scheduleType==='daily'&&!['cancelled','stopped'].includes(rem.status)&&rem.repeatUntil>=plusDays(today(g.timezone),1)){
       const next=zonedTime(plusDays(today(g.timezone),1),rem.repeatTime,g.timezone);
       g.update(rem,{status:'scheduled',lastRunAt:new Date().toISOString()},false);
       // Each recurrence has a separate daily delivery key.
       g.create('jobs',{type:'reminder',payload:{reminderId:rem.id,scheduledAt:next},status:'queued',attempts:0,ownerId:rem.ownerId});
      }
      if(rem&&!['cancelled','stopped','scheduled'].includes(rem.status)){
       const dRows=g.list('notification-deliveries',rem.id);
       const okCount=dRows.filter(d=>['accepted','delivered','read'].includes(d.status)).length;
       const failCount=dRows.filter(d=>d.status==='failed').length;
       const status=okCount&&failCount?'partial':dRows.some(d=>d.status==='accepted')?'accepted':okCount?'delivered':failCount?'blocked':rem.status;
       g.update(rem,{status,lastRunAt:new Date().toISOString()},false);
      }
      g.update(current,{status:'completed',completedAt:new Date().toISOString()},false);
     });
    }catch(e:any){await this.store.run(actor,true,g=>g.update(g.get('jobs',job.id),{status:'blocked',error:String(e.message).slice(0,200)},false));}
   }
  }catch{/* A database failure is exposed by readiness; the next worker tick retries. */}
  finally{this.busy=false;}
 }
}
