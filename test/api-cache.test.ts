import {test} from 'node:test';
import assert from 'node:assert/strict';
import {preventPublicApiCaching} from '../src/common/api-cache';
import {StoreService} from '../src/database/store.service';

test('API responses receive private no-store headers before the route runs',()=>{
 const headers=new Map<string,string>();
 let continued=false;
 preventPublicApiCaching({} as any,{setHeader:(name:string,value:string)=>headers.set(name,value)} as any,()=>{continued=true});
 assert.equal(headers.get('Cache-Control'),'private, no-store');
 assert.equal(continued,true);
});

test('StoreService caches org timezone and master-only reads per org and invalidates on write',async ()=>{
 let orgCalls=0,resCalls=0;
 const mockPrisma:any={
  organization:{findUniqueOrThrow:async ({where}:any)=>{orgCalls++;return {timezone:where.id==='org-a'?'Asia/Kolkata':'UTC'};}},
  resource:{findMany:async ({where}:any)=>{resCalls++;return [{id:'r1',kind:'master:fuels',version:1,active:true,deletedAt:null,parentId:null,ownerId:null,code:'FO',createdAt:new Date(),updatedAt:new Date(),createdBy:'u1',updatedBy:'u1',data:{name:where.organizationId}}];}},
  $transaction:async (fn:any)=>fn({$queryRaw:async ()=>[{id:'org-a',timezone:'Asia/Kolkata'}],organization:mockPrisma.organization,resource:mockPrisma.resource,auditEvent:{createMany:async ()=>{}}}),
 };
 const store=new StoreService(mockPrisma);
 const actorA:any={id:'u1',organizationId:'org-a',employeeId:'e1',roleCode:'Admin',fullName:'A'};
 const actorB:any={id:'u2',organizationId:'org-b',employeeId:'e2',roleCode:'Admin',fullName:'B'};
 const kinds=['roles','master:fuels'];
 const r1=await store.run(actorA,false,(g)=>g.list('master:fuels')[0].name,kinds);
 const r2=await store.run(actorA,false,(g)=>g.list('master:fuels')[0].name,kinds);
 assert.equal(r1,'org-a');assert.equal(r2,'org-a');
 assert.equal(orgCalls,1);assert.equal(resCalls,1);
 const rB=await store.run(actorB,false,(g)=>g.list('master:fuels')[0].name,kinds);
 assert.equal(rB,'org-b');
 assert.equal(orgCalls,2);assert.equal(resCalls,2);
 await store.run(actorA,true,()=>'ok',kinds);
 await store.run(actorA,false,(g)=>g.list('master:fuels'),kinds);
 assert.equal(orgCalls,3);assert.equal(resCalls,4);
});
