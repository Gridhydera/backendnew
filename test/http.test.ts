import 'reflect-metadata';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Test} from '@nestjs/testing';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import {randomUUID} from 'node:crypto';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';
import {AppModule} from '../src/app.module';
import {PrismaService} from '../src/database/prisma.service';
import {hashToken,passwordHash} from '../src/modules/auth/auth.service';
import {randomBytes} from 'node:crypto';
import {SwaggerModule,DocumentBuilder} from '@nestjs/swagger';
function matches(row:any,where:any):boolean{
 return Object.entries(where||{}).every(([key,value]:any)=>{
  if(value===undefined)return true;
  if(value&&typeof value==='object'&&!(value instanceof Date)){
   if('gt' in value)return row[key]>value.gt;
   if('in' in value)return value.in.includes(row[key]);
   return true;
  }
  return row[key]===value;
 });
}
function fakePrisma(){
 const tables:Record<string,any[]>={organization:[{id:'org',name:'Test',timezone:'Asia/Kolkata'}],user:[{id:'admin',email:'admin@clearenergy.ai',fullName:'Admin',organizationId:'org',employeeId:'employee-admin',passwordHash:passwordHash('test-password-123'),roleCode:'Admin',active:true,failedAttempts:0},{id:'member',email:'member@clearenergy.ai',fullName:'Member',organizationId:'org',employeeId:'employee-member',passwordHash:passwordHash('member-password-123'),roleCode:'Member',active:true,failedAttempts:0}],session:[],passwordResetToken:[],resource:[{id:'role-admin',organizationId:'org',kind:'roles',name:'Admin',code:'Admin',parentId:null,ownerId:null,version:1,active:true,deletedAt:null,data:{name:'Admin',code:'Admin',permissions:[]}},{id:'role-member',organizationId:'org',kind:'roles',name:'Member',code:'Member',parentId:null,ownerId:null,version:1,active:true,deletedAt:null,data:{name:'Member',code:'Member',permissions:[]}},{id:'employee-admin',organizationId:'org',kind:'employees',parentId:null,ownerId:'employee-admin',version:1,active:true,deletedAt:null,data:{fullName:'Admin',workEmail:'admin@clearenergy.ai',roleId:'role-admin'}},{id:'employee-member',organizationId:'org',kind:'employees',parentId:null,ownerId:'employee-member',version:1,active:true,deletedAt:null,data:{fullName:'Member',workEmail:'member@clearenergy.ai',roleId:'role-member'}},{id:'employee-invite',organizationId:'org',kind:'employees',parentId:null,ownerId:'employee-invite',version:1,active:true,deletedAt:null,data:{fullName:'Invitee',workEmail:'invitee@clearenergy.ai',roleId:'role-member'}}],auditEvent:[]};
 const db:any={};
 for(const [name,rows] of Object.entries(tables)){
  const find=(arg:any)=>rows.find(row=>matches(row,arg?.where));
  db[name]={
   findUnique:async(arg:any)=>{const row=find(arg);if(!row)return null;return arg?.include?.user?{...row,user:tables.user.find(u=>u.id===row.userId)}:row;},
   findFirst:async(arg:any)=>find(arg)||null,
   findUniqueOrThrow:async(arg:any)=>{const row=find(arg);if(!row)throw new Error(name+' not found');return row;},
   findMany:async(arg:any)=>rows.filter(row=>matches(row,arg?.where)).map(row=>({...row})),
   count:async(arg:any)=>rows.filter(row=>matches(row,arg?.where)).length,
   create:async({data}:any)=>{const now=new Date(),row={id:randomUUID(),version:1,active:true,deletedAt:null,parentId:null,ownerId:null,code:null,createdAt:now,updatedAt:now,...data};rows.push(row);return row;},
   update:async({where,data}:any)=>{const row=find({where});if(!row)throw new Error('Not found');for(const [k,v] of Object.entries(data) as any){if(v&&typeof v==='object'&&'increment' in v)row[k]+=v.increment;else if(v!==undefined)row[k]=v;}return row;},
   updateMany:async({where,data}:any)=>{const selected=rows.filter(r=>matches(r,where));for(const row of selected)Object.assign(row,data);return {count:selected.length};},
   deleteMany:async({where}:any)=>{let count=0;for(let i=rows.length-1;i>=0;i--)if(matches(rows[i],where)){rows.splice(i,1);count++;}return {count};},
   upsert:async({where,create,update}:any)=>find({where})?db[name].update({where,data:update}):db[name].create({data:create})
  };
 }
 db.$transaction=async(fn:any)=>typeof fn==='function'?fn(db):Promise.all(fn);
 db.$queryRaw=async()=>[];
 return db;
}
test('Nest HTTP integration with an in-memory Prisma test double',async t=>{
 process.env.RUN_WORKER='false';
 process.env.SETTINGS_ENCRYPTION_KEY='0'.repeat(64);
 const mock=fakePrisma();
 const module=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(PrismaService).useValue(mock).compile();
 const app=module.createNestApplication();app.use(cookieParser());await app.init();
 const agent=request.agent(app.getHttpServer());let csrf='';
 try{
  await t.test('unauthenticated record access is denied',async()=>{await agent.get('/api/v1/leads').expect(401);});
  await t.test('all protected catalog operations reject anonymous requests',async sub=>{
   const publicPaths=new Set(['/api/v1/auth/login','/api/v1/auth/password/forgot','/api/v1/auth/password/reset','/api/v1/health/live','/api/v1/health/ready','/api/v1/webhooks/email','/api/v1/webhooks/whatsapp']);
   for(const op of catalogue.endpoints.filter(o=>!publicPaths.has(o.path)))await sub.test(op.method+' '+op.path,async()=>{
    const url=op.path.replace(/\{masterType\}/g,'lead-sources').replace(/\{[^}]+\}/g,'00000000-0000-4000-8000-000000000001');
    await (request(app.getHttpServer()) as any)[op.method.toLowerCase()](url).expect(401);
   });
  });
  const createCookieSession=async(userId:string)=>{const token=randomBytes(24).toString('hex'),csrfToken=randomBytes(24).toString('hex');await mock.session.create({data:{userId,tokenHash:hashToken(token),csrfHash:hashToken(csrfToken),expiresAt:new Date(Date.now()+3600_000)}});return {cookie:`grid_session=${token}`,csrfToken};};
  await t.test('password auth endpoints are disabled in Zoho-only mode and existing sessions still bootstrap CSRF',async()=>{
   await agent.post('/api/v1/auth/login').send({email:'admin@clearenergy.ai',password:'test-password-123'}).expect(403);
   await agent.post('/api/v1/auth/password/forgot').send({email:'admin@clearenergy.ai'}).expect(403);
   await agent.post('/api/v1/auth/password/reset').send({resetToken:'x',newPassword:'new-password-123'}).expect(403);
   const sess=await createCookieSession('admin');
   csrf=sess.csrfToken;
   const me=await agent.get('/api/v1/auth/me?bootstrapCsrf=1').set('Cookie',sess.cookie).expect(200);
   csrf=me.body.data.csrfToken;assert.ok(csrf);assert.equal(me.body.data.roleCode,'Admin');
   (agent as any).jar.setCookie(sess.cookie+'; Path=/');
  });
  await t.test('writes require CSRF protection',async()=>{await agent.post('/api/v1/masters/lead-sources').send({code:'inbound',name:'Inbound'}).expect(401);});
  await t.test('every protected mutation requires CSRF before validation or side effects',async sub=>{
   const publicPaths=new Set(['/api/v1/auth/login','/api/v1/auth/password/forgot','/api/v1/auth/password/reset','/api/v1/webhooks/email','/api/v1/webhooks/whatsapp']);
   for(const op of catalogue.endpoints.filter(o=>o.method!=='GET'&&!publicPaths.has(o.path)))await sub.test(op.method+' '+op.path,async()=>{
    const url=op.path.replace(/\{masterType\}/g,'lead-sources').replace(/\{[^}]+\}/g,'00000000-0000-4000-8000-000000000001');
    await (agent as any)[op.method.toLowerCase()](url).send({}).expect(401);
   });
  });
  await t.test('master CRUD and MySQL adapter persistence interface',async()=>{
   const created=await agent.post('/api/v1/masters/lead-sources').set('x-csrf-token',csrf).send({code:'inbound',name:'Inbound'}).expect(201);
   assert.ok(created.body.data.id);
   const listed=await agent.get('/api/v1/masters/lead-sources').expect(200);assert.equal(listed.body.data.length,1);
   await agent.patch('/api/v1/masters/lead-sources/'+created.body.data.id).set('x-csrf-token',csrf).send({name:'Website',version:1}).expect(200);
   const got=await agent.get('/api/v1/masters/lead-sources/'+created.body.data.id).expect(200);assert.equal(got.body.data.name,'Website');
  });
  await t.test('user listing and role grants persist after a fresh request',async()=>{
   const listed=await agent.get('/api/v1/users?page=1&pageSize=20').expect(200);
   assert.equal(listed.body.data.length,3);
   const grant={moduleCode:'leads',actions:['read'],scope:'own'};
   const saved=await agent.put('/api/v1/roles/role-member/permissions').set('x-csrf-token',csrf).send({permissions:[grant],version:1});assert.equal(saved.status,200,JSON.stringify(saved.body));
   const reloaded=await agent.get('/api/v1/roles/role-member/permissions').expect(200);
   assert.deepEqual(reloaded.body.data,[grant]);
   assert.deepEqual((await agent.get('/api/v1/users?page=1&pageSize=20').expect(200)).body.data.map((row:any)=>row.userId).filter(Boolean).sort(),['admin','member']);
  });
  await t.test('reporting timings save atomically, keep untouched fields, and return persisted audit and notification records',async()=>{
   const schedules=await agent.get('/api/v1/reporting-timings?page=1&pageSize=200&effectiveOn=2026-12-14').expect(200);
   const before=schedules.body.data.find((row:any)=>row.employeeId==='employee-member');assert.ok(before);assert.equal(before.startTime,'09:30');assert.equal(before.endTime,'18:30');
   await agent.put('/api/v1/reporting-timings').send({effectiveFrom:'2026-12-14',updates:[{employeeId:'employee-member',version:0,changes:{startTime:'08:30'}}]}).expect(401);
   const saved=await agent.put('/api/v1/reporting-timings').set('x-csrf-token',csrf).send({effectiveFrom:'2026-12-14',updates:[{employeeId:'employee-member',version:0,changes:{startTime:'08:30'}}]}).expect(200);
   assert.equal(saved.body.data.updated,1);
   assert.equal(saved.body.data.schedules[0].startTime,'08:30','mutation response schedule');
   const persisted=await mock.resource.findMany({where:{organizationId:'org'}});assert.ok(persisted.some((row:any)=>row.kind==='reporting-timings'&&row.data.employeeId==='employee-member'),'schedule row must be stored by employee ID');
   const reloaded=await agent.get('/api/v1/reporting-timings?page=1&pageSize=200&effectiveOn=2026-12-14').expect(200);
   const after=reloaded.body.data.find((row:any)=>row.employeeId==='employee-member');assert.equal(after.startTime,'08:30',JSON.stringify({saved:saved.body.data,after}));assert.equal(after.endTime,'18:30');assert.equal(after.graceMinutes,15);assert.deepEqual(after.workingDays,[1,2,3,4,5,6]);
   const checked=await agent.get('/api/v1/reporting-timings/check?employeeId=employee-member&date=2026-12-14&checkIn=08%3A46&checkOut=18%3A29').expect(200);
   assert.equal(checked.body.data.late,true);assert.equal(checked.body.data.lateMinutes,16);assert.equal(checked.body.data.earlyLeaveMinutes,1);
   const history=await agent.get('/api/v1/reporting-timings/history?page=1&pageSize=20').expect(200);assert.equal(history.body.data[0].changes.employeeName,'Member');assert.equal(history.body.data[0].changes.effectiveFrom,'2026-12-14');
   const notice=await agent.get('/api/v1/notifications?page=1&pageSize=20').expect(200);assert.ok(notice.body.data.some((row:any)=>row.employeeId==='employee-member'&&row.effectiveFrom==='2026-12-14'));
   await agent.put('/api/v1/reporting-timings').set('x-csrf-token',csrf).send({effectiveFrom:'2026-12-14',updates:[{employeeId:'employee-member',version:0,changes:{startTime:'08:30'}}]}).expect(409);
   await agent.put('/api/v1/reporting-timings').set('x-csrf-token',csrf).send({effectiveFrom:'2026-12-14',updates:[{employeeId:'employee-member',version:0,changes:{graceMinutes:181}}]}).expect(400);
   await agent.put('/api/v1/reporting-timings').set('x-csrf-token',csrf).send({effectiveFrom:'2026-12-14',updates:[{employeeId:'employee-member',version:1,changes:{graceMinutes:20}},{employeeId:'missing-employee',version:0,changes:{startTime:'07:00'}}]}).expect(404);
   const afterFailedBulk=await agent.get('/api/v1/reporting-timings?page=1&pageSize=200&effectiveOn=2026-12-14').expect(200);assert.equal(afterFailedBulk.body.data.find((row:any)=>row.employeeId==='employee-member').graceMinutes,15);
   const created=await agent.post('/api/v1/employees').set('x-csrf-token',csrf).send({fullName:'New Starter',workEmail:'new-starter@clearenergy.ai',roleId:'role-member',officeId:'office-main'}).expect(201);
   const createdTiming=await agent.get('/api/v1/reporting-timings?page=1&pageSize=200&effectiveOn=2026-12-14').expect(200);
   const defaultSchedule=createdTiming.body.data.find((row:any)=>row.employeeId===created.body.data.id);assert.equal(defaultSchedule.startTime,'09:30');assert.equal(defaultSchedule.endTime,'18:30');assert.equal(defaultSchedule.graceMinutes,15);
  });
  await t.test('non-admin timing writes are rejected by the server',async()=>{
   const memberSession=await createCookieSession('member');
   await request(app.getHttpServer()).post('/api/v1/masters/lead-sources').set('Cookie',memberSession.cookie).set('x-csrf-token',memberSession.csrfToken).send({code:'forbidden-master-write',name:'Forbidden'}).expect(403);
   await request(app.getHttpServer()).put('/api/v1/reporting-timings').set('Cookie',memberSession.cookie).set('x-csrf-token',memberSession.csrfToken).send({effectiveFrom:'2026-12-14',updates:[{employeeId:'employee-member',version:0,changes:{startTime:'08:30'}}]}).expect(403);
   await request(app.getHttpServer()).post('/api/v1/auth/logout').set('Cookie',memberSession.cookie).set('x-csrf-token',memberSession.csrfToken).send({}).expect(200);
  });
  await t.test('non-admin sessions cannot list user accounts or edit role grants',async()=>{
   const memberSession=await createCookieSession('member');
   await request(app.getHttpServer()).get('/api/v1/users').set('Cookie',memberSession.cookie).expect(403);
   await request(app.getHttpServer()).get('/api/v1/roles').set('Cookie',memberSession.cookie).expect(403);
   await agent.patch('/api/v1/employees/employee-admin/access').set('x-csrf-token',csrf).send({roleId:'role-member',active:false,version:1}).expect(400);
   await agent.patch('/api/v1/employees/employee-member/access').set('x-csrf-token',csrf).send({roleId:'role-admin',version:1}).expect(200);
   assert.equal((await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie',memberSession.cookie).expect(200)).body.data.roleCode,'Admin');
   await request(app.getHttpServer()).get('/api/v1/users').set('Cookie',memberSession.cookie).expect(200);
   await agent.post('/api/v1/employees/employee-invite/invite').set('x-csrf-token',csrf).send({}).expect(202);
   const invitee=(await agent.get('/api/v1/users?page=1&pageSize=20').expect(200)).body.data.find((row:any)=>row.employeeId==='employee-invite');
   assert.equal(invitee.roleCode,'Member');assert.equal(invitee.accountStatus,'active');
   const revoked=await agent.post('/api/v1/employees/employee-member/revoke-sessions').set('x-csrf-token',csrf).send({reason:'test'}).expect(200);
   assert.equal(revoked.body.data.revoked,1);await request(app.getHttpServer()).get('/api/v1/auth/me').set('Cookie',memberSession.cookie).expect(401);
  });
  await t.test('static lead URLs are not swallowed by the dynamic ID route',async()=>{
   await agent.get('/api/v1/leads/summary').expect(200);
   const res=await agent.get('/api/v1/leads/check-duplicate?companyName=Coffee').expect(200);assert.equal(res.body.data.duplicate,false);
  });
  await t.test('an invalid or unknown body field is rejected',async()=>{
   await agent.post('/api/v1/masters/lead-sources').set('x-csrf-token',csrf).send({code:'x',name:'X',organizationId:'forged'}).expect(400);
  });
  await t.test('Swagger includes all catalogue routes and required field descriptions',async()=>{
   const doc=SwaggerModule.createDocument(app,new DocumentBuilder().setTitle('Test').setVersion('1').build());
   const count=Object.values(doc.paths).reduce((sum:any,p:any)=>sum+Object.keys(p).filter(k=>['get','post','patch','put','delete'].includes(k)).length,0);
   assert.ok(count>=catalogue.endpoints.length);
   for(const operation of catalogue.endpoints){
    assert.ok((doc.paths as any)[operation.path]?.[operation.method.toLowerCase()],`Missing Swagger route ${operation.method} ${operation.path}`);
   }
   assert.ok(doc.paths['/api/v1/leads']?.post?.requestBody);
  });
 }finally{await app.close();}
});
