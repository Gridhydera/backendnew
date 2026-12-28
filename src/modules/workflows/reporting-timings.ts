import {BadRequestException,ConflictException} from '@nestjs/common';
import {Graph,changedVersion,today,plusDays} from '../../common/graph';
import {zonedTime} from '../../common/clock';
import {Data,RecordRow} from '../../common/types';

export const DEFAULT_TIMING={startTime:'09:30',endTime:'18:30',graceMinutes:15,workingDays:[1,2,3,4,5,6]};
export function validTimingDate(value:string){return /^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;}
const minutes=(time:string)=>{const [h,m]=time.split(':').map(Number);return h*60+m;};
export function resolveSchedule(rows:Data[],employeeId:string,date:string){
 return rows.filter(x=>x.employeeId===employeeId&&x.effectiveFrom<=date).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))[0]||{employeeId,...DEFAULT_TIMING,effectiveFrom:'0001-01-01',version:0};
}
export function validateTiming(data:Data){
 const {startTime,endTime,graceMinutes,workingDays}=data;
 if(typeof startTime!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime))throw new BadRequestException('Reporting time must use HH:mm');
 if(typeof endTime!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime))throw new BadRequestException('End time must use HH:mm');
 const duration=(minutes(endTime)-minutes(startTime)+1440)%1440;
 if(duration===0)throw new BadRequestException('Shift must be shorter than 24 hours; choose different start and end times. An earlier end time is treated as overnight');
 if(!Number.isInteger(graceMinutes)||graceMinutes<0||graceMinutes>180)throw new BadRequestException('Grace minutes must be between 0 and 180');
 if(!Array.isArray(workingDays)||workingDays.length<1||workingDays.length>7||workingDays.some((x:any)=>!Number.isInteger(x)||x<0||x>6)||new Set(workingDays).size!==workingDays.length)throw new BadRequestException('Choose one or more unique working days from 0 (Sunday) to 6 (Saturday)');
}
export function timingResult(g:Graph,schedule:Data,date:string,checkIn:string|null,checkOut:string|null){
 const start=zonedTime(date,schedule.startTime,g.timezone);
 const overnight=minutes(schedule.endTime)<=minutes(schedule.startTime);
 const end=zonedTime(overnight?plusDays(date,1):date,schedule.endTime,g.timezone);
 const lateMinutes=checkIn?Math.max(0,Math.floor((Date.parse(checkIn)-Date.parse(start))/60000)):0;
 const late=!!checkIn&&Date.parse(checkIn)>Date.parse(start)+Number(schedule.graceMinutes)*60000;
 const earlyLeaveMinutes=checkOut?Math.max(0,Math.ceil((Date.parse(end)-Date.parse(checkOut))/60000)):0;
 return {schedule,startAt:start,endAt:end,late,lateMinutes,earlyLeave:!!checkOut&&Date.parse(checkOut)<Date.parse(end),earlyLeaveMinutes,checkInAt:checkIn,checkOutAt:checkOut};
}
export function changeReportingTimings(g:Graph,effectiveFrom:string,updates:Data[]){
 g.admin();
 if(!validTimingDate(effectiveFrom))throw new BadRequestException('Effective-from must be a valid date');
 const ids=new Set<string>();
 const changed:Data[]=[];
 for(const update of updates){
  if(ids.has(update.employeeId))throw new BadRequestException('Each employee may appear only once');ids.add(update.employeeId);
  const employee=g.get('employees',update.employeeId);
  if(employee.active===false)throw new BadRequestException('Inactive employees cannot be assigned a timing change');
  const existing=g.list('reporting-timings').filter(x=>x.employeeId===employee.id).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom));
  const same=existing.find(x=>x.effectiveFrom===effectiveFrom);
  const source=same||existing.filter(x=>x.effectiveFrom<=effectiveFrom).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  const expected=Number(update.version);
  if((source?.version||0)!==expected)throw new ConflictException({code:'VERSION_CONFLICT',message:`${employee.fullName}'s schedule changed. Reload before saving.`,employeeId:employee.id});
  // A schedule is a new versioned resource. Never clone record metadata (notably
  // the seed's unique resource code) from the source row into the new record.
  const inherited=source?{startTime:source.startTime,endTime:source.endTime,graceMinutes:source.graceMinutes,workingDays:[...(source.workingDays||[])]}:{...DEFAULT_TIMING,workingDays:[...DEFAULT_TIMING.workingDays]};
  const values={...inherited,...update.changes,employeeId:employee.id,effectiveFrom,ownerId:employee.id};
  validateTiming(values);
  const {version:_version,changes:_changes,...schedule}=values;
  const before:Data=source?Object.fromEntries(['startTime','endTime','graceMinutes','workingDays'].map(k=>[k,source[k]])):DEFAULT_TIMING;
  const fields=['startTime','endTime','graceMinutes','workingDays'];
  const changedFields=fields.filter(k=>JSON.stringify(before[k])!==JSON.stringify(schedule[k]));
  if(!changedFields.length){changed.push(same||source||{...schedule,version:0});continue;}
  const row=same?g.update(same,{...schedule,version:same.version}):g.create('reporting-timings',schedule);
  if(!same)row.version=Math.max(row.version,Number(source?.version||0)+1);
  g.event('timing-change',row,{employeeId:employee.id,employeeName:employee.fullName,effectiveFrom,oldValues:before,newValues:Object.fromEntries(fields.map(k=>[k,schedule[k]])),changedFields,actorName:g.actor.fullName});
  g.create('notifications',{title:'Reporting schedule updated',message:`Your reporting schedule changes from ${effectiveFrom}: ${schedule.startTime}–${schedule.endTime}, ${schedule.graceMinutes} minute grace.`,recipientIds:[employee.id],employeeId:employee.id,effectiveFrom,entityId:row.id,entityType:'reporting-timings',type:'reporting-timings',notificationType:'reporting-timings',urgent:false,ownerId:employee.id,dedupeKey:`timing:${employee.id}:${effectiveFrom}:${row.version}`});
  changed.push(row);
 }
 return {effectiveFrom,updated:changed.length,schedules:changed};
}
