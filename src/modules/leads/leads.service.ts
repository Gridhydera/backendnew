import {BadRequestException,ConflictException} from '@nestjs/common';
import {Graph,required,today,plusDays} from '../../common/graph';
import {Data,RecordRow} from '../../common/types';
import {calculate} from './calculations';
import {notifyEvent,resolveManagerRecipients} from '../workflows/notification-events';
export function stageOf(g:Graph,id:string){return g.get('master:lead-stages',id);}
export function cadence(g:Graph,stage:Data){return Number(g.list('follow-up-rules').find(x=>x.stageId===stage.id)?.intervalDays??stage.followUpDays??7);}
export function syncFollowUp(g:Graph,l:RecordRow,stageChanged=false){
 const st=stageOf(g,l.stageId);
 const tasks=g.list('tasks').filter(t=>t.followUpOf===l.id&&t.status!=='done'&&!t.deletedAt);
 if(st.closesLead){g.update(l,{followUpDate:null},false);for(const t of tasks)g.update(t,{status:'done',completedAt:new Date().toISOString(),completedBy:g.actor.id},false);return;}
 if(stageChanged)g.update(l,{followUpDate:plusDays(today(g.timezone),cadence(g,st))},false);
 if(!l.followUpDate)return;
 const owner=l.ownerId||g.list('employees').find(x=>x.roleCode==='Manager')?.id||g.actor.employeeId||g.actor.id;
 if(tasks.length){
  g.update(tasks[0],{dueDate:l.followUpDate,assigneeIds:[owner],ownerId:owner},false);
  for(const dup of tasks.slice(1))g.update(dup,{status:'done',completedAt:new Date().toISOString(),completedBy:g.actor.id},false);
 }else{
  g.create('tasks',{title:(l.ownerId?'Follow up · ':'Assign an owner · ')+l.companyName,leadId:l.id,followUpOf:l.id,assigneeIds:[owner],ownerId:owner,dueDate:l.followUpDate,priorityBand:l.priorityBand||'Medium',status:'todo',automatic:true,code:'TSK-'+String(g.list('tasks',undefined,true).length+1).padStart(5,'0')});
 }
}
const VALID_GST_STATES=new Set(['01','02','03','04','05','06','07','08','09','10','11','12','13','14','15','16','17','18','19','20','21','22','23','24','25','26','27','28','29','30','31','32','33','34','35','36','37','38','97','99']);
const GST_CHARS='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function validGstinChecksum(code:string){
 let sum=0;
 for(let i=0;i<14;i++){
  const idx=GST_CHARS.indexOf(code[i]);if(idx<0)return false;
  const prod=idx*(i%2===0?1:2);
  sum+=Math.floor(prod/36)+(prod%36);
 }
 return code[14]===GST_CHARS[(36-(sum%36))%36];
}
export function isValidGstin(raw:string){
 const code=String(raw||'').trim().toUpperCase();
 return /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(code)&&VALID_GST_STATES.has(code.slice(0,2))&&validGstinChecksum(code);
}
export function validateLead(g:Graph,b:Data,currentId?:string){
 if(typeof b.companyName==='string')b.companyName=b.companyName.trim();
 required(b,'companyName','leadTypeId','sourceId');g.get('master:lead-types',b.leadTypeId);g.get('master:lead-sources',b.sourceId);
 if(g.list('leads').some(l=>l.id!==currentId&&l.companyName.trim().toLowerCase()===b.companyName.trim().toLowerCase()))throw new ConflictException('Company already exists');
 if(!currentId&&!b.phone&&!b.email)throw new BadRequestException('Phone or email required');
 if(b.gstin&&!isValidGstin(b.gstin))throw new BadRequestException('Invalid GSTIN');
}
/** One read projection for preview/list/detail/export; no persistence or fabricated fallback score. */
export function projectLeadCalculation(g:Graph,lead:Data):Data{
 try{const calculation=calculate(g,lead);return {...lead,calculation,score:calculation.score,priorityBand:calculation.priorityBand,calculationStatus:'complete',calculationError:null};}
 catch(error:any){return {...lead,calculation:null,score:null,priorityBand:null,calculationStatus:'incomplete',calculationError:error.message};}
}
export function saveLead(g:Graph,b:Data,id?:string){
 const prior=id?g.get('leads',id):null;const data={...prior,...b};validateLead(g,data,prior?.id);
 const st=prior?.stageId||g.list('master:lead-stages').find(x=>x.code==='New')?.id;
 if(!st)throw new BadRequestException('New stage must be configured');
 let l:RecordRow;
 const resolvedOwner=b.ownerId===null||b.ownerId===''?null:(b.ownerId||g.actor.employeeId||g.actor.id);
 const todayIso=today(g.timezone);
 if(prior){
  const prevName=String(prior.companyName||'').trim();
  const nextName=b.companyName!==undefined?String(b.companyName).trim():prevName;
  const stageHistory={...(prior.stageHistory||{}),...(b.stageId&&b.stageId!==prior.stageId?{[b.stageId]:todayIso}:{})};
  l=g.update(prior,{...b,stageHistory});
  if(prevName&&nextName&&prevName!==nextName){
   for(const t of g.list('tasks').filter(x=>(x.leadId===prior.id||x.followUpOf===prior.id)&&!x.deletedAt)){
    const title=String(t.title||'');
    if(title.includes(prevName)){
     g.update(t,{title:title.split(prevName).join(nextName)},false);
    }
   }
  }
 }else{
  l=g.create('leads',{...b,stageId:st,stageHistory:{[st]:todayIso},ownerId:resolvedOwner,code:'L-'+String(g.list('leads',undefined,true).length+1).padStart(5,'0'),followUpDate:plusDays(todayIso,cadence(g,stageOf(g,st)))});
 }
 // Incomplete inputs can be saved; an explicit estimate request reports missing price/consumption.
 try{const calculation=calculate(g,l);g.update(l,{calculation,score:calculation.score,priorityBand:calculation.priorityBand,calculationStatus:'complete',calculationError:null},false);}catch(e:any){g.update(l,{calculation:null,score:null,priorityBand:null,calculationStatus:'incomplete',calculationError:e.message},false);}
 syncFollowUp(g,l);
 if(l.ownerId&&(!prior||prior.ownerId!==l.ownerId)){
  notifyEvent(g,{eventKey:'l_assign',title:`Lead assigned · ${l.companyName}`,message:`${g.actor.fullName} assigned you "${l.companyName}"${l.code?` (${l.code})`:''}.`,recipientIds:[l.ownerId],entityType:'leads',entityId:l.id,type:'lead-assigned',notificationType:'lead-assigned',dedupeKey:`l_assign:${l.id}:${l.ownerId}:${l.version||1}`});
 }
 if(prior&&b.stageId&&b.stageId!==prior.stageId){
  const managers=resolveManagerRecipients(g,l.ownerId,false);
  if(managers.length){
   const nextStage=stageOf(g,l.stageId);
   notifyEvent(g,{eventKey:'l_stage',title:`Lead stage changed · ${l.companyName}`,message:`${g.actor.fullName} moved "${l.companyName}" to ${nextStage?.name||nextStage?.code||'new stage'}.`,recipientIds:managers,entityType:'leads',entityId:l.id,type:'lead-stage',notificationType:'lead-stage',dedupeKey:`l_stage:${l.id}:${l.stageId}:${todayIso}`});
  }
 }
 return l;
}
export function syncProposalWithLead(g:Graph,proposal:RecordRow,generatedFile?:{fileId:string;format:string;fileName:string}){
 const nowIso=new Date().toISOString();
 if(generatedFile){
  const existing=Array.isArray(proposal.generatedFiles)?proposal.generatedFiles:[];
  const nextFiles=[...existing,{...generatedFile,createdAt:nowIso}];
  g.update(proposal,{generatedFiles:nextFiles,lastGeneratedAt:nowIso},false);
 }
 if(!proposal.leadId)return;
 const lead=g.list('leads').find(x=>x.id===proposal.leadId&&!x.deletedAt);
 if(!lead)return;
 const stages=g.list('master:lead-stages');
 const currentStage=stages.find(x=>x.id===lead.stageId);
 const currentCode=String(currentStage?.code||currentStage?.name||'').trim().toLowerCase();
 const proposalStage=stages.find(x=>/proposal\s*sent/i.test(String(x.name||x.code||'')));
 const keepStages=new Set(['proposal sent','negotiation','won','lost']);
 if(proposalStage&&!keepStages.has(currentCode)&&!currentStage?.closesLead){
  const stageHistory={...(lead.stageHistory||{}),[proposalStage.id]:today(g.timezone)};
  g.update(lead,{stageId:proposalStage.id,stageHistory},false);
  syncFollowUp(g,lead,true);
  const projected=projectLeadCalculation(g,lead);
  g.update(lead,{calculation:projected.calculation,score:projected.score,priorityBand:projected.priorityBand,calculationStatus:projected.calculationStatus,calculationError:projected.calculationError},false);
 }
 g.event(generatedFile?'proposal-document':'proposal-saved',lead,{
  proposalId:proposal.id,
  referenceNumber:proposal.referenceNumber||proposal.code||'',
  model:proposal.model||'teaas',
  ...(generatedFile?{format:generatedFile.format,fileId:generatedFile.fileId,fileName:generatedFile.fileName}:{}),
 });
}
