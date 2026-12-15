import {Inject,Injectable} from '@nestjs/common';
import {PrismaService} from './prisma.service';
import {Actor,Data,RecordRow} from '../common/types';
import {Graph} from '../common/graph';
const metaKeys=['id','kind','version','active','deletedAt','parentId','ownerId','code','createdAt','updatedAt','createdBy','updatedBy'];
@Injectable()
export class StoreService{
 constructor(@Inject(PrismaService) private readonly prisma:PrismaService){}
 async run<T>(actor:Actor,write:boolean,fn:(g:Graph)=>Promise<T>|T):Promise<T>{
  return this.prisma.$transaction(async tx=>{
   if(write)await tx.$queryRaw`SELECT id FROM Organization WHERE id=${actor.organizationId} FOR UPDATE`;
   const org=await tx.organization.findUniqueOrThrow({where:{id:actor.organizationId}});
   const records=await tx.resource.findMany({where:{organizationId:actor.organizationId}});
   const rows=records.map(x=>({...x.data as Data,...Object.fromEntries(metaKeys.map(k=>[k,(x as any)[k] instanceof Date?(x as any)[k].toISOString():(x as any)[k]]))})) as RecordRow[];
   const g=new Graph(rows,actor,org.timezone);g.transaction=tx;
   const result=await fn(g);
   if(write){
    for(const id of g.removed)await tx.resource.deleteMany({where:{id,organizationId:actor.organizationId}});
    for(const id of g.dirty){if(g.removed.has(id))continue;const r=g.rows.find(x=>x.id===id)!;const data:Data={...r};for(const k of metaKeys)delete data[k];
     const values={kind:r.kind,parentId:r.parentId,ownerId:r.ownerId,code:r.code,version:r.version,active:r.active,deletedAt:r.deletedAt?new Date(r.deletedAt):null,data:JSON.parse(JSON.stringify(data)),updatedBy:actor.id,updatedAt:new Date(r.updatedAt)};
     await tx.resource.upsert({where:{id},create:{...values,id,organizationId:actor.organizationId,createdBy:r.createdBy},update:values});
    }
    for(const e of g.events)await tx.auditEvent.create({data:{organizationId:actor.organizationId,actorId:actor.id,moduleCode:e.moduleCode,actionCode:e.actionCode,entityId:e.entityId,changes:e.changes}});
   }
   return result;
  },{timeout:20000,maxWait:10000});
 }
}
