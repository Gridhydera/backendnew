import {BadRequestException,ForbiddenException} from '@nestjs/common';
import {Graph,today} from '../../common/graph';
import {Data} from '../../common/types';
import {assertAccess,canSee} from './access';
import {attendance,distance} from './workflow.service';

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

export function buildEmployeeRoute(g:Graph,employeeId:string,q:Data){
 const employee=g.get('employees',employeeId);
 if(!canSee(g,{...employee,kind:'visits',employeeId:employee.id,ownerId:employee.id,createdBy:undefined} as any))throw new ForbiddenException('Record access denied');
 const from=String(q.fromDate||q.date||today(g.timezone));
 const to=String(q.toDate||q.date||from);
 if(!isValidIsoDate(from)||!isValidIsoDate(to)||from>to)throw new BadRequestException('Invalid date range');
 const policy=g.setting('field-policy');
 const siteRadius=Number(policy.siteRadiusMetres||200),stopMinutes=Number(policy.unplannedStopMinutes||10);
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:g.timezone});
 const calendarDate=(value:string)=>fmt.format(new Date(value));
 const siteLeads=g.list('leads').filter(l=>l.siteLatitude!=null&&l.siteLongitude!=null);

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

 const visits=g.list('visits')
  .filter(v=>v.employeeId===employee.id&&canSee(g,v)&&v.checkInAt&&calendarDate(v.checkInAt)>=from&&calendarDate(v.checkInAt)<=to)
  .sort((a,b)=>Date.parse(a.checkInAt)-Date.parse(b.checkInAt));

 let metres=0;
 const stops:Data[]=[];
 const travel:Data[]=[];
 let stopStart=0;
 let travelStart=0;

 for(let i=0;i<points.length;i++){
  if(i>0){
   const prev=points[i-1],curr=points[i];
   const legMetres=distance(prev.latitude,prev.longitude,curr.latitude,curr.longitude);
   metres+=legMetres;
   if(legMetres>30){
    if(travelStart===i-1||i===1){
     // active movement leg
    }
   }
  }
  if(i>0){
   const anchor=points[stopStart],curr=points[i];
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

 return {
  employeeId:employee.id,
  employeeName:employee.fullName,
  fromDate:from,
  toDate:to,
  points,
  visits,
  travel,
  stops,
  recordedDistanceKm:Math.round((metres/1000)*1000)/1000,
  totalDurationMinutes,
  travelMinutes,
  distanceMethod:'Haversine distance between received GPS samples; not a road-routing estimate',
 };
}

 export function fieldSummary(g:Graph,q:Data){
 const from=q.fromDate||q.date||today(g.timezone),to=q.toDate||q.date||from,policy=g.setting('field-policy');
 const siteRadius=Number(policy.siteRadiusMetres||200),stopMinutes=Number(policy.unplannedStopMinutes||10),missingMinutes=Number(policy.missingSignalMinutes||30);
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:g.timezone});
 const calendarDate=(value:string)=>fmt.format(new Date(value));
 const permittedEmployees=g.list('employees').filter(e=>canSee(g,{...e,kind:'visits',employeeId:e.id,ownerId:e.id,createdBy:undefined} as any));
 const permittedIds=new Set(permittedEmployees.map(e=>e.id));
 const employees=permittedEmployees.filter(e=>(!q.employeeId||q.employeeId===e.id)&&(!q.officeId||q.officeId===e.officeId)&&(!q.managerId||e.reportingManagerId===q.managerId));
 const allVisits=g.list('visits'),allLocations=g.list('locations');
 const siteLeads=g.list('leads').filter(l=>l.siteLatitude!=null&&l.siteLongitude!=null);
 return employees.map(e=>{
  const visits=allVisits.filter(v=>v.employeeId===e.id&&canSee(g,v)&&calendarDate(v.checkInAt)>=from&&calendarDate(v.checkInAt)<=to);
  const locPoints=allLocations.filter(v=>v.employeeId===e.id&&calendarDate(v.timestamp)>=from&&calendarDate(v.timestamp)<=to);
  const visitPts=visits.flatMap(v=>{
   const pts:Data[]=[];
   if(v.latitude!=null&&v.longitude!=null&&v.checkInAt)pts.push({employeeId:e.id,latitude:v.latitude,longitude:v.longitude,timestamp:v.checkInAt,capturedAt:v.checkInAt});
   if(v.checkOutLocation?.latitude!=null&&v.checkOutLocation?.longitude!=null&&v.checkOutAt)pts.push({employeeId:e.id,latitude:v.checkOutLocation.latitude,longitude:v.checkOutLocation.longitude,timestamp:v.checkOutAt,capturedAt:v.checkOutAt});
   return pts;
  });
  const byTs=new Map<string,Data>();
  for(const p of [...locPoints,...visitPts]){const key=String(p.timestamp||p.capturedAt||'');if(key&&!byTs.has(key))byTs.set(key,p);}
  const points=[...byTs.values()].sort((a,b)=>String(a.timestamp).localeCompare(String(b.timestamp)));
  let metres=0;for(let i=1;i<points.length;i++)metres+=distance(Number(points[i-1].latitude),Number(points[i-1].longitude),Number(points[i].latitude),Number(points[i].longitude));
  const minutesAtCustomers=visits.reduce((sum,v)=>sum+(v.checkOutAt?Math.max(0,(Date.parse(v.checkOutAt)-Date.parse(v.checkInAt))/60000):0),0);
  const stops:Data[]=[];let start=0;
  for(let end=1;end<points.length;end++){
   const a=points[start],b=points[end];
   if(distance(Number(a.latitude),Number(a.longitude),Number(b.latitude),Number(b.longitude))>30){start=end;continue;}
   const minutes=(Date.parse(b.timestamp)-Date.parse(a.timestamp))/60000;
   const nearCustomer=siteLeads.some(l=>distance(Number(b.latitude),Number(b.longitude),Number(l.siteLatitude),Number(l.siteLongitude))<=siteRadius);
   if(minutes>=stopMinutes&&!nearCustomer){stops.push({from:a.timestamp,to:b.timestamp,minutes,latitude:a.latitude,longitude:a.longitude});start=end;}
  }
  const latest=points.at(-1),signalAgeMinutes=latest?(Date.now()-Date.parse(latest.timestamp))/60000:null;
  const manager=permittedIds.has(e.reportingManagerId)?permittedEmployees.find(person=>person.id===e.reportingManagerId):undefined;
  return {employeeId:e.id,name:e.fullName,managerId:manager?.id||null,managerName:manager?.fullName||null,fromDate:from,toDate:to,attendance:attendance(g,e,from),visits:visits.length,completedVisits:visits.filter(v=>v.status==='completed').length,insideRadius:visits.filter(v=>v.insideRadius).length,minutesAtCustomers,recordedDistanceKm:metres/1000,distanceMethod:'Haversine distance between received GPS samples; not a road-routing estimate',unplannedStops:stops,signalAgeMinutes,missingSignal:signalAgeMinutes!=null&&signalAgeMinutes>missingMinutes,points,visitRecords:visits};
 });
}
