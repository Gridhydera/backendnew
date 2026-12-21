import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bootstrapAdmin} from '../prisma/bootstrap-admin';

function fakeDb(existing:any=null){const writes:any[]=[];return {writes,organization:{findFirst:async()=>({id:'org-existing'})},user:{findFirst:async()=>existing,userCreate:async()=>{} ,create:async(args:any)=>{writes.push(args);return args.data;}}};}
test('bootstrap is dry-run by default and creates only the requested Admin after approval',async()=>{
 const db=fakeDb();
 assert.deepEqual(await bootstrapAdmin(db,'test@clearenergy.ai',false,''),{status:'would_create',roleCode:'Admin',active:true});
 assert.equal(db.writes.length,0);
 const result=await bootstrapAdmin(db,'test@clearenergy.ai',true,'local-only-password');
 assert.equal(result.status,'created');assert.equal(db.writes.length,1);
 assert.equal(db.writes[0].data.organizationId,'org-existing');assert.equal(db.writes[0].data.roleCode,'Admin');assert.equal(db.writes[0].data.active,true);
});
test('bootstrap reports existing role and active status without changing user',async()=>{
 const db=fakeDb({id:'u',roleCode:'Member',active:false});
 assert.deepEqual(await bootstrapAdmin(db,'test@clearenergy.ai',true,'irrelevant-password'),{status:'existing_user_unchanged',roleCode:'Member',active:false});
 assert.equal(db.writes.length,0);
});
test('bootstrap refuses unrelated email and missing organization',async()=>{
 await assert.rejects(()=>bootstrapAdmin(fakeDb(),'other@example.com',true,'password123'),/Email must/);
 const db:any=fakeDb();db.organization.findFirst=async()=>null;
 await assert.rejects(()=>bootstrapAdmin(db,'test@clearenergy.ai',true,'password123'),/No organization/);
});
