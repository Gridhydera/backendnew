import {BadRequestException,ConflictException} from '@nestjs/common';
import catalogue from '../../../docs/Grid-Backend-API-Catalog.json';
import {Graph,required,changedVersion} from '../../common/graph';
import {Data} from '../../common/types';
import {listResult} from '../../common/input';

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

export function masterRequest(g:Graph,method:string,p:Data,b:Data,q:Data,path:string){
 if(path==='/masters/types')return catalogue.masterTypes;
 if(!(p.masterType in catalogue.masterTypes))throw new BadRequestException('Unknown master type');
 const kind='master:'+p.masterType;
 if(method==='GET'){
  if(!p.id)return listResult(g.list(kind),q);
  const row=g.get(kind,p.id);
  if(path.endsWith('/usage'))return {id:row.id,references:g.rows.filter(x=>x.id!==row.id&&JSON.stringify(x).includes(row.id)).map(x=>({id:x.id,kind:x.kind}))};
  if(path.endsWith('/history'))return {auditEntityId:row.id};
  return row;
 }
 g.admin();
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
 if(p.masterType==='tax-rates'&&(Number(b.percent)<0||Number(b.percent)>100))throw new BadRequestException('Tax rate must be 0–100');
 return g.create(kind,b);
}
