import {Graph,today} from '../../common/graph';
import {Data} from '../../common/types';
import {canSee} from './access';
import {attendance,distance} from './workflow.service';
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
  const points=allLocations.filter(v=>v.employeeId===e.id&&calendarDate(v.timestamp)>=from&&calendarDate(v.timestamp)<=to).sort((a,b)=>a.timestamp.localeCompare(b.timestamp));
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
