import {BadRequestException,ConflictException,ForbiddenException} from '@nestjs/common';
import {Graph,required,today,plusDays,changedVersion,finite,positive} from '../../common/graph';
import {zonedTime} from '../../common/clock';
import {resolveSchedule,timingResult} from './reporting-timings';
import {Data,RecordRow} from '../../common/types';
import {syncFollowUp,stageOf} from '../leads/leads.service';
import {assertAccess,canSee} from './access';
import {notifyEvent,resolveManagerRecipients} from './notification-events';
function workingDays(g:Graph,employeeId:string,from:string,to:string,half=false){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to)))throw new BadRequestException('Valid dates required');
 if(to<from)throw new BadRequestException('End date precedes start date');
 if((Date.parse(to)-Date.parse(from))/864e5>366)throw new BadRequestException('Date range too large');
 const employee=g.get('employees',employeeId);
 let count=0;
 for(let d=from;d<=to;d=plusDays(d,1)){
  const schedule=resolveSchedule(g.list('reporting-timings'),employeeId,d);
  const weekday=new Date(d+'T12:00:00Z').getUTCDay();
  if(schedule.workingDays.includes(weekday)&&!g.list('holidays').some(h=>h.date===d&&(!h.officeIds?.length||h.officeIds.includes(employee.officeId))))count++;
  if(count>366)throw new BadRequestException('Date range too large');
 }
 if(half){if(from!==to)throw new BadRequestException('Half day must be a single day');return count?0.5:0;}return count;
}
export function monthlyLeaveReport(g:Graph,year:number,month:number,officeId?:string){
 const y=Number.isFinite(year)&&year>=2020&&year<=2035?year:Number(today(g.timezone).slice(0,4));
 const m=Number.isFinite(month)&&month>=1&&month<=12?month:Number(today(g.timezone).slice(5,7));
 const mStr=String(m).padStart(2,'0');
 const lastDay=new Date(Date.UTC(y,m,0)).getUTCDate();
 const mStart=`${y}-${mStr}-01`,mEnd=`${y}-${mStr}-${String(lastDay).padStart(2,'0')}`;
 const types=g.list('master:leave-types');
 const emps=g.list('employees').filter(e=>canSee(g,e)&&(!officeId||String(e.officeId)===String(officeId)));
 const approved=g.list('leave-requests').filter(l=>canSee(g,l)&&['Approved','Re-approved'].includes(l.status)&&l.fromDate<=mEnd&&l.toDate>=mStart);
 return emps.map(emp=>{
  const byType:Record<string,number>={};
  for(const t of types)byType[t.id]=0;
  let total=0;
  for(const l of approved){
   if(l.employeeId!==emp.id)continue;
   const start=l.fromDate>mStart?l.fromDate:mStart;
   const end=l.toDate<mEnd?l.toDate:mEnd;
   const days=l.fromDate>=mStart&&l.toDate<=mEnd&&Number.isFinite(Number(l.days))
    ?Number(l.days)
    :workingDays(g,emp.id,start,end,Boolean(l.halfDay&&l.fromDate===l.toDate));
   byType[l.leaveTypeId]=(byType[l.leaveTypeId]||0)+days;
   total+=days;
  }
  return {employeeId:emp.id,employeeName:emp.fullName,officeId:emp.officeId||null,year:y,month:m,byType,total};
 });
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
 let employeeId=g.actor.employeeId;
 if(b.employeeId&&String(b.employeeId)!==String(employeeId||'')){
  g.approval('leave');
  employeeId=String(b.employeeId);
 }
 if(!employeeId)throw new BadRequestException('Link this account to an employee');
 g.get('master:leave-types',b.leaveTypeId);
 if(g.list('leave-requests').some(l=>l.employeeId===employeeId&&!['Rejected','Cancelled'].includes(l.status)&&l.fromDate<=b.toDate&&l.toDate>=b.fromDate))throw new ConflictException('Leave overlaps an existing request');
 const days=workingDays(g,employeeId,b.fromDate,b.toDate,b.halfDay);
 if(!days)throw new BadRequestException('No working days selected');
 const created=g.create('leave-requests',{...b,employeeId,ownerId:employeeId,days,status:'Pending',journey:[]});
 const approvers=resolveManagerRecipients(g,employeeId,false);
 if(approvers.length){
  const emp=g.list('employees').find(e=>e.id===employeeId);
  const leaveType=g.list('master:leave-types').find(t=>t.id===b.leaveTypeId);
  notifyEvent(g,{eventKey:'v_apply',title:`Leave applied · ${emp?.fullName||'Team member'}`,message:`${emp?.fullName||'Team member'} applied for ${days} day${days===1?'':'s'} of ${leaveType?.name||'leave'} (${b.fromDate}${b.toDate&&b.toDate!==b.fromDate?` to ${b.toDate}`:''}).`,recipientIds:approvers,entityType:'leave-requests',entityId:created.id,type:'leave-apply',notificationType:'leave-apply',dedupeKey:`v_apply:${created.id}`});
 }
 return created;
}
export function updateLeave(g:Graph,id:string,b:Data){
 const r=g.get('leave-requests',id);changedVersion(r,b);
 if(r.employeeId!==g.actor.employeeId)throw new BadRequestException('Only applicant can edit a leave request');
 if(r.status!=='Pending')throw new ConflictException('Only pending leave requests can be edited');
 const leaveTypeId=b.leaveTypeId||r.leaveTypeId;
 const fromDate=b.fromDate||r.fromDate;
 const toDate=b.toDate||r.toDate;
 const halfDay=b.halfDay!==undefined?Boolean(b.halfDay):Boolean(r.halfDay);
 const reason=b.reason!==undefined?String(b.reason).trim():r.reason;
 if(!reason)throw new BadRequestException('reason required');
 g.get('master:leave-types',leaveTypeId);
 if(g.list('leave-requests').some(l=>l.id!==r.id&&l.employeeId===r.employeeId&&!['Rejected','Cancelled'].includes(l.status)&&l.fromDate<=toDate&&l.toDate>=fromDate))throw new ConflictException('Leave overlaps an existing request');
 const days=workingDays(g,r.employeeId,fromDate,toDate,halfDay);
 if(!days)throw new BadRequestException('No working days selected');
 return g.update(r,{leaveTypeId,fromDate,toDate,halfDay,halfDaySession:b.halfDaySession!==undefined?b.halfDaySession:r.halfDaySession,reason,days},false);
}
export function leaveAction(g:Graph,id:string,action:string,b:Data){
 const r=g.get('leave-requests',id);changedVersion(r,b);
 if(action==='cancel'){
  if(r.employeeId!==g.actor.employeeId)g.approval('leave');
  const canCancelApproved=['Approved','Re-approved'].includes(r.status)&&r.fromDate>today(g.timezone);
  if(!['Pending','Appealed'].includes(r.status)&&!canCancelApproved)throw new ConflictException('Leave request cannot be cancelled');
  return g.update(r,{status:'Cancelled',cancelledBy:g.actor.id,cancelledAt:new Date().toISOString(),journey:[...(r.journey||[]),{action:'cancel',by:g.actor.id,at:new Date().toISOString(),reason:b.reason||b.note||''}]},false);
 }
 if(action==='appeal'){
  if(r.employeeId!==g.actor.employeeId)throw new BadRequestException('Only applicant can appeal');
  required(b,'reason');
  const policy=g.list('leave-policies').filter(p=>p.leaveTypeId===r.leaveTypeId&&p.effectiveFrom<=today(g.timezone)).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  if(policy?.appealEnabled===false||r.status!=='Rejected'||Number(r.appealCount||0)>=Number(policy?.maxAppeals??1)||today(g.timezone)>plusDays(r.rejectedDate,Number(policy?.appealDays??7)))throw new ConflictException('Appeal unavailable');
  const mergedAttachments=[...new Set([...(Array.isArray(r.attachmentIds)?r.attachmentIds:[]),...(Array.isArray(b.attachmentIds)?b.attachmentIds:[])])];
  const updated=g.update(r,{status:'Appealed',appealUsed:true,appealCount:Number(r.appealCount||0)+1,appealReason:b.reason,attachmentIds:mergedAttachments,journey:[...(r.journey||[]),{action:'appeal',by:g.actor.id,at:new Date().toISOString(),reason:b.reason,attachmentIds:Array.isArray(b.attachmentIds)?b.attachmentIds:[]}]},false);
  const approvers=resolveManagerRecipients(g,r.employeeId,true);
  if(approvers.length){
   const emp=g.list('employees').find(e=>e.id===r.employeeId);
   notifyEvent(g,{eventKey:'v_app',title:`Leave appeal · ${emp?.fullName||'Team member'}`,message:`${emp?.fullName||'Team member'} appealed a rejected leave (${r.fromDate}${r.toDate&&r.toDate!==r.fromDate?` to ${r.toDate}`:''}). Reason: ${b.reason}`,recipientIds:approvers,entityType:'leave-requests',entityId:r.id,type:'leave-appeal',notificationType:'leave-appeal',urgent:true,dedupeKey:`v_app:${r.id}:${updated.appealCount}`});
  }
  return updated;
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
 const updated=g.update(r,{status,approvedBy:g.actor.id,approvedName:g.actor.fullName,approvedAt:new Date().toISOString(),rejectedDate:status==='Rejected'?today(g.timezone):r.rejectedDate,journey:[...(r.journey||[]),{action,by:g.actor.id,at:new Date().toISOString(),reason:b.reason||b.note||''}]},false);
 if(r.employeeId&&r.employeeId!==g.actor.employeeId){
  const label=action==='reapprove'?'re-approved after appeal':action==='keep-rejection'?'kept rejected after appeal':status.toLowerCase();
  notifyEvent(g,{eventKey:'v_dec',title:`Leave request ${label}`,message:`Your leave request (${r.fromDate}${r.toDate&&r.toDate!==r.fromDate?` to ${r.toDate}`:''}) was ${label} by ${g.actor.fullName}.${b.reason?` Note: ${b.reason}`:''}`,recipientIds:[r.employeeId],entityType:'leave-requests',entityId:r.id,type:'leave-decision',notificationType:'leave-decision',dedupeKey:`v_dec:${r.id}:${action}:${updated.version||1}`,allowSelf:true});
 }
 return updated;
}
export function attendance(g:Graph,employee:RecordRow,date:string){
 const schedule=resolveSchedule(g.list('reporting-timings'),employee.id,date);
 const events=g.list('attendance').filter(x=>x.employeeId===employee.id&&x.date===date);
 const leave=g.list('leave-requests').find(x=>x.employeeId===employee.id&&['Approved','Re-approved'].includes(x.status)&&x.fromDate<=date&&x.toDate>=date);
 const holiday=g.list('holidays').find(h=>h.date===date&&(!h.officeIds?.length||h.officeIds.includes(employee.officeId)));
 const rawCheckInForLeave=events.find(x=>x.type==='check-in');
 const rawCheckOutForLeave=events.find(x=>x.type==='check-out');
 if(leave)return {employeeId:employee.id,date,status:'leave',leaveId:leave.id,checkInAt:rawCheckInForLeave?.createdAt||null,checkOutAt:rawCheckOutForLeave?.createdAt||null,schedule};
 if(holiday)return {employeeId:employee.id,date,status:'holiday',holidayId:holiday.id,schedule};
 const weekday=new Date(date+'T12:00:00Z').getUTCDay();
 if(!schedule.workingDays.includes(weekday))return {employeeId:employee.id,date,status:'off',schedule};
 if(date>today(g.timezone))return {employeeId:employee.id,date,status:'future',schedule};
 const regularised=g.list('attendance-regularisations').filter(x=>x.employeeId===employee.id&&x.date===date&&x.status==='Approved').sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0];
 const rawCheckIn=events.find(x=>x.type==='check-in');
 const checkIn=regularised?.checkInAt?{createdAt:regularised.checkInAt}:rawCheckIn,checkOut=regularised?.checkOutAt?{createdAt:regularised.checkOutAt}:events.find(x=>x.type==='check-out');
 if(!checkIn){
  const markedAbsent=events.find(x=>x.type==='absent');
  return {employeeId:employee.id,date,status:'absent',markedAbsent:!!markedAbsent,absentRecordId:markedAbsent?.id||null,absentReason:markedAbsent?.reason||'',markedAbsentBy:markedAbsent?.markedBy||null,markedAbsentByName:markedAbsent?.markedByName||null,markedAbsentAt:markedAbsent?.markedAt||markedAbsent?.createdAt||null,schedule};
 }
 const calculated=timingResult(g,schedule,date,checkIn.createdAt,checkOut?.createdAt||null);
 const officeId=rawCheckIn?.officeId||employee.officeId||null;
 const office=officeId?g.list('offices').find(o=>o.id===officeId):undefined;
 let insideRadius:boolean|undefined=rawCheckIn?.insideRadius;
 if(insideRadius===undefined&&rawCheckIn?.latitude!=null&&rawCheckIn?.longitude!=null&&office?.latitude!=null&&office?.longitude!=null){
  const metres=distance(Number(rawCheckIn.latitude),Number(rawCheckIn.longitude),Number(office.latitude),Number(office.longitude));
  insideRadius=metres<=Number(office.geofenceRadiusMetres||120);
 }
 return {employeeId:employee.id,date,status:calculated.late?'late':'present',lateMinutes:calculated.lateMinutes,earlyLeave:calculated.earlyLeave,earlyLeaveMinutes:calculated.earlyLeaveMinutes,checkInAt:checkIn.createdAt,checkOutAt:checkOut?.createdAt||null,officeId,insideRadius,outsideRadiusReason:rawCheckIn?.outsideRadiusReason||'',locationUnavailableReason:rawCheckIn?.locationUnavailableReason||'',latitude:rawCheckIn?.latitude??null,longitude:rawCheckIn?.longitude??null,schedule};
}
export function markAttendanceAbsent(g:Graph,b:Data){
 required(b,'employeeId');
 const date=String(b.date||today(g.timezone));
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>today(g.timezone))throw new BadRequestException('Use a valid date on or before today');
 if(g.actor.roleCode!=='Admin'){
  const role=g.list('roles').find(r=>r.code===g.actor.roleCode||r.name===g.actor.roleCode);
  const perm=role?.permissions?.find((p:any)=>['attendance','field','employees'].includes(p.moduleCode)&&(p.actions?.includes('approve')||p.actions?.includes('write'))&&p.scope!=='own'&&p.scope!=='none');
  if(!perm)throw new ForbiddenException('Manager or Admin permission required to mark absent');
 }
 const employee=g.get('employees',b.employeeId);
 assertAccess(g,employee);
 const current=attendance(g,employee,date);
 if(['present','late'].includes(current.status))throw new ConflictException('Employee has already checked in for this date');
 if(['leave','holiday','off'].includes(current.status))throw new ConflictException(`Cannot mark absent on a ${current.status} day`);
 const existing=g.list('attendance').find(x=>x.employeeId===employee.id&&x.date===date&&x.type==='absent');
 if(existing)return existing;
 const markedAt=new Date().toISOString();
 const created=g.create('attendance',{type:'absent',date,employeeId:employee.id,ownerId:employee.id,reason:String(b.reason||'Marked absent from Field Activity check-ins').trim(),markedBy:g.actor.id,markedByName:g.actor.fullName,markedAt});
 g.event('mark-absent',created,{employeeId:employee.id,date,reason:created.reason,markedByName:g.actor.fullName,markedAt});
 return created;
}
export function unmarkAttendanceAbsent(g:Graph,b:Data){
 required(b,'employeeId');
 const date=String(b.date||today(g.timezone));
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>today(g.timezone))throw new BadRequestException('Use a valid date on or before today');
 if(g.actor.roleCode!=='Admin'){
  const role=g.list('roles').find(r=>r.code===g.actor.roleCode||r.name===g.actor.roleCode);
  const perm=role?.permissions?.find((p:any)=>['attendance','field','employees'].includes(p.moduleCode)&&(p.actions?.includes('approve')||p.actions?.includes('write'))&&p.scope!=='own'&&p.scope!=='none');
  if(!perm)throw new ForbiddenException('Manager or Admin permission required to undo marked absent');
 }
 const employee=g.get('employees',b.employeeId);
 assertAccess(g,employee);
 const existing=g.list('attendance').find(x=>x.employeeId===employee.id&&x.date===date&&x.type==='absent');
 if(!existing)return {undone:false,employeeId:employee.id,date,recordId:null};
 g.remove(existing);
 g.event('unmark-absent',existing,{employeeId:employee.id,date,reason:String(b.reason||'Marked absent undone').trim(),undoneByName:g.actor.fullName});
 return {undone:true,employeeId:employee.id,date,recordId:existing.id};
}
export function recordAttendance(g:Graph,type:string,b:Data){
 const employeeId=g.actor.employeeId;if(!employeeId)throw new BadRequestException('Account needs an employee profile');
 const date=today(g.timezone);let attendanceDate=date;
 if(type==='check-out'){
  const candidates=[date,plusDays(date,-1)].map(d=>({d,s:resolveSchedule(g.list('reporting-timings'),employeeId,d)})).filter(x=>x.d===date||x.s.endTime<=x.s.startTime);
  const open=candidates.find(x=>g.list('attendance').some(e=>e.employeeId===employeeId&&e.date===x.d&&e.type==='check-in')&&!g.list('attendance').some(e=>e.employeeId===employeeId&&e.date===x.d&&e.type==='check-out'));
  if(!open)throw new ConflictException('Check in first');attendanceDate=open.d;
 }
 const events=g.list('attendance').filter(x=>x.employeeId===employeeId&&x.date===attendanceDate);
 if(events.some(x=>x.type===type))throw new ConflictException('Already '+type);
 if(type==='check-in'){
  required(b,'officeId');const office=g.get('offices',b.officeId);
  let insideRadius:boolean|undefined;
  if(b.latitude!=null&&b.longitude!=null&&office.latitude!=null&&office.longitude!=null){
   const metres=distance(Number(b.latitude),Number(b.longitude),Number(office.latitude),Number(office.longitude));
   insideRadius=metres<=Number(office.geofenceRadiusMetres||120);
   if(!insideRadius&&!office.allowOutsideCheckIn&&!b.outsideRadiusReason)throw new BadRequestException('Outside office radius. A reason is required.');
  }else if(!b.locationUnavailableReason)throw new BadRequestException('Provide location or locationUnavailableReason');
  const created=g.create('attendance',{...b,insideRadius,type,date:attendanceDate,employeeId,ownerId:employeeId});
  const schedule=resolveSchedule(g.list('reporting-timings'),employeeId,attendanceDate);
  const check=timingResult(g,schedule,attendanceDate,created.createdAt,null);
  if(check.late){
   const managers=resolveManagerRecipients(g,employeeId,false);
   const emp=g.list('employees').find(e=>e.id===employeeId);
   if(managers.length){
    notifyEvent(g,{eventKey:'a_late',title:`Late check-in · ${emp?.fullName||'Team member'}`,message:`${emp?.fullName||'Team member'} checked in ${check.lateMinutes||0} min late on ${attendanceDate}.`,recipientIds:managers,entityType:'employees',entityId:employeeId,type:'late-check-in',notificationType:'late-check-in',dedupeKey:`a_late:${employeeId}:${attendanceDate}`});
   }
  }
  return created;
 }
 return g.create('attendance',{...b,type,date:attendanceDate,employeeId,ownerId:employeeId});
}
export function distance(lat1:number,lon1:number,lat2:number,lon2:number){
 for(const [v,max] of [[lat1,90],[lat2,90],[lon1,180],[lon2,180]])if(!Number.isFinite(v)||Math.abs(v)>max)throw new BadRequestException('Invalid coordinates');
 const rad=(x:number)=>x*Math.PI/180;
 const a=Math.sin(rad(lat2-lat1)/2)**2+Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(rad(lon2-lon1)/2)**2;
 return 6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}
const TEMP_TEST_CHECKIN_EMAILS=new Set(['test@clearenergy.ai','testone@clearenergy.ai']);
export function visitAction(g:Graph,id:string|undefined,action:string,b:Data){
 const actorEmail=String((g.actor as any).email||'').trim().toLowerCase();
 const matchedEmp=actorEmail?g.list('employees').find((e:any)=>String(e.workEmail||'').trim().toLowerCase()===actorEmail):undefined;
 const actorEmployeeId=g.actor.employeeId||(TEMP_TEST_CHECKIN_EMAILS.has(actorEmail)?(matchedEmp?.id||g.actor.id):null);
 if(action==='check-in'){
  required(b,'leadId','latitude','longitude');
  if(!actorEmployeeId)throw new BadRequestException('Your login account is not linked to an employee profile. Ask an administrator to link your account in People before checking in.');
  const latitude=finite(b.latitude,'latitude'),longitude=finite(b.longitude,'longitude');
  if(b.accuracyMetres!=null&&finite(b.accuracyMetres,'accuracyMetres')<0)throw new BadRequestException('accuracyMetres must be nonnegative');
  const lead=g.get('leads',b.leadId);assertAccess(g,lead);
  if(lead.siteLatitude==null||lead.siteLongitude==null)throw new BadRequestException('Set lead site pin first');
  if(g.list('visits').some(v=>v.employeeId===actorEmployeeId&&!v.checkOutAt))throw new ConflictException('Finish current visit first');
  const metres=distance(latitude,longitude,Number(lead.siteLatitude),Number(lead.siteLongitude));
  const radius=Number(g.setting('field-policy').siteRadiusMetres||200);
  if(metres>radius&&!String(b.outsideRadiusReason||'').trim())throw new BadRequestException('Outside site radius. Reason required.');
  const nowIso=new Date().toISOString();
  const isManual=Boolean(b.manualPin||String(b.locationSource||'').toLowerCase()==='manual');
  const checkInAddress=String(b.address||b.checkInAddress||'').trim()||undefined;
  const created=g.create('visits',{...b,latitude,longitude,accuracyMetres:b.accuracyMetres==null?undefined:Number(b.accuracyMetres),outsideRadiusReason:String(b.outsideRadiusReason||'').trim()||undefined,manualPin:isManual,locationSource:isManual?'manual':'gps',...(checkInAddress?{checkInAddress}:{}),ownerId:actorEmployeeId,employeeId:actorEmployeeId,checkInAt:nowIso,distanceMetres:metres,insideRadius:metres<=radius,status:'active'});
  g.create('locations',{employeeId:actorEmployeeId,ownerId:actorEmployeeId,latitude,longitude,accuracyMetres:b.accuracyMetres==null?undefined:Number(b.accuracyMetres),timestamp:nowIso,capturedAt:nowIso,source:isManual?'visit_check_in_manual':'visit_check_in',leadId:b.leadId});
  return created;
 }
 const v=g.get('visits',id!);assertAccess(g,v);changedVersion(v,b);if(v.status==='completed')throw new ConflictException('Visit already completed');
 if(v.employeeId!==actorEmployeeId)g.approval('field');
 if(action==='outcome'){required(b,'outcomeId','objectiveResult');g.get('master:visit-outcomes',b.outcomeId);return g.update(v,b,false);}
 if(v.status!=='active'||!v.checkInAt)throw new ConflictException('Only an active visit can be checked out');
 required(v,'outcomeId','objectiveResult');
 if(!v.nextStepTypeId&&!v.nextStepText)throw new BadRequestException('Record next step before checkout');
 const hasLatitude=b.latitude!=null,hasLongitude=b.longitude!=null;
 if(hasLatitude!==hasLongitude)throw new BadRequestException('Provide both checkout coordinates');
 if(!hasLatitude&&!b.locationUnavailableReason)throw new BadRequestException('Location or unavailable reason required');
 if(hasLatitude){const latitude=finite(b.latitude,'latitude'),longitude=finite(b.longitude,'longitude');distance(latitude,longitude,latitude,longitude);if(b.accuracyMetres!=null&&finite(b.accuracyMetres,'accuracyMetres')<0)throw new BadRequestException('accuracyMetres must be nonnegative');}
 const checkOutIso=new Date().toISOString();
 const checkOutAddress=String(b.address||b.checkOutAddress||'').trim()||undefined;
 const result=g.update(v,{checkOutAt:checkOutIso,checkOutLocation:{latitude:b.latitude==null?undefined:Number(b.latitude),longitude:b.longitude==null?undefined:Number(b.longitude),accuracyMetres:b.accuracyMetres==null?undefined:Number(b.accuracyMetres),...(checkOutAddress?{address:checkOutAddress}:{}),reason:b.locationUnavailableReason},status:'completed'},false);
 if(hasLatitude){g.create('locations',{employeeId:v.employeeId,ownerId:v.employeeId,latitude:Number(b.latitude),longitude:Number(b.longitude),accuracyMetres:b.accuracyMetres==null?undefined:Number(b.accuracyMetres),timestamp:checkOutIso,capturedAt:checkOutIso,source:'visit_check_out',leadId:v.leadId});}
 const lead=g.get('leads',v.leadId);if(v.followUpDate)g.update(lead,{followUpDate:v.followUpDate},false);syncFollowUp(g,lead);return result;
}
export function queue(g:Graph,type:string,payload:Data){return g.create('jobs',{type,payload,status:'queued',attempts:0,ownerId:g.actor.employeeId||g.actor.id});}
export function reminder(g:Graph,b:Data){
 required(b,'entityType','entityId','recipientIds','channels','message','scheduleType');
 if(!['admin','manager'].includes(String(g.actor.roleCode||'').toLowerCase()))throw new ForbiddenException('Only managers and admins can send reminders');
 if(!['now','once','daily'].includes(b.scheduleType))throw new BadRequestException('Unknown scheduleType');
 if(b.scheduleType==='once')required(b,'scheduledAt');
 if(b.scheduleType==='daily')required(b,'repeatTime','repeatUntil');
 if(b.channels.some((c:string)=>!['App','Email','WhatsApp'].includes(c)))throw new BadRequestException('Unsupported channel');
 const recipients=[...new Set((Array.isArray(b.recipientIds)?b.recipientIds:[]).filter(Boolean).map(String))];
 if(!recipients.length)throw new BadRequestException('Select at least one recipient');
 const localToday=today(g.timezone);
 const isSameLocalDay=(iso:any)=>{if(!iso)return false;try{return new Intl.DateTimeFormat('en-CA',{timeZone:g.timezone}).format(new Date(iso))===localToday;}catch{return String(iso).slice(0,10)===localToday;}};
 if(b.entityType==='employees'&&b.scheduleType==='now'&&/check[\s-]*in/i.test(String(b.message||''))){
  const existingCheckIn=g.list('reminders').find(r=>r.entityType==='employees'&&r.entityId===b.entityId&&r.scheduleType==='now'&&!['cancelled','stopped','failed'].includes(String(r.status||''))&&/check[\s-]*in/i.test(String(r.message||''))&&isSameLocalDay(r.createdAt));
  if(existingCheckIn)throw new ConflictException('Check-in reminder already queued for this employee today.');
 }
 if(b.entityType==='tasks'&&b.scheduleType==='now'){
  const existingTaskRem=g.list('reminders').find(r=>r.entityType==='tasks'&&r.entityId===b.entityId&&r.scheduleType==='now'&&!['cancelled','stopped','failed'].includes(String(r.status||''))&&isSameLocalDay(r.createdAt));
  if(existingTaskRem)throw new ConflictException('Reminder already sent for this task today.');
 }
 const parent=g.rows.find(x=>x.id===b.entityId&&x.kind===b.entityType);
 const parentName=parent?.title||parent?.companyName||parent?.code||'';
 const title=String(b.title||'').trim()||(parentName?`Reminder · ${parentName}`:'Reminder');
 const record=g.create('reminders',{...b,recipientIds:recipients,title,createdByName:g.actor.fullName,status:b.scheduleType==='now'?'queued':'scheduled',ownerId:g.actor.employeeId||g.actor.id});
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
 const employees=g.list('employees').filter(e=>e.active!==false&&(a.audienceType==='all'||a.audienceUserIds?.includes(e.id)||a.audienceOfficeIds?.includes(e.officeId)||a.audienceRoleIds?.includes(e.roleId)));
 for(const e of employees)g.create('announcement-recipients',{employeeId:e.id,recipientIds:[e.id],readAt:null},a.id);
 const r=g.update(a,{status:'published',publishedAt:new Date().toISOString()},false);queue(g,'announcement',{announcementId:a.id});return r;
}
