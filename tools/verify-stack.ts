import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {bootstrap} from '../src/main';
import {PrismaService} from '../src/database/prisma.service';
import {passwordHash,hashToken} from '../src/modules/auth/auth.service';
import {bodyDefinition} from '../src/common/input';
import {today,plusDays} from '../src/common/graph';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';
const base='http://127.0.0.1:4000',front='http://127.0.0.1:3008';
const out=path.resolve(process.env.GRID_VERIFY_OUTPUT||'../verification');
const frontendDir=path.resolve(process.env.GRID_VERIFY_FRONTEND_DIR||'../frontend');
const results:any={startedAt:new Date().toISOString(),database:'MariaDB 11.8.9 (MySQL-compatible)',api:[],browser:[],workflows:[]};
let cookie='',csrf='';
async function request(method:string,url:string,body?:any,anonymous=false){
 const headers:any={};if(!anonymous){headers.Cookie=cookie;if(csrf)headers['X-CSRF-Token']=csrf;}
 if(body!==undefined&&!(body instanceof FormData))headers['Content-Type']='application/json';
 const raw=await fetch(base+url,{method,headers,body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
 const text=await raw.text();let data;try{data=JSON.parse(text)}catch{data=text}
 return {status:raw.status,data,raw};
}
async function signin(){const r=await request('POST','/api/v1/auth/login',{email:'admin@grid.local',password:'GridTestPassword2026'},true);assert.equal(r.status,200,JSON.stringify(r.data));cookie=r.raw.headers.get('set-cookie')!.split(';')[0];csrf=r.data.data.csrfToken;}
const uid=(s:string)=>{const h=createHash('sha256').update('grid-test:'+s).digest('hex');return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`};
async function main(){
 if(process.env.GRID_VERIFY_DISPOSABLE!=='true')throw new Error('Verification resets test data. Set GRID_VERIFY_DISPOSABLE=true only for a disposable database.');
 await fs.mkdir(out,{recursive:true});
 process.env.PORT='4000';process.env.RUN_WORKER='false';process.env.HOST='127.0.0.1';process.env.CORS_ORIGINS=front+',http://localhost:3000';
 const db=new PrismaService();await db.$connect();const admin=await db.user.findUniqueOrThrow({where:{email:'admin@grid.local'}});
 const now=today(),tomorrow=plusDays(now,1),future=plusDays(now,3);const oid=admin.organizationId;
 const original=await db.resource.findMany({where:{organizationId:oid}});
 const map:Record<string,string>={};const fixtures:any[]=[];
 function row(kind:string,data:any,tag=kind,parentId:string|null=null){const id=uid(tag);map[tag]=id;fixtures.push({id,organizationId:oid,kind,parentId,ownerId:admin.employeeId,code:data.code||null,data,createdBy:admin.id,updatedBy:admin.id});return id;}
 const master=(type:string)=>original.find(r=>r.kind==='master:'+type&&(!({'leave-types':'Casual','lead-types':'ind','units':'L','fuels':'FO','task-priorities':'High'} as Record<string,string>)[type]||r.code===({'leave-types':'Casual','lead-types':'ind','units':'L','fuels':'FO','task-priorities':'High'} as Record<string,string>)[type]))!.id;
 for(const r of original){if(!map[r.kind])map[r.kind]=r.id;}
 const office=original.find(r=>r.kind==='offices')!.id,employee=admin.employeeId!;
 row('employees',{fullName:'Test colleague',workEmail:'colleague@grid.local',roleId:original.find(r=>r.kind==='roles'&&r.code==='Member')!.id,officeId:office},'colleague');
 row('master:plant-types',{name:'Verification plant',code:'VERIFY-PLANT'});
 const item=row('items',{name:'Verification item',categoryId:master('item-categories'),unitId:master('units'),serialTracked:false});
 const vendor=row('vendors',{name:'Verification vendor',vendorTypeId:master('vendor-types'),categoryIds:[master('vendor-categories')],workEmail:'vendor@grid.local'});
 const warehouse=original.find(r=>r.kind==='warehouses')!.id;map.warehouses=warehouse;
 const wh2=row('warehouses',{name:'Second warehouse',code:'SECOND',officeId:office},'second-warehouse');
 const newStage=original.find(r=>r.kind==='master:lead-stages'&&r.code==='New')!.id;
 const lead=row('leads',{companyName:'Verification customer',leadTypeId:master('lead-types'),sourceId:master('lead-sources'),stageId:newStage,ownerId:employee,phone:'9000000000',fuelId:master('fuels'),dailyConsumption:'1000',monthlyConsumption:'26000',customerFuelPrice:'80',operatingHoursPerDay:8,workingDaysPerMonth:26,siteLatitude:17.3,siteLongitude:78.5,followUpDate:future,priorityBand:'High',score:80,calculation:{monthlySavings:10000,lpgKgPerMonth:1000}});
 const task=row('tasks',{title:'Verification task',assigneeIds:[employee],ownerId:employee,priorityId:master('task-priorities'),dueDate:future,status:'todo',leadId:lead});
 row('follow-ups',{outcomeId:master('visit-outcomes'),notes:'Verification follow up',leadId:lead},'follow-ups',lead);
 row('contact-logs',{channel:'Call',notes:'Verification contact',leadId:lead},'contact-logs',lead);
 row('inventory-movements',{type:'open',warehouseId:warehouse,lines:[{itemId:item,quantity:'100',unitCost:'10'}],status:'posted'},'opening');
 row('inventory-movements',{type:'issue',warehouseId:warehouse,leadId:lead,lines:[{itemId:item,quantity:'2',unitCost:'10'}],status:'requested'});
 row('inventory-movements',{type:'issue',warehouseId:warehouse,leadId:lead,lines:[{itemId:item,quantity:'2',unitCost:'10'}],status:'delivered'},'delivered-issue');
 row('vendor-contacts',{name:'Contact',email:'contact@example.test'},'vendor-contacts',vendor);
 const file=row('files',{originalName:'verify.csv',mimeType:'text/csv',sizeBytes:10,storageName:'verify.csv',purpose:'attachment'});
 row('vendor-documents',{fileId:file,documentTypeId:'verification-type'},'vendor-documents',vendor);
 row('quotes',{vendorId:vendor,itemId:item,unitPrice:'15',validUntil:'2030-01-01'},'quotes',vendor);
 row('purchase-orders',{vendorId:vendor,lines:[{itemId:item,quantity:'2',unitPrice:'15'}],status:'draft'});
 row('item-requests',{name:'Requested item',categoryId:master('item-categories'),unitId:master('units'),status:'pending'});
 row('visits',{leadId:lead,employeeId:employee,checkInAt:new Date().toISOString(),outcomeId:master('visit-outcomes'),objectiveResult:'Positive',nextStepText:'Follow up',status:'active'});
 row('locations',{employeeId:employee,timestamp:new Date().toISOString(),latitude:17.3,longitude:78.5});
 row('attendance',{employeeId:employee,date:now,type:'check-in'});
 row('attendance-regularisations',{employeeId:employee,date:now,checkInAt:now+'T04:00:00Z',reason:'Verification',status:'Pending'});
 row('leave-requests',{employeeId:employee,leaveTypeId:master('leave-types'),fromDate:tomorrow,toDate:tomorrow,days:1,status:'Pending',journey:[],rejectedDate:now});
 row('comp-off-claims',{employeeId:employee,workedDate:plusDays(now,-2),reason:'Verification',status:'Pending'});
 row('holidays',{name:'Test holiday',date:plusDays(now,20),officeIds:[office]});
 const announcement=row('announcements',{title:'Verification announcement',content:'Integration verification',audienceType:'all',channels:['App'],status:'draft'});
 row('announcement-recipients',{employeeId:employee,recipientIds:[employee],readAt:null},'announcement-recipients',announcement);
 row('comments',{entityType:'leads',entityId:lead,text:'Integration verification',internal:true},'comments',lead);
 row('notes',{entityType:'leads',entityId:lead,text:'Integration verification'},'notes',lead);
 row('reminders',{entityType:'leads',entityId:lead,recipientIds:[employee],channels:['App'],message:'Verify reminder',scheduleType:'once',scheduledAt:new Date(Date.now()+864e5).toISOString(),status:'scheduled'});
 row('notifications',{title:'Verification',recipientIds:[employee],employeeId:employee,readAt:null});
 row('notification-deliveries',{channel:'Email',status:'sent',providerMessageId:'verify-message'});
 const template=row('proposal-templates',{name:'Verification template',sections:['summary']});
 const proposal=row('proposals',{leadId:lead,templateId:template,companyName:'Verification customer',fuelId:master('fuels'),dailyConsumption:'1000',monthlyConsumption:'26000',customerFuelPrice:'80',operatingHoursPerDay:8,workingDaysPerMonth:26,status:'draft'});
 row('proposal-versions',{snapshot:{companyName:'Verification customer'},changeNote:'First version'},'proposal-versions',proposal);
 row('notification-templates',{code:'VERIFY',name:'Verification',channel:'App',content:'Verification'});
 row('document-templates',{code:'VERIFY',name:'Verification',documentType:'proposal',sections:['summary']});
 row('priority-rules',{leadTypeId:master('lead-types'),effectiveFrom:'2020-01-01',highThreshold:70,mediumThreshold:40,rules:[]});
 row('jobs',{type:'export',status:'failed',error:'Verification',resultFileId:file,attempts:1});
 row('import-previews',{module:'leads',rows:[{companyName:'Imported verification',phone:'9000000001',leadTypeId:master('lead-types'),sourceId:master('lead-sources')}],errors:[],status:'preview'},'lead-import');
 row('import-previews',{module:'vendors',rows:[{name:'Imported vendor',vendorTypeId:master('vendor-types'),categoryIds:[master('vendor-categories')]}],errors:[],status:'preview'},'vendor-import');
 const trash=row('tasks',{title:'Deleted task',status:'todo'},'trash');fixtures.find(r=>r.id===trash).deletedAt=new Date();
 const originals=original.filter(r=>!fixtures.some(f=>f.id===r.id)).map(({createdAt,updatedAt,...r})=>r);
 const baseline=[...originals,...fixtures];
 const other=await db.user.upsert({where:{email:'colleague@grid.local'},create:{email:'colleague@grid.local',organizationId:oid,employeeId:map.colleague,fullName:'Test colleague',roleCode:'Member',passwordHash:passwordHash('GridColleague2026')},update:{active:true}});
 await fs.mkdir(process.env.UPLOAD_DIRECTORY!,{recursive:true});await fs.writeFile(path.join(process.env.UPLOAD_DIRECTORY!,'verify.csv'),'companyName,phone,leadTypeId,sourceId\nImport preview,9000000001,'+master('lead-types')+','+master('lead-sources')+'\n');
 const app=await bootstrap();
 async function reset(op:any){
  await db.$transaction([db.resource.deleteMany({where:{organizationId:oid}}),db.resource.createMany({data:baseline})]);
  if(op.path.includes('/leave/requests/')&&op.method==='POST'){
   const action=op.path.split('/').at(-1);const status=action==='appeal'?'Rejected':['reapprove','keep-rejection'].includes(action)?'Appealed':'Pending';
   const rec=fixtures.find(r=>r.id===map['leave-requests']);await db.resource.update({where:{id:rec.id},data:{data:{...rec.data,status}}});
  }
  if(op.path.includes('/inventory/movements/')&&op.method==='POST'){
   const action=op.path.split('/').at(-1);const status=action==='dispatch'?'approved':action==='deliver'?'dispatched':'requested';const rec=fixtures.find(r=>r.id===map['inventory-movements']);await db.resource.update({where:{id:rec.id},data:{data:{...rec.data,status}}});
  }
  if(op.path==='/api/v1/visits/check-in')await db.resource.deleteMany({where:{id:map.visits}});
  if(op.path==='/api/v1/attendance/check-in')await db.resource.deleteMany({where:{id:map.attendance}});
  if(op.path==='/api/v1/attendance/regularisations')await db.resource.deleteMany({where:{id:map['attendance-regularisations']}});
  if(op.path==='/api/v1/comp-off/claims')await db.resource.deleteMany({where:{id:map['comp-off-claims']}});
  if(op.path.includes('cancel-schedule')){const r=fixtures.find(r=>r.id===announcement);await db.resource.update({where:{id:announcement},data:{data:{...r.data,status:'scheduled'}}});}
  if(op.path.includes('/announcements/')&&['read','read-status','deliveries','remind-unread'].includes(op.path.split('/').at(-1))){const r=fixtures.find(r=>r.id===announcement);await db.resource.update({where:{id:announcement},data:{data:{...r.data,status:'published'}}});}
 }
 const ref:Record<string,any>={statusId:master('task-statuses'),leadTypeId:master('lead-types'),sourceId:master('lead-sources'),stageId:newStage,ownerId:employee,employeeId:employee,assigneeIds:[employee],recipientIds:[employee],roleId:original.find(r=>r.kind==='roles'&&r.code==='Member')!.id,officeId:office,officeIds:[office],warehouseId:warehouse,sourceWarehouseId:warehouse,destinationWarehouseId:wh2,itemId:item,itemIds:[item],vendorId:vendor,vendorIds:[vendor],leadId:lead,templateId:template,priorityId:master('task-priorities'),vendorTypeId:master('vendor-types'),categoryId:master('item-categories'),categoryIds:[master('vendor-categories')],unitId:master('units'),leaveTypeId:master('leave-types'),outcomeId:master('visit-outcomes'),nextStepTypeId:master('next-step-types'),fuelId:master('fuels'),documentTypeId:'verification-type',fileId:file,photoFileId:file,issueId:map['delivered-issue'],previewId:map['lead-import']};
 function makeBody(op:any){
  const body:any={};const definitions=bodyDefinition(op,'lead-sources');
  for(const f of definitions.filter(f=>f.required)){const n=f.name;body[n]=ref[n]??(f.array?['Verification']:n==='version'?1:['active','closesLead','completesTask','pinned'].includes(n)?true:/Email$/.test(n)||n==='email'?'integration@example.test':n==='format'?'csv':n==='rating'?4:/Date$/.test(n)||['effectiveFrom','effectiveDate','receivedDate','date','workedDate'].includes(n)?future:/Price|Quantity|quantity|Threshold|intervalDays|creditDays|padding|annualEntitlement|graceMinutes|radius|latitude|longitude/i.test(n)?'1':'Verification');}
  if(definitions.some(f=>f.name==='version'))body.version=1;
  const set=(key:string,value:any)=>{if(definitions.some(f=>f.name===key))body[key]=value;};
  for(const [k,v]of Object.entries({fuelId:master('fuels'),dailyConsumption:'1000',monthlyConsumption:'26000',customerFuelPrice:'80',operatingHoursPerDay:'8',workingDaysPerMonth:'26',text:'Verification comment',criterion:{},phone:'9000000002',companyName:'New API customer',fullName:'New colleague',workEmail:'newcolleague@example.test',name:'New verification record',title:'New verification task',reason:'Integration verification',notes:'Integration verification',date:now,fromDate:future,toDate:future,workedDate:plusDays(now,-3),channels:['App'],audienceType:'all',scheduleType:'once',scheduledAt:new Date(Date.now()+864e5).toISOString(),entityType:'leads',entityId:lead,format:'csv',duplicateStrategy:'skip',period:'custom',scope:'all',accrualMethod:'yearly',startTime:'09:30',endTime:'18:30',workingDays:[1,2,3,4,5,6],sections:['summary'],rules:[{criterion:'volume',points:10}],permissions:[{moduleCode:'leads',actions:['read','write'],scope:'all'}],orderedIds:[master('lead-sources')],lines:[{itemId:item,quantity:'1',unitCost:'10',unitPrice:'10'}],latitude:17.3,longitude:78.5,locationUnavailableReason:'Integration test',receiverName:'Receiver',photoFileId:file,checkInAt:now+'T04:00:00Z',checkOutAt:now+'T13:00:00Z',testVariables:{},credentialValues:{host:'smtp.example.test',from:'grid@example.test'},provider:'smtp',events:['lead.created'],fuelPrices:[],cylinderPrices:[],previewId:op.path.startsWith('/api/v1/vendors')?map['vendor-import']:map['lead-import']}))set(k,v);
  if(op.path.includes('/inventory/')&&Array.isArray(body.lines))body.lines=body.lines.map(({unitPrice,...line}:any)=>line);
  if(op.path==='/api/v1/field/location-batches')return {points:[{timestamp:new Date().toISOString(),latitude:17.3,longitude:78.5}],deviceId:'verification'};
  if(op.path==='/api/v1/auth/login')return {email:'admin@grid.local',password:'GridTestPassword2026'};
  if(op.path.endsWith('/password/forgot'))return {email:'colleague@grid.local'};
  if(op.path.endsWith('/password/reset'))return {resetToken:'verification-reset-token',newPassword:'GridColleague2026'};
  if(op.path.endsWith('/password/change'))return {currentPassword:'GridTestPassword2026',newPassword:'GridTestPassword2026'};
  if(op.path==='/api/v1/auth/logout')return {};
  return body;
 }
 function urlFor(op:any){const root=op.path.split('/')[3];let kind=root==='leave'?'leave-requests':root==='comp-off'?'comp-off-claims':root==='inventory'?'inventory-movements':root==='attendance'?'attendance-regularisations':root;
  return op.path.replace(/\{([^}]+)\}/g,(_:string,p:string)=>p==='masterType'?'lead-sources':p==='id'?root==='masters'?master('lead-sources'):root==='employees'?map.colleague:root==='trash'?map.trash:root==='activity'?uid('audit'):root==='auth'?uid('extra-session'):map[kind]||uid(kind):p==='reportId'?'1':p==='employeeId'?employee:p==='stageId'?newStage:p==='leaveTypeId'?master('leave-types'):p==='channel'?'Email':p==='documentType'?'proposal':p==='leadId'?lead:p==='jobId'?map.jobs:p==='contactId'?map['vendor-contacts']:p==='documentId'?map['vendor-documents']:p==='versionId'?map['proposal-versions']:p==='reactionCode'?'like':p==='serialId'?'VERIFY-SERIAL':uid(p));
 }
 try{
  await signin();console.log('Live database and API started');
  const mutatingAuth=new Set(['/api/v1/auth/logout','/api/v1/auth/password/change']);
  const ordered=[...catalogue.endpoints.filter(o=>!mutatingAuth.has(o.path)),...catalogue.endpoints.filter(o=>mutatingAuth.has(o.path))];
  for(const op of ordered){
   await reset(op);
   let url=urlFor(op),body=makeBody(op);const query=new URLSearchParams({date:now,fromDate:now,toDate:future,asOfDate:now,companyName:'Verification customer',q:'Verification',version:'1',year:now.slice(0,4),month:now.slice(5,7)});url+='?'+query;
   if(op.path.endsWith('/password/reset'))await db.passwordResetToken.upsert({where:{tokenHash:hashToken('verification-reset-token')},create:{tokenHash:hashToken('verification-reset-token'),userId:other.id,expiresAt:new Date(Date.now()+864e5)},update:{usedAt:null,expiresAt:new Date(Date.now()+864e5)}});
   if(op.path==='/api/v1/files'){const f=new FormData();f.set('file',new Blob(['test file'],{type:'text/csv'}),'test.csv');f.set('purpose','attachment');body=f;}
   let r;
   if(op.path.includes('/webhooks/')){
    body=op.path.endsWith('/email')?{messageId:'verify-message',status:'delivered'}:{entry:[]};const raw=JSON.stringify(body);const channel=op.path.split('/').at(-1);const secret=process.env[channel==='email'?'EMAIL_WEBHOOK_SECRET':'WHATSAPP_APP_SECRET']!;
    const response=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json',[channel==='email'?'x-grid-signature':'x-hub-signature-256']:'sha256='+createHmac('sha256',secret).update(raw).digest('hex')},body:raw});r={status:response.status,data:await response.json()};
   }else r=await request(op.method,url,['GET','DELETE'].includes(op.method)?undefined:body);
   const status=r.status>=200&&r.status<300?'passed':'failed';results.api.push({method:op.method,path:op.path,status,httpStatus:r.status,...(status==='failed'?{response:r.data}: {})});
   if(status==='failed')console.log('API FAIL',op.method,op.path,r.status,JSON.stringify(r.data).slice(0,300));
   if(mutatingAuth.has(op.path))await signin();
  }
  await reset({path:''});
  await fs.writeFile(path.join(out,'api-matrix.json'),JSON.stringify(results.api,null,2));
  console.log('API matrix:',results.api.filter((r:any)=>r.status==='passed').length,'/',results.api.length);
  await scenario('Authenticated calculation uses effective price, unit IDs and rejects expired dates',async()=>{
   await signin();
   const basis=await request('GET','/api/v1/price-bases/effective?asOfDate='+now);assert.equal(basis.status,200);
   const klUnitId=original.find(r=>r.kind==='master:units'&&r.code==='KL')!.id,fuelId=master('fuels'),leadTypeId=master('lead-types'),sourceId=master('lead-sources');
   const preview=await request('POST','/api/v1/leads/estimate-preview',{companyName:'Calculation verification',leadTypeId,sourceId,fuelId,dailyConsumption:'1.8',dailyConsumptionMax:'2.2',dailyUnitId:klUnitId,workingDaysPerMonth:'26'});
   assert.equal(preview.status,200,JSON.stringify(preview.data));
   const calculation=preview.data.data||preview.data;
   assert.equal(calculation.dailyConsumptionBase,2000);
   assert.equal(calculation.monthlyConsumptionBase,52000);
   assert.equal(calculation.monthlySavings,'486304.00');
   const expired=await request('POST','/api/v1/leads/estimate-preview',{companyName:'Expired calculation verification',leadTypeId,sourceId,fuelId,dailyConsumption:'1000',asOfDate:'2025-12-31'});
   assert.equal(expired.status,400);assert.match(expired.data.error?.message||expired.data.message,/No price basis covers/);
   const noCsrf=await fetch(base+'/api/v1/leads/estimate-preview',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({companyName:'CSRF verification',leadTypeId,sourceId,fuelId,dailyConsumption:1000})});
   assert.ok([401,403].includes(noCsrf.status),`CSRF was not enforced: ${noCsrf.status}`);
  });
  async function scenario(name:string,fn:()=>Promise<void>){try{await fn();results.workflows.push({scenario:name,status:'passed'});}catch(e:any){results.workflows.push({scenario:name,status:'failed',error:e.message});console.log('WORKFLOW FAIL',name,e.message)}}
  await scenario('Lead CRUD, optimistic concurrency, duplicate prevention, soft delete and restore',async()=>{
   const r=await request('POST','/api/v1/leads',{companyName:'Workflow customer',leadTypeId:master('lead-types'),sourceId:master('lead-sources'),phone:'9000000003'});assert.equal(r.status,201);const id=r.data.data.id;
   assert.equal((await request('POST','/api/v1/leads',{companyName:'workflow CUSTOMER',leadTypeId:master('lead-types'),sourceId:master('lead-sources'),phone:'9000000003'})).status,409);
   const patch=await request('PATCH','/api/v1/leads/'+id,{city:'Hyderabad',version:r.data.data.version});assert.equal(patch.status,200);
   assert.equal((await request('PATCH','/api/v1/leads/'+id,{city:'Wrong',version:1})).status,409);
   const current=(await request('GET','/api/v1/leads/'+id)).data.data;assert.equal(current.city,'Hyderabad');
   assert.equal((await request('DELETE','/api/v1/leads/'+id+'?version='+current.version)).status,200);assert.equal((await request('GET','/api/v1/leads/'+id)).status,404);
   const trashed=(await request('GET','/api/v1/trash/'+id)).data.data;
   assert.equal((await request('POST','/api/v1/trash/'+id+'/restore',{version:trashed.version})).status,200);assert.equal((await request('GET','/api/v1/leads/'+id)).data.data.city,'Hyderabad');
  });
  await scenario('Member cannot read another employee record or configure organisation',async()=>{
   const logged=await request('POST','/api/v1/auth/login',{email:'colleague@grid.local',password:'GridColleague2026'},true);assert.equal(logged.status,200);const headers={'Cookie':logged.raw.headers.get('set-cookie')!.split(';')[0],'X-CSRF-Token':logged.data.data.csrfToken,'Content-Type':'application/json'};
   const read=await fetch(base+'/api/v1/leads/'+lead,{headers});assert.equal(read.status,403);
   const settings=await fetch(base+'/api/v1/settings/organisation',{method:'PATCH',headers,body:JSON.stringify({name:'Forbidden',version:1})});assert.equal(settings.status,403);
  });
  await scenario('Employee deactivation disables account and revokes existing sessions',async()=>{
   const logged=await request('POST','/api/v1/auth/login',{email:'colleague@grid.local',password:'GridColleague2026'},true);assert.equal(logged.status,200);
   const before=(await request('GET','/api/v1/employees/'+map.colleague)).data.data;
   const off=await request('PATCH','/api/v1/employees/'+map.colleague+'/status',{active:false,reason:'Verification offboarding',version:before.version});assert.equal(off.status,200);
   const denied=await fetch(base+'/api/v1/auth/me',{headers:{Cookie:logged.raw.headers.get('set-cookie')!.split(';')[0]}});assert.equal(denied.status,401);
   assert.equal(await db.session.count({where:{userId:other.id}}),0);
   await db.user.update({where:{id:other.id},data:{active:true}});
  });
  await scenario('Unapproved browser origins cannot submit writes',async()=>{
   const r=await fetch(base+'/api/v1/tasks',{method:'POST',headers:{Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json',Origin:'https://unapproved.example.test'},body:JSON.stringify({})});assert.equal(r.status,403);
  });
  await scenario('Last active administrator cannot be deactivated',async()=>{
   const profile=(await request('GET','/api/v1/employees/'+employee)).data.data;
   assert.equal((await request('PATCH','/api/v1/employees/'+employee+'/status',{active:false,reason:'Must be blocked',version:profile.version})).status,400);
  });
  await scenario('Audit dates serialize as ISO strings and activity listing supports date filters',async()=>{
   const r=await request('GET','/api/v1/activity?fromDate='+now+'&toDate='+now);assert.equal(r.status,200);assert.ok(r.data.data.length>0);assert.equal(typeof r.data.data[0].createdAt,'string');assert.ok(r.data.data[0].createdAt.includes('T'));
  });
  for(const format of ['csv','xlsx','pdf','docx','zip'])await scenario('Generate and download '+format+' document',async()=>{
   const r=await request('POST','/api/v1/proposals/'+proposal+'/documents',{format});assert.equal(r.status,202);assert.equal(r.data.data.status,'completed');
   const f=await fetch(base+'/api/v1/files/'+r.data.data.resultFileId+'/download',{headers:{Cookie:cookie}});assert.equal(f.status,200);const bytes=Buffer.from(await f.arrayBuffer());assert.ok(bytes.length>10);if(format==='pdf')assert.equal(bytes.subarray(0,4).toString(),'%PDF');if(['xlsx','docx','zip'].includes(format))assert.equal(bytes.subarray(0,2).toString(),'PK');
  });
  const masterPost=catalogue.endpoints.find(o=>o.path==='/api/v1/masters/{masterType}'&&o.method==='POST')!;
  for(const type of Object.keys(catalogue.masterTypes))await scenario('Master type '+type+': create, read, update status and usage',async()=>{
   const body:any={};
   for(const field of bodyDefinition(masterPost,type).filter(f=>f.required)){
    const n=field.name;body[n]=n==='code'?'VERIFY-'+type:n==='name'?'Verification '+type:n==='plantTypeId'?map['master:plant-types']:n==='equipmentTypeId'?master('equipment-types'):n==='warehouseId'?warehouse:n==='entityType'?'leads':n==='systemStateCode'?'todo':n==='dimension'?'volume':n==='effectiveFrom'?now:['closesLead','completesTask','paid','balanceTracked'].includes(n)?false:ref[n]??(field.array?['Verification']:/percent|capacity|rank|decimal/i.test(n)?'5':'Verification');
   }
   const r=await request('POST','/api/v1/masters/'+type,body);assert.equal(r.status,201,JSON.stringify(r.data));const id=r.data.data.id;
   assert.equal((await request('GET','/api/v1/masters/'+type+'/'+id)).status,200);
   const update=await request('PATCH','/api/v1/masters/'+type+'/'+id+'/status',{active:false,version:1});assert.equal(update.status,200,JSON.stringify(update.data));assert.equal(update.data.data.active,false);
   assert.equal((await request('GET','/api/v1/masters/'+type+'/'+id+'/usage')).status,200);
  });
  const reportList=await request('GET','/api/v1/reports');
  for(const report of reportList.data.data)await scenario('Run report '+report.id+' '+report.name,async()=>{const r=await request('POST','/api/v1/reports/'+report.id+'/run',{period:'custom',fromDate:now,toDate:future});assert.equal(r.status,200,JSON.stringify(r.data));});
  await reset({path:''});

  const frontend=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--port','3008','--hostname','127.0.0.1'],{cwd:frontendDir,env:{...process.env,GRID_API_ORIGIN:base},stdio:['ignore','pipe','pipe']});
  frontend.stdout.on('data',d=>fs.appendFile(path.join(out,'frontend-server.log'),d));frontend.stderr.on('data',d=>fs.appendFile(path.join(out,'frontend-server.log'),d));
  try{
   for(let i=0;i<100;i++){try{if((await fetch(front)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
   const {JSDOM,VirtualConsole,CookieJar}=await import('jsdom');
   const errors:string[]=[];const virtualConsole=new VirtualConsole();virtualConsole.on('jsdomError',(e:any)=>{if(!e.message.includes('navigation')&&!e.message.includes('window.scrollTo'))errors.push(e.message)});
   const jar=new CookieJar();
   async function openPage(url:string){
    const dom=await JSDOM.fromURL(url,{resources:'usable',runScripts:'dangerously',pretendToBeVisual:true,cookieJar:jar,virtualConsole,beforeParse(w:any){
     w.fetch=async(input:any,options:any={})=>{const target=new URL(String(input),w.location.href).href;const headers=new Headers(options.headers);if(options.method&&!['GET','HEAD'].includes(options.method))headers.set('Origin',new URL(w.location.href).origin);const cookies=jar.getCookieStringSync(target);if(cookies)headers.set('Cookie',cookies);const response=await fetch(target,{...options,headers});for(const value of response.headers.getSetCookie())jar.setCookieSync(value,target);return response;};
     for(const key of ['Headers','Request','Response','AbortController','AbortSignal','TextEncoder','TextDecoder'])w[key]=(globalThis as any)[key];
     w.scrollTo=()=>{};w.confirm=()=>true;
     if(csrf)w.sessionStorage.setItem('grid.csrf',csrf);
    }});
    return dom;
   }
   async function waitFor(fn:()=>any,description:string){for(let i=0;i<200;i++){const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,50))}throw new Error('DOM timeout: '+description)}
   function fill(w:any,selector:string,value:string){const input=w.document.querySelector(selector);if(!input)throw new Error('Missing input '+selector);const proto=input.tagName==='SELECT'?w.HTMLSelectElement.prototype:input.tagName==='TEXTAREA'?w.HTMLTextAreaElement.prototype:w.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value')!.set!.call(input,value);input.dispatchEvent(new w.Event(input.tagName==='SELECT'?'change':'input',{bubbles:true}));}
   function button(w:any,name:string){return [...w.document.querySelectorAll('button')].find((e:any)=>e.textContent.trim()===name) as any}
   function submit(w:any){const f=w.document.querySelector('[role=dialog] form')||w.document.querySelector('form');f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));}
   let dom=await openPage(front);
   try{
    await waitFor(()=>dom.window.document.querySelector('.live-login input'),'login screen');
    fill(dom.window,'input[type=email]','admin@grid.local');fill(dom.window,'input[type=password]','GridTestPassword2026');submit(dom.window);
    await waitFor(()=>dom.window.document.querySelector('.live-top h1'),'authenticated workspace').catch(async e=>{await fs.writeFile(path.join(out,'dom-failure.html'),dom.window.document.documentElement.outerHTML);console.log('DOM errors',errors);console.log('DOM login state',dom.window.document.body.textContent.slice(0,1200));throw e});
    csrf=dom.window.sessionStorage.getItem('grid.csrf')!;
    results.browser.push({scenario:'DOM: sign in through frontend proxy',status:'passed'});
   }finally{dom.window.close()}
   const routes=JSON.parse(await fs.readFile(path.join(frontendDir,'src/source/routes.json'),'utf8'));
   for(const p of Object.keys(routes)){
    const url=p.replace('[leadId]',lead).replace('[vendorId]',vendor).replace('[personId]',employee).replace('[taskId]',task);
    const page=await openPage(front+'/'+url);
    try{await waitFor(()=>page.window.document.querySelector('.live-top h1')&&!page.window.document.body.textContent.includes('Loading your workspace…'),'route /'+url);const errors=[...page.window.document.querySelectorAll('.live-error[role=alert]')].map((e:any)=>e.textContent);results.browser.push({scenario:'DOM route /'+url,status:errors.length?'failed':'passed',errors});}finally{page.window.close()}
   }
   dom=await openPage(front+'/lead');
   try{
    const w=dom.window;await waitFor(()=>button(w,'+ Add lead'),'lead list');button(w,'+ Add lead').click();await waitFor(()=>w.document.querySelector('#field-companyName'),'create dialog');
    await waitFor(()=>w.document.querySelector('#field-leadTypeId option[value="'+master('lead-types')+'"]'),'reference options');
    fill(w,'#field-companyName','Browser persistence customer');fill(w,'#field-leadTypeId',master('lead-types'));fill(w,'#field-sourceId',master('lead-sources'));fill(w,'#field-phone','9000000099');submit(w);
    await waitFor(()=>!w.document.querySelector('[role=dialog]'),'lead saved');await waitFor(()=>button(w,'Browser persistence customer'),'new lead rendered');
   }finally{dom.window.close()}
   dom=await openPage(front+'/lead');
   try{
    const w=dom.window;await waitFor(()=>button(w,'Browser persistence customer'),'lead persisted after reload');button(w,'Browser persistence customer').click();await waitFor(()=>button(w,'Edit record'),'record details');button(w,'Edit record').click();await waitFor(()=>w.document.querySelector('#field-city'),'edit dialog');fill(w,'#field-city','Hyderabad');submit(w);await waitFor(()=>!w.document.querySelector('[role=dialog]'),'edit persisted');
   }finally{dom.window.close()}
   dom=await openPage(front+'/lead');
   try{const w=dom.window;await waitFor(()=>button(w,'Browser persistence customer'),'reload after edit');button(w,'Browser persistence customer').click();await waitFor(()=>w.document.querySelector('.live-detail')?.textContent.includes('Hyderabad'),'edited city persisted');results.browser.push({scenario:'DOM: create lead, reload, edit with restored CSRF, reload and verify database persistence',status:'passed'});button(w,'Move to Trash').click();await waitFor(()=>!w.document.querySelector('.live-detail'),'soft delete');results.browser.push({scenario:'DOM: move record to Trash',status:'passed'});}finally{dom.window.close()}
   dom=await openPage(front+'/task');
   try{
    const w=dom.window;await waitFor(()=>button(w,'+ Add task'),'task list');button(w,'+ Add task').click();await waitFor(()=>w.document.querySelector('#field-assigneeIds option[value="'+employee+'"]'),'task references');fill(w,'#field-title','DOM integration task');fill(w,'#field-assigneeIds',employee);fill(w,'#field-priorityId',master('task-priorities'));fill(w,'#field-dueDate',future);submit(w);await waitFor(()=>!w.document.querySelector('[role=dialog]'),'task saved');await waitFor(()=>button(w,'DOM integration task'),'created task');button(w,'DOM integration task').click();await waitFor(()=>button(w,'Complete'),'complete action');button(w,'Complete').click();await waitFor(()=>w.document.querySelector('[role=dialog]'),'complete dialog');submit(w);await waitFor(()=>!w.document.querySelector('[role=dialog]'),'task completion saved');const stored=await db.resource.findMany({where:{organizationId:oid,kind:'tasks'}});assert.equal((stored.find(r=>(r.data as any).title==='DOM integration task')!.data as any).status,'done');results.browser.push({scenario:'DOM: create task and complete it through workflow action',status:'passed'});
   }finally{dom.window.close()}
   dom=await openPage(front+'/masters');
   try{const w=dom.window;await waitFor(()=>button(w,'+ Add record'),'master list');button(w,'+ Add record').click();await waitFor(()=>w.document.querySelector('#field-code'),'master create form');fill(w,'#field-code','DOM_SOURCE');fill(w,'#field-name','DOM integration source');submit(w);await waitFor(()=>!w.document.querySelector('[role=dialog]'),'master saved');await waitFor(()=>button(w,'DOM integration source'),'new master rendered');results.browser.push({scenario:'DOM: create a configured master record',status:'passed'});}finally{dom.window.close()}
   dom=await openPage(front+'/reports');
   try{const w=dom.window;await waitFor(()=>button(w,'Run report'),'report page');button(w,'Run report').click();await waitFor(()=>w.document.querySelector('#field-period'),'report form');fill(w,'#field-period','custom');fill(w,'#field-fromDate',now);fill(w,'#field-toDate',future);submit(w);await waitFor(()=>!w.document.querySelector('[role=dialog]'),'report executed');await waitFor(()=>w.document.querySelector('[role=status]')?.textContent.includes('Results ready'),'report result');results.browser.push({scenario:'DOM: run report through the frontend',status:'passed'});}finally{dom.window.close()}
   dom=await openPage(front+'/lead');
   try{const w=dom.window;await waitFor(()=>button(w,'Export'),'lead export');button(w,'Export').click();await waitFor(()=>w.document.querySelector('#field-format'),'export form');submit(w);await waitFor(()=>!w.document.querySelector('[role=dialog]'),'export completed');await waitFor(()=>w.document.querySelector('[role=status] a[href*="/download"]'),'download link');results.browser.push({scenario:'DOM: export records and receive a direct download link',status:'passed'});}finally{dom.window.close()}
   results.browser.push({scenario:'DOM JavaScript errors',status:errors.length?'failed':'passed',errors});
   results.visualBrowser={status:'blocked',reason:'Chromium cannot start under this execution environment: UNIX sockets are prohibited. DOM tests execute the production frontend bundles with live API and database, but do not verify visual layout or native browser behavior.'};
  }finally{frontend.kill()}
 }finally{await app.close();await db.$disconnect();results.finishedAt=new Date().toISOString();await fs.writeFile(path.join(out,'stack-results.json'),JSON.stringify(results,null,2));}
}
main().then(()=>{process.exit(results.api.some((r:any)=>r.status==='failed')||results.browser.some((r:any)=>r.status==='failed')||results.workflows.some((r:any)=>r.status==='failed')?1:0)}).catch(async e=>{console.error(e);results.fatal=String(e.stack||e);await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'stack-results.json'),JSON.stringify(results,null,2));process.exit(1)});
