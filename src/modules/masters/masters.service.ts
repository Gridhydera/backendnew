import {BadRequestException,ConflictException} from '@nestjs/common';
import catalogue from '../../../docs/Grid-Backend-API-Catalog.json';
import {Graph,required,changedVersion} from '../../common/graph';
import {Data} from '../../common/types';
import {listResult} from '../../common/input';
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
  return g.update(row,b);
 }
 if(g.list(kind).some(x=>x.code===b.code))throw new ConflictException('Master code already exists');
 if(p.masterType==='plant-equipment-mappings'){g.get('master:plant-types',b.plantTypeId);g.get('master:equipment-types',b.equipmentTypeId);}
 if(p.masterType==='item-subcategories')g.get('master:item-categories',b.categoryId);
 if(p.masterType==='tax-rates'&&(Number(b.percent)<0||Number(b.percent)>100))throw new BadRequestException('Tax rate must be 0–100');
 return g.create(kind,b);
}
