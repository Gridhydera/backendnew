import {BadRequestException,ForbiddenException} from '@nestjs/common';
import {Graph,plusDays,today} from '../../common/graph';
import {Data} from '../../common/types';
import {canSee} from './access';
import {attendance,distance} from './workflow.service';

function normalizeIsoDate(value:string){
 const raw=String(value||'').trim();
 const match=raw.match(/^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/);
 return match?match[1]:raw;
}

function isValidIsoDate(value:string){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const parsed=new Date(`${value}T00:00:00.000Z`);
 return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}

function validPointCoords(point:Data){
 const lat=Number(point.latitude),lon=Number(point.longitude);
 const ts=String(point.timestamp||point.capturedAt||point.createdAt||'');
 const ms=Date.parse(ts);
 if(!Number.isFinite(lat)||lat<-90||lat>90||!Number.isFinite(lon)||lon<-180||lon>180||!Number.isFinite(ms))return null;
 return {...point,latitude:lat,longitude:lon,timestamp:new Date(ms).toISOString(),_ms:ms};
}

function computeTravelAndStops(points:Data[],siteLeads:Data[],siteRadius:number,stopMinutes:number){
 let metres=0;
 const stops:Data[]=[];
 const travel:Data[]=[];
 let stopStart=0;
 let travelStart=0;

 for(let i=0;i<points.length;i++){
  if(i>0){
   const prev=points[i-1],curr=points[i];
   metres+=distance(prev.latitude,prev.longitude,curr.latitude,curr.longitude);
   const anchor=points[stopStart];
   const moved=distance(anchor.latitude,anchor.longitude,curr.latitude,curr.longitude);
   if(moved>30){
    const prevPoint=points[i-1];
    const segMinutes=Math.max(0,(Date.parse(curr.timestamp)-Date.parse(points[travelStart].timestamp))/60000);
    const segMetres=distance(points[travelStart].latitude,points[travelStart].longitude,curr.latitude,curr.longitude);
    if(segMetres>30)travel.push({from:points[travelStart].timestamp,to:curr.timestamp,minutes:Math.round(segMinutes*10)/10,distanceKm:Math.round((segMetres/1000)*1000)/1000,fromLatitude:points[travelStart].latitude,fromLongitude:points[travelStart].longitude,toLatitude:curr.latitude,toLongitude:curr.longitude});
    const stationaryMinutes=(Date.parse(prevPoint.timestamp)-Date.parse(anchor.timestamp))/60000;
    const nearCustomer=siteLeads.some(l=>distance(prevPoint.latitude,prevPoint.longitude,Number(l.siteLatitude),Number(l.siteLongitude))<=siteRadius);
    if(stationaryMinutes>=stopMinutes&&!nearCustomer)stops.push({from:anchor.timestamp,to:prevPoint.timestamp,minutes:Math.round(stationaryMinutes*10)/10,latitude:anchor.latitude,longitude:anchor.longitude});
    stopStart=i;
    travelStart=i;
   }
  }
 }
 if(points.length>1){
  const anchor=points[stopStart],last=points[points.length-1];
  const stationaryMinutes=(Date.parse(last.timestamp)-Date.parse(anchor.timestamp))/60000;
  const nearCustomer=siteLeads.some(l=>distance(last.latitude,last.longitude,Number(l.siteLatitude),Number(l.siteLongitude))<=siteRadius);
  if(stationaryMinutes>=stopMinutes&&!nearCustomer)stops.push({from:anchor.timestamp,to:last.timestamp,minutes:Math.round(stationaryMinutes*10)/10,latitude:anchor.latitude,longitude:anchor.longitude});
 }

 const totalDurationMinutes=points.length>=2?Math.max(0,Math.round(((Date.parse(points[points.length-1].timestamp)-Date.parse(points[0].timestamp))/60000)*10)/10):0;
 const travelMinutes=Math.round(travel.reduce((sum,seg)=>sum+Number(seg.minutes||0),0)*10)/10;
 return {metres,stops,travel,totalDurationMinutes,travelMinutes};
}

function enrichVisitsWithTravel(visits:Data[],points:Data[],leadsById:Map<string,Data>,outcomesById:Map<string,Data>):Data[]{
 return visits.map((v,idx)=>{
  const lead=leadsById.get(v.leadId);
  const outcome=v.outcomeId?outcomesById.get(v.outcomeId):null;
  const arrivalMs=Date.parse(v.checkInAt||'');
  const prevEndMs=idx>0?Date.parse(visits[idx-1].checkOutAt||visits[idx-1].checkInAt||''):NaN;
  let travelMinutesToSite:number|null=null;
  let travelDistanceKmToSite:number|null=null;
  if(Number.isFinite(arrivalMs)){
   const windowPts=points.filter(p=>{
    const ms=Date.parse(p.timestamp||p.capturedAt||'');
    if(!Number.isFinite(ms)||ms>arrivalMs)return false;
    if(Number.isFinite(prevEndMs))return ms>=prevEndMs;
    return true;
   });
   if(windowPts.length>=2){
    let legMetres=0;
    for(let i=1;i<windowPts.length;i++){
     legMetres+=distance(Number(windowPts[i-1].latitude),Number(windowPts[i-1].longitude),Number(windowPts[i].latitude),Number(windowPts[i].longitude));
    }
    const mins=Math.max(0,(Date.parse(windowPts[windowPts.length-1].timestamp)-Date.parse(windowPts[0].timestamp))/60000);
    travelMinutesToSite=Math.round(mins);
    travelDistanceKmToSite=Math.round((legMetres/1000)*10)/10;
   }else if(Number.isFinite(prevEndMs)&&arrivalMs>prevEndMs){
    travelMinutesToSite=Math.round((arrivalMs-prevEndMs)/60000);
    const prevLat=visits[idx-1].checkOutLocation?.latitude??visits[idx-1].latitude;
    const prevLon=visits[idx-1].checkOutLocation?.longitude??visits[idx-1].longitude;
    if(prevLat!=null&&prevLon!=null&&v.latitude!=null&&v.longitude!=null){
     travelDistanceKmToSite=Math.round((distance(Number(prevLat),Number(prevLon),Number(v.latitude),Number(v.longitude))/1000)*10)/10;
    }
   }
  }
  return {
   ...v,
   customerName:lead?.companyName||lead?.name||v.leadId,
   customerCity:lead?.city||'',
   siteLatitude:lead?.siteLatitude!=null?Number(lead.siteLatitude):(v.latitude!=null?Number(v.latitude):null),
   siteLongitude:lead?.siteLongitude!=null?Number(lead.siteLongitude):(v.longitude!=null?Number(v.longitude):null),
   outcomeName:outcome?.name||v.outcomeName||'',
   travelMinutesToSite,
   travelDistanceKmToSite,
  };
 });
}

export function buildEmployeeRoute(g:Graph,employeeId:string,q:Data){
 const employee=g.get('employees',employeeId);
 if(!canSee(g,{...employee,kind:'visits',employeeId:employee.id,ownerId:employee.id,createdBy:undefined} as any))throw new ForbiddenException('Record access denied');
 const from=normalizeIsoDate(String(q.fromDate||q.date||today(g.timezone)));
 const to=normalizeIsoDate(String(q.toDate||q.date||from));
 if(!isValidIsoDate(from)||!isValidIsoDate(to)||from>to)throw new BadRequestException('Invalid date range');
 const policy=g.setting('field-policy');
 const siteRadius=Number(policy.siteRadiusMetres||200),stopMinutes=Number(policy.unplannedStopMinutes||10);
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:g.timezone});
 const calendarDate=(value:string)=>fmt.format(new Date(value));
 const allLeads=g.list('leads');
 const leadsById=new Map(allLeads.map(l=>[l.id,l]));
 const outcomesById=new Map(g.list('master:visit-outcomes').map(o=>[o.id,o]));
 const siteLeads=allLeads.filter(l=>l.siteLatitude!=null&&l.siteLongitude!=null);

 const rawPoints=[
  ...g.list('locations').filter(l=>l.employeeId===employee.id),
  ...g.list('visits').filter(v=>v.employeeId===employee.id&&canSee(g,v)).flatMap(v=>{
   const pts:Data[]=[];
   if(v.latitude!=null&&v.longitude!=null&&v.checkInAt)pts.push({employeeId:v.employeeId,latitude:v.latitude,longitude:v.longitude,accuracyMetres:v.accuracyMetres,timestamp:v.checkInAt,capturedAt:v.checkInAt,source:'visit_check_in'});
   if(v.checkOutLocation?.latitude!=null&&v.checkOutLocation?.longitude!=null&&v.checkOutAt)pts.push({employeeId:v.employeeId,latitude:v.checkOutLocation.latitude,longitude:v.checkOutLocation.longitude,accuracyMetres:v.checkOutLocation.accuracyMetres,timestamp:v.checkOutAt,capturedAt:v.checkOutAt,source:'visit_check_out'});
   return pts;
  }),
 ];
 const byMs=new Map<number,Data>();
 for(const raw of rawPoints){
  const p=validPointCoords(raw);
  if(!p)continue;
  const day=calendarDate(p.timestamp);
  if(day<from||day>to)continue;
  if(!byMs.has(p._ms))byMs.set(p._ms,p);
 }
 const points=[...byMs.values()].sort((a,b)=>a._ms-b._ms).map(({_ms,...rest})=>rest);

 const rawVisits=g.list('visits')
  .filter(v=>v.employeeId===employee.id&&canSee(g,v)&&v.checkInAt&&calendarDate(v.checkInAt)>=from&&calendarDate(v.checkInAt)<=to)
  .sort((a,b)=>Date.parse(a.checkInAt)-Date.parse(b.checkInAt));
 const visits=enrichVisitsWithTravel(rawVisits,points,leadsById,outcomesById);

 const {metres,stops,travel,totalDurationMinutes,travelMinutes}=computeTravelAndStops(points,siteLeads,siteRadius,stopMinutes);
 const customerStops=visits
  .filter(v=>v.siteLatitude!=null&&v.siteLongitude!=null)
  .map((v,idx)=>({
   number:idx+1,
   visitId:v.id,
   leadId:v.leadId,
   customerName:v.customerName,
   latitude:v.siteLatitude,
   longitude:v.siteLongitude,
   radiusMetres:siteRadius,
   checkInAt:v.checkInAt,
   checkOutAt:v.checkOutAt||null,
   insideRadius:v.insideRadius,
   inProgress:!v.checkOutAt&&v.status==='active',
  }));

 return {
  employeeId:employee.id,
  employeeName:employee.fullName,
  fromDate:from,
  toDate:to,
  siteRadiusMetres:siteRadius,
  points,
  visits,
  customerStops,
  travel,
  stops,
  recordedDistanceKm:Math.round((metres/1000)*1000)/1000,
  totalDurationMinutes,
  travelMinutes,
  distanceMethod:'Haversine distance between received GPS samples; not a road-routing estimate',
 };
}

export function fieldSummary(g:Graph,q:Data){
 const from=normalizeIsoDate(String(q.fromDate||q.date||today(g.timezone))),to=normalizeIsoDate(String(q.toDate||q.date||from)),policy=g.setting('field-policy');
 const siteRadius=Number(policy.siteRadiusMetres||200),stopMinutes=Number(policy.unplannedStopMinutes||10),missingMinutes=Number(policy.missingSignalMinutes||15);
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:g.timezone});
 const calendarDate=(value:string)=>{const ms=Date.parse(value);return Number.isFinite(ms)?fmt.format(new Date(ms)):'';};
 const permittedEmployees=g.list('employees').filter(e=>canSee(g,{...e,kind:'visits',employeeId:e.id,ownerId:e.id,createdBy:undefined} as any));
 const permittedIds=new Set(permittedEmployees.map(e=>e.id));
 const employees=permittedEmployees.filter(e=>(!q.employeeId||q.employeeId===e.id)&&(!q.officeId||q.officeId===e.officeId)&&(!q.managerId||e.reportingManagerId===q.managerId));
 const allVisits=g.list('visits'),allLocations=g.list('locations'),allLeads=g.list('leads'),allTasks=g.list('tasks'),allFollowUps=g.list('follow-ups'),allProposals=g.list('proposals');
 const rolesById=new Map(g.list('roles').map(r=>[r.id,r]));
 const officesById=new Map(g.list('offices').map(o=>[o.id,o]));
 const leadsById=new Map(allLeads.map(l=>[l.id,l]));
 const outcomesById=new Map(g.list('master:visit-outcomes').map(o=>[o.id,o]));
 const siteLeads=allLeads.filter(l=>l.siteLatitude!=null&&l.siteLongitude!=null);
 const todayIso=today(g.timezone);

 return employees.map(e=>{
  const rawVisits=allVisits
   .filter(v=>v.employeeId===e.id&&canSee(g,v)&&v.checkInAt&&calendarDate(v.checkInAt)>=from&&calendarDate(v.checkInAt)<=to)
   .sort((a,b)=>Date.parse(a.checkInAt)-Date.parse(b.checkInAt));
  const locPoints=allLocations.filter(l=>l.employeeId===e.id&&calendarDate(String(l.timestamp||l.capturedAt||''))>=from&&calendarDate(String(l.timestamp||l.capturedAt||''))<=to);
  const visitPts=rawVisits.flatMap(v=>{
   const pts:Data[]=[];
   if(v.latitude!=null&&v.longitude!=null&&v.checkInAt)pts.push({employeeId:e.id,latitude:v.latitude,longitude:v.longitude,timestamp:v.checkInAt,capturedAt:v.checkInAt});
   if(v.checkOutLocation?.latitude!=null&&v.checkOutLocation?.longitude!=null&&v.checkOutAt)pts.push({employeeId:e.id,latitude:v.checkOutLocation.latitude,longitude:v.checkOutLocation.longitude,timestamp:v.checkOutAt,capturedAt:v.checkOutAt});
   return pts;
  });
  const byMs=new Map<number,Data>();
  for(const raw of [...locPoints,...visitPts]){
   const p=validPointCoords(raw);
   if(p&&!byMs.has(p._ms))byMs.set(p._ms,p);
  }
  const points=[...byMs.values()].sort((a,b)=>a._ms-b._ms).map(({_ms,...rest})=>rest);
  const visits=enrichVisitsWithTravel(rawVisits,points,leadsById,outcomesById);
  const {metres,stops,travelMinutes}=computeTravelAndStops(points,siteLeads,siteRadius,stopMinutes);
  const minutesAtCustomers=visits.reduce((sum,v)=>sum+(v.checkOutAt?Math.max(0,(Date.parse(v.checkOutAt)-Date.parse(v.checkInAt))/60000):0),0);

  let maxGapMinutes=0;
  for(let i=1;i<points.length;i++){
   const gap=(Date.parse(points[i].timestamp)-Date.parse(points[i-1].timestamp))/60000;
   if(gap>=missingMinutes&&gap>maxGapMinutes)maxGapMinutes=Math.round(gap);
  }
  const latest=points.at(-1),signalAgeMinutes=latest?(Date.now()-Date.parse(latest.timestamp))/60000:null;
  const isTodayIncluded=from<=todayIso&&to>=todayIso;
  const missingSignal=isTodayIncluded&&signalAgeMinutes!=null&&signalAgeMinutes>missingMinutes;
  const gpsGapMinutes=missingSignal?Math.max(maxGapMinutes,Math.round(signalAgeMinutes!)):maxGapMinutes;

  const att=attendance(g,e,from);
  const office=officesById.get(att.officeId||e.officeId);
  const role=rolesById.get(e.roleId);
  const manager=permittedIds.has(e.reportingManagerId)?permittedEmployees.find(person=>person.id===e.reportingManagerId):undefined;

  const empLeads=allLeads.filter(l=>l.ownerId===e.id||l.createdBy===e.id);
  const leadsNew=empLeads.filter(l=>{const d=calendarDate(String(l.createdAt||''));return d>=from&&d<=to;}).length;
  const leadsMoved=empLeads.filter(l=>{const d=calendarDate(String(l.updatedAt||''));const c=calendarDate(String(l.createdAt||''));return d>=from&&d<=to&&d!==c;}).length;
  const proposalsSent=allProposals.filter(p=>(p.ownerId===e.id||p.createdBy===e.id)&&calendarDate(String(p.createdAt||''))>=from&&calendarDate(String(p.createdAt||''))<=to).length;

  const empTasks=allTasks.filter(t=>(t.ownerId===e.id||(Array.isArray(t.assigneeIds)&&t.assigneeIds.includes(e.id)))&&!t.deletedAt);
  const followUpTasks=empTasks.filter(t=>!!t.followUpOf);
  const regularTasks=empTasks.filter(t=>!t.followUpOf);
  const loggedFollowUps=allFollowUps.filter(f=>(f.ownerId===e.id||f.createdBy===e.id)&&calendarDate(String(f.createdAt||''))>=from&&calendarDate(String(f.createdAt||''))<=to);
  const followUpsDone=loggedFollowUps.length+followUpTasks.filter(t=>t.status==='done'&&calendarDate(String(t.completedAt||t.updatedAt||''))>=from&&calendarDate(String(t.completedAt||t.updatedAt||''))<=to).length;
  const followUpsDue=followUpTasks.filter(t=>t.status!=='done'&&t.dueDate&&t.dueDate>=from&&t.dueDate<=to).length;
  const followUpsMissed=followUpTasks.filter(t=>t.status!=='done'&&t.dueDate&&t.dueDate<to).length;
  const tasksDone=regularTasks.filter(t=>t.status==='done'&&calendarDate(String(t.completedAt||t.updatedAt||''))>=from&&calendarDate(String(t.completedAt||t.updatedAt||''))<=to).length;
  const tasksOverdue=regularTasks.filter(t=>t.status!=='done'&&t.dueDate&&t.dueDate<=to).length;
  const scheduledVisitTasks=empTasks.filter(t=>t.dueDate&&t.dueDate>=from&&t.dueDate<=to&&/visit/i.test(String(t.title||''))).length;
  const plannedVisits=Math.max(visits.length,scheduledVisitTasks);

  let dailyBreakdown:Data[]|undefined;
  if(from<to&&isValidIsoDate(from)&&isValidIsoDate(to)){
   const days:Data[]=[];
   let cursor=from;
   for(let guard=0;guard<62&&cursor<=to;guard++){
    const dayAtt=attendance(g,e,cursor);
    const dayVisits=visits.filter(v=>calendarDate(v.checkInAt)===cursor);
    const dayPts=points.filter(p=>calendarDate(p.timestamp)===cursor);
    let dayMetres=0;
    for(let i=1;i<dayPts.length;i++)dayMetres+=distance(Number(dayPts[i-1].latitude),Number(dayPts[i-1].longitude),Number(dayPts[i].latitude),Number(dayPts[i].longitude));
    const dayMins=dayVisits.reduce((s,v)=>s+(v.checkOutAt?Math.max(0,(Date.parse(v.checkOutAt)-Date.parse(v.checkInAt))/60000):0),0);
    days.push({date:cursor,status:dayAtt.status,checkInAt:(dayAtt as any).checkInAt||null,checkOutAt:(dayAtt as any).checkOutAt||null,lateMinutes:(dayAtt as any).lateMinutes||0,visits:dayVisits.length,completedVisits:dayVisits.filter(v=>v.status==='completed'||!!v.checkOutAt).length,distanceKm:Math.round((dayMetres/1000)*10)/10,minutesAtCustomers:Math.round(dayMins)});
    cursor=plusDays(cursor,1);
   }
   dailyBreakdown=days;
  }

  const lastBattery=(latest as any)?.batteryPercent??(latest as any)?.batteryLevel??null;
  const roleLabel=role?.name||role?.code||e.designation||'Team member';
  const isFieldRole=/field|sales|site|service|engineer/i.test(`${roleLabel} ${e.designation||''}`);

  return {
   employeeId:e.id,
   name:e.fullName,
   roleName:roleLabel,
   designation:e.designation||'',
   phone:e.phone||'',
   workEmail:e.workEmail||'',
   officeId:e.officeId||null,
   officeName:office?.name||null,
   active:e.active!==false,
   isField:isFieldRole||visits.length>0||points.length>0,
   managerId:manager?.id||null,
   managerName:manager?.fullName||null,
   fromDate:from,
   toDate:to,
   attendance:office?{...att,officeName:office.name}:att,
   visits:visits.length,
   plannedVisits,
   completedVisits:visits.filter(v=>v.status==='completed'||!!v.checkOutAt).length,
   insideRadius:visits.filter(v=>v.insideRadius).length,
   minutesAtCustomers,
   travelMinutes,
   recordedDistanceKm:metres/1000,
   distanceMethod:'Haversine distance between received GPS samples; not a road-routing estimate',
   unplannedStops:stops,
   signalAgeMinutes,
   missingSignal,
   gpsGapMinutes,
   lastPingAt:latest?.timestamp||null,
   lastBatteryPercent:lastBattery,
   leadsNew,
   leadsMoved,
   proposalsSent,
   followUpsDone,
   followUpsDue,
   followUpsMissed,
   tasksDone,
   tasksOverdue,
   tasksTotal:regularTasks.length,
   dailyBreakdown,
   points,
   visitRecords:visits,
  };
 });
}
