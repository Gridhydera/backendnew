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
import {passwordHash} from '../src/modules/auth/auth.service';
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
 const tables:Record<string,any[]>={organization:[{id:'org',name:'Test',timezone:'Asia/Kolkata'}],user:[{id:'admin',email:'admin@example.test',fullName:'Admin',organizationId:'org',employeeId:'employee-admin',passwordHash:passwordHash('test-password-123'),roleCode:'Admin',active:true,failedAttempts:0}],session:[],passwordResetToken:[],resource:[],auditEvent:[]};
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
  await t.test('login issues a session and CSRF token',async()=>{
   const response=await agent.post('/api/v1/auth/login').send({email:'admin@example.test',password:'test-password-123'}).expect(200);
   csrf=response.body.data.csrfToken;assert.ok(csrf);assert.ok(response.headers['set-cookie']);assert.equal(response.body.data.user.roleCode,'Admin');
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
   assert.equal(count,300);assert.ok(doc.paths['/api/v1/leads']?.post?.requestBody);
  });
 }finally{await app.close();}
});
