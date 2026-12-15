import {ForbiddenException} from '@nestjs/common';
import {Graph} from '../../common/graph';
import {RecordRow,Operation} from '../../common/types';
const settingsRoots=['masters','roles','settings','price-bases','priority-rules','follow-up-rules','offices','warehouses','reporting-timings','holidays','notification-templates','document-templates'];
const moduleForKind=(kind:string)=>kind.startsWith('master:')?'masters':['visits','locations'].includes(kind)?'field':kind==='leave-requests'?'leave':kind==='inventory-movements'?'inventory':kind==='comp-off-claims'?'comp-off':kind;
export function checkOperation(g:Graph,op:Operation){
 const path=op.path.toLowerCase();
 const routeRoot=op.path.split('/')[3];
 const root=routeRoot==='visits'?'field':routeRoot==='leave-requests'?'leave':routeRoot==='inventory-movements'?'inventory':routeRoot==='comp-off-claims'?'comp-off':routeRoot;
 const action=path.endsWith('/export')?'export':/\/(approve|reject)(\/|$)/.test(path)?'approve':path.endsWith('/purge')?'purge':path.endsWith('/restore')?'restore':op.method==='DELETE'?'delete':op.method==='GET'||op.method==='HEAD'||op.path==='/api/v1/tasks/{id}/read'||['/leads/estimate-preview','/proposals/calculation-preview','/proposals/sizing-preview'].includes(path.slice(7))?'read':'write';
 const write=action!=='read';
 if(g.actor.roleCode==='Admin')return;
 if(root==='roles'||root==='permissions')throw new ForbiddenException('Admin access required');
 if(write&&settingsRoots.includes(root))throw new ForbiddenException('Configuration write requires Admin');
 if(root==='employees'&&write&&g.actor.roleCode==='Member')throw new ForbiddenException('People writes require Manager or Admin');
 if(root==='trash'&&write)throw new ForbiddenException('Trash operations require Admin');
 if(op.path.includes('bank-details'))throw new ForbiddenException('Bank-data permission required');
 const role=g.list('roles').find(r=>r.code===g.actor.roleCode||r.name===g.actor.roleCode);
 const permission=role?.permissions?.find((p:any)=>p.moduleCode===root)||role?.permissions?.find((p:any)=>p.moduleCode===routeRoot);
 if(!permission)throw new ForbiddenException('No module permission assigned');
 if(!permission.actions?.includes(action)||permission.scope==='none')throw new ForbiddenException();
}
export function canSee(g:Graph,r:RecordRow,seen=new Set<string>()):boolean{
 if(g.actor.roleCode==='Admin')return true;
 const role=g.list('roles').find(x=>x.code===g.actor.roleCode||x.name===g.actor.roleCode);
 const permission=role?.permissions?.find((x:any)=>x.moduleCode===moduleForKind(r.kind))||role?.permissions?.find((x:any)=>x.moduleCode===r.kind);
 if(!permission||!permission.actions?.includes('read')||!['own','team','all'].includes(permission.scope))return false;
 if(seen.has(r.id))return false;seen.add(r.id);
 if(r.kind==='announcements')return r.status==='published'&&(r.audienceType==='all'||r.audienceUserIds?.includes(g.actor.id)||r.audienceUserIds?.includes(g.actor.employeeId)||r.audienceRoleIds?.includes(g.list('roles').find(x=>x.code===g.actor.roleCode||x.name===g.actor.roleCode)?.id)||r.audienceOfficeIds?.includes(g.list('employees').find(e=>e.id===g.actor.employeeId)?.officeId));
 if(['settings','roles'].includes(r.kind))return false;
 if(permission.scope==='all')return true;
 const mine=new Set([g.actor.id,g.actor.employeeId].filter(Boolean));
 if(permission.scope==='team'){
  let changed=true;
  while(changed){changed=false;for(const e of g.list('employees'))if(mine.has(e.reportingManagerId)&&!mine.has(e.id)){mine.add(e.id);changed=true;}}
 }
 if(['visits','locations'].includes(r.kind))return mine.has(r.ownerId)||mine.has(r.employeeId);
 if(mine.has(r.ownerId)||mine.has(r.createdBy)||mine.has(r.id)||mine.has(r.employeeId)||r.assigneeIds?.some((id:string)=>mine.has(id))||r.recipientIds?.some((id:string)=>mine.has(id)))return true;
 const parent=g.rows.find(x=>x.id===(r.leadId||r.entityId||r.parentId));
 return !!parent&&canSee(g,parent,seen);
}
export function assertAccess(g:Graph,r:RecordRow){if(!canSee(g,r))throw new ForbiddenException('Record access denied');}
export function redact(g:Graph,value:any):any {
 if(value instanceof Date)return value.toISOString();
 if(Array.isArray(value))return value.map(x=>redact(g,x));
 if(!value||typeof value!=='object')return value;
 const result:any={};
 for(const [key,val] of Object.entries(value)){
  if(['passwordHash','tokenHash','csrfHash','credentialValues','encryptedCredentials','ciphertext','storageName'].includes(key))continue;
  if(g.actor.roleCode!=='Admin'&&['bankDetails','internalNetOffPerKg','marginPerCylinder','monthlyMargin','annualMargin','discount','lpgNet','privateSettings'].includes(key))continue;
  result[key]=redact(g,val);
 }
 return result;
}
