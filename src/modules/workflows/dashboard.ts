import {Graph,plusDays,today} from '../../common/graph';
import {Data,RecordRow} from '../../common/types';
import {canSee} from './access';
import {attendance} from './workflow.service';
import {projectLeadCalculation} from '../leads/leads.service';

const DAY=86400000;
const datePart=(value:any)=>typeof value==='string'?value.slice(0,10):'';
const asDate=(value:string)=>new Date(value+'T12:00:00Z');
const shift=(value:string,days:number)=>{const d=asDate(value);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
const monthStart=(value:string,offset=0)=>{const d=asDate(value);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+offset);return d.toISOString().slice(0,10);};
const monthEnd=(value:string,offset=0)=>{const d=asDate(value);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+offset+1);d.setUTCDate(0);return d.toISOString().slice(0,10);};
const monthKey=(value:string)=>value.slice(0,7);
const monthLabel=(value:string)=>new Intl.DateTimeFormat('en-GB',{month:'short',year:'2-digit',timeZone:'UTC'}).format(asDate(value));
const number=(value:any)=>Number.isFinite(Number(value))?Number(value):0;
const uniqueNames=(ids:string[],employees:RecordRow[])=>Array.from(new Set(ids)).map(id=>employees.find(e=>e.id===id)?.fullName).filter(Boolean);
function period(g:Graph,q:Data){
 const current=today(g.timezone),range=String(q.range||'6');let from='',to=current;
 if(range==='custom'&&q.fromDate&&q.toDate){from=String(q.fromDate).slice(0,10);to=String(q.toDate).slice(0,10);}
 else if(q.fromDate&&q.toDate){from=String(q.fromDate).slice(0,10);to=String(q.toDate).slice(0,10);}
 else if(range==='today')from=to=current;
 else if(range==='yesterday')from=to=plusDays(current,-1);
 else if(range==='lastweek'){
  const weekday=(asDate(current).getUTCDay()+6)%7;to=plusDays(current,-weekday-1);from=plusDays(to,-6);
 }else{
  const months=range==='3'?3:range==='12'?12:6;
  from=monthStart(current,-months);to=current;
 }
 const days=Math.max(1,Math.floor((asDate(to).getTime()-asDate(from).getTime())/DAY)+1);
 const previousTo=plusDays(from,-1),previousFrom=shift(previousTo,-days+1);
 return {range,from,to,previousFrom,previousTo};
}
export function dashboardData(g:Graph,q:Data={}){
 const selected=period(g,q),current=today(g.timezone),todayDate=asDate(current),weekStart=shift(current,-((todayDate.getUTCDay()+6)%7)),nextTwoWeeks=plusDays(current,14);
 const rows=(kind:string)=>g.list(kind).filter(row=>canSee(g,row));
 const allEmployees=rows('employees').filter(e=>e.active!==false);
 const allEmpById=new Map(allEmployees.map(e=>[e.id,e]));
 const allLeads=rows('leads').map(l=>{
  if(!l.leadTypeId)return l;
  const hasInputs=Boolean(l.fuelId||l.dailyConsumption||l.monthlyConsumption||(Array.isArray(l.cylinderLines)&&l.cylinderLines.length)||(Array.isArray(l.thermalEquipment)&&l.thermalEquipment.length));
  if(!hasInputs&&l.calculation)return l;
  const p=projectLeadCalculation(g,l);
  return p.calculationStatus==='complete'?p:l;
 });
 const allLeadById=new Map(allLeads.map(l=>[l.id,l]));
 const officeId=q.officeId?String(q.officeId):'',ownerId=q.ownerId?String(q.ownerId):'',stateId=q.stateId?String(q.stateId):'',leadTypeId=q.leadTypeId?String(q.leadTypeId):'';
 const employees=allEmployees.filter(e=>(!officeId||e.officeId===officeId)&&(!stateId||e.stateId===stateId)&&(!ownerId||e.id===ownerId));
 const empIds=new Set(employees.map(e=>e.id));
 const leadOffice=(lead?:Data)=>lead?.officeId||allEmpById.get(lead?.ownerId)?.officeId||'';
 const matchesLead=(lead:Data)=>(!officeId||leadOffice(lead)===officeId)&&(!ownerId||lead.ownerId===ownerId)&&(!stateId||lead.stateId===stateId)&&(!leadTypeId||lead.leadTypeId===leadTypeId);
 const leads=allLeads.filter(matchesLead);
 const tasks=rows('tasks').filter(task=>{
  const linked=allLeadById.get(task.leadId||task.followUpOf);
  const taskOffice=task.officeId||leadOffice(linked)||allEmpById.get(task.ownerId||task.assigneeIds?.[0])?.officeId||'';
  if(officeId&&taskOffice!==officeId)return false;
  if(ownerId&&task.ownerId!==ownerId&&!(task.assigneeIds||[]).includes(ownerId))return false;
  if(stateId&&linked?.stateId!==stateId)return false;
  if(leadTypeId&&linked?.leadTypeId!==leadTypeId)return false;
  return true;
 });
 const proposals=rows('proposals').filter(proposal=>{
  const linked=allLeadById.get(proposal.leadId);
  const propOffice=proposal.officeId||leadOffice(linked)||allEmpById.get(proposal.ownerId||'') ?.officeId||'';
  if(officeId&&propOffice!==officeId)return false;
  if(ownerId&&proposal.ownerId!==ownerId)return false;
  if(stateId&&(proposal.stateId||linked?.stateId)!==stateId)return false;
  if(leadTypeId&&(proposal.leadTypeId||linked?.leadTypeId)!==leadTypeId)return false;
  return true;
 });
 const visits=rows('visits').filter(visit=>{
  const linked=allLeadById.get(visit.leadId);
  const visitOffice=visit.officeId||leadOffice(linked)||allEmpById.get(visit.employeeId)?.officeId||'';
  if(officeId&&visitOffice!==officeId)return false;
  if(ownerId&&visit.employeeId!==ownerId)return false;
  if(stateId&&linked?.stateId!==stateId)return false;
  if(leadTypeId&&linked?.leadTypeId!==leadTypeId)return false;
  return true;
 });
 const stages=g.list('master:lead-stages'),states=g.list('master:states'),leaveTypes=g.list('master:leave-types'),leadTypes=g.list('master:lead-types'),offices=rows('offices');
 const stageById=new Map(stages.map(s=>[s.id,s]));
 const stateById=new Map(states.map(s=>[s.id,s]));
 const leaveTypeById=new Map(leaveTypes.map(t=>[t.id,t]));
 const empById=new Map(employees.map(e=>[e.id,e]));
 const stageFor=(lead:Data)=>stageById.get(lead.stageId);
 const isWon=(lead:Data)=>String(stageFor(lead)?.terminalOutcome||stageFor(lead)?.code||stageFor(lead)?.name||'').toLowerCase()==='won';
 const inRange=(value:any,from=selected.from,to=selected.to)=>{const date=datePart(value);return !!date&&date>=from&&date<=to;};
 const openLeads=leads.filter(lead=>!stageFor(lead)?.closesLead);
 const created=leads.filter(lead=>inRange(lead.createdAt));
 const won=leads.filter(lead=>isWon(lead)&&inRange(lead.wonAt||lead.updatedAt));
 const isSent=(proposal:Data)=>['sent','accepted','approved','won'].includes(String(proposal.status||'').toLowerCase());
 const proposalDate=(proposal:Data)=>proposal.sentAt||proposal.updatedAt||proposal.createdAt;
 const sent=proposals.filter(proposal=>isSent(proposal)&&inRange(proposalDate(proposal)));
 const previousCreated=leads.filter(lead=>inRange(lead.createdAt,selected.previousFrom,selected.previousTo)).length;
 const previousWon=leads.filter(lead=>isWon(lead)&&inRange(lead.wonAt||lead.updatedAt,selected.previousFrom,selected.previousTo)).length;
 const previousSent=proposals.filter(proposal=>isSent(proposal)&&inRange(proposalDate(proposal),selected.previousFrom,selected.previousTo)).length;
 const annualSaving=openLeads.reduce((sum,lead)=>sum+number(lead.calculation?.monthlySavings??lead.monthlySavings)*12,0);
 const previousOpen=leads.filter(lead=>!stageFor(lead)?.closesLead&&datePart(lead.createdAt)<=selected.previousTo).reduce((sum,lead)=>sum+number(lead.calculation?.monthlySavings??lead.monthlySavings)*12,0);
 const trend=(value:number,previous:number)=>({value,previous,percent:previous?Math.round((value-previous)*100/previous):null});
 const months:Data[]=[];
 const first=asDate(selected.from),last=asDate(selected.to);
 for(let d=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),1,12));d<=last;d.setUTCMonth(d.getUTCMonth()+1)){
  const key=d.toISOString().slice(0,7);months.push({key,label:monthLabel(key+'-01'),created:0,won:0,proposals:0,saving:0});
 }
 if(!months.length)months.push({key:monthKey(selected.from),label:monthLabel(selected.from),created:0,won:0,proposals:0,saving:0});
 for(const lead of created){const item=months.find(month=>month.key===monthKey(datePart(lead.createdAt)));if(item){item.created++;item.saving+=number(lead.calculation?.monthlySavings??lead.monthlySavings)*12;}}
 for(const lead of won){const item=months.find(month=>month.key===monthKey(datePart(lead.wonAt||lead.updatedAt)));if(item)item.won++;}
 for(const proposal of sent){const item=months.find(month=>month.key===monthKey(datePart(proposalDate(proposal))));if(item)item.proposals++;}
 const pipelineByStage=stages.filter(stage=>stage.active!==false).map(stage=>({id:stage.id,name:stage.name||stage.code,count:leads.filter(lead=>lead.stageId===stage.id).length})).sort((a,b)=>number(stages.find(x=>x.id===a.id)?.sortOrder)-number(stages.find(x=>x.id===b.id)?.sortOrder));
 const overdueTasks=tasks.filter(task=>task.status!=='done'&&datePart(task.dueDate)&&datePart(task.dueDate)<current);
 const overdueFollowups=openLeads.filter(lead=>datePart(lead.followUpDate)&&datePart(lead.followUpDate)<current);
 const activeTasks=tasks.filter(task=>task.status!=='done');
 const taskStatuses=[
  {key:'todo',label:'To-Do',count:tasks.filter(task=>task.status==='todo').length,overdue:overdueTasks.filter(task=>task.status==='todo').length},
  {key:'week',label:'This Week',count:tasks.filter(task=>task.status==='week').length,overdue:0},
  {key:'prog',label:'In Progress',count:tasks.filter(task=>task.status==='prog').length,overdue:overdueTasks.filter(task=>task.status==='prog').length},
  {key:'done',label:'Done this week',count:tasks.filter(task=>task.status==='done'&&inRange(task.completedAt,weekStart,current)).length,overdue:0},
 ];
 const checkins=employees.map(employee=>({employee,result:attendance(g,employee,current)}));
 const checkedIn=checkins.filter(item=>['present','late'].includes(item.result.status));
 const scheduled=checkins.filter(item=>['present','late','leave','absent'].includes(item.result.status));
 const late=checkins.filter(item=>item.result.status==='late').length,onLeave=checkins.filter(item=>item.result.status==='leave').length,absent=checkins.filter(item=>item.result.status==='absent').length;
 const leaveRequests=rows('leave-requests').filter(item=>(!officeId&&!ownerId&&!stateId)||empIds.has(item.employeeId)),pendingLeaves=leaveRequests.filter(item=>item.status==='Pending'),appeals=leaveRequests.filter(item=>item.status==='Appealed');
 const pendingCompOff=rows('comp-off-claims').filter(item=>item.status==='Pending'&&((!officeId&&!ownerId&&!stateId)||empIds.has(item.employeeId)));
 const pendingItemRequests=rows('item-requests').filter(item=>item.status==='pending');
 const pendingInventory=rows('inventory-movements').filter(item=>['pending','requested'].includes(item.status));
 const pendingRegularisations=rows('attendance-regularisations').filter(item=>item.status==='Pending'&&((!officeId&&!ownerId&&!stateId)||empIds.has(item.employeeId)));
 const approvals={leave:pendingLeaves.length,appeals:appeals.length,compOff:pendingCompOff.length,items:pendingItemRequests.length,inventory:pendingInventory.length,regularisations:pendingRegularisations.length};
 const upcomingLeaves=leaveRequests.filter(item=>['Approved','Re-approved'].includes(item.status)&&item.toDate>=current&&item.fromDate<=nextTwoWeeks).map(item=>({id:item.id,employee:empById.get(item.employeeId)?.fullName||'Team member',leaveType:leaveTypeById.get(item.leaveTypeId)?.name||'Leave',fromDate:item.fromDate,toDate:item.toDate,days:number(item.days),outToday:item.fromDate<=current&&item.toDate>=current})).sort((a,b)=>a.fromDate.localeCompare(b.fromDate));
 const team=employees.map(employee=>{
  const owned=created.filter(lead=>lead.ownerId===employee.id),ownedWon=won.filter(lead=>lead.ownerId===employee.id);
  const proposalsSent=sent.filter(proposal=>proposal.ownerId===employee.id).length;
  const employeeVisits=visits.filter(visit=>visit.employeeId===employee.id&&inRange(visit.checkInAt)).length;
  return {id:employee.id,name:employee.fullName||employee.name||'Team member',state:stateById.get(employee.stateId)?.name||employee.state||employee.stateName||employee.baseLocation||'—',leads:owned.length,proposals:proposalsSent,won:ownedWon.length,winRate:owned.length?Math.round(ownedWon.length*100/owned.length):0,visits:employeeVisits};
 }).filter(person=>person.leads||person.proposals||person.won||person.visits).sort((a,b)=>b.leads-a.leads||a.name.localeCompare(b.name)).slice(0,8);
 const taskOwnerIds=overdueTasks.flatMap(task=>task.assigneeIds||[task.ownerId]).filter((id):id is string=>Boolean(id));
 const followupOwnerIds=overdueFollowups.map(lead=>lead.ownerId).filter((id):id is string=>Boolean(id));
 const taskOwners=uniqueNames(taskOwnerIds,employees);
 const followupOwners=uniqueNames(followupOwnerIds,employees);
 const annualSavingData=previousOpen>0&&selected.range!=='today'
  ?{value:annualSaving,previous:previousOpen,changePercent:Math.round((annualSaving-previousOpen)*100/previousOpen),scope:'period_comparison'}
  :{value:annualSaving,previous:null,changePercent:null,scope:'current_snapshot'};
 return {
  date:current,period:selected,
  filters:{officeId:officeId||null,ownerId:ownerId||null,stateId:stateId||null,leadTypeId:leadTypeId||null},
  filterOptions:{
   offices:offices.map(o=>({id:o.id,name:o.name||o.code})),
   owners:allEmployees.map(e=>({id:e.id,name:e.fullName||e.name})),
   states:states.filter(s=>s.active!==false).map(s=>({id:s.id,name:s.name||s.code})),
   leadTypes:leadTypes.filter(t=>t.active!==false).map(t=>({id:t.id,name:t.name||t.code})),
  },
  sales:{leadsCreated:trend(created.length,previousCreated),proposalsSent:trend(sent.length,previousSent),won:trend(won.length,previousWon),annualSaving:annualSavingData},
  leadSeries:months,pipelineByStage,
  operations:{
   tasksOverdue:{count:overdueTasks.length,owners:taskOwners},followUpsOverdue:{count:overdueFollowups.length,owners:followupOwners},
   attendance:{checkedIn:checkedIn.length,total:scheduled.length,late,onLeave,absent},
   approvals:{total:Object.values(approvals).reduce((sum,value)=>sum+value,0),...approvals},
  },
  taskStatuses,upcomingLeaves,team,
  openLeadCount:openLeads.length,
  taskCount:activeTasks.length,
 };
}
