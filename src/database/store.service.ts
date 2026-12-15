import {Inject,Injectable} from '@nestjs/common';
import {PrismaService} from './prisma.service';
import {Actor,Data,RecordRow} from '../common/types';
import {Graph} from '../common/graph';
const metaKeys=['id','kind','version','active','deletedAt','parentId','ownerId','code','createdAt','updatedAt','createdBy','updatedBy'];
@Injectable()
export class StoreService{
 constructor(@Inject(PrismaService) private readonly prisma:PrismaService){}
 private mapRows(records:any[]):RecordRow[]{
  return records.map(x=>({...x.data as Data,...Object.fromEntries(metaKeys.map(k=>[k,(x as any)[k] instanceof Date?(x as any)[k].toISOString():(x as any)[k]]))})) as RecordRow[];
 }
 async run<T>(actor:Actor,write:boolean,fn:(g:Graph)=>Promise<T>|T,kinds:string[]|null=null):Promise<T>{
  const where=kinds?{organizationId:actor.organizationId,kind:{in:kinds}}:{organizationId:actor.organizationId};
  if(!write){
   const [org,records]=await Promise.all([
    this.prisma.organization.findUniqueOrThrow({where:{id:actor.organizationId},select:{timezone:true}}),
    this.prisma.resource.findMany({where}),
   ]);
   const g=new Graph(this.mapRows(records),actor,org.timezone);
   g.transaction=this.prisma;
   return fn(g);
  }
  return this.prisma.$transaction(async tx=>{
   const orgRows=await tx.$queryRaw<Array<{id:string;timezone?:string}>>`SELECT id, timezone FROM Organization WHERE id=${actor.organizationId} FOR UPDATE`;
   const org=orgRows?.[0]?.timezone?orgRows[0]:await tx.organization.findUniqueOrThrow({where:{id:actor.organizationId},select:{timezone:true}});
   const records=await tx.resource.findMany({where});
   const g=new Graph(this.mapRows(records),actor,org.timezone);g.transaction=tx;
   const result=await fn(g);
   if(g.removed.size){
    await tx.resource.deleteMany({where:{id:{in:[...g.removed]},organizationId:actor.organizationId}});
   }
   for(const id of g.dirty){if(g.removed.has(id))continue;const r=g.rows.find(x=>x.id===id)!;const data:Data={...r};for(const k of metaKeys)delete data[k];
    const values={kind:r.kind,parentId:r.parentId,ownerId:r.ownerId,code:r.code,version:r.version,active:r.active,deletedAt:r.deletedAt?new Date(r.deletedAt):null,data:JSON.parse(JSON.stringify(data)),updatedBy:actor.id,updatedAt:new Date(r.updatedAt)};
    await tx.resource.upsert({where:{id},create:{...values,id,organizationId:actor.organizationId,createdBy:r.createdBy},update:values});
   }
   if(g.events.length){
    const eventRows=g.events.map(e=>({organizationId:actor.organizationId,actorId:actor.id,moduleCode:e.moduleCode,actionCode:e.actionCode,entityId:e.entityId,changes:e.changes}));
    if(typeof tx.auditEvent.createMany==='function')await tx.auditEvent.createMany({data:eventRows});
    else for(const data of eventRows)await tx.auditEvent.create({data});
   }
   return result;
  },{timeout:20000,maxWait:10000});
 }
}
