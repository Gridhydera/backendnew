import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Graph,today,plusDays} from '../src/common/graph';
import {Actor,Operation} from '../src/common/types';
import {saveLead} from '../src/modules/leads/leads.service';
import {execute} from '../src/modules/workflows/engine';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';

const actor:Actor={id:'admin-user',organizationId:'org',employeeId:'emp-admin',roleCode:'Admin',fullName:'Admin'};
const op=(method:string,path:string):Operation=>{
 const found=(catalogue.endpoints as any[]).find(x=>x.path===`/api/v1${path}`&&x.method===method);
 if(!found)throw new Error(`Missing catalog op: ${method} ${path}`);
 return found as Operation;
};

function v6Fixture(){
 const g=new Graph([],actor);
 const emp1=g.create('employees',{id:'emp-1',fullName:'Owner One',roleCode:'Sales',active:true});
 const emp2=g.create('employees',{id:'emp-2',fullName:'Owner Two',roleCode:'Sales',active:true});
 const leadType=g.create('master:lead-types',{code:'ind',name:'Industrial'});
 const source=g.create('master:lead-sources',{code:'inbound',name:'Inbound'});
 const stageNew=g.create('master:lead-stages',{code:'New',name:'New',closesLead:false,followUpDays:3,points:2,sortOrder:1});
 const stageQual=g.create('master:lead-stages',{code:'Qualified',name:'Qualified',closesLead:false,followUpDays:5,points:8,sortOrder:2});
 const stageWon=g.create('master:lead-stages',{code:'Won',name:'Won',closesLead:true,terminalOutcome:'Won',points:20,sortOrder:3});
 const lead=saveLead(g,{companyName:'V6 Test Co',phone:'9999999999',leadTypeId:leadType.id,sourceId:source.id,ownerId:emp1.id});
 return {g,emp1,emp2,stageNew,stageQual,stageWon,lead};
}

test('One Data Store V6: all 6 cross-module synchronization scenarios', ()=>{
 const {g,emp1,emp2,stageQual,stageWon,lead}=v6Fixture();
 const initialTasks=g.list('tasks').filter(t=>t.followUpOf===lead.id&&t.status!=='done');
 assert.equal(initialTasks.length,1);
 assert.equal(initialTasks[0].ownerId,emp1.id);

 // Scenario 1: Changing lead owner updates associated follow-up task and /follow-ups view
 const owned=execute(g,op('PATCH','/leads/{id}/owner'),{id:lead.id},{ownerId:emp2.id,version:lead.version},{});
 const afterOwnerTask=g.list('tasks').find(t=>t.id===initialTasks[0].id)!;
 assert.equal(afterOwnerTask.ownerId,emp2.id);
 assert.deepEqual(afterOwnerTask.assigneeIds,[emp2.id]);
 const followUps1=execute(g,op('GET','/follow-ups'),{},{},{});
 assert.equal((followUps1.data||followUps1).find((t:any)=>t.id===afterOwnerTask.id)?.ownerId,emp2.id);

 // Scenario 2: Changing lead stage updates follow-up dueDate according to cadence
 const staged=execute(g,op('PATCH','/leads/{id}/stage'),{id:lead.id},{stageId:stageQual.id,version:owned.version},{});
 const expectedQualDate=plusDays(today(g.timezone),5);
 assert.equal(staged.followUpDate,expectedQualDate);
 assert.equal(g.get('tasks',afterOwnerTask.id).dueDate,expectedQualDate);

 // Scenario 4: Changing follow-up date on lead and on task keeps both synchronized
 const customLeadDate=plusDays(today(g.timezone),9);
 const updatedLeadFu=execute(g,op('PATCH','/leads/{id}/follow-up'),{id:lead.id},{followUpDate:customLeadDate,version:staged.version},{});
 assert.equal(updatedLeadFu.followUpDate,customLeadDate);
 assert.equal(g.get('tasks',afterOwnerTask.id).dueDate,customLeadDate);

 const customTaskDate=plusDays(today(g.timezone),11);
 const taskBeforeDue=g.get('tasks',afterOwnerTask.id);
 execute(g,op('PATCH','/tasks/{id}/due-date'),{id:taskBeforeDue.id},{dueDate:customTaskDate,version:taskBeforeDue.version},{});
 assert.equal(g.get('leads',lead.id).followUpDate,customTaskDate);

 // Scenario 3 & 6: Completing follow-up task sets next follow-up date + creates exactly one next task; replay rejects
 const taskToComplete=g.get('tasks',afterOwnerTask.id);
 execute(g,op('POST','/tasks/{id}/complete'),{id:taskToComplete.id},{version:taskToComplete.version,outcome:'Spoke with plant head'},{});
 assert.equal(g.get('tasks',taskToComplete.id).status,'done');
 assert.equal(g.get('leads',lead.id).followUpDate,expectedQualDate);
 const openAfterComplete=g.list('tasks').filter(t=>t.followUpOf===lead.id&&t.status!=='done');
 assert.equal(openAfterComplete.length,1);
 assert.equal(openAfterComplete[0].dueDate,expectedQualDate);
 assert.throws(()=>execute(g,op('POST','/tasks/{id}/complete'),{id:taskToComplete.id},{version:taskToComplete.version},{}));

 // Scenario 5: Dashboard & Today reflect live task and lead state; closing stage closes follow-up task
 const dashBeforeClose=execute(g,op('GET','/dashboard'),{},{},{});
 const todayBeforeClose=execute(g,op('GET','/today'),{},{},{});
 assert.ok(dashBeforeClose.taskStatuses.find((s:any)=>s.key==='todo').count>=1);
 assert.ok(todayBeforeClose&&typeof todayBeforeClose==='object'&&'date' in todayBeforeClose);

 const latestLead=g.get('leads',lead.id);
 execute(g,op('PATCH','/leads/{id}/stage'),{id:lead.id},{stageId:stageWon.id,version:latestLead.version},{});
 assert.equal(g.get('leads',lead.id).followUpDate,null);
 assert.equal(g.list('tasks').filter(t=>t.followUpOf===lead.id&&t.status!=='done').length,0);
});
