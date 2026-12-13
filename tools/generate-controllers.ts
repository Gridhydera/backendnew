import fs from 'node:fs';
import path from 'node:path';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';
import {bodyDefinition} from '../src/common/input';
const groups=new Map<string,typeof catalogue.endpoints>();
for(const op of catalogue.endpoints){const list=groups.get(op.module)||[];list.push(op);groups.set(op.module,list);}
const imports:string[]=[],modules:string[]=[];
for(const [group,operations] of groups){
 const slug=group.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 const name=slug.split('-').map(x=>x[0].toUpperCase()+x.slice(1)).join('');
 const folder=path.join('src/modules',slug);fs.mkdirSync(folder,{recursive:true});
 let code="import {Controller,Inject,Module,Get,Post,Patch,Put,Delete,Req,Res,UseInterceptors,HttpCode} from '@nestjs/common';\nimport {FileInterceptor} from '@nestjs/platform-express';\nimport {ApiTags,ApiOperation,ApiBody,ApiParam,ApiQuery,ApiResponse,ApiConsumes} from '@nestjs/swagger';\nimport {DispatcherService} from '../../common/dispatcher.service';\n";
 code+='@ApiTags('+JSON.stringify(group)+")\n@Controller('api/v1')\nexport class "+name+"Controller {\n constructor(@Inject(DispatcherService) private dispatcher:DispatcherService){}\n";
 operations.sort((a,b)=>(a.path.match(/{/g)||[]).length-(b.path.match(/{/g)||[]).length||b.path.length-a.path.length);
 operations.forEach((op,index)=>{
  const route=op.path.slice(8),express=route.replace(/{([^}]+)}/g,':$1');
  code+=' @ApiOperation('+JSON.stringify({summary:op.path,description:op.fields+' | '+op.access})+')\n';
  for(const param of [...route.matchAll(/{([^}]+)}/g)].map(m=>m[1]))code+=' @ApiParam('+JSON.stringify({name:param,required:true})+')\n';
  code+=' @ApiResponse('+JSON.stringify({status:200,description:op.response})+')\n';
  if(op.method==='GET'&&!route.startsWith('auth/')&&!route.startsWith('health/')){
   for(const query of ['page','pageSize','search','sortBy','sortOrder'])code+=' @ApiQuery('+JSON.stringify({name:query,required:false,type:query==='page'||query==='pageSize'?'number':'string'})+')\n';
  }
  if(!['GET','DELETE'].includes(op.method)){
   const properties:Record<string,any>={};
   const fields=bodyDefinition(op);
   for(const f of fields){
    const type=f.array?'array':f.name==='version'?'integer':['active','serialTracked','pinned','closesLead','completesTask','paid','balanceTracked','primary','internal','optional','otherAllowed','appealEnabled','allowHalfDay','freightIncluded','halfDay','allowOutsideCheckIn','whatsappEnabled','quietHoursEnabled','urgentBypass','digestEnabled'].includes(f.name)?'boolean':['filters','columnMappings','bankDetails','credentialValues','serialSelections','edits','fieldPermissions','branding','header','footer','criteria','criterion','quantities','parameters','specifications','testVariables','templateMappings','specificationFields','variableDefinitions','proposedQuote'].includes(f.name)?'object':f.name==='rating'?'number':'string';
    properties[f.name]={type,...(f.array?{items:{type:/Ids$/.test(f.name)?'string':'object'}}:{})};
   }
   if(route==='field/location-batches'){
    for(const key of Object.keys(properties))delete properties[key];
    Object.assign(properties,{points:{type:'array',minItems:1,maxItems:1000,items:{type:'object',required:['timestamp','latitude','longitude'],properties:{timestamp:{type:'string',format:'date-time'},latitude:{type:'number',minimum:-90,maximum:90},longitude:{type:'number',minimum:-180,maximum:180},accuracyMetres:{type:'number',minimum:0},speedMetresPerSecond:{type:'number',minimum:0},visitId:{type:'string'}},additionalProperties:false}},deviceId:{type:'string'}});
   }
   if(route==='settings/channels')properties.footer={type:'string'};
   if(route==='files'){
    code+=" @ApiConsumes('multipart/form-data')\n @UseInterceptors(FileInterceptor('file',{limits:{fileSize:10*1024*1024}}))\n";
    Object.assign(properties,{file:{type:'string',format:'binary'},purpose:{type:'string'},entityType:{type:'string'},entityId:{type:'string'}});
   }
   code+=' @ApiBody('+JSON.stringify({schema:{type:'object',description:op.fields,properties,required:route==='field/location-batches'?['points']:fields.filter(f=>f.required).map(f=>f.name),additionalProperties:route.startsWith('masters/')}})+')\n';
  }
  code+=' @'+op.method[0]+op.method.slice(1).toLowerCase()+'('+JSON.stringify(express)+')\n';
  if(op.method==='POST')code+=' @HttpCode(200)\n';
  code+=' async operation'+index+'(@Req() req:any,@Res({passthrough:true}) res:any){return this.dispatcher.handle('+JSON.stringify(op)+',req,res);}\n';
 });
 code+='}\n@Module({controllers:['+name+'Controller]})\nexport class '+name+'Module {}\n';
 fs.writeFileSync(path.join(folder,slug+'.module.ts'),code);
 imports.push("import {"+name+"Module} from './modules/"+slug+'/'+slug+".module';");modules.push(name+'Module');
}
fs.writeFileSync('src/generated-modules.ts',imports.join('\n')+'\nexport const featureModules=['+modules.join(',')+'];\n');
console.log('Generated '+catalogue.endpoints.length+' controllers operations with field documentation');
