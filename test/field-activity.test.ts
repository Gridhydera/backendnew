import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DispatcherService} from '../src/common/dispatcher.service';
import {StoreService} from '../src/database/store.service';
import {uploadDirectory} from '../src/modules/workflows/files';

function makeTestHarness(opts:{actor:any;resources?:any[];trackingLocations?:any[]}){
 const storeRecords=(opts.resources||[]).map(r=>({
  id:r.id,
  kind:r.kind,
  code:r.code||null,
  version:r.version||1,
  active:r.active!==false,
  deletedAt:null,
  parentId:r.parentId||null,
  ownerId:r.ownerId||null,
  createdAt:new Date(),
  updatedAt:new Date(),
  createdBy:'sys',
  updatedBy:'sys',
  data:r.data||{},
 }));

 const prisma:any={
  organization:{findUniqueOrThrow:async()=>({timezone:'Asia/Kolkata'})},
  resource:{
   findMany:async(args:any)=>{
    const kinds=args?.where?.kind?.in;
    return kinds?storeRecords.filter(r=>kinds.includes(r.kind)):storeRecords;
   },
   create:async(args:any)=>{
    const created={...args.data,createdAt:new Date(),updatedAt:new Date()};
    storeRecords.push(created);
    return created;
   },
   update:async(args:any)=>{
    const idx=storeRecords.findIndex(r=>r.id===args.where.id);
    if(idx>=0){
     storeRecords[idx]={...storeRecords[idx],...args.data,version:storeRecords[idx].version+1,updatedAt:new Date()};
     return storeRecords[idx];
    }
    return args.data;
   },
   upsert:async(args:any)=>{
    const idx=storeRecords.findIndex(r=>r.id===args.where.id);
    if(idx>=0){
     storeRecords[idx]={...storeRecords[idx],...args.update,version:storeRecords[idx].version+1,updatedAt:new Date()};
     return storeRecords[idx];
    }
    const created={...args.create,createdAt:new Date(),updatedAt:new Date()};
    storeRecords.push(created);
    return created;
   },
  },
  auditLog:{createMany:async()=>({count:0})},
  auditEvent:{createMany:async()=>({count:0}),create:async()=>({})},
  $queryRaw:async()=>[],
  $transaction:async(fn:any)=>fn(prisma),
  trackingLocation:{
   findMany:async()=>opts.trackingLocations||[],
  },
 };

 const store=new StoreService(prisma);
 const auth:any={authenticate:async(req:any)=>{req.actor=opts.actor;}};
 const dispatcher=new DispatcherService(auth,store,prisma);
 return {dispatcher,storeRecords};
}

const baseRoles=[
 {id:'r-admin',kind:'roles',code:'Admin',data:{code:'Admin',name:'Admin',permissions:[]}},
 {id:'r-mgr',kind:'roles',code:'Manager',data:{code:'Manager',name:'Manager',permissions:[{moduleCode:'field',actions:['read','write','export','approve'],scope:'team'},{moduleCode:'leads',actions:['read','write'],scope:'team'}]}},
 {id:'r-mem',kind:'roles',code:'Member',data:{code:'Member',name:'Member',permissions:[{moduleCode:'field',actions:['read','write','export'],scope:'own'},{moduleCode:'leads',actions:['read','write'],scope:'own'}]}},
];

test('GET /api/v1/field/routes/:employeeId returns chronological canonical GPS points, travel, unplanned stops, and enforces permissions',async()=>{
 const day='2026-12-20';
 const t0=new Date('2026-12-20T04:00:00.000Z');
 const t1=new Date('2026-12-20T04:15:00.000Z'); // 15 min stationary away from customer => unplanned stop
 const t2=new Date('2026-12-20T04:30:00.000Z'); // moved ~1.5 km => travel segment
 const resources=[
  ...baseRoles,
  {id:'emp-mgr',kind:'employees',ownerId:'emp-mgr',data:{fullName:'Manager One',officeId:'off-1',active:true}},
  {id:'emp-1',kind:'employees',ownerId:'emp-1',data:{fullName:'Rep One',reportingManagerId:'emp-mgr',officeId:'off-1',active:true}},
  {id:'emp-2',kind:'employees',ownerId:'emp-2',data:{fullName:'Rep Two',officeId:'off-1',active:true}},
  {id:'lead-1',kind:'leads',ownerId:'emp-1',data:{companyName:'Alpha Dairy',siteLatitude:17.395,siteLongitude:78.4967}},
  {id:'visit-1',kind:'visits',ownerId:'emp-1',data:{employeeId:'emp-1',leadId:'lead-1',checkInAt:'2026-12-20T04:35:00.000Z',checkOutAt:'2026-12-20T05:05:00.000Z',insideRadius:true,status:'completed'}},
 ];
 const trackingLocations=[
  // Intentionally out of order + one duplicate + one invalid lat
  {id:'tl-2',organizationId:'o',sessionId:'s1',capturedAt:t2,latitude:17.395,longitude:78.4967,accuracyMetres:12,createdAt:t2,session:{employeeId:'emp-1',deviceId:'d1'}},
  {id:'tl-0',organizationId:'o',sessionId:'s1',capturedAt:t0,latitude:17.385,longitude:78.4867,accuracyMetres:10,createdAt:t0,session:{employeeId:'emp-1',deviceId:'d1'}},
  {id:'tl-1',organizationId:'o',sessionId:'s1',capturedAt:t1,latitude:17.38505,longitude:78.48675,accuracyMetres:10,createdAt:t1,session:{employeeId:'emp-1',deviceId:'d1'}},
  {id:'tl-dup',organizationId:'o',sessionId:'s1',capturedAt:t1,latitude:17.38505,longitude:78.48675,accuracyMetres:10,createdAt:t1,session:{employeeId:'emp-1',deviceId:'d1'}},
  {id:'tl-bad',organizationId:'o',sessionId:'s1',capturedAt:t1,latitude:999,longitude:78.48675,accuracyMetres:10,createdAt:t1,session:{employeeId:'emp-1',deviceId:'d1'}},
 ];

 const mgrHarness=makeTestHarness({actor:{id:'u-mgr',organizationId:'o',employeeId:'emp-mgr',roleCode:'Manager'},resources,trackingLocations});
 const routeRes=await mgrHarness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'GET',path:'/api/v1/field/routes/{employeeId}',fields:'Query: fromDate*, toDate*',response:'',access:''},
  {headers:{},query:{fromDate:day,toDate:day},params:{employeeId:'emp-1'},body:{}},
  {setHeader:()=>{}},
 );
 assert.equal(routeRes.data.employeeId,'emp-1');
 assert.equal(routeRes.data.points.length,3);
 assert.ok(new Date(routeRes.data.points[0].timestamp)<=new Date(routeRes.data.points[1].timestamp));
 assert.equal(routeRes.data.visits.length,1);
 assert.equal(routeRes.data.stops.length,1);
 assert.equal(routeRes.data.travel.length,1);
 assert.ok(routeRes.data.recordedDistanceKm>1);
 assert.equal(routeRes.data.totalDurationMinutes,30);

 // Invalid date range rejected
 await assert.rejects(mgrHarness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'GET',path:'/api/v1/field/routes/{employeeId}',fields:'Query: fromDate*, toDate*',response:'',access:''},
  {headers:{},query:{fromDate:'2026-12-22',toDate:'2026-12-20'},params:{employeeId:'emp-1'},body:{}},
  {setHeader:()=>{}},
 ));

 // Cross-employee access denied for Member
 const memHarness=makeTestHarness({actor:{id:'u-mem',organizationId:'o',employeeId:'emp-1',roleCode:'Member'},resources,trackingLocations});
 await assert.rejects(memHarness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'GET',path:'/api/v1/field/routes/{employeeId}',fields:'Query: fromDate*, toDate*',response:'',access:''},
  {headers:{},query:{fromDate:day,toDate:day},params:{employeeId:'emp-2'},body:{}},
  {setHeader:()=>{}},
 ));
});

test('POST /api/v1/field/export supports fromDate/toDate, employee/office filters, empty results, and role visibility',async()=>{
 const resources=[
  ...baseRoles,
  {id:'emp-1',kind:'employees',ownerId:'emp-1',data:{fullName:'Rep One',officeId:'off-1',active:true}},
  {id:'emp-2',kind:'employees',ownerId:'emp-2',data:{fullName:'Rep Two',officeId:'off-2',active:true}},
 ];
 const t0=new Date('2026-12-20T04:00:00.000Z');
 const t1=new Date('2026-12-20T04:20:00.000Z');
 const trackingLocations=[
  {id:'tl-1',organizationId:'o',sessionId:'s1',capturedAt:t0,latitude:17.385,longitude:78.4867,createdAt:t0,session:{employeeId:'emp-1'}},
  {id:'tl-2',organizationId:'o',sessionId:'s1',capturedAt:t1,latitude:17.395,longitude:78.4967,createdAt:t1,session:{employeeId:'emp-1'}},
 ];

 const adminHarness=makeTestHarness({actor:{id:'u-admin',organizationId:'o',employeeId:null,roleCode:'Admin'},resources,trackingLocations});
 const exportRes=await adminHarness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'POST',path:'/api/v1/field/export',fields:'Export + date or fromDate/toDate',response:'',access:''},
  {headers:{},query:{},params:{},body:{format:'csv',fromDate:'2026-12-20',toDate:'2026-12-20',officeId:'off-1'}},
  {setHeader:()=>{},status:()=>{}},
 );
 assert.equal(exportRes.data.type,'export');
 assert.equal(exportRes.data.status,'completed');
 const fileRow=adminHarness.storeRecords.find(r=>r.id===exportRes.data.resultFileId);
 assert.ok(fileRow);
 const csvText=await fs.readFile(path.join(uploadDirectory(),fileRow.data.storageName),'utf8');
 assert.match(csvText,/Rep One/);
 assert.doesNotMatch(csvText,/Rep Two/);
 await fs.rm(path.join(uploadDirectory(),fileRow.data.storageName),{force:true});

 // Empty office filter still produces valid CSV header
 const emptyExport=await adminHarness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'POST',path:'/api/v1/field/export',fields:'Export + date or fromDate/toDate',response:'',access:''},
  {headers:{},query:{},params:{},body:{format:'csv',fromDate:'2026-12-20',toDate:'2026-12-20',officeId:'off-999'}},
  {setHeader:()=>{},status:()=>{}},
 );
 const emptyFile=adminHarness.storeRecords.find(r=>r.id===emptyExport.data.resultFileId);
 assert.ok(emptyFile);
 const emptyCsv=await fs.readFile(path.join(uploadDirectory(),emptyFile.data.storageName),'utf8');
 assert.match(emptyCsv,/Member/);
 await fs.rm(path.join(uploadDirectory(),emptyFile.data.storageName),{force:true});

 // Invalid date range rejected
 await assert.rejects(adminHarness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'POST',path:'/api/v1/field/export',fields:'Export + date or fromDate/toDate',response:'',access:''},
  {headers:{},query:{},params:{},body:{format:'csv',fromDate:'2026-12-25',toDate:'2026-12-20'}},
  {setHeader:()=>{},status:()=>{}},
 ));
});

test('PUT /api/v1/leads/:id/site-location validates coordinates and accuracyMetres, and preserves visit check-in/out workflow',async()=>{
 const resources=[
  ...baseRoles,
  {id:'emp-1',kind:'employees',ownerId:'emp-1',data:{fullName:'Rep One',active:true}},
  {id:'lead-1',kind:'leads',ownerId:'emp-1',version:1,data:{companyName:'Alpha Dairy',stageId:'st-1'}},
  {id:'st-1',kind:'master:lead-stages',data:{name:'Qualified',closesLead:false}},
  {id:'out-1',kind:'master:visit-outcomes',data:{name:'Met'}},
  {id:'ns-1',kind:'master:next-step-types',data:{name:'Send proposal'}},
 ];
 const harness=makeTestHarness({actor:{id:'u-1',organizationId:'o',employeeId:'emp-1',roleCode:'Member'},resources});

 // Invalid latitude (>90)
 await assert.rejects(harness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'PUT',path:'/api/v1/leads/{id}/site-location',fields:'latitude*, longitude*, address, accuracyMetres, version*',response:'',access:''},
  {headers:{},query:{},params:{id:'lead-1'},body:{latitude:'91',longitude:'78.4',version:1}},
  {setHeader:()=>{}},
 ));

 // Invalid longitude (<-180)
 await assert.rejects(harness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'PUT',path:'/api/v1/leads/{id}/site-location',fields:'latitude*, longitude*, address, accuracyMetres, version*',response:'',access:''},
  {headers:{},query:{},params:{id:'lead-1'},body:{latitude:'17.4',longitude:'-181',version:1}},
  {setHeader:()=>{}},
 ));

 // Valid site pin with accuracyMetres
 const pinned=await harness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'PUT',path:'/api/v1/leads/{id}/site-location',fields:'latitude*, longitude*, address, accuracyMetres, version*',response:'',access:''},
  {headers:{},query:{},params:{id:'lead-1'},body:{latitude:'17.4000',longitude:'78.4000',address:'Hitec City',accuracyMetres:'15.5',version:1}},
  {setHeader:()=>{}},
 );
 assert.equal(pinned.data.siteLatitude,17.4);
 assert.equal(pinned.data.siteLongitude,78.4);
 assert.equal(pinned.data.siteAccuracyMetres,15.5);

 // Check-in outside 200m without reason rejected
 await assert.rejects(harness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'POST',path:'/api/v1/visits/check-in',fields:'leadId*, latitude*, longitude*, accuracyMetres, outsideRadiusReason, objective',response:'',access:''},
  {headers:{},query:{},params:{},body:{leadId:'lead-1',latitude:'17.4100',longitude:'78.4100'}},
  {setHeader:()=>{},status:()=>{}},
 ));

 // Check-in within 200m succeeds, outcome + check-out succeeds
 const visitIn=await harness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'POST',path:'/api/v1/visits/check-in',fields:'leadId*, latitude*, longitude*, accuracyMetres, outsideRadiusReason, objective',response:'',access:''},
  {headers:{},query:{},params:{},body:{leadId:'lead-1',latitude:'17.4001',longitude:'78.4001',objective:'Pitch'}},
  {setHeader:()=>{},status:()=>{}},
 );
 assert.equal(visitIn.data.status,'active');
 assert.equal(visitIn.data.insideRadius,true);

 const withOutcome=await harness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'PATCH',path:'/api/v1/visits/{id}/outcome',fields:'outcomeId*, objectiveResult*, nextStepTypeId, nextStepText, followUpDate, notes, attachmentIds[], version*',response:'',access:''},
  {headers:{},query:{},params:{id:visitIn.data.id},body:{outcomeId:'out-1',objectiveResult:'Met',nextStepTypeId:'ns-1',version:visitIn.data.version}},
  {setHeader:()=>{}},
 );

 const checkedOut=await harness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'POST',path:'/api/v1/visits/{id}/check-out',fields:'latitude, longitude, accuracyMetres, locationUnavailableReason, version*',response:'',access:''},
  {headers:{},query:{},params:{id:visitIn.data.id},body:{latitude:'17.4001',longitude:'78.4001',version:withOutcome.data.version}},
  {setHeader:()=>{},status:()=>{}},
 );
 assert.equal(checkedOut.data.status,'completed');
});

test('GET /api/v1/activity and POST /api/v1/activity/export filter by fromDate, toDate, officeId, and redact nested secrets',async()=>{
 const storeRecords:any[]=[
  ...baseRoles.map(r=>({...r,version:1,active:true,deletedAt:null,parentId:null,ownerId:null,createdAt:new Date(),updatedAt:new Date(),createdBy:'sys',updatedBy:'sys'})),
  {id:'emp-1',kind:'employees',code:null,version:1,active:true,deletedAt:null,parentId:null,ownerId:'emp-1',createdAt:new Date(),updatedAt:new Date(),createdBy:'sys',updatedBy:'sys',data:{fullName:'Rep One',officeId:'off-1',active:true}},
  {id:'emp-2',kind:'employees',code:null,version:1,active:true,deletedAt:null,parentId:null,ownerId:'emp-2',createdAt:new Date(),updatedAt:new Date(),createdBy:'sys',updatedBy:'sys',data:{fullName:'Rep Two',officeId:'off-2',active:true}},
 ];
 const auditRows=[
  {id:'a-1',organizationId:'o',actorId:'u-1',moduleCode:'leads',actionCode:'update',entityId:'l-1',changes:{after:{stageId:'s2',passwordHash:'secret1',nested:{apiKey:'k1'}}},createdAt:new Date('2026-12-20T06:00:00.000Z')},
  {id:'a-2',organizationId:'o',actorId:'u-2',moduleCode:'leads',actionCode:'update',entityId:'l-2',changes:{after:{stageId:'s3'}},createdAt:new Date('2026-12-20T08:00:00.000Z')},
  {id:'a-3',organizationId:'o',actorId:'u-1',moduleCode:'tasks',actionCode:'create',entityId:'t-1',changes:{after:{title:'Call'}},createdAt:new Date('2026-12-18T08:00:00.000Z')},
 ];
 const prisma:any={
  organization:{findUniqueOrThrow:async()=>({timezone:'Asia/Kolkata'})},
  user:{
   findMany:async(args:any)=>{
    const empIds=args?.where?.employeeId?.in||[];
    const list=[{id:'u-1',employeeId:'emp-1'},{id:'u-2',employeeId:'emp-2'}];
    return empIds.length?list.filter(u=>empIds.includes(u.employeeId)):list;
   },
  },
  resource:{
   findMany:async(args:any)=>{
    const kinds=args?.where?.kind?.in;
    return kinds?storeRecords.filter(r=>kinds.includes(r.kind)):storeRecords;
   },
   upsert:async(args:any)=>{
    const created={...args.create,createdAt:new Date(),updatedAt:new Date()};
    storeRecords.push(created);
    return created;
   },
  },
  auditEvent:{
   findMany:async(args:any)=>{
    const w=args?.where||{};
    return auditRows.filter(row=>{
     if(w.actorId?.in&&!w.actorId.in.includes(row.actorId))return false;
     if(typeof w.actorId==='string'&&row.actorId!==w.actorId)return false;
     if(w.createdAt?.gte&&row.createdAt<w.createdAt.gte)return false;
     if(w.createdAt?.lt&&row.createdAt>=w.createdAt.lt)return false;
     return true;
    });
   },
   createMany:async()=>({count:0}),
   create:async()=>({}),
  },
  $queryRaw:async()=>[],
  $transaction:async(fn:any)=>fn(prisma),
 };
 const store=new StoreService(prisma);
 const auth:any={authenticate:async(req:any)=>{req.actor={id:'u-admin',organizationId:'o',employeeId:null,roleCode:'Admin'};}};
 const dispatcher=new DispatcherService(auth,store,prisma);

 const listRes=await dispatcher.handle(
  {module:'Audit and Trash',method:'GET',path:'/api/v1/activity',fields:'',response:'',access:''},
  {headers:{},query:{fromDate:'2026-12-20',toDate:'2026-12-20',officeId:'off-1'},params:{},body:{}},
  {setHeader:()=>{}},
 );
 assert.equal(listRes.data.length,1);
 assert.equal(listRes.data[0].id,'a-1');
 assert.equal(listRes.meta.total,1);
 assert.equal(listRes.data[0].changes.after.passwordHash,undefined);
 assert.equal(listRes.data[0].changes.after.nested.apiKey,undefined);

 const exportRes=await dispatcher.handle(
  {module:'Audit and Trash',method:'POST',path:'/api/v1/activity/export',fields:'Export',response:'',access:''},
  {headers:{},query:{},params:{},body:{format:'csv',filters:{fromDate:'2026-12-20',toDate:'2026-12-20',officeId:'off-1'}}},
  {setHeader:()=>{},status:()=>{}},
 );
 const fileRow=storeRecords.find(r=>r.id===exportRes.data.resultFileId);
 assert.ok(fileRow);
 const csvText=await fs.readFile(path.join(uploadDirectory(),fileRow.data.storageName),'utf8');
 assert.match(csvText,/a-1/);
 assert.doesNotMatch(csvText,/secret1/);
 assert.doesNotMatch(csvText,/a-2/);
 await fs.rm(path.join(uploadDirectory(),fileRow.data.storageName),{force:true});
});

test('POST /api/v1/attendance/mark-absent marks un-checked-in employee absent and prevents overwriting check-ins',async()=>{
 const day='2026-12-21';
 const resources=[
  ...baseRoles,
  {id:'off-1',kind:'offices',data:{name:'Mansoorabad',latitude:17.35,longitude:78.55,geofenceRadiusMetres:120}},
  {id:'emp-1',kind:'employees',ownerId:'emp-1',data:{fullName:'Rep One',officeId:'off-1',active:true}},
  {id:'emp-2',kind:'employees',ownerId:'emp-2',data:{fullName:'Rep Two',officeId:'off-1',active:true}},
  {id:'att-2',kind:'attendance',ownerId:'emp-2',data:{employeeId:'emp-2',officeId:'off-1',type:'check-in',date:day,latitude:17.35,longitude:78.55,insideRadius:true}},
 ];
 const adminHarness=makeTestHarness({actor:{id:'u-admin',organizationId:'o',employeeId:null,roleCode:'Admin'},resources});
 const marked=await adminHarness.dispatcher.handle(
  {module:'People and attendance',method:'POST',path:'/api/v1/attendance/mark-absent',fields:'employeeId*, date, reason',response:'',access:''},
  {headers:{},query:{},params:{},body:{employeeId:'emp-1',date:day,reason:'No show'}},
  {setHeader:()=>{},status:()=>{}},
 );
 assert.equal(marked.data.type,'absent');
 assert.equal(marked.data.employeeId,'emp-1');

 const list=await adminHarness.dispatcher.handle(
  {module:'People and attendance',method:'GET',path:'/api/v1/attendance',fields:'',response:'',access:''},
  {headers:{},query:{date:day},params:{},body:{}},
  {setHeader:()=>{}},
 );
 const rep1=list.data.find((r:any)=>r.employeeId==='emp-1');
 assert.equal(rep1.status,'absent');
 assert.equal(rep1.markedAbsent,true);

 // Cannot mark already checked-in employee absent
 await assert.rejects(adminHarness.dispatcher.handle(
  {module:'People and attendance',method:'POST',path:'/api/v1/attendance/mark-absent',fields:'employeeId*, date, reason',response:'',access:''},
  {headers:{},query:{},params:{},body:{employeeId:'emp-2',date:day}},
  {setHeader:()=>{},status:()=>{}},
 ));
});

test('GET /api/v1/field/routes/:employeeId returns customerStops and /field/performance returns tasks, follow-ups, and dailyBreakdown',async()=>{
 const from='2026-12-20';
 const to='2026-12-21';
 const resources=[
  ...baseRoles,
  {id:'off-1',kind:'offices',data:{name:'Mansoorabad'}},
  {id:'emp-1',kind:'employees',ownerId:'emp-1',data:{fullName:'Rep One',officeId:'off-1',phone:'+919876543210',active:true}},
  {id:'lead-1',kind:'leads',ownerId:'emp-1',data:{companyName:'Alpha Dairy',city:'Hyderabad',siteLatitude:17.395,siteLongitude:78.4967}},
  {id:'visit-1',kind:'visits',ownerId:'emp-1',data:{employeeId:'emp-1',leadId:'lead-1',latitude:17.395,longitude:78.4967,checkInAt:'2026-12-20T04:35:00.000Z',checkOutAt:'2026-12-20T05:05:00.000Z',insideRadius:true,status:'completed'}},
  {id:'task-1',kind:'tasks',ownerId:'emp-1',data:{title:'Send quote',assigneeIds:['emp-1'],status:'done',dueDate:'2026-12-20',completedAt:'2026-12-20T06:00:00.000Z'}},
  {id:'task-2',kind:'tasks',ownerId:'emp-1',data:{title:'Check site',assigneeIds:['emp-1'],status:'open',dueDate:'2026-12-19'}},
  {id:'fu-1',kind:'tasks',ownerId:'emp-1',data:{title:'Follow up Alpha',followUpOf:'lead-1',assigneeIds:['emp-1'],status:'open',dueDate:'2026-12-19'}},
 ];
 const adminHarness=makeTestHarness({actor:{id:'u-admin',organizationId:'o',employeeId:null,roleCode:'Admin'},resources});
 const routeRes=await adminHarness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'GET',path:'/api/v1/field/routes/{employeeId}',fields:'Query: fromDate*, toDate*',response:'',access:''},
  {headers:{},query:{fromDate:from,toDate:from},params:{employeeId:'emp-1'},body:{}},
  {setHeader:()=>{}},
 );
 assert.equal(routeRes.data.customerStops.length,1);
 assert.equal(routeRes.data.customerStops[0].number,1);
 assert.equal(routeRes.data.customerStops[0].radiusMetres,200);
 assert.equal(routeRes.data.customerStops[0].customerName,'Alpha Dairy');

 const perfRes=await adminHarness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'GET',path:'/api/v1/field/performance',fields:'Query: fromDate*, toDate*',response:'',access:''},
  {headers:{},query:{fromDate:from,toDate:to},params:{},body:{}},
  {setHeader:()=>{}},
 );
 const row=perfRes.data.find((r:any)=>r.employeeId==='emp-1');
 assert.equal(row.tasksDone,1);
 assert.equal(row.tasksOverdue,1);
 assert.equal(row.followUpsMissed,1);
 assert.equal(row.dailyBreakdown.length,2);

 const dtRouteRes=await adminHarness.dispatcher.handle(
  {module:'Visits and Field Activity',method:'GET',path:'/api/v1/field/routes/{employeeId}',fields:'Query: fromDate*, toDate*',response:'',access:''},
  {headers:{},query:{fromDate:`${from}T00:00`,toDate:`${from}T23:59`},params:{employeeId:'emp-1'},body:{}},
  {setHeader:()=>{}},
 );
 assert.equal(dtRouteRes.data.fromDate,from);
 assert.equal(dtRouteRes.data.toDate,from);
});
