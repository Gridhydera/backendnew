import {BadRequestException,ConflictException} from '@nestjs/common';
import catalogue from '../../../docs/Grid-Backend-API-Catalog.json';
import {Graph,required,changedVersion} from '../../common/graph';
import {Data} from '../../common/types';
import {listResult} from '../../common/input';
import {canSee} from '../workflows/access';

function masterRef(g:Graph,kind:string,id:unknown,label:string){
 if(typeof id!=='string'||!id)throw new BadRequestException(`${label} is required`);
 const row=g.list(kind).find(item=>item.id===id);
 if(!row)throw new BadRequestException(`${label} must reference an existing record ID`);
 return row;
}
function positiveMasterValue(value:unknown,label:string){
 if(value===null||value===undefined||value==='')return;
 const number=Number(value);
 if(!Number.isFinite(number)||number<=0)throw new BadRequestException(`${label} must be greater than zero`);
}
function validateFuel(g:Graph,values:Data){
 masterRef(g,'master:fuel-groups',values.fuelGroupId,'Fuel group');
 masterRef(g,'master:units',values.unitId,'Fuel unit');
 positiveMasterValue(values.density,'Fuel density');
 positiveMasterValue(values.lpgConversionFactor,'Fuel LPG conversion factor');
}
function validateMapping(g:Graph,values:Data,excludeId?:string){
 masterRef(g,'master:plant-types',values.plantTypeId,'Plant type');
 masterRef(g,'master:equipment-types',values.equipmentTypeId,'Equipment type');
 const duplicate=g.list('master:plant-equipment-mappings').some(row=>row.id!==excludeId&&row.plantTypeId===values.plantTypeId&&row.equipmentTypeId===values.equipmentTypeId);
 if(duplicate)throw new ConflictException('This plant and equipment mapping already exists');
}
function validateUnit(values:Data){positiveMasterValue(values.conversionMultiplier,'Unit conversion multiplier');}
function nonNegativeInt(value:unknown,label:string){
 if(value===null||value===undefined||value==='')return;
 const n=Number(value);
 if(!Number.isInteger(n)||n<0)throw new BadRequestException(`${label} must be a non-negative whole number`);
}
function findReferences(g:Graph,id:string,enforceVisibility=true){
 return g.rows
  .filter(x=>!x.deletedAt&&x.id!==id&&(!enforceVisibility||canSee(g,x))&&JSON.stringify(x).includes(id))
  .map(x=>({id:x.id,kind:x.kind,label:String(x.companyName||x.fullName||x.name||x.title||x.code||x.id)}));
}
function sanitizeHistoryChanges(changes:any):any{
 if(!changes||typeof changes!=='object')return changes;
 const out:Data={};
 for(const [k,v] of Object.entries(changes)){
  if(/password|secret|token|credential|hash|key|bank|netoff|margin/i.test(k))continue;
  out[k]=v&&typeof v==='object'&&!Array.isArray(v)?sanitizeHistoryChanges(v):v;
 }
 return out;
}

export function masterRequest(g:Graph,method:string,p:Data,b:Data,q:Data,path:string){
 if(path==='/masters/types')return catalogue.masterTypes;
 if(!(p.masterType in catalogue.masterTypes))throw new BadRequestException('Unknown master type');
 const kind='master:'+p.masterType;
 if(method==='GET'){
  if(!p.id)return listResult(g.list(kind),q);
  const row=g.get(kind,p.id);
  if(path.endsWith('/usage')){
   const references=findReferences(g,row.id);
   return {id:row.id,count:references.length,references};
  }
  if(path.endsWith('/history')){
   const events=g.events.filter(e=>e.entityId===row.id).map((e,idx)=>({id:`evt-${idx}`,actionCode:e.actionCode,moduleCode:e.moduleCode,changes:sanitizeHistoryChanges(e.changes)})).reverse();
   const auditRows=g.rows.filter(r=>r.kind==='audit-logs'&&r.entityId===row.id).map(r=>({id:r.id,actionCode:r.actionCode,moduleCode:r.moduleCode,actorName:r.actorName||r.actorId||'',createdAt:r.createdAt,changes:sanitizeHistoryChanges(r.changes)}));
   return {auditEntityId:row.id,history:[...auditRows,...events]};
  }
  return row;
 }
 g.admin();
 if(method==='DELETE'&&p.id){
  const row=g.get(kind,p.id);
  changedVersion(row,{version:q.version});
  if(findReferences(g,row.id,false).length)throw new ConflictException('Referenced master record cannot be deleted');
  return g.remove(row);
 }
 if(path.endsWith('/order')){
  required(b,'orderedIds');if(new Set(b.orderedIds).size!==b.orderedIds.length)throw new BadRequestException('Duplicate IDs');
  return b.orderedIds.map((id:string,i:number)=>g.update(g.get(kind,id),{sortOrder:i},false));
 }
 if(p.id){
  const row=g.get(kind,p.id);changedVersion(row,b);
  if(b.code&&b.code!==row.code&&g.rows.some(x=>x.id!==row.id&&JSON.stringify(x).includes(row.id)))throw new ConflictException('Referenced master code cannot change');
  const values={...row,...b};
  if(p.masterType==='plant-equipment-mappings')validateMapping(g,values,row.id);
  if(p.masterType==='designations'&&values.departmentId)masterRef(g,'master:departments',values.departmentId,'Department');
  if(p.masterType==='fuels')validateFuel(g,values);
  if(p.masterType==='units')validateUnit(values);
  if(p.masterType==='cylinder-types')positiveMasterValue(values.capacityKg,'Cylinder capacity kg');
  if(p.masterType==='currencies')nonNegativeInt(values.decimalPlaces,'Decimal places');
  if(p.masterType==='payment-terms')nonNegativeInt(values.days,'Payment term days');
  if(p.masterType==='contract-terms')nonNegativeInt(values.tenureYears,'Contract tenure years');
  if(p.masterType==='tax-rates'&&(Number(values.percent)<0||Number(values.percent)>100))throw new BadRequestException('Tax rate must be 0–100');
  return g.update(row,b);
 }
 if(g.list(kind).some(x=>x.code===b.code))throw new ConflictException('Master code already exists');
 if(p.masterType==='plant-equipment-mappings'){
  masterRef(g,'master:plant-types',b.plantTypeId,'Plant type');
  masterRef(g,'master:equipment-types',b.equipmentTypeId,'Equipment type');
  const existing=g.list(kind).find(row=>row.plantTypeId===b.plantTypeId&&row.equipmentTypeId===b.equipmentTypeId);
  if(existing){
   if(existing.active!==false)throw new ConflictException('This plant and equipment mapping already exists');
   return g.update(existing,{active:true,...(b.sortOrder===undefined?{}:{sortOrder:b.sortOrder})},false);
  }
 }
 if(p.masterType==='fuels')validateFuel(g,b);
 if(p.masterType==='designations'&&b.departmentId)masterRef(g,'master:departments',b.departmentId,'Department');
 if(p.masterType==='units')validateUnit(b);
 if(p.masterType==='item-subcategories')g.get('master:item-categories',b.categoryId);
 if(p.masterType==='cylinder-types')positiveMasterValue(b.capacityKg,'Cylinder capacity kg');
 if(p.masterType==='currencies')nonNegativeInt(b.decimalPlaces,'Decimal places');
 if(p.masterType==='payment-terms')nonNegativeInt(b.days,'Payment term days');
 if(p.masterType==='contract-terms')nonNegativeInt(b.tenureYears,'Contract tenure years');
 if(p.masterType==='warehouse-locations')masterRef(g,'warehouses',b.warehouseId,'Warehouse');
 if(p.masterType==='tax-rates'&&(Number(b.percent)<0||Number(b.percent)>100))throw new BadRequestException('Tax rate must be 0–100');
 return g.create(kind,b);
}
