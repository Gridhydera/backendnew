import {ForbiddenException} from '@nestjs/common';
import {Graph} from '../../common/graph';
import {RecordRow,Operation} from '../../common/types';
const settingsRoots=['masters','roles','settings','price-bases','priority-rules','follow-up-rules','offices','warehouses','reporting-timings','holidays','notification-templates','document-templates'];
export const isAdminRole=(roleCode?:string|null)=>['admin','super admin','superadmin','super_admin'].includes(String(roleCode||'').trim().toLowerCase());
export const isManagerOrAdmin=(roleCode?:string|null)=>isAdminRole(roleCode)||String(roleCode||'').trim().toLowerCase()==='manager';
const moduleForKind=(kind:string)=>kind.startsWith('master:')?'masters':kind.startsWith('whatsapp-')?'whatsapp':['visits','locations'].includes(kind)?'field':kind==='leave-requests'?'leave':kind==='inventory-movements'?'inventory':kind==='comp-off-claims'?'comp-off':kind;
export function checkOperation(g:Graph,op:Operation){
 const path=op.path.toLowerCase();
 const routeRoot=op.path.split('/')[3];
 const root=routeRoot==='visits'?'field':routeRoot==='leave-requests'?'leave':routeRoot==='inventory-movements'?'inventory':routeRoot==='comp-off-claims'?'comp-off':routeRoot==='organisation'?'employees':routeRoot;
 const action=path.endsWith('/export')?'export':/\/(approve|reject|reapprove|keep-rejection)(\/|$)/.test(path)?'approve':path.endsWith('/purge')?'purge':path.endsWith('/restore')?'restore':op.method==='DELETE'?'delete':op.method==='GET'||op.method==='HEAD'||op.path==='/api/v1/tasks/{id}/read'||op.path==='/api/v1/announcements/{id}/read'||['/leads/estimate-preview','/proposals/calculation-preview','/proposals/sizing-preview'].includes(path.slice(7))?'read':'write';
 const write=action!=='read';
 if(isAdminRole(g.actor.roleCode))return;
 if(root==='whatsapp'&&(path.includes('/whatsapp/settings')||path.includes('/whatsapp/webhook-logs')))throw new ForbiddenException('Admin access required');
 if(root==='whatsapp'&&write&&path.includes('/whatsapp/automations')&&!isManagerOrAdmin(g.actor.roleCode))throw new ForbiddenException('Automation management requires Manager or Admin');
 if(root==='roles'||root==='permissions')throw new ForbiddenException('Admin access required');
 if(write&&settingsRoots.includes(root))throw new ForbiddenException('Configuration write requires Admin');
 if(root==='employees'&&write&&g.actor.roleCode==='Member')throw new ForbiddenException('People writes require Manager or Admin');
 if(root==='trash'&&write)throw new ForbiddenException('Trash operations require Admin');
 if(op.path.includes('bank-details'))throw new ForbiddenException('Bank-data permission required');
 const role=g.list('roles').find(r=>r.code===g.actor.roleCode||r.name===g.actor.roleCode);
 if(root==='search'){
  if(!role?.permissions?.some((p:any)=>p.actions?.includes('read')&&p.scope!=='none'))throw new ForbiddenException('No module permission assigned');
  return;
 }
 const permission=role?.permissions?.find((p:any)=>p.moduleCode===root)
  ||role?.permissions?.find((p:any)=>p.moduleCode===routeRoot)
  ||(root==='field'?role?.permissions?.find((p:any)=>p.moduleCode==='visits'):undefined)
  ||(routeRoot==='follow-ups'?role?.permissions?.find((p:any)=>p.moduleCode==='tasks'||p.moduleCode==='leads'):undefined);
 if(!permission){
  if(root==='whatsapp'&&isManagerOrAdmin(g.actor.roleCode))return;
  throw new ForbiddenException('No module permission assigned');
 }
 if(!permission.actions?.includes(action)||permission.scope==='none')throw new ForbiddenException();
}
type AccessCache={version:string;permsRef:any;role:RecordRow|undefined;permByModule:Map<string,any>;teamIds:Set<string>|null;officeId:string|undefined};
const accessCache=new WeakMap<Graph,AccessCache>();
function getAccessCache(g:Graph):AccessCache{
 const role=g.list('roles').find(x=>x.code===g.actor.roleCode||x.name===g.actor.roleCode);
 const version=`${g.actor.id}:${g.actor.employeeId||''}:${g.actor.roleCode}:${g.dirty.size}:${g.removed.size}:${g.rows.length}`;
 let cached=accessCache.get(g);
 if(cached&&cached.version===version&&cached.permsRef===role?.permissions)return cached;
 const permByModule=new Map<string,any>();
 if(Array.isArray(role?.permissions))for(const p of role.permissions)if(p?.moduleCode)permByModule.set(p.moduleCode,p);
 const emp=g.actor.employeeId?g.list('employees').find(e=>e.id===g.actor.employeeId):undefined;
 cached={version,permsRef:role?.permissions,role,permByModule,teamIds:null,officeId:emp?.officeId};
 accessCache.set(g,cached);
 return cached;
}
function getTeamIds(g:Graph,cache:AccessCache):Set<string>{
 if(cache.teamIds)return cache.teamIds;
 const mine=new Set([g.actor.id,g.actor.employeeId].filter(Boolean) as string[]);
 let changed=true;
 const employees=g.list('employees');
 while(changed){changed=false;for(const e of employees)if(mine.has(e.reportingManagerId)&&!mine.has(e.id)){mine.add(e.id);changed=true;}}
 cache.teamIds=mine;
 return mine;
}
export function canSee(g:Graph,r:RecordRow,seen=new Set<string>()):boolean{
 if(g.actor.roleCode==='Admin')return true;
 const cache=getAccessCache(g);
 const mod=moduleForKind(r.kind);
 const permission=cache.permByModule.get(mod)
  ||cache.permByModule.get(r.kind)
  ||(mod==='field'?cache.permByModule.get('visits'):undefined)
  ||(mod==='follow-ups'?(cache.permByModule.get('tasks')||cache.permByModule.get('leads')):undefined);
 if(seen.has(r.id))return false;seen.add(r.id);
 if(r.kind==='files'){
  const parentId=r.leadId||r.entityId||r.parentId;
  const parent=parentId?g.rows.find(x=>x.id===parentId):undefined;
  if(parent&&canSee(g,parent,seen))return true;
  if(!parentId){
   const referencing=g.rows.find(x=>!x.deletedAt&&(x.logoFileId===r.id||x.fileId===r.id||x.voiceFileId===r.id||(Array.isArray(x.attachmentIds)&&x.attachmentIds.includes(r.id))));
   if(referencing&&canSee(g,referencing,seen))return true;
  }
  if(r.purpose==='proposal_logo'&&cache.permByModule.get('proposals')?.actions?.includes('read'))return true;
 }
 if(!permission||!permission.actions?.includes('read')||!['own','team','all'].includes(permission.scope))return false;
 if(r.kind==='announcements')return r.status==='published'&&(r.audienceType==='all'||r.audienceUserIds?.includes(g.actor.id)||r.audienceUserIds?.includes(g.actor.employeeId)||r.audienceRoleIds?.includes(cache.role?.id)||r.audienceOfficeIds?.includes(cache.officeId));
 if((r.kind==='comments'||r.kind==='notes')&&r.internal===true&&!isManagerOrAdmin(g.actor.roleCode))return false;
 if(['settings','roles'].includes(r.kind))return false;
 if(permission.scope==='all')return true;
 const mine=permission.scope==='team'?getTeamIds(g,cache):new Set([g.actor.id,g.actor.employeeId].filter(Boolean));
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
  if(['password','passwordHash','token','tokenHash','csrfHash','secret','apiKey','credentialValues','encryptedCredentials','ciphertext','storageName'].includes(key)||/password|tokenHash|csrfHash|credential|ciphertext|secret/i.test(key))continue;
  if(g.actor.roleCode!=='Admin'&&['bankDetails','internalNetOffPerKg','marginPerCylinder','monthlyMargin','annualMargin','lpgNet','privateSettings'].includes(key))continue;
  if(!isManagerOrAdmin(g.actor.roleCode)&&['discount','averageCost','unitCost'].includes(key))continue;
  result[key]=redact(g,val);
 }
 return result;
}
