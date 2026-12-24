import {test} from 'node:test';
import assert from 'node:assert/strict';
import {trackingPoint,TrackingService} from '../src/modules/live-tracking/tracking.service';
import {TrackingGateway} from '../src/modules/live-tracking/tracking.gateway';
import {TrackingController} from '../src/modules/live-tracking/tracking.module';
import {DispatcherService} from '../src/common/dispatcher.service';
import {StoreService} from '../src/database/store.service';

const roles=[
 {id:'role-member',code:'Member',data:{code:'Member',name:'Member',permissions:[{moduleCode:'field',actions:['read','write'],scope:'own'}]}},
 {id:'role-manager',code:'Manager',data:{code:'Manager',name:'Manager',permissions:[{moduleCode:'field',actions:['read','write'],scope:'team'}]}},
 {id:'role-zonal',code:'Zonal Lead',data:{code:'Zonal Lead',name:'Zonal Lead',permissions:[{moduleCode:'field',actions:['read','write'],scope:'team'}]}},
 {id:'role-no-field',code:'NoField',data:{code:'NoField',name:'NoField',permissions:[{moduleCode:'field',actions:[],scope:'none'}]}},
];

const employees=[
 {id:'boss',data:{fullName:'Boss',active:true}},
 {id:'member',data:{fullName:'Member',reportingManagerId:'boss',active:true}},
 {id:'sub-member',data:{fullName:'Sub Member',reportingManagerId:'member',active:true}},
 {id:'other',data:{fullName:'Other',active:true}},
];

function makeResourceDb(extraRoles:any[]=[],extraEmployees:any[]=[]){
 return {
  resource:{
   findMany:async(args:any)=>{
    if(args?.where?.kind==='roles')return [...roles,...extraRoles];
    if(args?.where?.kind==='employees')return [...employees,...extraEmployees];
    return [];
   },
  },
 };
}

test('GPS validation rejects invalid coordinates and timestamps',()=>{
 assert.throws(()=>trackingPoint({latitude:91,longitude:0,capturedAt:new Date().toISOString()}));
 assert.throws(()=>trackingPoint({latitude:1,longitude:181,capturedAt:new Date().toISOString()}));
 assert.throws(()=>trackingPoint({latitude:1,longitude:2,capturedAt:'invalid'}));
 assert.equal(trackingPoint({latitude:1,longitude:2,capturedAt:new Date().toISOString()}).latitude,1);
});

test('role permissions and reporting hierarchy govern Admin, Manager, custom Manager, Member, and none-scope access',async()=>{
 const service=new TrackingService(makeResourceDb() as any);
 assert.deepEqual(await service.allowedIds({id:'u',organizationId:'o',employeeId:'boss',roleCode:'Member'}),['boss']);
 assert.deepEqual(await service.allowedIds({id:'u',organizationId:'o',employeeId:'boss',roleCode:'Manager'}),['boss','member','sub-member']);
 assert.deepEqual(await service.allowedIds({id:'u',organizationId:'o',employeeId:'boss',roleCode:'Zonal Lead'}),['boss','member','sub-member']);
 assert.deepEqual(await service.allowedIds({id:'u',organizationId:'o',employeeId:null,roleCode:'Admin'}),['boss','member','sub-member','other']);
 assert.deepEqual(await service.allowedIds({id:'u',organizationId:'o',employeeId:'boss',roleCode:'NoField'}),[]);
 await assert.rejects(service.assertEmployee({id:'u',organizationId:'o',employeeId:'boss',roleCode:'Member'},'other'));
 await assert.rejects(service.assertEmployee({id:'u',organizationId:'o',employeeId:'boss',roleCode:'Zonal Lead'},'other'));
 await assert.rejects(service.live({id:'u',organizationId:'o',employeeId:'boss',roleCode:'NoField'}));
 await assert.rejects(service.start({id:'u',organizationId:'o',employeeId:'boss',roleCode:'NoField'},{}));
});

test('location update requires an active owned session',async()=>{
 const db:any={...makeResourceDb(),trackingSession:{findFirst:async()=>null}};
 const service=new TrackingService(db);
 await assert.rejects(service.submit({id:'u',organizationId:'o',employeeId:'a',roleCode:'Member'},{sessionId:'bad',latitude:1,longitude:2,capturedAt:new Date().toISOString()}));
});

test('duplicate GPS submissions are skipped and never broadcast over Socket.IO, and start emits standardized live status',async()=>{
 const t1=new Date(Date.now()-60_000).toISOString();
 const t2=new Date(Date.now()-30_000).toISOString();
 const existingTimes=[new Date(t1)];
 const db:any={
  ...makeResourceDb(),
  trackingSession:{
   findFirst:async()=>({id:'sess-1',organizationId:'o',employeeId:'boss',status:'active'}),
   create:async()=>({id:'sess-1',organizationId:'o',employeeId:'boss',status:'active'}),
  },
  trackingLocation:{
   findMany:async()=>existingTimes.map(capturedAt=>({capturedAt})),
   createMany:async(args:any)=>({count:args.data.length}),
  },
 };
 const service=new TrackingService(db);
 const emittedPoints:any[]=[];
 const emittedStatuses:any[]=[];
 const gateway:any={
  publish:(orgId:string,empId:string,point:any)=>emittedPoints.push({orgId,empId,point}),
  publishStatus:(orgId:string,empId:string,status:string)=>emittedStatuses.push({orgId,empId,status}),
 };
 const auth:any={authenticate:async(req:any)=>{req.actor={id:'u',organizationId:'o',employeeId:'boss',roleCode:'Member'};}};
 const controller=new TrackingController(auth,service,gateway);

 await controller.start({headers:{}},{});
 assert.deepEqual(emittedStatuses,[{orgId:'o',empId:'boss',status:'live'}]);

 const res=await controller.bulk({headers:{}},{
  sessionId:'sess-1',
  points:[
   {latitude:17.4,longitude:78.4,capturedAt:t1},
   {latitude:17.41,longitude:78.41,capturedAt:t2},
   {latitude:17.41,longitude:78.41,capturedAt:t2},
  ],
 });
 assert.equal(res.data.accepted,1);
 assert.equal(res.data.duplicates,2);
 assert.equal(emittedPoints.length,1);
 assert.equal(emittedPoints[0].point.latitude,17.41);
});

test('socket rejects missing auth or unauthorized field role and joins authorized rooms once',async()=>{
 const auth:any={
  authenticate:async(req:any)=>{
   if(req.headers.authorization==='Bearer valid')req.actor={id:'u',organizationId:'o',employeeId:'a',roleCode:'Member'};
   else if(req.headers.authorization==='Bearer denied')req.actor={id:'u2',organizationId:'o',employeeId:'a',roleCode:'NoField'};
   else throw new Error('Unauthorized');
  },
 };
 const tracking=new TrackingService({
  resource:{
   findMany:async(args:any)=>{
    if(args?.where?.kind==='roles')return roles;
    if(args?.where?.kind==='employees')return [{id:'a',data:{fullName:'A',active:true}}];
    return [];
   },
  },
 } as any);
 const gateway=new TrackingGateway(auth,tracking);
 const rooms:string[]=[],events:string[]=[];
 const client:any={handshake:{auth:{token:'valid'},headers:{}},data:{},join:(room:string)=>rooms.push(room),emit:(event:string)=>events.push(event),disconnect:()=>events.push('disconnect')};
 await gateway.handleConnection(client);
 assert.deepEqual(rooms,['o:a']);
 assert.ok(events.includes('tracking:connected'));

 const deniedEvents:string[]=[];
 const deniedClient:any={handshake:{auth:{token:'denied'},headers:{}},data:{},join:()=>{},emit:(event:string)=>deniedEvents.push(event),disconnect:()=>deniedEvents.push('disconnect')};
 await gateway.handleConnection(deniedClient);
 assert.ok(deniedEvents.includes('tracking:error'));
 assert.ok(deniedEvents.includes('disconnect'));

 const invalidEvents:string[]=[];
 const invalidClient:any={handshake:{auth:{},headers:{}},data:{},join:()=>{},emit:(event:string)=>invalidEvents.push(event),disconnect:()=>invalidEvents.push('disconnect')};
 await gateway.handleConnection(invalidClient);
 assert.ok(invalidEvents.includes('tracking:error'));
 assert.ok(invalidEvents.includes('disconnect'));
});

test('canonical TrackingLocation points appear in Field Activity day-report and live endpoints alongside legacy locations',async()=>{
 const now=new Date();
 const todayStr=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const p1=new Date(now.getTime()-120_000);
 const p2=new Date(now.getTime()-60_000);
 const prisma:any={
  organization:{findUniqueOrThrow:async()=>({timezone:'Asia/Kolkata'})},
  resource:{
   findMany:async(args:any)=>{
    const kinds=args?.where?.kind?.in||[];
    const rows:any[]=[];
    if(kinds.includes('roles'))rows.push({id:'r1',kind:'roles',code:'Admin',version:1,active:true,deletedAt:null,data:{code:'Admin',name:'Admin',permissions:[]}});
    if(kinds.includes('employees'))rows.push({id:'emp-1',kind:'employees',code:null,version:1,active:true,deletedAt:null,ownerId:'emp-1',data:{fullName:'Sneha Verma',active:true}});
    return rows;
   },
  },
  trackingLocation:{
   findMany:async()=>[
    {id:'tl-1',organizationId:'o',sessionId:'s1',capturedAt:p1,latitude:17.385,longitude:78.4867,accuracyMetres:10,speedMetresPerSecond:5,headingDegrees:90,createdAt:p1,session:{employeeId:'emp-1',deviceId:'dev-1'}},
    {id:'tl-2',organizationId:'o',sessionId:'s1',capturedAt:p2,latitude:17.395,longitude:78.4967,accuracyMetres:10,speedMetresPerSecond:5,headingDegrees:90,createdAt:p2,session:{employeeId:'emp-1',deviceId:'dev-1'}},
   ],
  },
 };
 const store=new StoreService(prisma);
 const auth:any={authenticate:async(req:any)=>{req.actor={id:'u-admin',organizationId:'o',employeeId:null,roleCode:'Admin'};}};
 const dispatcher=new DispatcherService(auth,store,prisma);

 const dayReport=await dispatcher.handle(
  {module:'Visits and Field Activity',method:'GET',path:'/api/v1/field/day-report',fields:'',response:'',access:''},
  {headers:{},query:{date:todayStr},params:{},body:{}},
  {setHeader:()=>{}},
 );
 assert.equal(dayReport.data.length,1);
 assert.equal(dayReport.data[0].points.length,2);
 assert.ok(dayReport.data[0].recordedDistanceKm>1);

 const fieldLive=await dispatcher.handle(
  {module:'Visits and Field Activity',method:'GET',path:'/api/v1/field/live',fields:'',response:'',access:''},
  {headers:{},query:{},params:{},body:{}},
  {setHeader:()=>{}},
 );
 assert.equal(fieldLive.data.length,1);
 assert.equal(fieldLive.data[0].latitude,17.395);
});

test('retention cleanup stays disabled without a configured period',()=>{
 const previous=process.env.TRACKING_HISTORY_RETENTION_DAYS;
 delete process.env.TRACKING_HISTORY_RETENTION_DAYS;
 let calls=0;
 const service=new TrackingService({trackingLocation:{deleteMany:async()=>{calls++;return {count:0};}}} as any);
 service.onModuleInit();
 service.onModuleDestroy();
 assert.equal(calls,0);
 if(previous!==undefined)process.env.TRACKING_HISTORY_RETENTION_DAYS=previous;
});
