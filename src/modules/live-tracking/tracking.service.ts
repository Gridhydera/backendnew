import {BadRequestException,ConflictException,ForbiddenException,Inject,Injectable,Logger,OnModuleDestroy,OnModuleInit} from '@nestjs/common';
import {PrismaService} from '../../database/prisma.service';

export type TrackingActor={id:string;organizationId:string;employeeId?:string|null;roleCode:string};
const numberIn=(value:any,min:number,max:number,name:string)=>{const n=Number(value);if(value===null||value===undefined||value===''||!Number.isFinite(n)||n<min||n>max)throw new BadRequestException(`Invalid ${name}`);return n;};
export function trackingPoint(value:any){
 const capturedAt=new Date(value?.capturedAt);
 if(!Number.isFinite(capturedAt.getTime())||capturedAt.getTime()>Date.now()+300000||capturedAt.getTime()<Date.now()-90*86400000)throw new BadRequestException('Invalid capturedAt');
 return {capturedAt,latitude:numberIn(value.latitude,-90,90,'latitude'),longitude:numberIn(value.longitude,-180,180,'longitude'),accuracyMetres:value.accuracyMetres==null?null:numberIn(value.accuracyMetres,0,100000,'accuracyMetres'),speedMetresPerSecond:value.speedMetresPerSecond==null?null:numberIn(value.speedMetresPerSecond,0,200,'speedMetresPerSecond'),headingDegrees:value.headingDegrees==null?null:numberIn(value.headingDegrees,0,360,'headingDegrees')};
}
@Injectable()
export class TrackingService implements OnModuleInit,OnModuleDestroy{
 private retentionTimer?:ReturnType<typeof setInterval>;
 private readonly logger=new Logger(TrackingService.name);
 constructor(@Inject(PrismaService) private db:PrismaService){}
 onModuleInit(){
  const raw=process.env.TRACKING_HISTORY_RETENTION_DAYS;
  if(!raw)return;
  const days=Number(raw);
  if(!Number.isInteger(days)||days<30||days>3650){this.logger.warn('Tracking retention disabled: configure an integer from 30 to 3650 days');return;}
  const cleanup=async()=>{try{const before=new Date(Date.now()-days*86400000);const result=await this.db.trackingLocation.deleteMany({where:{capturedAt:{lt:before}}});this.logger.log(`Tracking retention removed ${result.count} GPS points older than ${days} days`)}catch(error){this.logger.error('Tracking retention cleanup failed',error instanceof Error?error.stack:undefined)}};
  this.retentionTimer=setInterval(cleanup,86400000);
  this.retentionTimer.unref?.();
  void cleanup();
 }
 onModuleDestroy(){if(this.retentionTimer)clearInterval(this.retentionTimer)}
 async allowedIds(actor:TrackingActor){
  if(!actor.employeeId&&actor.roleCode!=='Admin')return [];
  const rows=await this.db.resource.findMany({where:{organizationId:actor.organizationId,kind:'employees',deletedAt:null,active:true},select:{id:true,data:true}});
  if(actor.roleCode==='Admin')return rows.map(r=>r.id);
  const allowed=new Set<string>([actor.employeeId!]);
  if(!/manager/i.test(actor.roleCode))return [...allowed];
  let changed=true;while(changed){changed=false;for(const row of rows){const data=row.data as any;if(data?.reportingManagerId&&allowed.has(data.reportingManagerId)&&!allowed.has(row.id)){allowed.add(row.id);changed=true;}}}
  return [...allowed];
 }
 async assertEmployee(actor:TrackingActor,employeeId:string){if(!(await this.allowedIds(actor)).includes(employeeId))throw new ForbiddenException('Employee tracking access denied');}
 private own(actor:TrackingActor){if(!actor.employeeId)throw new ForbiddenException('Employee account required');return actor.employeeId;}
 async start(actor:TrackingActor,body:any){const employeeId=this.own(actor);const active=await this.db.trackingSession.findFirst({where:{organizationId:actor.organizationId,employeeId,status:'active'}});if(active)return active;return this.db.trackingSession.create({data:{organizationId:actor.organizationId,employeeId,deviceId:String(body?.deviceId||'').slice(0,191)||null}});}
 async stop(actor:TrackingActor){const employeeId=this.own(actor);const active=await this.db.trackingSession.findFirst({where:{organizationId:actor.organizationId,employeeId,status:'active'}});if(!active)throw new ConflictException('No active tracking session');return this.db.trackingSession.update({where:{id:active.id},data:{status:'stopped',endedAt:new Date()}});}
 async status(actor:TrackingActor){const employeeId=this.own(actor);return {session:await this.db.trackingSession.findFirst({where:{organizationId:actor.organizationId,employeeId,status:'active'}}),intervalSeconds:Math.max(5,Number(process.env.TRACKING_INTERVAL_SECONDS)||30)};}
 async submit(actor:TrackingActor,body:any){const employeeId=this.own(actor);const session=await this.db.trackingSession.findFirst({where:{id:String(body?.sessionId||''),organizationId:actor.organizationId,employeeId,status:'active'}});if(!session)throw new ForbiddenException('Active tracking session required');const raw:any[]=Array.isArray(body?.points)?body.points:[body?.point||body];if(!raw.length||raw.length>1000)throw new BadRequestException('Provide 1 to 1000 points');const points:ReturnType<typeof trackingPoint>[]=raw.map(trackingPoint);const result=await this.db.trackingLocation.createMany({data:points.map(point=>({...point,organizationId:actor.organizationId,sessionId:session.id})),skipDuplicates:true});return {accepted:result.count,duplicates:points.length-result.count,sessionId:session.id,points:points.map(p=>({...p,employeeId,sessionId:session.id}))};}
 async live(actor:TrackingActor,filters:any={}){const ids=await this.allowedIds(actor);const selected=filters.employeeId?ids.filter(id=>id===filters.employeeId):ids;if(!selected.length)return [];const employees=await this.db.resource.findMany({where:{organizationId:actor.organizationId,kind:'employees',id:{in:selected},deletedAt:null},select:{id:true,data:true}});const filtered=employees.filter(e=>!filters.officeId||(e.data as any)?.officeId===filters.officeId);return Promise.all(filtered.map(async employee=>{const session=await this.db.trackingSession.findFirst({where:{organizationId:actor.organizationId,employeeId:employee.id},orderBy:{startedAt:'desc'}});const location=session?await this.db.trackingLocation.findFirst({where:{sessionId:session.id},orderBy:{capturedAt:'desc'}}):null;const age=location?Date.now()-location.capturedAt.getTime():Infinity;return {employeeId:employee.id,name:(employee.data as any)?.fullName||'Employee',officeId:(employee.data as any)?.officeId||null,sessionId:session?.id||null,latitude:location?Number(location.latitude):null,longitude:location?Number(location.longitude):null,accuracyMetres:location?.accuracyMetres??null,speedMetresPerSecond:location?.speedMetresPerSecond??null,headingDegrees:location?.headingDegrees??null,capturedAt:location?.capturedAt||null,status:session?.status==='active'?(age>Math.max(30,Number(process.env.TRACKING_STALE_AFTER_SECONDS)||180)*1000?'stale':(location?.speedMetresPerSecond||0)<0.5?'stationary':'live'):'offline'};}));}
 async history(actor:TrackingActor,employeeId:string,date:string){await this.assertEmployee(actor,employeeId);if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date)))throw new BadRequestException('Invalid date');const from=new Date(`${date}T00:00:00.000Z`),to=new Date(from.getTime()+86400000);const sessions=await this.db.trackingSession.findMany({where:{organizationId:actor.organizationId,employeeId,startedAt:{lt:to},OR:[{endedAt:null},{endedAt:{gte:from}}]},orderBy:{startedAt:'asc'}});const points=await this.db.trackingLocation.findMany({where:{organizationId:actor.organizationId,sessionId:{in:sessions.map(s=>s.id)},capturedAt:{gte:from,lt:to}},orderBy:{capturedAt:'asc'}});const visitRows=await this.db.resource.findMany({where:{organizationId:actor.organizationId,kind:'visits',deletedAt:null}});const visits=visitRows.map(r=>({id:r.id,...r.data as object})).filter((v:any)=>v.employeeId===employeeId&&v.checkInAt&&new Date(v.checkInAt)>=from&&new Date(v.checkInAt)<to);return {employeeId,date,sessions,visits,points:points.map(p=>({...p,latitude:Number(p.latitude),longitude:Number(p.longitude)}))};}
}
