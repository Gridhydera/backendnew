import {BadRequestException,ForbiddenException} from '@nestjs/common';
import {Graph,today,plusDays} from '../../common/graph';
import {Data,RecordRow} from '../../common/types';
import {canSee} from './access';
import {attendance,distance} from './workflow.service';
import {resolveSchedule} from './reporting-timings';
import definitions from '../../../assets/report-definitions.json';
function matches(row:Data,criteria:any[]=[]):boolean{
 return criteria.every(([key,value])=>{
  const x=row[key];
  if(Array.isArray(value))return value.includes(x);
  if(value&&typeof value==='object'){
   if(value.op==='>')return typeof x==='number'&&x>Number(value.v);
   if(value.op==='<>')return value.v===''?x!==null&&x!==undefined&&x!=='':String(x)!==String(value.v);
   if(value.op==='eq')return String(x)===String(value.v);
   if(value.op==='num')return typeof x==='number'&&x!==0;
   if(value.op==='>=')return x>=Number(value.v);
   if(value.op==='<=')return x<=Number(value.v);
   return false;
  }
  return x===value;
 });
}
function agg(rows:Data[],kind:string,key?:string,criteria:any[]=[]){
 const rs=rows.filter(row=>matches(row,criteria));if(kind==='count')return rs.length;
 const values=rs.map(row=>row[key!]).filter(v=>typeof v==='number'&&Number.isFinite(v));const sum=values.reduce((a,b)=>a+b,0);
 return kind==='sum'?sum:values.length?sum/values.length:0;
}
function metric(rows:Data[],k:Data){
 if(k.kind==='ratio'){const den=agg(rows,'count',undefined,k.den);return den?agg(rows,'count',undefined,k.num)/den:0;}
 if(k.kind==='sumratio'){const den=agg(rows,'sum',k.den,k.crit);return den?agg(rows,'sum',k.num,k.crit)/den:0;}
 return agg(rows,k.kind,k.key,k.crit);
}
function breakdown(rows:Data[],b:Data){
 let categories:any[]=b.order||[...new Set(rows.filter(r=>matches(r,b.crit)).map(r=>r[b.dim]).filter(v=>v!=null))];
 if(!b.order)categories.sort((a,c)=>agg(rows,b.kind||'count',b.key,[[b.dim,c],...(b.crit||[])])-agg(rows,b.kind||'count',b.key,[[b.dim,a],...(b.crit||[])]));
 if(b.top)categories=categories.slice(0,b.top);
 const series=b.series?.[1]||[null];
 return {...b,categories:categories.map(category=>({category,values:series.map((value:any)=>agg(rows,b.kind||'count',b.key,[[b.dim,category],...(b.crit||[]),...(value===null?[]:[[b.series[0],value]])]))})),series};
}
export function reportRows(g:Graph,id:string,b:Data):Data[]{
 const available=(kind:string)=>g.list(kind).filter(r=>canSee(g,r));
 const byId=(kind:string,id?:string|null)=>g.rows.find(r=>r.kind===kind&&(r.id===id||r.code===id));
 const label=(kind:string,id?:string|null)=>{const r=byId(kind,id);return r?.name||r?.fullName||r?.code||'';};
 const date=(v:any)=>typeof v==='string'?v.slice(0,10):'';
 const month=(v:string)=>v?new Intl.DateTimeFormat('en-GB',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(v+'T12:00:00Z')).replace(' ','-'):'';
 const age=(d:string)=>d?Math.max(0,Math.round((Date.parse(today(g.timezone))-Date.parse(d))/864e5)):0;
 const status=(l:Data)=>{const stage=byId('master:lead-stages',l.stageId);const code=stage?.terminalOutcome||stage?.code;return code==='Won'?'Won':code==='Lost'?'Lost':code==='On Hold'?'On Hold':'Open';};
 const leadRow=(l:RecordRow)=>({id:l.code||l.id,n:l.companyName,seg:label('master:lead-types',l.leadTypeId),state:label('master:states',l.stateId)||l.stateId||'',city:l.city||'',plant:label('master:plant-types',l.plantTypeId),fuel:label('master:fuels',l.fuelId),owner:label('employees',l.ownerId),src:label('master:lead-sources',l.sourceId),st:label('master:lead-stages',l.stageId),status:status(l),band:l.priorityBand,score:l.score,kg:Number(l.calculation?.lpgKgPerMonth||0),sav:Number(l.calculation?.monthlySavings||0),c:date(l.createdAt),cm:month(date(l.createdAt)),lu:date(l.updatedAt),fu:l.followUpDate||'',pd:date(l.proposalSentAt),hasp:g.list('proposals').some(p=>p.leadId===l.id)?'Yes':'No',age:age(date(l.createdAt)),wm:month(date(l.wonAt))});
 if(id==='1')return available('leads').map(leadRow);
 if(id==='2')return available('tasks').filter(t=>t.followUpOf).map((t,i)=>{const l=byId('leads',t.leadId);const done=date(t.completedAt);return {sno:i+1,lead:l?.code,n:l?.companyName,owner:label('employees',t.ownerId),st:label('master:lead-stages',l?.stageId),due:t.dueDate,dm:month(t.dueDate),done,ch:t.completionChannel||'',late:done?Math.max(0,Math.round((Date.parse(done)-Date.parse(t.dueDate))/864e5)):null,res:done?(done<=t.dueDate?'On time':'Late'):t.dueDate<today(g.timezone)?'Overdue':'Open'};});
 if(id==='3')return available('tasks').map(t=>({id:t.code||t.id,t:t.title,lead:byId('leads',t.leadId)?.companyName||'',p:label('master:task-priorities',t.priorityId)||t.priorityBand,col:({todo:'To-Do',week:'This Week',prog:'In Progress',done:'Done'} as Data)[t.status]||t.status,a:label('employees',t.assigneeIds?.[0]),aa:(t.assigneeIds||[]).map((id:string)=>label('employees',id)).join(', '),n_as:t.assigneeIds?.length||0,by:label('employees',t.createdBy),c:date(t.createdAt),due:t.dueDate,dw:month(t.dueDate),age:age(date(t.createdAt)),auto:t.automatic?'Yes':'No',cm:g.list('comments').filter(c=>c.entityId===t.id).length}));
 if(id==='4')return available('employees').map(e=>{
  const leads=available('leads').filter(l=>l.ownerId===e.id),visits=available('visits').filter(v=>v.employeeId===e.id),tasks=available('tasks').filter(t=>t.assigneeIds?.includes(e.id));
  const pts=available('locations').filter(l=>l.employeeId===e.id&&l.latitude!=null&&l.longitude!=null).sort((a,c)=>String(a.timestamp||a.capturedAt||'').localeCompare(String(c.timestamp||c.capturedAt||'')));
  let metres=0;for(let i=1;i<pts.length;i++)metres+=distance(Number(pts[i-1].latitude),Number(pts[i-1].longitude),Number(pts[i].latitude),Number(pts[i].longitude));
  const doneTasks=tasks.filter(t=>t.status==='done'&&t.dueDate);
  const onTimeCount=doneTasks.filter(t=>date(t.completedAt)<=String(t.dueDate).slice(0,10)).length;
  return {p:e.fullName,mgr:label('employees',e.reportingManagerId),off:label('offices',e.officeId),m:month(b.asOfDate||today(g.timezone)),own:leads.length,new:leads.filter(l=>date(l.createdAt)>=(b.fromDate||today(g.timezone))).length,won:leads.filter(l=>status(l)==='Won').length,kgw:leads.filter(l=>status(l)==='Won').reduce((s,l)=>s+Number(l.calculation?.lpgKgPerMonth||0),0),vis:visits.length,inside:visits.length?visits.filter(v=>v.insideRadius).length/visits.length:0,km:pts.length>1?Math.round((metres/1000)*100)/100:0,td:tasks.filter(t=>t.status==='done').length,ont:doneTasks.length?onTimeCount/doneTasks.length:null,att:null,wd:null,score:leads.length?leads.reduce((s,l)=>s+Number(l.score||0),0)/leads.length:0};
 });
 if(['5','6'].includes(id))return available('visits').map((v,i)=>{const l=byId('leads',v.leadId);return {sno:i+1,d:date(v.checkInAt),dd:date(v.checkInAt),wk:month(date(v.checkInAt)),p:label('employees',v.employeeId),typ:'Customer visit',place:l?.companyName,area:l?.city,a:v.checkInAt,b:v.checkOutAt||'',mins:v.checkOutAt?(Date.parse(v.checkOutAt)-Date.parse(v.checkInAt))/60000:null,km:null,lead:l?.code,n:l?.companyName,city:l?.city,dist:v.distanceMetres,inside:v.insideRadius?'Yes':'No',why:v.outsideRadiusReason||'',o:label('master:visit-outcomes',v.outcomeId),nx:v.nextStepText||label('master:next-step-types',v.nextStepTypeId),dl:null};});
 if(id==='7'){
  const from=b.fromDate||b.asOfDate||today(g.timezone),to=b.toDate||from;
  if((Date.parse(to)-Date.parse(from))/864e5>366)throw new BadRequestException('Attendance report range must be <=366 days');
  const rows:Data[]=[];
  for(let d=from;d<=to;d=plusDays(d,1))for(const e of available('employees')){const a=attendance(g,e,d),schedule=resolveSchedule(g.list('reporting-timings'),e.id,d);rows.push({sno:rows.length+1,d,wk:month(d),p:e.fullName,off:label('offices',e.officeId),mgr:label('employees',e.reportingManagerId),sch:schedule.startTime,cin:a.checkInAt,late:a.lateMinutes||0,early:a.earlyLeaveMinutes||0,hrs:a.checkOutAt&&a.checkInAt?(Date.parse(a.checkOutAt)-Date.parse(a.checkInAt))/3600000:null,st:({present:'Present',late:'Late',leave:'Leave',absent:'Absent',off:'Week off',holiday:'Holiday',future:'Future'} as Data)[a.status],by:''});}
  return rows;
 }
 if(id==='8')return available('leave-requests').map(l=>({id:l.code||l.id,p:label('employees',l.employeeId),ty:label('master:leave-types',l.leaveTypeId),f:l.fromDate,t:l.toDate,days:l.days,m:month(l.fromDate),st:l.status,ap:label('employees',l.approvedBy),ap_on:date(l.approvedAt),why:l.reason}));
 if(id==='9')return available('quotes').map(q=>{const item=byId('items',q.itemId),vendor=byId('vendors',q.vendorId),min=Math.min(...available('quotes').filter(x=>x.itemId===q.itemId).map(x=>Number(x.unitPrice)));return {item:item?.code||item?.id,it:item?.name,cat:label('master:item-categories',item?.categoryId),unit:label('master:units',q.unitId||item?.unitId),v:vendor?.name,city:vendor?.city,pr:Number(q.unitPrice),gst:byId('master:tax-rates',q.gstRateId)?.percent,landed:Number(q.unitPrice)+Number(q.freightAmount||0),lt:q.leadTimeDays,pay:label('master:payment-terms',q.paymentTermId),valid:q.validUntil,rk:Number(q.unitPrice)===min?'L1':'Other',sp:min?((Number(q.unitPrice)-min)/min):0,extra:Number(q.unitPrice)-min,q:q.referenceNumber};});
 if(id==='10')return available('purchase-orders').flatMap(po=>(po.lines||[]).map((l:Data)=>{
  const gotDate=date(po.receivedAt),expDate=date(po.expectedDeliveryDate);
  const lateDays=gotDate&&expDate?Math.max(0,Math.round((Date.parse(gotDate)-Date.parse(expDate))/864e5)):null;
  const onTime=gotDate&&expDate?(gotDate<=expDate?'Yes':'No'):null;
  return {po:po.code||po.id,d:date(po.createdAt),m:month(date(po.createdAt)),v:label('vendors',po.vendorId),city:byId('vendors',po.vendorId)?.city,cat:label('master:item-categories',byId('items',l.itemId)?.categoryId),it:label('items',l.itemId),proj:byId('leads',po.leadId)?.companyName,qty:Number(l.quantity),val:Number(l.quantity)*Number(l.unitPrice),gst:Number(l.taxAmount||0),tot:Number(l.quantity)*Number(l.unitPrice)+Number(l.taxAmount||0),st:po.status,exp:po.expectedDeliveryDate,got:po.receivedAt||'',late:lateDays,ot:onTime,by:po.createdBy,ap:po.approvedBy||''};
 }));
 if(id==='11')return available('proposals').map((p,i)=>({sno:i+1,no:p.code||p.id,lead:byId('leads',p.leadId)?.code,n:p.companyName,owner:label('employees',p.ownerId),d:date(p.sentAt||p.createdAt),m:month(date(p.sentAt||p.createdAt)),pb:p.priceBasisId,pbm:byId('price-bases',p.priceBasisId)?.priceMonth,lpg:byId('price-bases',p.priceBasisId)?.lpgPricePerKg,fuel:label('master:fuels',p.fuelId),fp:p.customerFuelPrice,kg:p.calculation?.lpgKgPerMonth,sav:p.calculation?.monthlySavings,ver:p.version,st:p.status,valid:p.validUntil,tesa:p.tenureYears,pages:p.pageCount}));
 if(id==='12')return [];
 if(id==='13')return available('price-bases').map(p=>{
  const fuelPrice=(code:string)=>p.fuelPrices?.find((x:Data)=>byId('master:fuels',x.fuelId)?.code===code)?.benchmarkPrice??null;
  return {id:p.code||p.id,eff:p.effectiveFrom,to:p.effectiveUntil||'',how:p.effectiveUntil?'Set end':'Until changed',m:p.priceMonth,lpg:Number(p.lpgPricePerKg),netoff:Number(p.internalNetOffPerKg),tr:Number(p.liquidTransportPerUnit),mt:Number(p.maintenancePercent),FO:fuelPrice('FO'),LDO:fuelPrice('LDO'),HSD:fuelPrice('HSD'),TPO:fuelPrice('TPO'),COAL:fuelPrice('COAL'),kind:p.reason?.startsWith('Monthly')?'Monthly':'Admin change',why:p.reason,by:p.createdBy,at:p.createdAt};
 });
 if(id==='14')return available('retail-deliveries').map((r,i)=>({sno:i+1,inv_no:r.invoiceNumber,d:r.deliveredDate,m:month(r.deliveredDate),id:byId('leads',r.leadId)?.code,n:byId('leads',r.leadId)?.companyName,area:byId('leads',r.leadId)?.city,owner:label('employees',r.ownerId),cyl:label('master:cylinder-types',r.cylinderTypeId),q:Number(r.quantity),kg:Number(r.quantity)*Number(byId('master:cylinder-types',r.cylinderTypeId)?.capacityKg||0),pb:r.priceBasisId,basis:r.priceBasisId,rate:Number(r.unitPrice),inv:Number(r.quantity)*Number(r.unitPrice),gst:Number(r.taxAmount||0),tot:Number(r.quantity)*Number(r.unitPrice)+Number(r.taxAmount||0),drv:r.driverName,gap:null}));
 if(['15','17'].includes(id)){
  if(id==='17'&&g.actor.roleCode!=='Admin')throw new ForbiddenException('Admin-only margin report');
  return available('leads').filter(l=>byId('master:lead-types',l.leadTypeId)?.code==='retail').flatMap(l=>(l.cylinderLines||[]).map((line:Data,i:number)=>({id:l.code||l.id,n:l.companyName,line:i+1,one:i===0?1:0,area:l.city,biz:label('master:retail-business-types',l.retailBusinessTypeId),owner:label('employees',l.ownerId),st:label('master:lead-stages',l.stageId),status:status(l),brand:label('master:brands',line.brandId),vendor:line.supplierName||'',cyl:label('master:cylinder-types',line.cylinderTypeId),qty:Number(line.quantityPerMonth),cur:Number(line.customerPrice||0),cd:Number(line.customerDiscount||0),our:Number(line.ourPrice||0),od:Number(line.ourDiscount||0),dmo:Number(l.calculation?.monthlyRevenue||0),dyr:Number(l.calculation?.annualRevenue||0),gm:line.marginPerCylinder??null,nm:line.netMargin??null,mmo:Number(l.calculation?.monthlyMargin||0),myr:Number(l.calculation?.annualMargin||0),lmo:i===0?Number(l.calculation?.monthlyMargin||0):0,score:l.score,band:l.priorityBand,fu:l.followUpDate})));
 }
 if(id==='16')return available('leads').filter(l=>byId('master:lead-types',l.leadTypeId)?.code==='teaas').map(l=>{
  const kcal=l.calculation?.heatKcalPerHour,bill=Number(l.calculation?.monthlyBill||0),ten=l.tenureYears!=null?Number(l.tenureYears):null;
  return {id:l.code||l.id,n:l.companyName,city:l.city,state:label('master:states',l.stateId)||l.stateId,ind:label('master:plant-types',l.plantTypeId),equip:(l.thermalEquipment||[]).map((x:Data)=>label('master:equipment-types',x.equipmentTypeId)).join(', '),neq:l.thermalEquipment?.length||0,kcal,lk:Number(kcal||0)/1e5,steam:l.calculation?.steamKgPerHour??null,gcal:kcal!=null?Number(kcal)/1e6:null,fuel:label('master:fuels',l.fuelId),cost:Number(l.currentFuelQuantity||0)*Number(l.currentFuelPrice||0),tst:l.steamTariff,tkc:l.heatTariff,bill,sav:Number(l.calculation?.monthlySavings||0),supply:l.proposedFuelIds,ten,cv:ten!=null?bill*12*ten:null,st:label('master:lead-stages',l.stageId),status:status(l),owner:label('employees',l.ownerId),score:l.score,band:l.priorityBand,fu:l.followUpDate};
 });
 throw new BadRequestException('Unknown report');
}
export function runReport(g:Graph,id:string,b:Data,overrideRows?:Data[]){
 const def=definitions.find(d=>String(d.no)===id);if(!def)throw new BadRequestException('Unknown report');
 let rows=overrideRows||reportRows(g,id,b);
 const dateKeys:Data={'1':'c','2':'due','3':'c','4':'m','5':'d','6':'d','7':'d','8':'f','9':'','10':'d','11':'d','12':'d','13':'eff','14':'d','15':'','16':'','17':''};
 const current=b.asOfDate||today(g.timezone);
 let from=b.fromDate,to=b.toDate;
 const start=new Date(current+'T12:00:00Z'),weekday=(start.getUTCDay()+6)%7;
 const monthStart=(shift:number)=>new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+shift,1,12)).toISOString().slice(0,10);
 const monthEnd=(shift:number)=>new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+shift+1,0,12)).toISOString().slice(0,10);
 switch(b.period){
  case 'today':from=to=current;break;
  case 'yesterday':from=to=plusDays(current,-1);break;
  case 'thisweek':from=plusDays(current,-weekday);to=current;break;
  case 'lastweek':from=plusDays(current,-weekday-7);to=plusDays(current,-weekday-1);break;
  case 'thismonth':from=monthStart(0);to=current;break;
  case 'lastmonth':from=monthStart(-1);to=monthEnd(-1);break;
  case 'last3':from=monthStart(-3);to=current;break;
  case 'custom':if(!from||!to)throw new BadRequestException('Custom period requires fromDate and toDate');break;
 }
 if(from&&to&&to<from)throw new BadRequestException('Invalid date range');
 const key=dateKeys[id];
 const hasTime=(v?:string)=>Boolean(v&&/[T ]\d{2}:\d{2}/.test(String(v)));
 const normBound=(v:string,isEnd:boolean)=>{
  const s=String(v||'').trim();
  if(!s)return '';
  if(hasTime(s))return s.replace(' ','T').slice(0,16);
  return s.slice(0,10)+(isEnd?'T23:59':'T00:00');
 };
 const fromBound=from?normBound(from,false):'';
 const toBound=to?normBound(to,true):'';
 if(key&&(fromBound||toBound))rows=rows.filter(row=>{
  const rawVal=String(row[key]||'').trim();
  if(!rawVal)return false;
  const val=hasTime(rawVal)?rawVal.replace(' ','T').slice(0,16):rawVal.slice(0,10)+'T00:00';
  return (!fromBound||val>=fromBound)&&(!toBound||val<=toBound);
 });
 const filterFields:string[]=Array.isArray(def.filters)?def.filters:[];
 const filterDefs=filterFields.map(f=>({key:f,label:String((def.cols as any[]).find(c=>c[0]===f)?.[1]||f),options:[...new Set(rows.map(r=>String(r[f]??'').trim()).filter(Boolean))].sort((x,y)=>x.localeCompare(y))}));
 rows=rows.filter(row=>Object.entries(b.filters||{}).every(([key,value])=>value==null||value===''||String(row[key])===String(value)));
 if(b.criterion)rows=rows.filter(row=>matches(row,b.criterion));
 if(b.sortBy)rows.sort((a,c)=>String(a[b.sortBy]??'').localeCompare(String(c[b.sortBy]??''))*(b.sortOrder==='desc'?-1:1));
 const kpis=(def.kpis as Data[]).map(k=>({...k,value:metric(rows,k)}));
 const charts=(def.breakdowns as Data[]).map(d=>breakdown(rows,d));
 const periodLabel=from&&to?`${from} to ${to}`:(b.period&&b.period!=='all'?String(b.period):(def.period||`As on ${current}`));
 const filterLabel=Object.entries(b.filters||{}).filter(([,v])=>v!=null&&v!=='').map(([k,v])=>`${k}: ${v}`).join(' · ')||'No filters (everything)';
 return {reportId:id,title:def.title,subtitle:def.sub||'',periodLabel,filterLabel,asOfDate:current,filterFields:filterDefs,columns:def.cols,data:rows,kpis,charts,total:rows.length,unavailableColumns:def.cols.map(c=>c[0]).filter(key=>rows.length&&rows.every(row=>row[key]==null))};
}
