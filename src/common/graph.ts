import {BadRequestException,ConflictException,ForbiddenException,NotFoundException} from '@nestjs/common';
import {randomUUID} from 'node:crypto';
import {Actor,Data,RecordRow} from './types';
export function today(timezone='Asia/Kolkata',now=new Date()){return new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);}
export function plusDays(date:string,n:number){const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
export function required(o:Data,...keys:string[]){for(const key of keys) if(o[key]===undefined||o[key]===null||o[key]===''||(Array.isArray(o[key])&&!o[key].length)) throw new BadRequestException({code:'VALIDATION_ERROR',message:key+' is required',fields:{[key]:'Required'}});}
export function finite(value:any,label='value'){const n=Number(value);if(value===''||value==null||!Number.isFinite(n))throw new BadRequestException(label+' must be numeric');return n;}
export function positive(value:any,label='quantity'){const n=finite(value,label);if(n<=0)throw new BadRequestException(label+' must be greater than zero');return n;}
export function changedVersion(row:RecordRow,body:Data){if(body.version==null)throw new BadRequestException('version is required');if(row.version!==Number(body.version))throw new ConflictException('Record changed. Reload before editing.');}
export function clean(o:Data){const out={...o};for(const key of ['id','kind','organizationId','createdBy','updatedBy','createdAt','updatedAt','version','approvedBy','approvedAt','score','priorityBand','calculation','passwordHash','completedBy','completedAt','deletedAt'])delete out[key];return out;}
export class Graph {
 transaction:any;
 dirty=new Set<string>();removed=new Set<string>();events:Data[]=[];
 constructor(public rows:RecordRow[],public actor:Actor,public timezone='Asia/Kolkata'){}
 list(kind:string,parentId?:string,deleted=false){return this.rows.filter(x=>x.kind===kind&&(deleted||!x.deletedAt)&&(parentId===undefined||x.parentId===parentId));}
 get(kind:string,id:string,deleted=false){const r=this.rows.find(x=>x.kind===kind&&(x.id===id||x.code===id)&&(deleted||!x.deletedAt));if(!r)throw new NotFoundException(kind+' not found');return r;}
 create(kind:string,input:Data,parentId:string|null=null):RecordRow {
  const now=new Date().toISOString();
  const r={...clean(input),id:randomUUID(),kind,parentId,ownerId:input.ownerId||null,code:input.code||null,version:1,active:input.active!==false,deletedAt:null,createdAt:now,updatedAt:now,createdBy:this.actor.id,updatedBy:this.actor.id} as RecordRow;
  this.rows.push(r);this.dirty.add(r.id);this.event('create',r);return r;
 }
 update(r:RecordRow,input:Data,check=true){if(check)changedVersion(r,input);const before=JSON.parse(JSON.stringify(r));Object.assign(r,check?clean(input):input);r.version++;r.updatedAt=new Date().toISOString();r.updatedBy=this.actor.id;this.dirty.add(r.id);this.event('update',r,{before,after:r});return r;}
 event(action:string,row:RecordRow,changes:Data={}){this.events.push({moduleCode:row.kind,actionCode:action,entityId:row.id,changes:JSON.parse(JSON.stringify(changes))});}
 remove(r:RecordRow){r.deletedAt=new Date().toISOString();r.deletedBy=this.actor.id;r.version++;this.dirty.add(r.id);this.event('delete',r);return r;}
 restore(r:RecordRow){if(r.deletedAt&&new Date(r.deletedAt).getTime()<Date.now()-30*864e5)throw new ConflictException('Retention expired');r.deletedAt=null;r.version++;this.dirty.add(r.id);this.event('restore',r);return r;}
 purge(r:RecordRow){this.removed.add(r.id);this.rows=this.rows.filter(x=>x.id!==r.id);this.event('purge',r);}
 setting(section:string):Data{return this.list('settings').find(x=>x.code===section)||{};}
 admin(){if(this.actor.roleCode!=='Admin')throw new ForbiddenException('Admin access required');}
 approval(moduleCode?:string){
  if(this.actor.roleCode==='Admin')return;
  const role=this.list('roles').find(r=>r.code===this.actor.roleCode||r.name===this.actor.roleCode);
  const grant=role?.permissions?.find((permission:any)=>permission.moduleCode===moduleCode);
  if(grant){if(grant.actions?.includes('approve'))return;throw new ForbiddenException('Approval permission required');}
  throw new ForbiddenException('Approval permission required');
 }
}
