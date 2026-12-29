import {BadRequestException,ConflictException,NotImplementedException,ForbiddenException} from '@nestjs/common';
import {Graph,required,today,plusDays,changedVersion,positive,finite} from '../../common/graph';
import {Data,Operation} from '../../common/types';
import {listResult,filterRows} from '../../common/input';
import {fieldSummary,buildEmployeeRoute} from './field';
import {canSee,assertAccess,checkOperation,redact,isManagerOrAdmin} from './access';
import {masterRequest} from '../masters/masters.service';
import {projectLeadCalculation,saveLead,syncFollowUp,syncProposalWithLead,stageOf,cadence,isValidGstin} from '../leads/leads.service';
import {calculate,calculateProposal,effectivePrice,proposalSizing} from '../leads/calculations';
import {stock,createMovement,inventoryAction} from '../inventory/inventory.service';
import {createLeave,updateLeave,leaveAction,balance,monthlyLeaveReport,recordAttendance,markAttendanceAbsent,unmarkAttendanceAbsent,attendance,visitAction,queue,reminder,publish} from './workflow.service';
import {notifyEvent,resolveManagerRecipients} from './notification-events';
import {changeReportingTimings,resolveSchedule,timingResult,validTimingDate} from './reporting-timings';
import {zonedTime} from '../../common/clock';
import {dashboardData} from './dashboard';
import {encrypt,decrypt} from './secrets';
import {emitWhatsappBusinessEvent} from '../whatsapp/whatsapp-event-bus';
import {sendProvider} from './provider';
const unsupported=(message:string):never=>{throw new NotImplementedException({code:'NOT_IMPLEMENTED',message});};
const publicKinds=['leads','tasks','vendors','items','employees','offices','warehouses','roles','announcements','comments','proposals','proposal-templates','document-templates','notification-templates','price-bases','priority-rules','follow-up-rules','holidays','notes','item-requests','purchase-orders','reporting-timings','comp-off-claims','visits','reminders','notifications','jobs','quotes','whatsapp','field','leave','attendance','inventory','comp-off','today','dashboard','reports','masters','trash','activity','settings','search','files'];
function get(g:Graph,kind:string,id:string,deleted=false){const r=g.get(kind,id,deleted);assertAccess(g,r);return r;}
function permitted(g:Graph,kind:string,parent?:string){return g.list(kind,parent).filter(x=>canSee(g,x));}
function completeTask(g:Graph,t:Data,b:Data){
 changedVersion(t as any,b);
 if(t.status==='done')throw new ConflictException('Task already completed');
 if(!t.assigneeIds?.includes(g.actor.employeeId)&&!t.assigneeIds?.includes(g.actor.id))g.approval('tasks');
 g.update(t as any,{status:'done',completedAt:new Date().toISOString(),completedBy:g.actor.id},false);
 if(t.followUpOf){const l=g.get('leads',t.followUpOf);const stage=stageOf(g,l.stageId);if(!stage.closesLead){g.update(l,{followUpDate:plusDays(today(g.timezone),cadence(g,stage))},false);syncFollowUp(g,l);}}
 return t;
}
export function taskCreate(g:Graph,b:Data){
 required(b,'title','assigneeIds','priorityId','dueDate');if(b.title.trim().length<4)throw new BadRequestException('Title needs at least four characters');
 if(b.dueDate<today(g.timezone))throw new BadRequestException('New task due date cannot be past');
 if(g.actor.roleCode==='Member'&&!b.assigneeIds.includes(g.actor.employeeId))throw new ForbiddenException('A Member must remain assigned to a task they create');
 for(const id of b.assigneeIds)g.get('employees',id);
 if(b.leadId)get(g,'leads',b.leadId);
 const created=g.create('tasks',{...b,ownerId:b.assigneeIds[0],createdByName:g.actor.fullName,status:'todo',code:'TSK-'+String(g.list('tasks',undefined,true).length+1).padStart(5,'0')});
 notifyEvent(g,{eventKey:'t_assign',title:`Task assigned · ${created.title}`,message:`${g.actor.fullName} assigned you "${created.title}"${created.dueDate?` (due ${created.dueDate})`:''}.`,recipientIds:b.assigneeIds,entityType:'tasks',entityId:created.id,type:'task-assigned',notificationType:'task-assigned',dedupeKey:`t_assign:${created.id}:create`});
 return created;
}
const itemRequestCode=(g:Graph)=>{
 const next=g.list('item-requests',undefined,true).reduce((max,row)=>{
  const match=/^NI-(\d+)$/.exec(String(row.code||''));
  return match?Math.max(max,Number(match[1])):max;
 },0)+1;
 return `NI-${String(next).padStart(4,'0')}`;
};
function validateItem(g:Graph,b:Data,{request=false,excludeRequestId='',excludeItemId=''}:{request?:boolean;excludeRequestId?:string;excludeItemId?:string}={}){
 required(b,'name','categoryId','subcategoryId','unitId','purchaseCost');
 const name=String(b.name).trim();
 if(name.length<2)throw new BadRequestException('Item name must contain at least two characters');
 const category=g.get('master:item-categories',b.categoryId);
 const subcategory=g.get('master:item-subcategories',b.subcategoryId);
 if(subcategory.categoryId!==category.id)throw new BadRequestException('Choose a sub-category under the selected category');
 g.get('master:units',b.unitId);
 if(b.gstRateId)g.get('master:tax-rates',b.gstRateId);
 if(b.purchaseCost!=null&&b.purchaseCost!=='')positive(b.purchaseCost,'Purchase cost');
 if(b.sellingPrice!=null&&b.sellingPrice!=='')positive(b.sellingPrice,'Selling price');
 if(b.packQuantity!=null&&b.packQuantity!=='')positive(b.packQuantity,'Pack quantity');
 if(b.hsnCode&&!/^\d{4}(?:\d{2}|\d{4})?$/.test(String(b.hsnCode).trim()))throw new BadRequestException('HSN must contain 4, 6 or 8 digits');
 const duplicateItem=g.list('items').some(row=>row.id!==excludeItemId&&String(row.name||'').trim().toLowerCase()===name.toLowerCase());
 if(duplicateItem)throw new ConflictException('An item with this name already exists in the item master');
 if(request&&g.list('item-requests').some(row=>row.id!==excludeRequestId&&row.status!=='rejected'&&String(row.name||'').trim().toLowerCase()===name.toLowerCase()))throw new ConflictException('A non-rejected item request with this name already exists');
 return {...b,name};
}
function itemFields(row:Data){
 const fields=['name','categoryId','subcategoryId','description','specifications','unitId','hsnCode','gstRateId','purchaseCost','sellingPrice','packQuantity','serialTracked','attachmentIds','sku','make','brand'];
 return Object.fromEntries(fields.filter(key=>row[key]!==undefined).map(key=>[key,row[key]]));
}
export function execute(g:Graph,op:Operation,p:Data,b:Data,q:Data):any {
 checkOperation(g,op);
 const path=op.path.slice('/api/v1'.length),method=op.method,root=path.split('/')[1],action=path.split('/').at(-1)!;
 const read=method==='GET';
 const list=(kind:string,query=q,parent?:string)=>listResult(permitted(g,kind,parent),kind==='visits'?{...query,timezone:g.timezone}:query);
 if(path==='/settings/field-policy'){
  g.admin();
  let policy=g.setting('field-policy');
  if(!policy.id)policy=g.create('settings',{code:'field-policy',siteRadiusMetres:200,unplannedStopMinutes:10,stopNotificationMinutes:20,missingSignalMinutes:15,locationIntervalMinutes:2});
  if(read)return policy;
  if(method==='PUT'){changedVersion(policy as any,b);return g.update(policy as any,b,false);}
 }
 if(root==='masters')return masterRequest(g,method,p,b,q,path);
 if(root==='permissions')return {modules:[...new Set(publicKinds)],actions:['read','write','approve','export','delete','restore','purge'],scopes:['own','team','all']};
 if(path==='/leads/check-duplicate'){required(q,'companyName');const l=permitted(g,'leads').find(x=>x.id!==q.excludeLeadId&&x.companyName.toLowerCase()===q.companyName.trim().toLowerCase());return {duplicate:!!l,lead:l?{id:l.id,companyName:l.companyName,code:l.code}:null};}
 if(path==='/leads/form-options')return {...Object.fromEntries(['lead-types','lead-sources','lead-stages','plant-types','equipment-types','plant-equipment-mappings','fuels','units','brands','cylinder-types','retail-business-types','biomass-types'].map(k=>[k,g.list('master:'+k).filter(x=>x.active)])),'follow-up-rules':g.list('follow-up-rules')};
 if(root==='leads'&&['estimate-preview','estimate','score'].includes(action)){
  const input=p.id?get(g,'leads',p.id):b;
  try{return calculate(g,{...input,asOfDate:q.asOfDate||b.asOfDate});}
  catch(err:any){if(p.id&&err instanceof BadRequestException)return projectLeadCalculation(g,input);throw err;}
 }
 if(path==='/leads/summary'){
  let rows=filterRows(permitted(g,'leads').map(lead=>{if(!lead.leadTypeId)return lead;const p=projectLeadCalculation(g,lead);return p.calculationStatus==='complete'?p:lead;}),q);
  if(q.openOnly===true||q.openOnly==='true')rows=rows.filter(l=>!stageOf(g,l.stageId).closesLead);
  return {total:rows.length,open:rows.filter(l=>!stageOf(g,l.stageId).closesLead).length,highPriority:rows.filter(l=>l.priorityBand==='High').length,followUpsDue:rows.filter(l=>l.followUpDate&&l.followUpDate<=today(g.timezone)&&!stageOf(g,l.stageId).closesLead).length};
 }
 if(path==='/leads'&&read)return listResult(permitted(g,'leads').map(lead=>projectLeadCalculation(g,lead)),q);
 if(path==='/leads'&&method==='POST')return saveLead(g,b);
 if(path==='/leads/{id}'&&method==='PATCH'){get(g,'leads',p.id);return saveLead(g,b,p.id);}
 if(root==='leads'&&p.id){
  const l=get(g,'leads',p.id);
  if(action==='stage'&&method==='PATCH'){
   changedVersion(l,b);
   const prevStageId=l.stageId;
   const nextStage=g.get('master:lead-stages',b.stageId);
   const stageHistory={...(l.stageHistory||{}),[b.stageId]:today(g.timezone)};
   g.update(l,{stageId:b.stageId,stageHistory},false);
   syncFollowUp(g,l,true);
   const projected=projectLeadCalculation(g,l);
   g.update(l,{calculation:projected.calculation,score:projected.score,priorityBand:projected.priorityBand,calculationStatus:projected.calculationStatus,calculationError:projected.calculationError},false);
   if(b.stageId!==prevStageId){
    const managers=resolveManagerRecipients(g,l.ownerId,false);
    if(managers.length)notifyEvent(g,{eventKey:'l_stage',title:`Lead stage changed · ${l.companyName}`,message:`${g.actor.fullName} moved "${l.companyName}" to ${nextStage?.name||nextStage?.code||'new stage'}.`,recipientIds:managers,entityType:'leads',entityId:l.id,type:'lead-stage',notificationType:'lead-stage',dedupeKey:`l_stage:${l.id}:${l.stageId}:${today(g.timezone)}`});
   }
   return l;
  }
  if(action==='owner'&&method==='PATCH'){
   changedVersion(l,b);
   const prevOwnerId=l.ownerId;
   if(b.ownerId)g.get('employees',b.ownerId);
   g.update(l,{ownerId:b.ownerId},false);
   syncFollowUp(g,l);
   if(b.ownerId&&b.ownerId!==prevOwnerId){
    notifyEvent(g,{eventKey:'l_assign',title:`Lead assigned · ${l.companyName}`,message:`${g.actor.fullName} assigned you "${l.companyName}"${l.code?` (${l.code})`:''}.`,recipientIds:[b.ownerId],entityType:'leads',entityId:l.id,type:'lead-assigned',notificationType:'lead-assigned',dedupeKey:`l_assign:${l.id}:${b.ownerId}:${l.version||1}`});
   }
   return l;
  }
  if(action==='site-location'){
   const lat=finite(b.latitude,'latitude'),lon=finite(b.longitude,'longitude');
   if(lat<-90||lat>90)throw new BadRequestException('latitude must be between -90 and 90');
   if(lon<-180||lon>180)throw new BadRequestException('longitude must be between -180 and 180');
   let accuracyMetres:number|undefined;
   if(b.accuracyMetres!=null&&b.accuracyMetres!==''){
    const parsedAccuracy=finite(b.accuracyMetres,'accuracyMetres');
    if(parsedAccuracy<0)throw new BadRequestException('accuracyMetres must be nonnegative');
    accuracyMetres=parsedAccuracy;
   }
   return g.update(l,{siteLatitude:lat,siteLongitude:lon,siteAddress:b.address,...(accuracyMetres!==undefined?{siteAccuracyMetres:accuracyMetres}:{}),version:b.version});
  }
  if(action==='follow-up'){changedVersion(l,b);g.update(l,b,false);syncFollowUp(g,l);return l;}
  if(action==='tasks')return listResult(permitted(g,'tasks').filter(x=>x.leadId===l.id),q);
  if(action==='follow-ups'){
   if(read)return list('follow-ups',q,l.id);
   const openTasks=g.list('tasks').filter(t=>t.followUpOf===l.id&&t.status!=='done'&&!t.deletedAt);
   const nowIso=new Date().toISOString();
   for(const t of openTasks)g.update(t,{status:'done',completedAt:nowIso,completedBy:g.actor.id},false);
   const stage=stageOf(g,l.stageId);
   let nextFollowUpDate=b.followUpDate||null;
   if(b.followUpDate){g.update(l,{followUpDate:b.followUpDate},false);syncFollowUp(g,l);}
   else if(!stage.closesLead){nextFollowUpDate=plusDays(today(g.timezone),cadence(g,stage));g.update(l,{followUpDate:nextFollowUpDate},false);syncFollowUp(g,l);}
   const f=g.create('follow-ups',{...b,leadId:l.id,ownerId:l.ownerId,followUpDate:l.followUpDate||nextFollowUpDate,createdByName:g.actor.fullName||'',employeeName:g.actor.fullName||''},l.id);
   g.event('follow-up-logged',l,{followUpId:f.id,notes:b.notes||'',outcomeId:b.outcomeId||null,nextStepTypeId:b.nextStepTypeId||null,followUpDate:l.followUpDate||null,actorName:g.actor.fullName||''});
   return f;
  }
  if(action==='contact-logs')return read?list('contact-logs',q,l.id):g.create('contact-logs',{...b,leadId:l.id,ownerId:l.ownerId},l.id);
  if(method==='DELETE'){changedVersion(l,{version:q.version});for(const t of g.list('tasks').filter(x=>x.leadId===l.id))g.remove(t);return g.remove(l);}
 }
 if(path==='/follow-ups'){
  let overdueOnly=false;
  if(q.overdueOnly!==undefined&&q.overdueOnly!==''){
   if(q.overdueOnly==='true'||q.overdueOnly===true)overdueOnly=true;
   else if(q.overdueOnly==='false'||q.overdueOnly===false)overdueOnly=false;
   else throw new BadRequestException('overdueOnly must be true or false');
  }
  const todayKey=today(g.timezone);
  const employeeOffice=(id:string)=>g.list('employees').find(e=>e.id===id)?.officeId;
  const leadOffice=(id:string)=>g.list('leads').find(l=>l.id===id)?.officeId;
  const rows=permitted(g,'tasks').filter(t=>{
   if(!t.followUpOf)return false;
   if(!q.status&&t.status==='done')return false;
   if(overdueOnly&&!(t.dueDate&&t.dueDate<todayKey))return false;
   if(q.officeId){
    const office=t.officeId||leadOffice(t.leadId||t.followUpOf)||employeeOffice(t.ownerId||t.assigneeIds?.[0]);
    if(String(office??'')!==String(q.officeId))return false;
   }
   if(q.employeeId){
    if(String(t.ownerId??'')!==String(q.employeeId)&&!t.assigneeIds?.includes(q.employeeId))return false;
   }
   return true;
  });
  const restQuery={...q};delete restQuery.overdueOnly;delete restQuery.officeId;delete restQuery.employeeId;
  return listResult(rows,restQuery);
 }
 if(path==='/tasks'&&method==='POST')return taskCreate(g,b);
 if(path==='/tasks/summary'){const status=q.statusId?g.get('master:task-statuses',q.statusId):null;const rows=filterRows(permitted(g,'tasks'),{...q,statusId:undefined,...(status?{status:status.systemStateCode||status.code}: {})});return {total:rows.length,done:rows.filter(x=>x.status==='done').length,open:rows.filter(x=>x.status!=='done').length};}
 if(path==='/tasks/export'&&method==='POST'){
  const rows=filterRows(permitted(g,'tasks'),{...(b||{}),...q});
  const empName=(id:string)=>g.list('employees').find(e=>e.id===id)?.fullName||'';
  const leadName=(id:string)=>g.list('leads').find(l=>l.id===id)?.companyName||'';
  const exportRows=rows.map(t=>({Code:t.code||t.id,Title:t.title,Status:t.status,DueDate:t.dueDate||'',Owner:empName(t.ownerId),Assignees:(t.assigneeIds||[]).map(empName).filter(Boolean).join(', '),Lead:leadName(t.leadId)}));
  const cols=['Code','Title','Status','DueDate','Owner','Assignees','Lead'];
  const esc=(v:any)=>{const s=String(v??'');const safe=/^[=+\-@\t\r]/.test(s)?`'${s}`:s;return /[",\n\r]/.test(safe)?`"${safe.replace(/"/g,'""')}"`:safe;};
  const csvText=[cols.join(','),...exportRows.map(r=>cols.map(c=>esc((r as Data)[c])).join(','))].join('\n');
  return {data:exportRows,csv:csvText,filename:'tasks-export.csv',mimeType:'text/csv;charset=utf-8'};
 }
 if(root==='tasks'&&['calendar','timeline'].includes(action)){
  const tq={...q};
  if(q.fromDate&&!q.dueFrom){tq.dueFrom=q.fromDate;delete tq.fromDate;}
  if(q.toDate&&!q.dueTo){tq.dueTo=q.toDate;delete tq.toDate;}
  return listResult(permitted(g,'tasks'),tq);
 }
 if(root==='tasks'&&p.id){
  const t=get(g,'tasks',p.id);
  if(action==='read'&&method==='POST'){
   const readAt=new Date().toISOString();
   const readReceipts=Array.isArray(t.readReceipts)?t.readReceipts.slice():[];
   const readerId=g.actor.id;
   const receipt={readerId,userId:g.actor.id,employeeId:g.actor.employeeId,readerName:g.actor.fullName,roleCode:g.actor.roleCode,readAt};
   const index=readReceipts.findIndex((row:Data)=>row.readerId===readerId);
   if(index>=0)readReceipts[index]=receipt;else readReceipts.push(receipt);
   t.readReceipts=readReceipts;
   g.dirty.add(t.id);
   return t;
  }
  if(path==='/tasks/{id}'&&method==='PATCH'){
   if(b.title!=null&&b.title.trim().length<4)throw new BadRequestException('Title needs at least four characters');
   const prevAssignees=new Set<string>(Array.isArray(t.assigneeIds)?t.assigneeIds:[]);
   if(b.assigneeIds){required(b,'assigneeIds');for(const id of b.assigneeIds)g.get('employees',id);b.ownerId=b.assigneeIds[0];}
   const updated=g.update(t,b);
   if(b.assigneeIds){
    const added=(b.assigneeIds as string[]).filter(id=>!prevAssignees.has(id));
    if(added.length)notifyEvent(g,{eventKey:'t_assign',title:`Task assigned · ${updated.title}`,message:`${g.actor.fullName} assigned you "${updated.title}"${updated.dueDate?` (due ${updated.dueDate})`:''}.`,recipientIds:added,entityType:'tasks',entityId:updated.id,type:'task-assigned',notificationType:'task-assigned'});
   }
   if(t.followUpOf&&b.dueDate)g.update(g.get('leads',t.followUpOf),{followUpDate:b.dueDate},false);
   return updated;
  }
  if(action==='complete')return completeTask(g,t,b);
  if(action==='assignees'){
   required(b,'assigneeIds');for(const id of b.assigneeIds)g.get('employees',id);
   const prevAssignees=new Set<string>(Array.isArray(t.assigneeIds)?t.assigneeIds:[]);
   const updated=g.update(t,{...b,ownerId:b.assigneeIds[0]});
   const added=(b.assigneeIds as string[]).filter(id=>!prevAssignees.has(id));
   if(added.length)notifyEvent(g,{eventKey:'t_assign',title:`Task assigned · ${updated.title}`,message:`${g.actor.fullName} assigned you "${updated.title}"${updated.dueDate?` (due ${updated.dueDate})`:''}.`,recipientIds:added,entityType:'tasks',entityId:updated.id,type:'task-assigned',notificationType:'task-assigned'});
   return updated;
  }
  if(action==='due-date'){g.update(t,b);if(t.followUpOf){g.update(g.get('leads',t.followUpOf),{followUpDate:b.dueDate},false);}return t;}
  if(action==='status'){
   const status=g.get('master:task-statuses',b.statusId);if(status.completesTask)return completeTask(g,t,b);return g.update(t,{status:status.systemStateCode,version:b.version});
  }
 }
 if(path==='/visits/check-in')return visitAction(g,undefined,'check-in',b);
 if(path==='/reporting-timings/check'){
  const employee=g.get('employees',q.employeeId);if(!canSee(g,employee))throw new ForbiddenException('Record access denied');
  if(!validTimingDate(String(q.date||'')))throw new BadRequestException('Select a valid attendance date');
  const schedule=resolveSchedule(g.list('reporting-timings'),employee.id,String(q.date));
  const day=new Date(String(q.date)+'T12:00:00Z').getUTCDay();
  const holiday=g.list('holidays').some(h=>h.date===q.date&&(!h.officeIds?.length||h.officeIds.includes(employee.officeId)));
  const leave=g.list('leave-requests').some(l=>l.employeeId===employee.id&&['Approved','Re-approved'].includes(l.status)&&l.fromDate<=String(q.date)&&l.toDate>=String(q.date));
  const active=Array.isArray(schedule.workingDays)&&schedule.workingDays.includes(day)&&!holiday&&!leave;
  const checkIn=q.checkIn?String(q.checkIn):null,checkOut=q.checkOut?String(q.checkOut):null;
  for(const value of [checkIn,checkOut])if(value&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))throw new BadRequestException('Check-in and check-out must use HH:mm');
  const calculated=timingResult(g,schedule,String(q.date),checkIn?zonedTime(String(q.date),checkIn,g.timezone):null,checkOut?zonedTime((Number(schedule.endTime.slice(0,2))*60+Number(schedule.endTime.slice(3))<=Number(schedule.startTime.slice(0,2))*60+Number(schedule.startTime.slice(3)))?plusDays(String(q.date),1):String(q.date),checkOut,g.timezone):null);
  return {...calculated,active,holiday,leave,schedule};
 }
 if(path==='/reporting-timings'&&method==='PUT')return changeReportingTimings(g,b.effectiveFrom,b.updates);
 if(path==='/reporting-timings'&&read){
  const date=String(q.effectiveOn||today(g.timezone));if(!validTimingDate(date))throw new BadRequestException('Select a valid effective date');
  const roles=g.list('roles'),offices=g.list('offices');
  const rows=permitted(g,'employees').filter(e=>!q.employeeId||e.id===q.employeeId).filter(e=>!q.officeId||e.officeId===q.officeId).map(employee=>{
   const schedule=resolveSchedule(g.list('reporting-timings'),employee.id,date);
   const role=roles.find(r=>r.id===employee.roleId),office=offices.find(o=>o.id===employee.officeId);
   return {employeeId:employee.id,employeeName:employee.fullName,employeeVersion:employee.version,active:employee.active!==false,roleId:employee.roleId||null,roleName:role?.name||role?.code||'Unassigned',roleCode:role?.code||role?.name||'',officeId:employee.officeId||null,officeName:office?.name||'Unassigned',...schedule,sourceVersion:schedule.version||0};
  });
  const result=listResult(rows,q);
  return {...result,meta:{...result.meta,organizationDate:today(g.timezone),timezone:g.timezone}};
 }
 if(root==='visits'&&['outcome','check-out'].includes(action)){get(g,'visits',p.id);return visitAction(g,p.id,action,b);}
 if(path==='/field/location-batches'){
  required(b,'points');if(b.points.length>1000)throw new BadRequestException('At most 1000 points');
  const rows=b.points.map((point:Data)=>g.create('locations',{...point,employeeId:g.actor.employeeId,ownerId:g.actor.employeeId||g.actor.id,deviceId:b.deviceId}));return {accepted:rows.length};
 }
 if(root==='field'&&read){
  if(action==='day-report'||action==='performance')return fieldSummary(g,q);
  if(action==='live'){
   const latest=new Map<string,Data>();
   const staleMs=Math.max(30,Number(process.env.TRACKING_STALE_AFTER_SECONDS)||180)*1000;
   const offlineMs=Math.max(staleMs,Number(g.setting('field-policy').missingSignalMinutes||15)*60*1000);
   const upsert=(pt:Data)=>{
    if(!pt?.employeeId||pt.latitude==null||pt.longitude==null)return;
    const ts=String(pt.capturedAt||pt.timestamp||pt.createdAt||'');
    const ms=Date.parse(ts);
    if(!Number.isFinite(ms))return;
    const prev=latest.get(pt.employeeId);
    const prevMs=prev?Date.parse(String(prev.capturedAt||prev.timestamp||prev.createdAt||'')):-1;
    if(!prev||ms>=prevMs){
     const age=Date.now()-ms;
     const status=age<=staleMs?'stationary':age<=offlineMs?'stale':'offline';
     latest.set(pt.employeeId,{...pt,capturedAt:new Date(ms).toISOString(),timestamp:new Date(ms).toISOString(),status});
    }
   };
   for(const l of permitted(g,'locations'))upsert(l);
   for(const v of permitted(g,'visits')){
    if(v.latitude!=null&&v.longitude!=null&&v.checkInAt)upsert({employeeId:v.employeeId,latitude:Number(v.latitude),longitude:Number(v.longitude),accuracyMetres:v.accuracyMetres,capturedAt:v.checkInAt,source:'visit_check_in'});
    if(v.checkOutLocation?.latitude!=null&&v.checkOutLocation?.longitude!=null&&v.checkOutAt)upsert({employeeId:v.employeeId,latitude:Number(v.checkOutLocation.latitude),longitude:Number(v.checkOutLocation.longitude),accuracyMetres:v.checkOutLocation.accuracyMetres,capturedAt:v.checkOutAt,source:'visit_check_out'});
   }
   return [...latest.values()];
  }
  if(path.startsWith('/field/routes/')&&p.employeeId)return buildEmployeeRoute(g,p.employeeId,q);
  return listResult(permitted(g,action==='day-report'||action==='performance'?'visits':'locations'),{...q,employeeId:p.employeeId||q.employeeId});
 }
 if(path==='/inventory/summary'||path==='/inventory/stock'){
  const ids=q.itemId?[q.itemId]:g.list('items').map(x=>x.id);return ids.map(id=>stock(g,id,q.warehouseId));
 }
 if(path==='/inventory/ledger')return list('inventory-movements');
 if(path==='/inventory/serials')return (q.itemId?[g.get('items',q.itemId)]:g.list('items')).flatMap(item=>stock(g,item.id,q.warehouseId).serials);
 if(path==='/inventory/serials/{serialId}/history')return g.list('inventory-movements').filter(x=>x.lines?.some((l:Data)=>l.serialNumbers?.includes(p.serialId)));
 if(path==='/inventory/movements/{id}')return get(g,'inventory-movements',p.id);
 if(root==='inventory'&&path.includes('/movements/')&&method==='POST'){get(g,'inventory-movements',p.id);return inventoryAction(g,p.id,action,b);}
 const movementTypes:Data={'opening-balances':'open',receipts:'grn','material-requests':'issue',transfers:'xfer',adjustments:'adj',returns:'ret'};
 if(root==='inventory'&&movementTypes[action]&&method==='POST')return createMovement(g,movementTypes[action],b);
 if(path==='/inventory/reorder-levels'){
  if(read)return list('reorder-levels');
  g.approval('inventory');const existing=g.list('reorder-levels').find(x=>x.warehouseId===b.warehouseId&&x.itemId===b.itemId);return existing?g.update(existing,{...b,version:b.version??existing.version}):g.create('reorder-levels',b);
 }
 if(path==='/inventory/customer-stock/{leadId}'){
  get(g,'leads',p.leadId);
  const delivered=g.list('inventory-movements').filter(m=>m.leadId===p.leadId&&m.status==='delivered');
  const returned=g.list('inventory-movements').filter(m=>m.leadId===p.leadId&&m.type==='ret'&&m.status==='posted');
  const netByItem=new Map<string,number>();
  for(const m of delivered)for(const l of m.lines||[])netByItem.set(l.itemId,(netByItem.get(l.itemId)||0)+Number(l.quantity||0));
  for(const m of returned)for(const l of m.lines||[])netByItem.set(l.itemId,(netByItem.get(l.itemId)||0)-Number(l.quantity||0));
  const out=[...netByItem.entries()].filter(([itemId,qty])=>qty>0&&(!q.itemId||itemId===q.itemId)).map(([itemId,quantity])=>({itemId,quantity}));
  return out;
 }
 if(path==='/attendance/mark-absent'&&method==='POST')return markAttendanceAbsent(g,b);
 if(path==='/attendance/unmark-absent'&&method==='POST')return unmarkAttendanceAbsent(g,b);
 if(root==='attendance'&&['check-in','check-out'].includes(action))return recordAttendance(g,action,b);
 if(path==='/attendance'||path==='/attendance/summary'){
  const date=q.date||today(g.timezone);
  const rows=permitted(g,'employees').filter(e=>(!q.employeeId||e.id===q.employeeId)&&(!q.officeId||e.officeId===q.officeId)).map(e=>attendance(g,e,date));
  if(path==='/attendance')return rows;
  return {date,total:rows.length,present:rows.filter(r=>r.status==='present').length,late:rows.filter(r=>r.status==='late').length,leave:rows.filter(r=>r.status==='leave').length,absent:rows.filter(r=>r.status==='absent').length,weekOff:rows.filter(r=>r.status==='off').length,holiday:rows.filter(r=>r.status==='holiday').length,future:rows.filter(r=>r.status==='future').length};
 }
 if(path==='/attendance/regularisations'){
  const employee=get(g,'employees',b.employeeId);
  const date=new Date(b.date+'T12:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(b.date)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==b.date||b.date>today(g.timezone))throw new BadRequestException('Use a valid date on or before today');
  if(!b.checkInAt&&!b.checkOutAt)throw new BadRequestException('Provide a corrected check-in or check-out');
  for(const value of [b.checkInAt,b.checkOutAt].filter(Boolean)){
   if(!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value)))throw new BadRequestException('Use an ISO timestamp with timezone');
   if(today(g.timezone,new Date(value))!==b.date)throw new BadRequestException('Corrected times must belong to the requested date');
  }
  const current=attendance(g,employee,b.date);
  const checkIn=b.checkInAt||('checkInAt' in current?current.checkInAt:null),checkOut=b.checkOutAt||('checkOutAt' in current?current.checkOutAt:null);
  if(checkOut&&!checkIn)throw new BadRequestException('A check-in is required before check-out');
  if(checkIn&&checkOut&&Date.parse(checkOut)<=Date.parse(checkIn))throw new BadRequestException('Check-out must follow check-in');
  if(g.list('attendance-regularisations').some(r=>r.employeeId===employee.id&&r.date===b.date&&r.status==='Pending'))throw new ConflictException('A pending request already exists for this date');
  return g.create('attendance-regularisations',{...b,status:'Pending',ownerId:employee.id});
 }
 if(path.startsWith('/attendance/regularisations/')&&method==='POST'){
  g.approval('attendance');const r=get(g,'attendance-regularisations',p.id);changedVersion(r,b);
  if(r.status!=='Pending')throw new ConflictException('Already decided');
  if(action==='reject')required(b,'reason');
  return g.update(r,{...b,status:action==='approve'?'Approved':'Rejected',decidedBy:g.actor.id,decidedAt:new Date().toISOString()},false);
 }
 if(root==='leave'){
  if(path==='/leave/requests'){
   if(!read)return createLeave(g,b);
   const empOffice=new Map(g.list('employees').map(e=>[e.id,e.officeId]));
   const filtered=permitted(g,'leave-requests').filter(r=>{
    if(q.typeId&&r.leaveTypeId!==q.typeId)return false;
    if(q.officeId&&empOffice.get(r.employeeId)!==q.officeId)return false;
    if(q.fromDate&&r.toDate<q.fromDate)return false;
    if(q.toDate&&r.fromDate>q.toDate)return false;
    return true;
   });
   return listResult(filtered,{...q,fromDate:undefined,toDate:undefined});
  }
  if(path==='/leave/requests/{id}')return read?get(g,'leave-requests',p.id):(get(g,'leave-requests',p.id),updateLeave(g,p.id,b));
  if(path.startsWith('/leave/requests/')&&method==='POST'){get(g,'leave-requests',p.id);return leaveAction(g,p.id,action,b);}
  if(action==='balances'){
   if(q.scope==='all'){
    const asOfDate=q.asOfDate||(q.year&&q.year!==today(g.timezone).slice(0,4)?`${q.year}-12-31`:today(g.timezone));
    const emps=permitted(g,'employees').filter(e=>!q.officeId||String(e.officeId)===String(q.officeId));
    return emps.map(e=>({employeeId:e.id,balances:balance(g,e.id,asOfDate)}));
   }
   const targetEmpId=q.employeeId||g.actor.employeeId;
   if(targetEmpId)assertAccess(g,g.get('employees',targetEmpId));
   const asOfDate=q.asOfDate||(q.year&&q.year!==today(g.timezone).slice(0,4)?`${q.year}-12-31`:today(g.timezone));
   return balance(g,targetEmpId,asOfDate);
  }
  if(action==='monthly-report')return monthlyLeaveReport(g,Number(q.year),Number(q.month),q.officeId);
  if(action==='calendar')return list('leave-requests');
 }
 if(path==='/comp-off/claims'){
  if(read)return list('comp-off-claims');
  required(b,'workedDate','reason');const employeeId=g.actor.employeeId;if(!employeeId)throw new BadRequestException('Employee profile required');
  if(g.list('comp-off-claims').some(c=>c.employeeId===employeeId&&c.workedDate===b.workedDate&&c.status!=='Rejected'))throw new ConflictException('Worked day already claimed');
  const hrs=b.hoursWorked!=null&&b.hoursWorked!==''?Number(b.hoursWorked):undefined;
  const creditDays=hrs!=null&&Number.isFinite(hrs)?(hrs>=4.5?1:0.5):undefined;
  return g.create('comp-off-claims',{...b,...(hrs!=null&&Number.isFinite(hrs)?{hoursWorked:hrs,creditDays}:{}),status:'Pending',employeeId,ownerId:employeeId});
 }
 if(root==='comp-off'&&p.id){g.approval('comp-off');const r=g.get('comp-off-claims',p.id);if(r.status!=='Pending')throw new ConflictException('Already decided');if(action==='approve')positive(b.creditDays);else required(b,'reason');return g.update(r,{...b,status:action==='approve'?'Approved':'Rejected'});}
 if(root==='employees'&&p.id){
  const e=get(g,'employees',p.id);
  if(action==='profile')return e;
  if(action==='attendance')return {data:permitted(g,'attendance').filter(x=>x.employeeId===e.id)};
  if(action==='leave-balances')return balance(g,e.id,q.asOfDate);
 }
 if(path==='/organisation/chart'){
  const includeInactive=q.includeInactive==='true';
  const officeFilter=q.officeId?String(q.officeId):'';
  const designations=new Map(g.list('master:designations').map(d=>[d.id,d.name]));
  const offices=new Map(g.list('offices').map(o=>[o.id,o.name]));
  const visible=permitted(g,'employees').filter(e=>(includeInactive||e.active!==false)&&(!officeFilter||e.officeId===officeFilter));
  const visibleIds=new Set(visible.map(e=>e.id));
  let rows=visible.map(e=>({
   id:e.id,
   name:e.fullName,
   reportingManagerId:e.reportingManagerId&&visibleIds.has(e.reportingManagerId)?e.reportingManagerId:null,
   rawReportingManagerId:e.reportingManagerId||null,
   officeId:e.officeId||null,
   officeName:e.officeId?(offices.get(e.officeId)||null):null,
   designation:e.designationId?(designations.get(e.designationId)||e.designation||null):(e.designation||null),
   roleCode:e.roleCode||null,
   active:e.active!==false,
  }));
  if(q.rootEmployeeId){
   const rootId=String(q.rootEmployeeId);
   const subtree=new Set<string>();
   const byMgr=new Map<string,string[]>();
   for(const r of rows){if(r.reportingManagerId){const list=byMgr.get(r.reportingManagerId)||[];list.push(r.id);byMgr.set(r.reportingManagerId,list);}}
   const queue=[rootId];
   while(queue.length){const cur=queue.shift()!;if(subtree.has(cur))continue;subtree.add(cur);for(const child of byMgr.get(cur)||[])queue.push(child);}
   rows=rows.filter(r=>subtree.has(r.id));
  }
  return rows;
 }
 if(path==='/item-requests'&&method==='POST'){
  const item=validateItem(g,b,{request:true});
  const request=g.create('item-requests',{...item,code:itemRequestCode(g),status:g.actor.roleCode==='Admin'?'approved':'pending',ownerId:g.actor.employeeId||g.actor.id,...(g.actor.roleCode==='Admin'?{decisionBy:g.actor.id,decisionAt:new Date().toISOString()}:{})});
  if(request.status==='approved'){
   const created=g.create('items',{...itemFields(item),status:'active',requestId:request.id,ownerId:request.ownerId});
   g.update(request,{itemId:created.id},false);
  }
  return request;
 }
 if(root==='item-requests'&&p.id&&method==='POST'){
  g.admin();const r=g.get('item-requests',p.id);if(r.status!=='pending')throw new ConflictException('Request already decided');
  if(action==='reject'&&!String(b.reason||'').trim())throw new BadRequestException('A rejection reason is required');
  if(!['approve','reject'].includes(action))throw new BadRequestException('Choose approve or reject');
  const edits=action==='approve'?validateItem(g,{...r,...(b.edits||{})},{excludeRequestId:r.id,excludeItemId:r.itemId||''}):{};
  const decision={...edits,status:action==='approve'?'approved':'rejected',decisionBy:g.actor.id,decisionAt:new Date().toISOString(),version:b.version,...(action==='reject'?{reason:String(b.reason).trim()}:{reason:null})};
  const out=g.update(r,decision);
  if(action==='approve'){
   const created=g.create('items',{...itemFields(out),status:'active',requestId:out.id,ownerId:out.ownerId});
   g.update(out,{itemId:created.id},false);
   for(const quote of g.list('quotes').filter(row=>row.itemRequestId===out.id||row.itemId===`request:${out.id}`))g.update(quote,{itemId:created.id,itemRequestId:out.id},false);
  }
  return out;
 }
 if(path==='/items'&&method==='POST'){
  g.admin();
  const item=validateItem(g,b);
  return g.create('items',{...itemFields(item),status:'active',ownerId:g.actor.employeeId||g.actor.id});
 }
 if(root==='items'&&p.id){
  const item=get(g,'items',p.id);
  if(action==='quotes')return listResult(permitted(g,'quotes').filter(x=>x.itemId===item.id),q);
  if(action==='stock')return stock(g,item.id,q.warehouseId);
  if(action==='requests')return g.list('item-requests').filter(x=>x.itemId===item.id&&canSee(g,x));
  if(action==='merge'&&method==='POST'){
   g.admin();
   required(b,'duplicateItemId');
   if(b.duplicateItemId===item.id)throw new BadRequestException('Cannot merge an item into itself');
   const dup=g.get('items',b.duplicateItemId);
   let quotesReassigned=0,posUpdated=0,movementsUpdated=0,requestsUpdated=0;
   for(const qt of g.list('quotes').filter(x=>x.itemId===dup.id)){
    g.update(qt,{itemId:item.id,originalItemId:qt.originalItemId||dup.id},false);
    quotesReassigned++;
   }
   for(const po of g.list('purchase-orders')){
    if(Array.isArray(po.lines)&&po.lines.some((l:Data)=>l.itemId===dup.id)){
     const nextLines=po.lines.map((l:Data)=>l.itemId===dup.id?{...l,itemId:item.id,originalItemId:l.originalItemId||dup.id}:l);
     g.update(po,{lines:nextLines},false);
     posUpdated++;
    }
   }
   for(const mv of g.list('inventory-movements')){
    if(Array.isArray(mv.lines)&&mv.lines.some((l:Data)=>l.itemId===dup.id)){
     const nextLines=mv.lines.map((l:Data)=>l.itemId===dup.id?{...l,itemId:item.id,originalItemId:l.originalItemId||dup.id}:l);
     g.update(mv,{lines:nextLines},false);
     movementsUpdated++;
    }
   }
   for(const reqRow of g.list('item-requests').filter(x=>x.itemId===dup.id)){
    g.update(reqRow,{itemId:item.id},false);
    requestsUpdated++;
   }
   const mergedItemIds=[...new Set([...(item.mergedItemIds||[]),...(dup.mergedItemIds||[]),dup.id])];
   const zohoIdsToLink=[dup.zohoItemId,dup.code,dup.sku,...(dup.mergedZohoIds||[])].filter(Boolean).map(String);
   const mergedZohoIds=[...new Set([...(item.mergedZohoIds||[]),...zohoIdsToLink])];
   const updated=g.update(item,{mergedItemIds,mergedZohoIds},false);
   g.update(dup,{active:false,status:'merged',mergedIntoId:item.id,mergedAt:new Date().toISOString()},false);
   return {...updated,mergedFrom:dup.id,reassigned:{quotes:quotesReassigned,purchaseOrders:posUpdated,inventoryMovements:movementsUpdated,itemRequests:requestsUpdated}};
  }
 }
 if(path==='/quote-comparisons'||path==='/quote-comparisons/export'){
  for(const id of b.itemIds) get(g,'items',id);
  for(const id of b.vendorIds||[]) get(g,'vendors',id);
  const vendorMap=new Map(g.list('vendors').map(v=>[v.id,v]));
  const taxMap=new Map(g.list('master:tax-rates').map(t=>[t.id,Number(t.percent||0)]));
  const pos=g.list('purchase-orders');
  const vendorRatingMap=new Map<string,{sum:number;count:number}>();
  for(const po of pos){
   for(const r of g.list('po-ratings',po.id)){
    const entry=vendorRatingMap.get(po.vendorId)||{sum:0,count:0};
    entry.sum+=Number(r.rating||0);entry.count+=1;
    vendorRatingMap.set(po.vendorId,entry);
   }
  }
  const lastPoPriceMap=new Map<string,{price:number;date:string;code:string}>();
  for(const po of pos){
   const d=String(po.poDate||po.createdAt||'');
   for(const line of (po.lines||[])){
    const key=`${po.vendorId}|${line.itemId}`;
    const prev=lastPoPriceMap.get(key);
    if(!prev||d>=prev.date)lastPoPriceMap.set(key,{price:Number(line.unitPrice||0),date:d,code:po.code||''});
   }
  }
  const asOf=b.asOfDate||today(g.timezone);
  const records=permitted(g,'quotes').filter(x=>!x.superseded&&b.itemIds?.includes(x.itemId)&&(!b.vendorIds?.length||b.vendorIds.includes(x.vendorId||x.parentId)));
  return b.itemIds.map((id:string)=>{
   const quotes:Data[]=records.filter(x=>x.itemId===id).map((qt:Data)=>{
    const vid=qt.vendorId||qt.parentId;
    const v=vendorMap.get(vid);
    const expired=Boolean(qt.validUntil&&String(qt.validUntil).slice(0,10)<asOf);
    const blacklisted=String(qt.status||v?.status||'Active').toLowerCase()==='blacklisted';
    const unitPrice=Number(qt.unitPrice||0);
    const gstPercent=qt.gstPercent!=null&&qt.gstPercent!==''?Number(qt.gstPercent):(qt.gstRateId&&taxMap.has(qt.gstRateId)?taxMap.get(qt.gstRateId)!:18);
    const landedPrice=Number((unitPrice*(1+gstPercent/100)).toFixed(2));
    const ratingInfo=vendorRatingMap.get(vid);
    const vendorRating=ratingInfo&&ratingInfo.count?Number((ratingInfo.sum/ratingInfo.count).toFixed(1)):null;
    const lastPo=lastPoPriceMap.get(`${vid}|${id}`)||null;
    return {...qt,vendorId:vid,vendorName:v?.name||'',vendorCity:v?.city||'',gstPercent,landedPrice,lastPoPrice:lastPo?.price??null,lastPoCode:lastPo?.code||null,vendorRating,fileId:qt.fileId||qt.attachmentIds?.[0]||null,productNote:qt.productNote||qt.notes||'',expired,blacklisted,eligible:!expired&&!blacklisted&&unitPrice>0};
   }).sort((a:Data,b:Data)=>(a.eligible===b.eligible?Number(a.unitPrice)-Number(b.unitPrice):a.eligible?-1:1));
   const eligible=quotes.filter(qt=>qt.eligible);
   const l1Price=eligible.length?Number(eligible[0].unitPrice):null;
   const maxPrice=eligible.length>1?Number(eligible[eligible.length-1].unitPrice):null;
   const enriched=quotes.map((qt:Data)=>{
    const up=Number(qt.unitPrice||0);
    const diffVsL1=l1Price!=null&&up>0?Number((up-l1Price).toFixed(2)):null;
    const diffVsL1Pct=l1Price&&up>0?Number((((up-l1Price)/l1Price)*100).toFixed(1)):null;
    return {...qt,isL1:qt.id===eligible[0]?.id,diffVsL1,diffVsL1Pct};
   });
   return {itemId:id,quotes:enriched,lowestQuoteId:eligible[0]?.id||null,l1Price,spread:l1Price!=null&&maxPrice!=null?Number((maxPrice-l1Price).toFixed(2)):0,spreadPct:l1Price&&maxPrice!=null?Number((((maxPrice-l1Price)/l1Price)*100).toFixed(1)):0,basis:'Unit price before tax/freight; blacklisted vendors and expired quotes excluded from L1'};
  });
 }
 if(root==='vendors'&&!p.id&&method==='POST'){
  if(typeof b.name==='string')b.name=b.name.trim();
  required(b,'name');
  if(b.gstin){
   const code=String(b.gstin).trim().toUpperCase();
   if(!isValidGstin(code))throw new BadRequestException('Invalid GSTIN');
   b.gstin=code;
   if(g.list('vendors').some(v=>String(v.gstin||'').trim().toUpperCase()===code))throw new ConflictException('A vendor with this GSTIN already exists');
  }
  if(g.list('vendors').some(v=>String(v.name||'').trim().toLowerCase()===b.name.toLowerCase()))throw new ConflictException('A vendor with this name already exists');
  if(String(b.status||'').toLowerCase()==='blacklisted'){g.admin();required(b,'reason');}
  const nextVendorCode=(existing:Data[])=>{
   let max=0;
   for(const v of existing){const m=String(v.code||'').match(/^V-(\d+)$/i);if(m)max=Math.max(max,Number(m[1]));}
   return `V-${String(Math.max(max,existing.length)+1).padStart(4,'0')}`;
  };
  const initialStatus=b.status||'Active';
  const statusHistory=[{status:initialStatus,reason:b.reason||'Created',at:new Date().toISOString(),by:g.actor.fullName||g.actor.id}];
  const vendorCode=b.code||nextVendorCode(g.list('vendors',undefined,true));
  return g.create('vendors',{...b,code:vendorCode,status:initialStatus,active:initialStatus.toLowerCase()!=='blacklisted',statusHistory,ownerId:b.ownerId||g.actor.employeeId||g.actor.id});
 }
 if(root==='vendors'&&p.id){
  const vendor=get(g,'vendors',p.id);
  if(!action&&method==='PATCH'){
   if(typeof b.name==='string'){
    b.name=b.name.trim();
    if(g.list('vendors').some(v=>v.id!==vendor.id&&String(v.name||'').trim().toLowerCase()===b.name.toLowerCase()))throw new ConflictException('A vendor with this name already exists');
   }
   if(b.gstin){
    const code=String(b.gstin).trim().toUpperCase();
    if(!isValidGstin(code))throw new BadRequestException('Invalid GSTIN');
    b.gstin=code;
    if(g.list('vendors').some(v=>v.id!==vendor.id&&String(v.gstin||'').trim().toUpperCase()===code))throw new ConflictException('A vendor with this GSTIN already exists');
   }
   if(b.status&&String(b.status).toLowerCase()==='blacklisted'&&String(vendor.status||'').toLowerCase()!=='blacklisted'){g.admin();required(b,'reason');}
   const statusHistory=b.status&&b.status!==vendor.status?[...(vendor.statusHistory||[]),{status:b.status,reason:b.reason||'',at:new Date().toISOString(),by:g.actor.fullName||g.actor.id}]:vendor.statusHistory;
   return g.update(vendor,{...b,...(b.status?{active:String(b.status).toLowerCase()!=='blacklisted',statusHistory}:{})});
  }
  if(['contacts','quotes','documents','ratings'].includes(action)||p.contactId||p.documentId){
   const childKind=path.includes('/contacts')?'vendor-contacts':path.includes('/documents')?'vendor-documents':'quotes';
   const childId=p.contactId||p.documentId;
   if(childId){const c=g.get(childKind,childId);if(c.parentId!==vendor.id)throw new BadRequestException('Parent mismatch');return method==='DELETE'?g.remove(c):g.update(c,b);}
   if(read)return list(childKind,q,vendor.id);
   if(childKind==='vendor-documents'&&b.expiresOn){
    const remindOn=plusDays(String(b.expiresOn).slice(0,10),-30);
    const dupTask=g.list('tasks').some(t=>t.vendorId===vendor.id&&t.documentTypeId===b.documentTypeId&&t.status!=='done');
    if(!dupTask&&remindOn>=today(g.timezone)){
     g.create('tasks',{title:`Renew vendor document · ${vendor.name}`,dueDate:remindOn,vendorId:vendor.id,documentTypeId:b.documentTypeId,automatic:true,status:'todo',ownerId:g.actor.employeeId||g.actor.id});
    }
   }
   if(childKind==='quotes'){
    const normItemName=String(b.itemName||'').trim();
    if(!b.itemId&&!normItemName)throw new BadRequestException('Select an item from the master or enter an item name');
    const resolvedItem=b.itemId?g.list('items').find(i=>i.id===b.itemId):null;
    const itemName=normItemName||resolvedItem?.name||'';
    const leadTimeText=String(b.leadTime??b.leadTimeText??'').trim();
    const leadTimeDaysRaw=b.leadTimeDays??(leadTimeText.match(/\d+/)?.[0]??undefined);
    const nowIso=new Date().toISOString();
    for(const old of g.list('quotes',vendor.id).filter(x=>!x.superseded&&((b.itemId&&x.itemId===b.itemId)||(!b.itemId&&String(x.itemName||'').trim().toLowerCase()===itemName.toLowerCase())))){
     g.update(old,{superseded:true,supersededAt:nowIso},false);
    }
    const extra={
     itemName,
     productNote:b.productNote??b.notes??'',
     superseded:false,
     ...(leadTimeText?{leadTime:leadTimeText}:(b.leadTimeDays!=null?{leadTime:`${b.leadTimeDays} days`}:{})),
     ...(leadTimeDaysRaw!=null?{leadTimeDays:String(leadTimeDaysRaw)}:{}),
    };
    return g.create(childKind,{...b,...extra,vendorId:vendor.id,ownerId:vendor.ownerId},vendor.id);
   }
   return g.create(childKind,{...b,vendorId:vendor.id,ownerId:vendor.ownerId},vendor.id);
  }
  if(action==='bank-details'){g.admin();if(read)return vendor.bankDetails?{...vendor.bankDetails,accountNumber:'****'+vendor.bankDetails.accountNumber?.slice(-4)}:null;return g.update(vendor,{bankDetails:b,version:b.version});}
  if(action==='status'){
   const nextStatus=String(b.statusId||'').trim();
   if(nextStatus.toLowerCase()==='blacklisted'){g.admin();required(b,'reason');}
   const note=String(b.note||'').trim();
   const reason=String(b.reason||'').trim();
   const statusHistory=[...(vendor.statusHistory||[]),{status:nextStatus,reason,...(note?{note}:{}),at:new Date().toISOString(),by:g.actor.fullName||g.actor.id}];
   const holdFields=nextStatus.toLowerCase()==='on hold'
    ? {holdReason:reason||null,holdNote:note||null,heldAt:new Date().toISOString(),heldBy:g.actor.fullName||g.actor.id}
    : {holdReason:null,holdNote:null,heldAt:null,heldBy:null};
   return g.update(vendor,{...b,status:nextStatus,active:nextStatus.toLowerCase()!=='blacklisted',statusHistory,...holdFields});
  }
  if(action==='performance'){
   const pos=g.list('purchase-orders').filter(x=>x.vendorId===vendor.id);
   const ratings=pos.flatMap(x=>g.list('po-ratings',x.id));
   const avgRating=ratings.length?Number((ratings.reduce((s,r)=>s+Number(r.rating||0),0)/ratings.length).toFixed(1)):null;
   const onTimeCount=ratings.filter(r=>r.onTime!==false).length;
   const onTimeDeliveryRate=ratings.length?Math.round((onTimeCount/ratings.length)*100):null;
   const qualityRejections=ratings.filter(r=>r.qualityRejected===true).length;
   const disputes=ratings.filter(r=>r.dispute===true).length;
   const respSamples=ratings.map(r=>Number(r.responseDays)).filter(n=>Number.isFinite(n)&&n>=0);
   const avgResponseDays=respSamples.length?Number((respSamples.reduce((s,n)=>s+n,0)/respSamples.length).toFixed(1)):null;
   const asOf=today(g.timezone);
   const vendorMap=new Map(g.list('vendors').map(v=>[v.id,v]));
   const activeQuotes=g.list('quotes').filter(qt=>!qt.superseded&&Number(qt.unitPrice)>0&&(!qt.validUntil||String(qt.validUntil).slice(0,10)>=asOf)&&String(qt.status||vendorMap.get(qt.vendorId||qt.parentId)?.status||'Active').toLowerCase()!=='blacklisted');
   const byItem=new Map<string,Data[]>();
   for(const qt of activeQuotes){const k=String(qt.itemId||'');if(!k)continue;if(!byItem.has(k))byItem.set(k,[]);byItem.get(k)!.push(qt);}
   let l1Count=0;
   for(const listQ of byItem.values()){
    listQ.sort((a,b)=>Number(a.unitPrice)-Number(b.unitPrice));
    if((listQ[0]?.vendorId||listQ[0]?.parentId)===vendor.id)l1Count++;
   }
   return {purchaseOrders:pos.length,ratings,averageRating:avgRating,onTimeDeliveryRate,totalDeliveries:ratings.length,lateDeliveries:ratings.length-onTimeCount,qualityRejections,avgResponseDays,l1Count,disputes};
  }
 }
 if(root==='purchase-orders'&&p.id&&action==='ratings'){get(g,'purchase-orders',p.id);const rating=Number(b.rating);if(!(Number.isFinite(rating)&&rating>=1&&rating<=5))throw new BadRequestException('Rating must be 1–5');return g.create('po-ratings',b,p.id);}
 if(root==='purchase-orders'&&method==='POST'&&!p.id){
  const vendor=get(g,'vendors',b.vendorId);
  const vendorStatus=String(vendor.status||'Active').toLowerCase();
  if(vendorStatus==='blacklisted')throw new BadRequestException('Cannot raise a Purchase Order for a blacklisted vendor');
  if(vendorStatus==='on hold')throw new BadRequestException('Cannot raise a Purchase Order for a vendor on hold until resumed');
  const todayStr=today(g.timezone);
  const mandatoryTypes=new Set(g.list('master:document-types').filter(dt=>dt.mandatory).map(dt=>dt.id));
  const expiredMandatory=g.list('vendor-documents',vendor.id).find(doc=>mandatoryTypes.has(doc.documentTypeId)&&doc.expiresOn&&String(doc.expiresOn).slice(0,10)<todayStr);
  if(expiredMandatory)throw new BadRequestException('Cannot raise PO: vendor has an expired mandatory document');
  required(b,'lines');
  const existingPos=g.list('purchase-orders');
  const year=todayStr.slice(0,4);
  const poCode=`PO-${year}-${String(existingPos.length+1).padStart(4,'0')}`;
  const subTotal=(b.lines||[]).reduce((sum:number,l:Data)=>sum+(Number(l.quantity)||0)*(Number(l.unitPrice)||0),0);
  const gstAmount=Math.round((b.lines||[]).reduce((sum:number,l:Data)=>sum+(Number(l.quantity)||0)*(Number(l.unitPrice)||0)*((Number(l.gstPercent ?? 18)||0)/100),0)*100)/100;
  const grandTotal=Number((subTotal+gstAmount).toFixed(2));
  const firstItemId=b.lines?.[0]?.itemId;
  const matchingQuote=firstItemId?g.list('quotes',vendor.id).find(qt=>!qt.superseded&&qt.itemId===firstItemId):null;
  const leadDays=Math.max(1,Number(matchingQuote?.leadTimeDays||vendor.leadTimeDays||7));
  const dueDate=String(b.expectedDeliveryDate||plusDays(todayStr,leadDays)).slice(0,10);
  const po=g.create('purchase-orders',{...b,code:poCode,poDate:todayStr,expectedDeliveryDate:dueDate,subTotal,gstAmount,grandTotal,status:'draft',ownerId:g.actor.employeeId||g.actor.id});
  const deliveryTask=g.create('tasks',{title:`PO Delivery · ${poCode} · ${vendor.name}`,dueDate,purchaseOrderId:po.id,vendorId:vendor.id,leadId:b.leadId||undefined,automatic:true,status:'todo',ownerId:g.actor.employeeId||g.actor.id});
  return g.update(po,{deliveryTaskId:deliveryTask.id},false);
 }
 if(path==='/reminders'&&read){
  let rows=permitted(g,'reminders');
  if(q.entityType)rows=rows.filter(r=>r.entityType===q.entityType);
  if(q.entityId)rows=rows.filter(r=>r.entityId===q.entityId);
  if(q.status)rows=rows.filter(r=>r.status===q.status);
  if(q.scheduledFrom)rows=rows.filter(r=>String(r.scheduledAt||r.createdAt||'').slice(0,10)>=String(q.scheduledFrom).slice(0,10));
  if(q.scheduledTo)rows=rows.filter(r=>String(r.scheduledAt||r.createdAt||'').slice(0,10)<=String(q.scheduledTo).slice(0,10));
  return listResult(rows,q);
 }
 if(path==='/reminders'&&method==='POST'){get(g,b.entityType,b.entityId);return reminder(g,b);}
 if(path==='/reminders/{id}'&&read){
  const r=get(g,'reminders',p.id);
  return {...r,deliveries:g.list('notification-deliveries',r.id),jobs:g.list('jobs').filter(j=>j.payload?.reminderId===r.id).map(j=>({id:j.id,status:j.status,error:j.error,attempts:j.attempts}))};
 }
 if(root==='reminders'&&action==='cancel'){
  const r=get(g,'reminders',p.id);
  for(const j of g.list('jobs').filter(j=>j.type==='reminder'&&j.payload?.reminderId===r.id&&j.status==='queued')){
   g.update(j,{status:'cancelled'},false);
  }
  return g.update(r,{status:'cancelled',version:b.version});
 }
 if(root==='announcements'&&p.id){
  if(action==='publish')return publish(g,p.id,b);
  const a=get(g,'announcements',p.id);
  if(action==='schedule'){g.admin();if(new Date(b.scheduledAt)<=new Date())throw new BadRequestException('Schedule must be future');g.update(a,{status:'scheduled',scheduledAt:b.scheduledAt,version:b.version});queue(g,'scheduled-announcement',{announcementId:a.id,scheduledAt:b.scheduledAt});return a;}
  if(action==='cancel-schedule'){
   g.admin();
   for(const j of g.list('jobs').filter(j=>j.type==='scheduled-announcement'&&j.payload?.announcementId===a.id&&j.status==='queued')){
    g.update(j,{status:'cancelled'},false);
   }
   return g.update(a,{status:'draft',scheduledAt:null,version:b.version});
  }
  if(action==='read'){const recipient=g.list('announcement-recipients',a.id).find(r=>r.employeeId===g.actor.employeeId);if(!recipient)throw new ForbiddenException();return g.update(recipient,{readAt:new Date().toISOString()},false);}
  if(action==='read-status'){g.admin();return list('announcement-recipients',q,a.id);}
  if(action==='deliveries'){g.admin();return list('notification-deliveries',q,a.id);}
  if(action==='remind-unread'){g.admin();return queue(g,'remind-unread',{announcementId:a.id,...b});}
 }
 if(root==='comments'&&!p.id&&read){
  let rows=permitted(g,'comments');
  if(q.entityType)rows=rows.filter(c=>c.entityType===q.entityType);
  if(q.entityId)rows=rows.filter(c=>c.entityId===q.entityId);
  if(q.internal==='true'||q.internal===true)rows=rows.filter(c=>c.internal===true);
  else if(q.internal==='false'||q.internal===false)rows=rows.filter(c=>!c.internal);
  rows=rows.map(comment=>({...comment,reactions:g.list('reactions',comment.id)}));
  return listResult(rows,q);
 }
 if(root==='comments'&&p.id){
  const c=get(g,'comments',p.id);
  if(action==='pin'){
   if(!isManagerOrAdmin(g.actor.roleCode))throw new ForbiddenException('Only managers and admins can pin comments');
   if(typeof b.pinned!=='boolean')throw new BadRequestException('Pinned state is required');
   return g.update(c,{pinned:b.pinned,version:b.version});
  }
  if(path.includes('/reactions')){
   const code=p.reactionCode||b.reactionCode;const existing=g.list('reactions',c.id).find(r=>r.code===code&&r.createdBy===g.actor.id);
   if(method==='DELETE'){if(existing)g.remove(existing);return {removed:true};}
   return existing||g.create('reactions',{code},c.id);
  }
  if(method==='PATCH'&&b.internal===true&&!isManagerOrAdmin(g.actor.roleCode)){
   throw new ForbiddenException('Only managers and admins can mark internal notes');
  }
 }
 if(root==='comments'&&method==='POST'&&!p.id||root==='notes'&&method==='POST'&&!p.id){
  const isStandaloneNote=root==='notes'&&(!b.entityType||b.entityType==='general');
  const parent=!isStandaloneNote?get(g,b.entityType,b.entityId):null;
  if(b.internal===true&&!isManagerOrAdmin(g.actor.roleCode))throw new ForbiddenException('Only managers and admins can create internal notes');
  if(!b.text&&!b.attachmentIds?.length&&!b.voiceFileId)throw new BadRequestException('Text or attachment required');
  let parentComment:Data|null=null;
  if(root==='comments'&&b.parentCommentId){parentComment=get(g,'comments',b.parentCommentId);if(parentComment.entityType!==b.entityType||parentComment.entityId!==b.entityId)throw new BadRequestException('Reply must belong to the same record as its parent comment');}
  const activeEmps=g.list('employees').filter(e=>e.active!==false);
  const roleById=new Map(g.list('roles').map(r=>[r.id,String(r.code||r.name||'')]));
  const isEmpManagerOrAdmin=(emp:Data)=>isManagerOrAdmin(emp.roleCode||roleById.get(emp.roleId));
  const rawMentions=Array.isArray(b.mentionedUserIds)?b.mentionedUserIds:[];
  const mentionedIds=new Set<string>();
  for(const mid of rawMentions){
   const emp=activeEmps.find(e=>e.id===mid||e.userId===mid);
   if(emp)mentionedIds.add(emp.id);
  }
  if(root==='comments'&&typeof b.text==='string'&&b.text.includes('@')){
   const lowerText=b.text.toLowerCase();
   for(const emp of activeEmps){
    const name=String(emp.fullName||'').trim();
    if(name.length>=2&&lowerText.includes(`@${name.toLowerCase()}`))mentionedIds.add(emp.id);
   }
  }
  const created=g.create(root,{...b,authorName:g.actor.fullName,entityType:isStandaloneNote?'general':b.entityType,entityId:isStandaloneNote?(b.entityId||'general'):b.entityId,...(root==='comments'?{mentionedUserIds:[...mentionedIds]}:{}),ownerId:g.actor.employeeId||g.actor.id},isStandaloneNote?'general':b.entityId);
  if(root==='comments'&&parent){
   const selfIds=new Set([g.actor.id,g.actor.employeeId].filter(Boolean));
   const parentLabel=parent.title||parent.companyName||parent.code||b.entityType;
   const snippet=String(b.text||'Shared an attachment').replace(/\*\*/g,'').trim().slice(0,140);
   const notified=new Set<string>();
   for(const empId of mentionedIds){
    const emp=activeEmps.find(e=>e.id===empId);
    if(!emp||selfIds.has(emp.id)||(emp.userId&&selfIds.has(emp.userId)))continue;
    if(b.internal===true&&!isEmpManagerOrAdmin(emp))continue;
    notified.add(emp.id);
    g.create('notifications',{title:`${g.actor.fullName} mentioned you`,message:`${parentLabel}: ${snippet}`,recipientIds:[emp.id],entityType:b.entityType,entityId:b.entityId,commentId:created.id,eventKey:'t_ment',type:'mention',notificationType:'mention',urgent:false,ownerId:emp.id});
   }
   if(parentComment){
    const replyEmp=activeEmps.find(e=>e.id===parentComment!.ownerId||e.userId===parentComment!.createdBy);
    if(replyEmp&&!selfIds.has(replyEmp.id)&&(!replyEmp.userId||!selfIds.has(replyEmp.userId))&&!notified.has(replyEmp.id)){
     if(!(b.internal===true&&!isEmpManagerOrAdmin(replyEmp))){
      g.create('notifications',{title:`${g.actor.fullName} replied to your comment`,message:`${parentLabel}: ${snippet}`,recipientIds:[replyEmp.id],entityType:b.entityType,entityId:b.entityId,commentId:created.id,eventKey:'t_ment',type:'comment-reply',notificationType:'comment-reply',urgent:false,ownerId:replyEmp.id});
     }
    }
   }
  }
  return created;
 }
 if(path==='/notifications/{id}/read'){const r=get(g,'notifications',p.id);return g.update(r,{readAt:new Date().toISOString()},false);}
 if(root==='trash'){
  g.admin();if(read)return p.id?g.rows.find(x=>x.id===p.id&&x.deletedAt):listResult(g.rows.filter(x=>x.deletedAt),q);
  const r=g.rows.find(x=>x.id===p.id&&x.deletedAt);if(!r)throw new BadRequestException('Trash entry not found');changedVersion(r,{version:b.version||q.version});
  if(method==='DELETE'){g.purge(r);return {purged:true};}
  const restored=g.restore(r);if(r.kind==='leads')for(const t of g.rows.filter(x=>x.kind==='tasks'&&x.leadId===r.id&&x.deletedAt))g.restore(t);return restored;
 }
 if(root==='settings'){
  g.admin();const section=path.split('/')[2];
  if(path.includes('credentials')&&method==='PUT'){
   const rawChannel=String(p.channel||path.split('/')[3]||'').toLowerCase();
   const channelName=rawChannel==='email'?'Email':rawChannel==='whatsapp'?'WhatsApp':'';
   if(!channelName)throw new BadRequestException('Channel must be email or whatsapp');
   const provider=String(b.provider||(channelName==='Email'?'smtp':'whatsapp_cloud')).trim().toLowerCase();
   const vals=(b.credentialValues&&typeof b.credentialValues==='object'?b.credentialValues:b) as Data;
   const credCode=`channel-credentials:${channelName}`;
   const existingCred=g.setting(credCode);
   let existingSecret:Data={};
   if(existingCred?.secret){try{existingSecret=decrypt(existingCred.secret)||{};}catch{existingSecret={};}}
   const channelsSetting=g.setting('channels');
   if(channelName==='Email'){
    const isZoho=provider==='zoho_mail'||provider==='zoho';
    const host=String(vals.host||(isZoho?'smtp.zoho.in':existingSecret.host||'')).trim();
    const port=Number(vals.port||(isZoho?465:existingSecret.port||587));
    const secure=vals.secure!==undefined?Boolean(vals.secure):port===465;
    const user=String(vals.user||vals.username||vals.email||existingSecret.user||'').trim();
    const password=String(vals.password||vals.appPassword||existingSecret.password||'').trim();
    const from=String(vals.from||vals.fromEmail||channelsSetting?.fromEmail||existingSecret.from||user||'').trim();
    if(!host||!user)throw new BadRequestException('SMTP host and username/email are required');
    if(!password)throw new BadRequestException('SMTP password or app password is required');
    const secret=encrypt({provider,host,port,secure,user,password,from});
    const payload={code:credCode,channel:channelName,provider,host,port,secure,user,from,secret};
    if(existingCred.id)g.update(existingCred as any,payload,false);else g.create('settings',payload);
    const meta={emailConfigured:true,emailProvider:provider,emailHost:host,emailPort:port,emailSecure:secure,emailUser:user};
    if(channelsSetting.id)g.update(channelsSetting as any,meta,false);else g.create('settings',{...meta,code:'channels'});
    return {channel:'email',provider,host,port,secure,user,from,configured:true};
   }else{
    const apiVersion=String(vals.apiVersion||existingSecret.apiVersion||'v20.0').trim();
    const phoneNumberId=String(vals.phoneNumberId||existingSecret.phoneNumberId||'').trim();
    const token=String(vals.token||vals.accessToken||existingSecret.token||'').trim();
    const templateName=String(vals.templateName||existingSecret.templateName||'').trim();
    const language=String(vals.language||existingSecret.language||'en').trim();
    if(!phoneNumberId||!token)throw new BadRequestException('WhatsApp phoneNumberId and access token are required');
    const secret=encrypt({provider,apiVersion,phoneNumberId,token,templateName,language});
    const payload={code:credCode,channel:channelName,provider,apiVersion,phoneNumberId,templateName,language,secret};
    if(existingCred.id)g.update(existingCred as any,payload,false);else g.create('settings',payload);
    const meta={whatsappConfigured:true,whatsappPhoneNumberId:phoneNumberId};
    if(channelsSetting.id)g.update(channelsSetting as any,meta,false);else g.create('settings',{...meta,code:'channels'});
    return {channel:'whatsapp',provider,phoneNumberId,configured:true};
   }
  }
  if(action==='test'&&method==='POST'){
   const rawChannel=String(p.channel||b.channel||path.split('/')[3]||'').toLowerCase();
   const channelName=rawChannel==='email'?'Email':rawChannel==='whatsapp'?'WhatsApp':'';
   if(!channelName)throw new BadRequestException('Channel must be email or whatsapp');
   const actorEmail=g.actor.employeeId?(g.list('employees').find(e=>e.id===g.actor.employeeId)?.workEmail||''):'';
   const recipient=String(b.recipient||actorEmail||'').trim();
   if(!recipient)throw new BadRequestException('Recipient is required');
   const cred=g.setting(`channel-credentials:${channelName}`);
   let config:any=null;
   if(cred?.secret){try{config=decrypt(cred.secret);}catch{config=null;}}
   if(!config&&channelName==='Email'&&process.env.SMTP_HOST&&process.env.SMTP_USER&&process.env.SMTP_PASS){
    const port=Number(process.env.SMTP_PORT||587);
    config={host:process.env.SMTP_HOST,port,secure:process.env.SMTP_SECURE==='true'||port===465,user:process.env.SMTP_USER,password:process.env.SMTP_PASS,from:process.env.SMTP_FROM||process.env.SMTP_USER};
   }
   if(!config)throw new BadRequestException(`Configure ${channelName} credentials before sending a test message`);
   const channelsSetting=g.setting('channels');
   if(channelName==='Email'){
    const rawFrom=channelsSetting?.fromEmail||config.from||config.user;
    const senderName=channelsSetting?.senderName?String(channelsSetting.senderName).replace(/"/g,''):'';
    config={...config,from:senderName&&rawFrom&&!String(rawFrom).includes('<')?`"${senderName}" <${rawFrom}>`:rawFrom};
   }else if(b.templateCode&&!config.templateName){
    config={...config,templateName:b.templateCode};
   }
   const subject=String(b.subject||'Clear Energy Grid — Test Email');
   const body=String(b.message||`This is a test ${channelName} notification from Clear Energy Grid.`);
   return sendProvider(channelName,recipient,subject,body,config)
    .then(messageId=>({sent:true,channel:rawChannel,recipient,messageId:messageId||null}))
    .catch(err=>{throw new BadRequestException(err?.message||`${channelName} delivery failed`);});
  }
  if(section==='leave-policy'){
   if(read)return list('leave-policies');
   const existing=g.list('leave-policies').find(x=>x.leaveTypeId===p.leaveTypeId&&x.effectiveFrom===b.effectiveFrom);return existing?g.update(existing,b):g.create('leave-policies',{...b,leaveTypeId:p.leaveTypeId});
  }
  if(section==='numbering'&&p.documentType){const code='numbering:'+p.documentType;const current=g.setting(code);return current.id?g.update(current as any,b):g.create('settings',{...b,code});}
  const r=g.setting(section);
  if(read){
   if(section==='channels'){
    const emailCred=g.setting('channel-credentials:Email');
    const waCred=g.setting('channel-credentials:WhatsApp');
    return {
     ...r,
     emailConfigured:Boolean(emailCred?.secret||(process.env.SMTP_HOST&&process.env.SMTP_USER&&process.env.SMTP_PASS)),
     emailProvider:emailCred?.provider||r.emailProvider||(process.env.SMTP_HOST?'smtp':''),
     emailHost:emailCred?.host||r.emailHost||'',
     emailPort:emailCred?.port||r.emailPort||'',
     emailSecure:emailCred?.secure??r.emailSecure??true,
     emailUser:emailCred?.user||r.emailUser||'',
     whatsappConfigured:Boolean(waCred?.secret),
     whatsappPhoneNumberId:waCred?.phoneNumberId||r.whatsappPhoneNumberId||'',
    };
   }
   return r;
  }
  return r.id?g.update(r as any,b):g.create('settings',{...b,code:section});
 }
 if(path==='/roles/{id}/permissions'){
  g.admin();const r=g.get('roles',p.id);if(read)return r.permissions||[];
  const modules=new Set<string>();for(const grant of b.permissions||[]){if(!publicKinds.includes(grant.moduleCode))throw new BadRequestException('Unknown permission module: '+grant.moduleCode);if(modules.has(grant.moduleCode))throw new BadRequestException('Duplicate permission module: '+grant.moduleCode);modules.add(grant.moduleCode);}
  return g.update(r,b);
 }
 if(path==='/reporting-timings/{employeeId}')return changeReportingTimings(g,b.effectiveFrom,[{employeeId:p.employeeId,version:b.version,changes:{startTime:b.startTime,endTime:b.endTime,graceMinutes:b.graceMinutes,workingDays:b.workingDays}}]);
 if(path==='/price-bases/effective'){const row=effectivePrice(g.list('price-bases'),q.asOfDate);if(!row)throw new BadRequestException('No effective price record');return row;}
 if(root==='follow-up-rules'&&p.stageId&&method==='PUT'){
  g.admin();
  g.get('master:lead-stages',p.stageId);
  const intervalRaw=b.intervalDays;
  const intervalDays=intervalRaw===undefined||intervalRaw===null||intervalRaw===''?undefined:Number(intervalRaw);
  if(intervalDays===undefined||!Number.isInteger(intervalDays)||intervalDays<0)throw new BadRequestException('intervalDays must be a non-negative integer');
  const r=g.list(root).find(r=>r.stageId===p.stageId);
  return r?g.update(r,{...b,intervalDays}):g.create(root,{...b,intervalDays,stageId:p.stageId});
 }
 if(action==='recalculate'){
  g.admin();const leads=g.list('leads').filter(l=>(!b.leadTypeId||l.leadTypeId===b.leadTypeId)&&(!b.leadIds?.length||b.leadIds.includes(l.id)));const results=leads.map(l=>{try{const c=calculate(g,l);g.update(l,{calculation:c,score:c.score,priorityBand:c.priorityBand},false);return {id:l.id,ok:true};}catch(e:any){return {id:l.id,ok:false,error:e.message};}});return {results};
 }
 if(path==='/proposals/sizing-preview'){
  const fuel=b.fuelId?g.get('master:fuels',b.fuelId):null;
  const raw=`${fuel?.code||''} ${fuel?.name||''} ${b.fuelCode||''}`.toUpperCase();
  const normCode=/TYRE|PYROLYSIS/.test(raw)?'TYRE':(/\bLDO\b|LIGHT.?DIESEL/.test(raw)?'LDO':(/\bHSD\b|HIGH.?SPEED.?DIESEL/.test(raw)?'HSD':(/\bFO\b|FURNACE/.test(raw)?'FO':String(b.fuelCode||fuel?.code||'FO').toUpperCase())));
  return proposalSizing({...b,fuelId:fuel?.id||b.fuelId,fuelCode:normCode},g);
 }
 if(path==='/proposals/calculation-preview')return calculateProposal(g,b);
 if(path==='/proposals/from-lead/{leadId}'){
  const lead=get(g,'leads',p.leadId);g.get('proposal-templates',b.templateId);
  const allowed=['companyName','address','plantTypeId','equipment','fuelId','dailyConsumption','monthlyConsumption','operatingHoursPerDay','workingDaysPerMonth','customerFuelPrice','tenureYears'];
  const data=Object.fromEntries(allowed.filter(key=>lead[key]!=null).map(key=>[key,lead[key]]));
  const createdProposal=g.create('proposals',{...data,attention:lead.contactName,templateId:b.templateId,leadId:lead.id,status:'draft',code:null,ownerId:lead.ownerId});
  emitWhatsappBusinessEvent(g.actor.organizationId,'proposal.created',{entityId:createdProposal.id,entityType:'proposals',recipientPhone:lead.phone||null,variables:{client_name:lead.contactName||lead.companyName||'',company_name:lead.companyName||'',proposal_number:createdProposal.code||createdProposal.id,proposal_title:createdProposal.title||lead.companyName||'Proposal'}});
  return createdProposal;
 }
 if(root==='proposals'&&p.id){
  const proposal=get(g,'proposals',p.id);
  if(action==='versions'){if(read)return list('proposal-versions',q,proposal.id);changedVersion(proposal,b);return g.create('proposal-versions',{snapshot:proposal,changeNote:b.changeNote},proposal.id);}
  if(p.versionId){const v=g.get('proposal-versions',p.versionId);if(v.parentId!==proposal.id)throw new BadRequestException('Version mismatch');return v;}
  if(action==='recalculate'){changedVersion(proposal,b);return g.update(proposal,{calculation:calculateProposal(g,{...proposal,...b})},false);}
 }
 if(root==='dashboard')return dashboardData(g,q);
 if(root==='today'){
  const date=String(q.date||today(g.timezone));
  const officeId=q.officeId?String(q.officeId):'';
  const allEmployees=permitted(g,'employees').filter(row=>row.active!==false);
  const empById=new Map(allEmployees.map(e=>[e.id,e]));
  const employees=allEmployees.filter(row=>!officeId||row.officeId===officeId);
  const empIds=new Set(employees.map(e=>e.id));
  const allLeads=permitted(g,'leads');
  const leadById=new Map(allLeads.map(l=>[l.id,l]));
  const leadOffice=(lead?:Data)=>lead?.officeId||empById.get(lead?.ownerId)?.officeId||'';
  const leads=allLeads.filter(lead=>!officeId||leadOffice(lead)===officeId);
  const tasks=permitted(g,'tasks').filter(task=>{
   if(!officeId)return true;
   const linked=leadById.get(task.leadId||task.followUpOf);
   const taskOffice=task.officeId||leadOffice(linked)||empById.get(task.ownerId||task.assigneeIds?.[0])?.officeId||'';
   return taskOffice===officeId;
  });
  const dueTasks=tasks.filter(x=>x.status!=='done'&&x.dueDate&&x.dueDate<=date);
  const openLeads=leads.filter(lead=>!stageOf(g,lead.stageId).closesLead);
  const dueFollowups=openLeads.filter(lead=>lead.followUpDate&&lead.followUpDate<=date);
  const leaveRows=permitted(g,'leave-requests').filter(row=>!officeId||empIds.has(row.employeeId));
  const pendingLeaves=leaveRows.filter(row=>row.status==='Pending');
  const appeals=leaveRows.filter(row=>row.status==='Appealed');
  const attendanceRows=employees.map(employee=>({employee,result:attendance(g,employee,date)}));
  const lateAttendance=attendanceRows.filter(row=>row.result.status==='late');
  const localDateKey=(iso:any)=>{if(!iso)return '';try{return new Intl.DateTimeFormat('en-CA',{timeZone:g.timezone}).format(new Date(iso));}catch{return String(iso).slice(0,10);}};
  const todayEmployeeReminders=new Map<string,Data>();
  const todayTaskReminders=new Map<string,Data>();
  for(const rem of g.list('reminders')){
   if(rem.deletedAt||['cancelled','stopped','failed'].includes(String(rem.status||'')))continue;
   if(localDateKey(rem.createdAt)!==date)continue;
   if(rem.entityType==='employees'&&/check[\s-]*in/i.test(String(rem.message||''))){
    const prev=todayEmployeeReminders.get(rem.entityId);
    if(!prev||String(rem.createdAt||'')>=String(prev.createdAt||''))todayEmployeeReminders.set(rem.entityId,rem);
   }else if(rem.entityType==='tasks'){
    const prev=todayTaskReminders.get(rem.entityId);
    if(!prev||String(rem.createdAt||'')>=String(prev.createdAt||''))todayTaskReminders.set(rem.entityId,rem);
   }
  }
  const enrichTaskReminder=(task:Data):Data=>{
   const match=todayTaskReminders.get(task.id);
   return {...task,reminded:Boolean(match),remindedAt:match?.createdAt||null,reminder:match?{id:match.id,status:match.status,createdAt:match.createdAt}:null};
  };
  const enrichedDueTasks=dueTasks.map(enrichTaskReminder);
  const remindedTaskIdsToday=[...todayTaskReminders.keys()];
  const absences=attendanceRows.filter(row=>row.result.status==='absent').map(row=>{
   const match=todayEmployeeReminders.get(row.employee?.id);
   return {...row,reminded:Boolean(match),remindedAt:match?.createdAt||null,reminder:match?{id:match.id,status:match.status,createdAt:match.createdAt}:null};
  });
  const remindedEmployeeIdsToday=[...todayEmployeeReminders.keys()];
  const pendingItemRequests=permitted(g,'item-requests').filter(row=>row.status==='pending'&&(!officeId||empIds.has(row.requesterId||row.ownerId)));
  const inventoryApprovals=permitted(g,'inventory-movements').filter(row=>['pending','requested'].includes(row.status));
  const pendingRegularisations=permitted(g,'attendance-regularisations').filter(row=>row.status==='Pending'&&(!officeId||empIds.has(row.employeeId)));
  const pendingCompOff=permitted(g,'comp-off-claims').filter(row=>row.status==='Pending'&&(!officeId||empIds.has(row.employeeId)));
  const announcements=permitted(g,'announcements').filter(row=>!['draft','archived','rejected'].includes(String(row.status||'').toLowerCase()));
  const nextDate=plusDays(date,14);
  const upcomingAnnouncements=announcements.filter(row=>{const at=String(row.scheduledAt||row.publishAt||row.createdAt||'').slice(0,10);return at>=date&&at<=nextDate;}).sort((a,b)=>String(a.scheduledAt||a.publishAt||a.createdAt||'').localeCompare(String(b.scheduledAt||b.publishAt||b.createdAt||'')));
  const upcomingHolidays=permitted(g,'holidays').filter(row=>row.date>=date&&row.date<=nextDate).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  const activeVisits=permitted(g,'visits').filter(row=>!row.checkOutAt&&row.status==='active'&&(!officeId||empIds.has(row.employeeId)));
  const masterRows=(kind:string)=>g.list('master:'+kind).filter(row=>row.active!==false);
  const actorIds=new Set([g.actor.id,g.actor.employeeId].filter(Boolean));
  const myTasks=enrichedDueTasks.filter(task=>(task.assigneeIds||[]).some((id:string)=>actorIds.has(id))||actorIds.has(task.ownerId));
  const myFollowups=dueFollowups.filter(lead=>actorIds.has(lead.ownerId));
  const dashboard=dashboardData(g,{range:'today',...(officeId?{officeId}:{})});
  return {
   ...dashboard,date,
   leads:{total:leads.length,open:openLeads.length},
   tasks:{total:tasks.length,due:enrichedDueTasks.length,myDue:myTasks.length},
   dueTasks:enrichedDueTasks,myTasks,dueFollowups,myFollowups,remindedTaskIdsToday,
   announcements,pendingLeaves,appeals,lateAttendance,absences,remindedEmployeeIdsToday,
   attendance:attendanceRows,
   upcomingAnnouncements,upcomingHolidays,activeVisits,
   employees,offices:permitted(g,'offices'),leadRows:leads,items:permitted(g,'items'),categories:masterRows('item-categories'),subcategories:masterRows('item-subcategories'),units:masterRows('units'),taxRates:masterRows('tax-rates'),leaveTypes:masterRows('leave-types'),priorities:masterRows('task-priorities'),
   pendingItemRequests,inventoryApprovals,pendingRegularisations,pendingCompOff,
  };
 }
 if(root==='search'){required(q,'q');return listResult(g.rows.filter(r=>!r.deletedAt&&canSee(g,r)&&!['settings','jobs','files'].includes(r.kind)),{...q,search:q.q});}
 if(action==='export'||action==='documents')return unsupported('Document/export worker is not implemented in this build');
 if(path.includes('/import/'))return unsupported('Validated import preview/commit workers are not implemented in this build');
 if(root==='files'||root==='webhooks'||root==='reports'||root==='activity'||root==='notification-deliveries'||root==='jobs'&&read)return unsupported('This endpoint needs a dedicated handler; see implementation status');
 if(root==='inventory'&&action==='challan')return unsupported('Delivery challan renderer is not implemented in this build');
 if(root==='employees'&&['invite','revoke-sessions','access'].includes(action))return unsupported('Identity provisioning actions need a dedicated handler');
 if(root==='offices'&&['POST','PATCH'].includes(method)){
  g.admin();
  if(method==='POST')required(b,'name');
  if(b.name!==undefined){
   const trimmed=String(b.name).trim();
   if(!trimmed)throw new BadRequestException('Office name is required');
   if(g.list('offices').some(o=>o.id!==p.id&&String(o.name||'').trim().toLowerCase()===trimmed.toLowerCase()))throw new ConflictException('Office name already exists');
  }
  if(b.stateId)g.get('master:states',b.stateId);
  if(b.timezone){
   try{Intl.DateTimeFormat(undefined,{timeZone:String(b.timezone)});}
   catch{throw new BadRequestException('Invalid timezone identifier');}
  }
  if(p.id){
   const row=get(g,'offices',p.id);
   changedVersion(row,b);
   return g.update(row,b);
  }
  return g.create('offices',{...b,active:b.active!==false});
 }
 if(root==='offices'&&p.id&&method==='DELETE'){
  g.admin();
  const office=g.get('offices',p.id);
  changedVersion(office as any,{version:q.version});
  const assigned=g.list('employees').filter(employee=>employee.officeId===office.id);
  if(assigned.length)throw new BadRequestException('Move or unlink assigned employees (including historical staff) before deleting this office; deactivate it instead');
  return g.remove(office as any);
 }
 if(publicKinds.includes(root)){
  if(p.id){
   const r=get(g,root,p.id);
   if(read)return root==='leads'?projectLeadCalculation(g,r):r;
   if(method==='DELETE'){changedVersion(r,{version:q.version});return g.remove(r);}
   if(method==='PATCH'){
    if(root==='notes'&&b.internal===true&&!isManagerOrAdmin(g.actor.roleCode))throw new ForbiddenException('Only managers and admins can mark internal notes');
    const updated=g.update(r,b);
    if(root==='proposals'){
     syncProposalWithLead(g,updated);
     emitWhatsappBusinessEvent(g.actor.organizationId,'proposal.updated',{entityId:updated.id,entityType:'proposals',variables:{company_name:updated.companyName||'',client_name:updated.attention||updated.companyName||'',proposal_number:updated.code||updated.id}});
     if(b.status&&['sent','approved','rejected','expired'].includes(String(b.status).toLowerCase())){
      emitWhatsappBusinessEvent(g.actor.organizationId,`proposal.${String(b.status).toLowerCase()}`,{entityId:updated.id,entityType:'proposals',variables:{company_name:updated.companyName||'',client_name:updated.attention||updated.companyName||'',proposal_number:updated.code||updated.id}});
     }
    }
    return updated;
   }
  }
  if(read)return list(root);
  if(method==='POST'){
   const created=g.create(root,{...b,ownerId:b.ownerId||g.actor.employeeId||g.actor.id,...(root==='announcements'?{status:'draft'}:{})});
   if(root==='proposals'){
    syncProposalWithLead(g,created);
    emitWhatsappBusinessEvent(g.actor.organizationId,'proposal.created',{entityId:created.id,entityType:'proposals',variables:{company_name:created.companyName||'',client_name:created.attention||created.companyName||'',proposal_number:created.code||created.id}});
   }
   return created;
  }
 }
 return unsupported('No implementation exists for this operation yet');
}
