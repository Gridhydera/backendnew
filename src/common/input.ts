import {BadRequestException} from '@nestjs/common';
import {z} from 'zod';
import catalogue from '../../docs/Grid-Backend-API-Catalog.json';
import {Operation,Data} from './types';
const groups=catalogue.fieldGroups as Record<string,string>;
function fields(text:string):{name:string;required:boolean;array:boolean}[]{
 text=text.replace(/Path:[^;]+;?/g,'').replace(/Query:[^;]+;?/g,'').replace(/\([A-Z][A-Za-z0-9]+\)/g,'');
 text=text.replace(/\b(?:Body:|Multipart:)\s*/g,'').replace(/\b(?:editable|changed)\s+/gi,'').replace(/\s+fields\b/gi,'').replace(/\s*\+\s*/g,',');
 for(const [name,definition] of Object.entries(groups))text=text.replace(new RegExp('\\b'+name+'\\b','g'),definition);
 return text.split(',').flatMap(part=>{
  const match=part.replace(/^\s*(Body|Multipart):\s*/,'').trim().match(/^([a-z][A-Za-z0-9]*)(\[\])?(\*)?(?:\s|$)/);
  return match?[{name:match[1],array:!!match[2],required:!!match[3]}]:[];
 });
}
export function bodyDefinition(op:Operation,masterType?:string){
 if(op.path.includes('/masters/')&&['POST','PATCH'].includes(op.method)&&masterType){
  const definition=(catalogue.masterTypes as Record<string,string>)[masterType];
  if(!definition)throw new BadRequestException('Unknown master type');
  if(op.path.endsWith('/status'))return [{name:'active',required:true,array:false},{name:'version',required:true,array:false}];
  return [...fields(definition).map(f=>({...f,required:op.method==='POST'&&f.required})),...(op.method==='PATCH'?[{name:'version',required:true,array:false}]:[])];
 }
 let text=op.fields;
 if(op.path==='/api/v1/employees'&&op.method==='POST'&&!/\bemployeeCode\b/.test(text))text+=', employeeCode, canSignIn, password';
 if(op.path==='/api/v1/leave/requests'&&op.method==='POST')text+=', employeeId';
 if(op.path==='/api/v1/comp-off/claims'&&op.method==='POST')text+=', hoursWorked';
 if(op.path==='/api/v1/leads/{id}/contact-logs'&&op.method==='POST')text+=', direction, attachmentIds[]';
 if((op.path==='/api/v1/proposals/calculation-preview'||op.path==='/api/v1/proposals'||op.path==='/api/v1/proposals/{id}')&&['POST','PATCH'].includes(op.method)&&!/\bboq\b/.test(text))text+=', boq[], equipment[], discount, installDays, referenceNumber, proposalDate, siteNote, paymentTerms, warranty, validity, industry';
 if(op.path==='/api/v1/proposals/sizing-preview'&&op.method==='POST'){text=text.replace('plantTypeId*','plantTypeId');if(!/\bfuelCode\b/.test(text))text+=', fuelCode, dailyConsumption, operatingHoursPerDay, industry';}
 if(op.path.endsWith('/contacts/{contactId}')&&op.method==='PATCH')text='name, designation, phone, email, primary, version*';
 if(op.path==='/api/v1/proposal-templates/{id}'&&op.method==='PATCH')text='name, leadTypeId, sections[], terms, branding, version*';
 if(op.path==='/api/v1/reporting-timings/{employeeId}')text=groups.Timing.replace('employeeId*,','')+', version';
 if((op.path==='/api/v1/reports/{reportId}/run'||op.path==='/api/v1/reports/{reportId}/export')&&!/\bcriterion\b/.test(text))text+=', criterion';
 if((op.path==='/api/v1/vendors'||op.path==='/api/v1/vendors/{id}')&&['POST','PATCH'].includes(op.method)&&!/\bworksAddress\b/.test(text))text+=', cin, worksAddress, natureOfSupply, paymentTerms, priceValidity, freightTerms, rateContract, agreementNda, insuranceDetails, notes, status, reason, selectedItemIds[], selectedSubcategoryIds[]';
 if(op.path==='/api/v1/vendors/{id}/quotes'&&op.method==='POST'&&!/\bproductNote\b/.test(text)){text=text.replace(/\bitemId\*/,'itemId');text+=', itemName, leadTime, leadTimeText, fileId, quotationFile, productNote, paymentTerms, gstPercent';}
 if(op.path==='/api/v1/vendors/{id}/status'&&op.method==='PATCH'&&!/\bnote\b/.test(text))text+=', note';
 if(op.path==='/api/v1/purchase-orders/{id}/ratings'&&op.method==='POST'&&!/\bonTime\b/.test(text))text+=', onTime, qualityRejected, responseDays, dispute, notes';
 if(op.path==='/api/v1/items/{id}/merge'&&op.method==='POST')text='duplicateItemId*';
 if(op.path==='/api/v1/leave/requests/{id}'&&op.method==='PATCH')text+=', version*';
 if(op.path==='/api/v1/visits/check-in'&&op.method==='POST'&&!/\baddress\b/.test(text))text+=', address, checkInAddress, manualPin, locationSource';
 if(op.path==='/api/v1/visits/{id}/check-out'&&op.method==='POST'&&!/\baddress\b/.test(text))text+=', address, checkOutAddress';
 if((op.path==='/api/v1/announcements'||op.path==='/api/v1/announcements/{id}')&&['POST','PATCH'].includes(op.method)&&!/\bpinned\b/.test(text))text+=', pinned';
 if((op.path==='/api/v1/notes'||op.path==='/api/v1/notes/{id}')&&['POST','PATCH'].includes(op.method)&&!/\btitle\b/.test(text))text+=', title';
 if(op.path==='/api/v1/notes/{id}'&&op.method==='PATCH'&&!/\binternal\b/.test(text))text+=', internal';
 const result=fields(text);
 if(/\bversion\*/.test(op.fields)&&!result.some(x=>x.name==='version'))result.push({name:'version',required:true,array:false});
 return op.method==='PATCH'&&op.path.endsWith('/{id}')?result.map(f=>({...f,required:f.name==='version'})):result;
}
export function validateBody(op:Operation,body:Data,masterType?:string):Data{
 if(['GET','DELETE'].includes(op.method)||op.path.startsWith('/api/v1/auth/')||op.path.includes('/webhooks/')||op.path==='/api/v1/files')return body;
 if(op.path.startsWith('/api/v1/reports/')&&op.method==='POST'&&(!body||body.period===undefined||body.period===''))body={...(body||{}),period:'all'};
 if(op.path==='/api/v1/roles/{id}/permissions'&&op.method==='PUT'){
  const result=z.object({permissions:z.array(z.object({moduleCode:z.string().min(1).max(191),actions:z.array(z.enum(['read','write','approve','export','delete','restore','purge'])),scope:z.enum(['own','team','all']),fieldPermissions:z.record(z.string(),z.unknown()).optional()}).strict()),version:z.number().int().positive()}).strict().safeParse(body);
  if(!result.success)throw new BadRequestException({code:'VALIDATION_ERROR',message:'Invalid request fields',fields:result.error.flatten()});
  return result.data;
 }
 if(op.path==='/api/v1/reporting-timings'&&op.method==='PUT'){
  const changes=z.object({startTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),endTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),graceMinutes:z.number().int().min(0).max(180).optional(),workingDays:z.array(z.number().int().min(0).max(6)).min(1).max(7).optional()}).strict().refine(x=>Object.keys(x).length>0,'Select at least one field');
  const update=z.object({employeeId:z.string().min(1).max(191),version:z.number().int().min(0),changes}).strict();
  const result=z.object({effectiveFrom:z.iso.date(),updates:z.array(update).min(1).max(200)}).strict().refine(x=>new Set(x.updates.map(u=>u.employeeId)).size===x.updates.length,'Each employee may appear only once').safeParse(body);
  if(!result.success)throw new BadRequestException({code:'VALIDATION_ERROR',message:'Invalid reporting timing update',fields:result.error.flatten()});
  return result.data;
 }
 if(op.path==='/api/v1/field/location-batches'){
  const point=z.object({timestamp:z.iso.datetime(),latitude:z.coerce.number().min(-90).max(90),longitude:z.coerce.number().min(-180).max(180),accuracyMetres:z.coerce.number().nonnegative().optional(),speedMetresPerSecond:z.coerce.number().nonnegative().optional(),visitId:z.string().optional()}).strict();
  const result=z.object({points:z.array(point).min(1).max(1000),deviceId:z.string().max(191).optional()}).strict().safeParse(body);
  if(!result.success)throw new BadRequestException({message:'Invalid location batch',fields:result.error.flatten()});
  return result.data;
 }
 if(op.path==='/api/v1/field/export'&&op.method==='POST'){
  const result=z.object({
   format:z.enum(['csv','xlsx','pdf','docx','zip']),
   reportType:z.enum(['day-report','performance','check-ins']).optional(),
   date:z.iso.date().optional(),
   fromDate:z.iso.date().optional(),
   toDate:z.iso.date().optional(),
   employeeId:z.string().min(1).max(191).optional(),
   officeId:z.string().min(1).max(191).optional(),
   managerId:z.string().min(1).max(191).optional(),
   filters:z.record(z.string(),z.unknown()).optional(),
   sortBy:z.string().max(191).optional(),
   sortOrder:z.enum(['asc','desc']).optional(),
  }).strict().safeParse(body);
  if(!result.success)throw new BadRequestException({code:'VALIDATION_ERROR',message:'Invalid field export filters',fields:result.error.flatten()});
  const data=result.data;
  if(data.fromDate&&data.toDate&&data.fromDate>data.toDate)throw new BadRequestException({code:'VALIDATION_ERROR',message:'fromDate must be on or before toDate'});
  return data;
 }
 const definitions=bodyDefinition(op,masterType);
 const shape:Record<string,z.ZodType>={};
 for(const f of definitions){
  let v:z.ZodType;
  const name=f.name;
  if(f.array) v=z.array(/Ids$/.test(name)||['channels','serialNumbers','actions','orderedIds','brands','deliveryAreas','allowedNextStageCodes','allowedMovementTypes'].includes(name)?z.string().min(1).max(191):z.unknown());
  else if(['email','workEmail','fromEmail','replyToEmail'].includes(name)) v=z.preprocess(val=>typeof val==='string'?val.trim():val,z.email());
  else if(['fromDate','toDate','asOfDate'].includes(name)) v=z.string().regex(/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/,'Invalid date or date-time');
  else if(/Date$/.test(name)||['date','effectiveFrom','effectiveUntil','workedDate','issuedOn','expiresOn','validFrom','validUntil','repeatUntil'].includes(name)) v=z.iso.date();
  else if(['scheduledAt','checkInAt','checkOutAt','contactedAt'].includes(name)) v=z.iso.datetime({offset:true});
  else if(name==='rating') v=z.coerce.number().min(1).max(5);
  else if(name==='version') v=op.path==='/api/v1/reporting-timings/{employeeId}'?z.number().int().min(0):z.number().int().positive();
  else if(['active','canSignIn','serialTracked','freightIncluded','pinned','manualPin','halfDay','allowOutsideCheckIn','requiresExpiry','mandatory','closesLead','completesTask','paid','balanceTracked','quietHoursEnabled','urgentBypass','digestEnabled','whatsappEnabled','primary','internal','optional','otherAllowed','objectiveResultRequired','allowHalfDay','appealEnabled','onTime','qualityRejected','dispute'].includes(name)) v=z.boolean();
  else if(name==='footer'&&op.path==='/api/v1/settings/channels') v=z.string().max(64000);
  else if(name==='consumptionNotes'||name==='outsideRadiusReason') v=z.string().max(64000);
  else if(name==='criterion') v=z.union([z.array(z.unknown()),z.record(z.string(),z.unknown())]);
 else if(['filters','columnMappings','bankDetails','credentialValues','serialSelections','edits','fieldPermissions','branding','header','footer','criteria','quantities','parameters','specifications','testVariables','templateMappings','specificationFields','variableDefinitions','proposedQuote'].includes(name)) v=z.record(z.string(),z.unknown());
  else if(name==='locationIntervalMinutes') v=z.number().int().refine(x=>[1,2,5].includes(x),'Choose a supported location interval');
  else if(name==='priceMonth') v=z.string().max(2000);
  else if(/Id$/.test(name)) v=z.string().min(1).max(191);
  else if(/consumption|quantity|price|cost|tariff|margin|percent|latitude|longitude|radius|graceMinutes|intervalDays|creditDays|padding|nextSequence|annualEntitlement|carryForwardLimit|noticeDays|maxConsecutiveDays|appealDays|maxAppeals|durationSeconds|accuracyMetres|Hours|DaysPerMonth|tenureYears|capacityKg|density|efficiency|Calorific|Conversion|co2Factor|minimumQuantity|factor|rank|sortOrder|netOff|transportPerUnit|standardBoqFunded|adderPerUnit|sellingPrice|marginPerCylinder|steamKgPerHour|heatKcalPerHour|leadTimeDays|creditLimit|responseDays/i.test(name)) v=z.union([z.number(),z.string().min(1)]).refine(x=>Number.isFinite(Number(x)),'Finite number required');
  else if(name==='password') v=z.string().min(8,'Password needs at least 8 characters').max(2000);
  else v=z.string().max(['text','content','notes','description','message','reason'].includes(name)?64000:2000);
  if(!f.required)v=v.nullable();
  if(f.required)v=v.refine(x=>x!==null&&x!==''&&(typeof x!=='string'||x.trim().length>0)&&(!Array.isArray(x)||x.length>0),'Required');
  shape[f.name]=f.required?v:v.optional();
 }
 if(!definitions.length&&Object.keys(body).length)throw new BadRequestException('This action does not accept body fields');
 const result=z.object(shape).strict().safeParse(body);
 if(!result.success)throw new BadRequestException({code:'VALIDATION_ERROR',message:'Invalid request fields',fields:result.error.flatten()});
 const parsed=result.data;
 const nested:Record<string,string>={equipment:'EquipmentLine',cylinderLines:'CylinderLine',thermalEquipment:'ThermalEquipmentLine',fuelPrices:'FuelPrice',cylinderPrices:'CylinderPrice',boqLines:'BoqLine',permissions:'Permission'};
 if(op.path.includes('/inventory/'))nested.lines='InventoryLine';
 for(const [key,group] of Object.entries(nested))if(Array.isArray(parsed[key]))parsed[key]=parsed[key].map((entry:Data)=>{
  const nestedRow=validateBody({...op,path:'/nested/'+key,method:'POST',fields:groups[group]},entry);
  if(key==='equipment'&&!nestedRow.equipmentTypeId&&!String(nestedRow.otherName||'').trim())throw new BadRequestException('Equipment needs a mapped equipment type or an Other name');
  return nestedRow;
 });
 return parsed;
}
export function filterRows(rows:Data[],q:Data){
 const filtered=rows.filter(r=>{
  if(q.search&&!JSON.stringify(r).toLowerCase().includes(String(q.search).toLowerCase()))return false;
  for(const key of ['ownerId','stateId','officeId','stageId','leadTypeId','sourceId','status','priorityId','assigneeId','employeeId','itemId','warehouseId','vendorId','channel','entityType','entityId','date','kind','priorityBand','leadId','categoryId']){
   if(q[key]==null||q[key]==='')continue;
   if(key==='assigneeId'){if(!r.assigneeIds?.includes(q[key]))return false;}
   else if(key==='ownerId'&&String(q[key]).toLowerCase()==='unassigned'){if(r.ownerId)return false;}
   else if(String(r[key]??'')!==String(q[key]))return false;
  }
  if(q.active!=null&&r.active!==(['true',true].includes(q.active)))return false;
  if(q.statusId!=null&&q.statusId!==''&&String(r.statusId??r.status??'')!==String(q.statusId))return false;
  const date=r.kind==='visits'&&r.checkInAt?new Intl.DateTimeFormat('en-CA',{timeZone:q.timezone||'UTC'}).format(new Date(r.checkInAt)):r.dueDate||r.date||(r.createdAt instanceof Date?r.createdAt.toISOString().slice(0,10):r.createdAt?.slice(0,10));
  if((q.fromDate||q.toDate)&&!date)return false;
  if(q.fromDate&&date<q.fromDate||q.toDate&&date>q.toDate)return false;
  const due=r.dueDate||r.followUpDate;
  if((q.dueFrom||q.dueTo)&&!due)return false;
  if(q.dueFrom&&due<q.dueFrom||q.dueTo&&due>q.dueTo)return false;
  return true;
 });
 return filtered;
}
export function listResult(rows:Data[],q:Data){
 const filtered=filterRows(rows,q);
 const sortBy=String(q.sortBy||'createdAt');if(['__proto__','constructor','prototype'].includes(sortBy))throw new BadRequestException('Invalid sort field');
 filtered.sort((a,b)=>{const x=a[sortBy] instanceof Date?a[sortBy].getTime():a[sortBy],y=b[sortBy] instanceof Date?b[sortBy].getTime():b[sortBy];return (typeof x==='number'&&typeof y==='number'?x-y:String(x??'').localeCompare(String(y??'')))*(q.sortOrder==='asc'?1:-1);});
 const page=Number(q.page||1),pageSize=Number(q.pageSize||25);
 if(!Number.isInteger(page)||page<1||!Number.isInteger(pageSize)||pageSize<1||pageSize>200)throw new BadRequestException('page >=1 and pageSize 1–200 required');
 return {data:filtered.slice((page-1)*pageSize,page*pageSize),meta:{page,pageSize,total:filtered.length}};
}
