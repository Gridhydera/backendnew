import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Graph,today,plusDays} from '../src/common/graph';
import {reminder} from '../src/modules/workflows/workflow.service';
import {JobsService} from '../src/modules/workflows/jobs.service';
import {zonedTime} from '../src/common/clock';
test('daily App reminder delivers once and schedules a new daily occurrence',async()=>{
 const g=new Graph([],{id:'admin',employeeId:'admin-employee',organizationId:'org',roleCode:'Admin',fullName:'Admin'});
 const employee=g.create('employees',{fullName:'Person'});
 const r=reminder(g,{entityType:'tasks',entityId:'task',recipientIds:[employee.id],channels:['App'],message:'Follow up',scheduleType:'daily',repeatTime:'10:00',repeatUntil:plusDays(today(g.timezone),3)});
 const first=g.list('jobs')[0];first.payload.scheduledAt='2000-01-01T00:00:00Z';
 const db:any={organization:{findMany:async()=>[{id:'org'}]}},store:any={run:async(_a:any,_write:boolean,fn:any)=>fn(g)};
 const worker=new JobsService(db,store);await worker.tick();
 assert.equal(first.status,'completed');assert.equal(g.list('notifications').length,1);
 const next=g.list('jobs').find(j=>j.id!==first.id)!;assert.equal(next.status,'queued');assert.equal(next.payload.scheduledAt,zonedTime(plusDays(today(g.timezone),1),'10:00',g.timezone));
 await worker.tick();assert.equal(g.list('notifications').length,1);
});
test('future jobs do not block a due job behind them',async()=>{
 const g=new Graph([],{id:'admin',employeeId:'admin-employee',organizationId:'org',roleCode:'Admin',fullName:'Admin'});
 const employee=g.create('employees',{fullName:'Person'});
 g.create('jobs',{type:'reminder',status:'queued',payload:{scheduledAt:'2099-01-01T00:00:00Z'}});
 const r=reminder(g,{entityType:'tasks',entityId:'task',recipientIds:[employee.id],channels:['App'],message:'Now',scheduleType:'now'});
 const worker=new JobsService({organization:{findMany:async()=>[{id:'org'}]}} as any,{run:async(_a:any,_write:boolean,fn:any)=>fn(g)} as any);
 await worker.tick();assert.equal(g.list('notifications').length,1);
});
