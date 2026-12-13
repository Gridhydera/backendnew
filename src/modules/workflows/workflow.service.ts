import {BadRequestException,ConflictException} from '@nestjs/common';
import {Graph,required,today,plusDays,changedVersion,finite,positive} from '../../common/graph';
import {zonedTime} from '../../common/clock';
import {Data,RecordRow} from '../../common/types';
import {syncFollowUp,stageOf} from '../leads/leads.service';
function workingDays(g:Graph,employeeId:string,from:string,to:string,half=false){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to)))throw new BadRequestException('Valid dates required');
 if(to<from)throw new BadRequestException('End date precedes start date');
 if((Date.parse(to)-Date.parse(from))/864e5>366)throw new BadRequestException('Date range too large');
 const employee=g.get('employees',employeeId);
 const schedule=g.list('reporting-timings').find(x=>x.employeeId===employeeId);
 let count=0;
 for(let d=from;d<=to;d=plusDays(d,1)){
  const weekday=new Date(d+'T12:00:00Z').getUTCDay();
  if((schedule?.workingDays||[1,2,3,4,5,6]).includes(weekday)&&!g.list('holidays').some(h=>h.date===d&&(!h.officeIds?.length||h.officeIds.includes(employee.officeId))))count++;
  if(count>366)throw new BadRequestException('Date range too large');
 }
 if(half){if(from!==to)throw new BadRequestException('Half day must be a single day');return count?0.5:0;}return count;
}
export function balance(g:Graph,employeeId:string,date=today(g.timezone)){
 const year=date.slice(0,4);
 return g.list('master:leave-types').map(type=>{
  const policy=g.list('leave-policies').filter(p=>p.leaveTypeId===type.id&&p.effectiveFrom<=date).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  const annual=Number(policy?.annualEntitlement||0);
  const entitlement=String(policy?.accrualMethod||'yearly').toLowerCase().includes('month')?Math.floor(annual/12*Number(date.slice(5,7))*100)/100:annual;
  const previousYear=String(Number(year)-1);
  const previousUsed=g.list('leave-requests').filter(l=>l.employeeId===employeeId&&l.leaveTypeId===type.id&&['Approved','Re-approved'].includes(l.status)&&l.fromDate.startsWith(previousYear)).reduce((sum,l)=>sum+Number(l.days),0);
  const carryForward=type.code==='CompOff'?0:Math.min(Number(policy?.carryForwardLimit||0),Math.max(0,annual-previousUsed));
  const used=g.list('leave-requests').filter(l=>l.employeeId===employeeId&&l.leaveTypeId===type.id&&['Approved','Re-approved'].includes(l.status)&&(type.code==='CompOff'||l.fromDate.startsWith(year))).reduce((s,l)=>s+Number(l.days),0);
  const credit=type.code==='CompOff'?g.list('comp-off-claims').filter(c=>c.employeeId===employeeId&&c.status==='Approved').reduce((s,c)=>s+Number(c.creditDays),0):0;
  return {leaveTypeId:type.id,entitlement,carryForward,credit,used,remaining:entitlement+carryForward+credit-used};
 });
}
export function createLeave(g:Graph,b:Data){
 required(b,'leaveTypeId','fromDate','toDate','reason');
 const employeeId=g.actor.employeeId;if(!employeeId)throw new BadRequestException('Link this account to an employee');
 g.get('master:leave-types',b.leaveTypeId);
 if(g.list('leave-requests').some(l=>l.employeeId===employeeId&&!['Rejected','Cancelled'].includes(l.status)&&l.fromDate<=b.toDate&&l.toDate>=b.fromDate))throw new ConflictException('Leave overlaps an existing request');
 const days=workingDays(g,employeeId,b.fromDate,b.toDate,b.halfDay);
 if(!days)throw new BadRequestException('No working days selected');
 return g.create('leave-requests',{...b,employeeId,ownerId:employeeId,days,status:'Pending',journey:[]});
}
export function leaveAction(g:Graph,id:string,action:string,b:Data){
 const r=g.get('leave-requests',id);changedVersion(r,b);
 if(action==='appeal'){
  if(r.employeeId!==g.actor.employeeId)throw new BadRequestException('Only applicant can appeal');
  required(b,'reason');
  const policy=g.list('leave-policies').filter(p=>p.leaveTypeId===r.leaveTypeId&&p.effectiveFrom<=today(g.timezone)).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  if(policy?.appealEnabled===false||r.status!=='Rejected'||Number(r.appealCount||0)>=Number(policy?.maxAppeals??1)||today(g.timezone)>plusDays(r.rejectedDate,Number(policy?.appealDays??7)))throw new ConflictException('Appeal unavailable');
  return g.update(r,{status:'Appealed',appealUsed:true,appealCount:Number(r.appealCount||0)+1,appealReason:b.reason,attachmentIds:b.attachmentIds||r.attachmentIds},false);
 }
 g.approval('leave');
 const expected=['approve','reject'].includes(action)?'Pending':'Appealed';
 if(r.status!==expected)throw new ConflictException('Invalid leave transition');
 if(action==='reject')required(b,'reason');
 if(['approve','reapprove'].includes(action)){
  const remaining=balance(g,r.employeeId,r.fromDate).find(x=>x.leaveTypeId===r.leaveTypeId)?.remaining||0;
  const type=g.get('master:leave-types',r.leaveTypeId);
  if(type.balanceTracked!==false&&remaining<r.days)throw new ConflictException('Insufficient leave balance');
 }
 const status=({approve:'Approved',reject:'Rejected',reapprove:'Re-approved','keep-rejection':'Rejected'} as Data)[action];
 if(!status)throw new BadRequestException('Unknown decision');
 return g.update(r,{status,approvedBy:g.actor.id,approvedName:g.actor.fullName,approvedAt:new Date().toISOString(),rejectedDate:status==='Rejected'?today(g.timezone):r.rejectedDate,journey:[...(r.journey||[]),{action,by:g.actor.id,at:new Date().toISOString(),reason:b.reason||b.note||''}]},false);
}
export function attendance(g:Graph,employee:RecordRow,date:string){
 const schedule=g.list('reporting-timings').filter(x=>x.employeeId===employee.id&&x.effectiveFrom<=date).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
 const events=g.list('attendance').filter(x=>x.employeeId===employee.id&&x.date===date);
 const leave=g.list('leave-requests').find(x=>x.employeeId===employee.id&&['Approved','Re-approved'].includes(x.status)&&x.fromDate<=date&&x.toDate>=date);
 const holiday=g.list('holidays').find(h=>h.date===date&&(!h.officeIds?.length||h.officeIds.includes(employee.officeId)));
 if(leave)return {employeeId:employee.id,date,status:'leave',leaveId:leave.id};
 if(holiday)return {employeeId:employee.id,date,status:'holiday',holidayId:holiday.id};
 const weekday=new Date(date+'T12:00:00Z').getUTCDay();
 if(!(schedule?.workingDays||[1,2,3,4,5,6]).includes(weekday))return {employeeId:employee.id,date,status:'off'};
 if(date>today(g.timezone))return {employeeId:employee.id,date,status:'future'};
 const regularised=g.list('attendance-regularisations').filter(x=>x.employeeId===employee.id&&x.date===date&&x.status==='Approved').sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0];
 const checkIn=regularised?.checkInAt?{createdAt:regularised.checkInAt}:events.find(x=>x.type==='check-in'),checkOut=regularised?.checkOutAt?{createdAt:regularised.checkOutAt}:events.find(x=>x.type==='check-out');
 if(!checkIn)return {employeeId:employee.id,date,status:'absent'};
 const time=new Intl.DateTimeFormat('en-GB',{timeZone:g.timezone,hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(checkIn.createdAt));
 const mins=(s:string)=>{const [h,m]=s.split(':').map(Number);return h*60+m;};
 const lateness=mins(time)-mins(schedule?.startTime||'09:30');
 return {employeeId:employee.id,date,status:lateness>Number(schedule?.graceMinutes??15)?'late':'present',lateMinutes:Math.max(0,lateness),checkInAt:checkIn.createdAt,checkOutAt:checkOut?.createdAt||null};
}
export function recordAttendance(g:Graph,type:string,b:Data){
 const employeeId=g.actor.employeeId;if(!employeeId)throw new BadRequestException('Account needs an employee profile');
 const date=today(g.timezone);const events=g.list('attendance').filter(x=>x.employeeId===employeeId&&x.date===date);
 if(events.some(x=>x.type===type))throw new ConflictException('Already '+type);
 if(type==='check-out'&&!events.some(x=>x.type==='check-in'))throw new ConflictException('Check in first');
 if(type==='check-in'){
  required(b,'officeId');const office=g.get('offices',b.officeId);
  if(b.latitude!=null&&b.longitude!=null&&office.latitude!=null&&office.longitude!=null){
   const metres=distance(Number(b.latitude),Number(b.longitude),Number(office.latitude),Number(office.longitude));
   if(metres>Number(office.geofenceRadiusMetres||120)&&!office.allowOutsideCheckIn&&!b.outsideRadiusReason)throw new BadRequestException('Outside office radius. A reason is required.');
  }else if(!b.locationUnavailableReason)throw new BadRequestException('Provide location or locationUnavailableReason');
 }
 return g.create('attendance',{...b,type,date,employeeId,ownerId:employeeId});
}
export function distance(lat1:number,lon1:number,lat2:number,lon2:number){
 for(const [v,max] of [[lat1,90],[lat2,90],[lon1,180],[lon2,180]])if(!Number.isFinite(v)||Math.abs(v)>max)throw new BadRequestException('Invalid coordinates');
 const rad=(x:number)=>x*Math.PI/180;
 const a=Math.sin(rad(lat2-lat1)/2)**2+Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(rad(lon2-lon1)/2)**2;
 return 6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}
export function visitAction(g:Graph,id:string|undefined,action:string,b:Data){
 if(action==='check-in'){
  required(b,'leadId','latitude','longitude');
  const lead=g.get('leads',b.leadId);
  if(lead.siteLatitude==null||lead.siteLongitude==null)throw new BadRequestException('Set lead site pin first');
  if(g.list('visits').some(v=>v.employeeId===g.actor.employeeId&&!v.checkOutAt))throw new ConflictException('Finish current visit first');
  const metres=distance(Number(b.latitude),Number(b.longitude),Number(lead.siteLatitude),Number(lead.siteLongitude));
  const radius=Number(g.setting('field-policy').siteRadiusMetres||200);
  if(metres>radius&&!b.outsideRadiusReason)throw new BadRequestException('Outside site radius. Reason required.');
  return g.create('visits',{...b,ownerId:g.actor.employeeId||g.actor.id,employeeId:g.actor.employeeId,checkInAt:new Date().toISOString(),distanceMetres:metres,insideRadius:metres<=radius,status:'active'});
 }
 const v=g.get('visits',id!);changedVersion(v,b);if(v.status==='completed')throw new ConflictException('Visit already completed');
 if(v.employeeId!==g.actor.employeeId)g.approval('field');
 if(action==='outcome'){required(b,'outcomeId','objectiveResult');g.get('master:visit-outcomes',b.outcomeId);return g.update(v,b,false);}
 required(v,'outcomeId','objectiveResult');
 if(!v.nextStepTypeId&&!v.nextStepText)throw new BadRequestException('Record next step before checkout');
 if(b.latitude==null&&!b.locationUnavailableReason)throw new BadRequestException('Location or unavailable reason required');
 const result=g.update(v,{checkOutAt:new Date().toISOString(),checkOutLocation:{latitude:b.latitude,longitude:b.longitude,reason:b.locationUnavailableReason},status:'completed'},false);
 const lead=g.get('leads',v.leadId);if(v.followUpDate)g.update(lead,{followUpDate:v.followUpDate},false);syncFollowUp(g,lead);return result;
}
export function queue(g:Graph,type:string,payload:Data){return g.create('jobs',{type,payload,status:'queued',attempts:0,ownerId:g.actor.employeeId||g.actor.id});}
export function reminder(g:Graph,b:Data){
 required(b,'entityType','entityId','recipientIds','channels','message','scheduleType');
 if(!['now','once','daily'].includes(b.scheduleType))throw new BadRequestException('Unknown scheduleType');
 if(b.scheduleType==='once')required(b,'scheduledAt');
 if(b.scheduleType==='daily')required(b,'repeatTime','repeatUntil');
 if(b.channels.some((c:string)=>!['App','Email','WhatsApp'].includes(c)))throw new BadRequestException('Unsupported channel');
 const record=g.create('reminders',{...b,status:b.scheduleType==='now'?'queued':'scheduled',ownerId:g.actor.employeeId||g.actor.id});
 let scheduledAt=b.scheduledAt;
 if(b.scheduleType==='daily'){
  const date=today(g.timezone);scheduledAt=zonedTime(date,b.repeatTime,g.timezone);
  if(scheduledAt<=new Date().toISOString())scheduledAt=zonedTime(plusDays(date,1),b.repeatTime,g.timezone);
 }
 queue(g,'reminder',{reminderId:record.id,scheduledAt});return record;
}
export function publish(g:Graph,id:string,b:Data){
 g.admin();const a=g.get('announcements',id);changedVersion(a,b);
 if(a.status==='published')throw new ConflictException('Already published');required(a,'title','content','audienceType','channels');
 const employees=g.list('employees').filter(e=>a.audienceType==='all'||a.audienceUserIds?.includes(e.id)||a.audienceOfficeIds?.includes(e.officeId)||a.audienceRoleIds?.includes(e.roleId));
 for(const e of employees)g.create('announcement-recipients',{employeeId:e.id,recipientIds:[e.id],readAt:null},a.id);
 const r=g.update(a,{status:'published',publishedAt:new Date().toISOString()},false);queue(g,'announcement',{announcementId:a.id});return r;
}
