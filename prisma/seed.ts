import {config} from 'dotenv';
import {resolve} from 'node:path';
import {PrismaService} from '../src/database/prisma.service';
import {passwordHash} from '../src/modules/auth/auth.service';
import {createHash,randomUUID} from 'node:crypto';
config({path:resolve(__dirname,'../.env')});
const id=(kind:string,code:string)=>createHash('sha256').update('grid:'+kind+':'+code).digest('hex').slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5');
async function main(){
 if(!process.env.ADMIN_EMAIL||!process.env.ADMIN_PASSWORD)throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD are required for seeding');
 const adminEmail=process.env.ADMIN_EMAIL,adminPassword=process.env.ADMIN_PASSWORD;
 const client=new PrismaService();await client.$connect();
 try{
  await client.$transaction(async db=>{
  const existing=await db.user.findUnique({where:{email:adminEmail.toLowerCase()}});
  if(existing){
   // Idempotently ensure an active default proposal template exists even on existing deployments
   const existingTpl=await db.resource.findFirst({where:{organizationId:existing.organizationId,kind:'proposal-templates',deletedAt:null}});
   if(!existingTpl){
    const indLt=await db.resource.findFirst({where:{organizationId:existing.organizationId,kind:'master:lead-types',code:'ind',deletedAt:null}});
    const tplId=id(existing.organizationId+':proposal-templates','DEFAULT-IND');
    await db.resource.upsert({
     where:{id:tplId},
     update:{},
     create:{id:tplId,organizationId:existing.organizationId,kind:'proposal-templates',code:'DEFAULT-IND',data:{name:'Standard Industrial LPG Conversion Proposal',leadTypeId:indLt?.id||null,sections:[{key:'cover',title:'Cover & Executive Summary',enabled:true},{key:'fuel_savings',title:'Fuel Cost & Savings Analysis',enabled:true},{key:'sizing',title:'LPG Installation Sizing',enabled:true},{key:'boq',title:'Equipment Scope & Commercials',enabled:true},{key:'terms',title:'Terms & Conditions',enabled:true}],terms:'Standard Clear Energy commercial terms apply.',branding:{company:'Clear Energy',tagline:'Clean industrial heating'},active:true},createdBy:existing.id,updatedBy:existing.id}
    });
    console.log('Ensured default active proposal template for existing organization.');
   }
   console.log('Admin already exists. Seed does not reset credentials.');
   return;
  }
  const org=await db.organization.create({data:{name:'Clear Energy',timezone:'Asia/Kolkata'}});
  const userId=randomUUID(),employeeId=randomUUID();
  await db.user.create({data:{id:userId,organizationId:org.id,email:adminEmail.toLowerCase(),fullName:'Administrator',passwordHash:passwordHash(adminPassword),roleCode:'Admin',employeeId}});
  async function resource(kind:string,code:string,data:Record<string,any>){
   const rid=id(org.id+':'+kind,code);
   await db.resource.create({data:{id:rid,organizationId:org.id,kind,code,data,createdBy:userId,updatedBy:userId}});
   return rid;
  }
  const office=await resource('offices','HEAD',{name:'Head office',address:'Configure the office address',timezone:'Asia/Kolkata',geofenceRadiusMetres:120});
  await db.resource.create({data:{id:employeeId,organizationId:org.id,kind:'employees',code:'ADMIN',ownerId:employeeId,data:{fullName:'Administrator',workEmail:process.env.ADMIN_EMAIL,officeId:office,roleCode:'Admin'},createdBy:userId,updatedBy:userId}});
  for(const code of ['Admin','Manager','Member'])await resource('roles',code,{name:code,permissions:[]});
  const indLeadType=await resource('master:lead-types','ind',{name:'Industrial',active:true});
  await resource('master:lead-types','retail',{name:'Retail Business',active:true});
  await resource('master:lead-types','teaas',{name:'SAAS / TEaaS',active:true});
  await resource('proposal-templates','DEFAULT-IND',{name:'Standard Industrial LPG Conversion Proposal',leadTypeId:indLeadType,sections:[{key:'cover',title:'Cover & Executive Summary',enabled:true},{key:'fuel_savings',title:'Fuel Cost & Savings Analysis',enabled:true},{key:'sizing',title:'LPG Installation Sizing',enabled:true},{key:'boq',title:'Equipment Scope & Commercials',enabled:true},{key:'terms',title:'Terms & Conditions',enabled:true}],terms:'Standard Clear Energy commercial terms apply.',branding:{company:'Clear Energy',tagline:'Clean industrial heating'},active:true});
  for(const name of ['Hotel','Restaurant','Dhaba','Tiffin centre','Bakery','Sweet shop','Hostel','Hospital','Industrial canteen','Caterer','Other','Canteen'])await resource('master:retail-business-types',name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),{name,active:true});
  for(const name of ['Indane','Bharat','Super Gas','Total','Go Gas','Pure','Others'])await resource('master:brands',name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),{name,active:true});
  const source=await resource('master:lead-sources','inbound',{name:'Website / inbound',active:true});
  const cadence:Record<string,number>={New:2,Contacted:3,Qualified:7,'Site Survey':7,'Proposal Sent':3,Negotiation:2,'On Hold':30,Won:0,Lost:0};
  const points:Record<string,number>={New:2,Contacted:5,Qualified:8,'Site Survey':12,'Proposal Sent':15,Negotiation:18,'On Hold':3,Won:20,Lost:0};
  for(const [code,days] of Object.entries(cadence)){
   const stage=await resource('master:lead-stages',code,{name:code,closesLead:['Won','Lost'].includes(code),points:points[code],followUpDays:days,active:true});
   await resource('follow-up-rules',code,{stageId:stage,intervalDays:days,effectiveFrom:'2026-01-01'});
  }
  for(const code of ['todo','week','prog','done'])await resource('master:task-statuses',code,{name:code,systemStateCode:code,completesTask:code==='done',active:true});
  for(const code of ['High','Medium','Low','Urgent'])await resource('master:task-priorities',code,{name:code,active:true});
  const litre=await resource('master:units','L',{name:'Litre',dimension:'volume',conversionMultiplier:1,active:true});
  await resource('master:units','KL',{name:'Kilolitre',dimension:'volume',conversionMultiplier:1000,baseUnitCode:'L',active:true});
  await resource('master:units','kg',{name:'Kilogram',dimension:'mass',conversionMultiplier:1,active:true});
  const fo=await resource('master:fuels','FO',{name:'Furnace oil (FO)',fuelGroupId:'liquid',unitId:litre,lpgConversionFactor:'0.6',co2Factor:'3.1',scorePoints:13,active:true});
  const cylinderPrices=[];
  for(const [capacity,price,margin] of [[17,1480,150],[19,1690,165],[21,1860,180],[33,2920,260],[35,3090,275],[47.5,4190,370]]){
   const c=await resource('master:cylinder-types',String(capacity),{name:capacity+' kg',capacityKg:capacity,active:true});
   cylinderPrices.push({cylinderTypeId:c,sellingPrice:String(price),marginPerCylinder:String(margin)});
  }
  await resource('master:equipment-types','boiler',{name:'Boiler',active:true});
  await resource('master:equipment-types','tfh',{name:'Thermic fluid heater',active:true});
  await resource('master:visit-outcomes','positive',{name:'Positive',active:true});
  await resource('master:next-step-types','follow-up',{name:'Follow up',active:true});
  await resource('master:vendor-types','OEM',{name:'OEM',active:true});
  await resource('master:vendor-categories','general',{name:'General',active:true});
  await resource('master:item-categories','equipment',{name:'Equipment',active:true});
  for(const code of ['Casual','Sick','Earned','WFH','Emergency','CompOff']){
   const lid=await resource('master:leave-types',code,{name:code,balanceTracked:!['WFH','Emergency'].includes(code),active:true});
   await resource('leave-policies',code,{leaveTypeId:lid,annualEntitlement:({Casual:6,Sick:6,Earned:12,WFH:1,Emergency:0,CompOff:0} as Record<string,number>)[code],accrualMethod:code==='Earned'?'monthly':'yearly',effectiveFrom:'2026-01-01',appealDays:7,maxAppeals:1});
  }
  await resource('reporting-timings','ADMIN',{employeeId,startTime:'09:30',endTime:'18:30',graceMinutes:15,workingDays:[1,2,3,4,5,6],effectiveFrom:'2026-01-01'});
  await resource('price-bases','DEMO-PRICE',{effectiveFrom:'2026-09-01',priceMonth:'Sep-2026 · DEMO-PRICE',lpgPricePerKg:'133.63',internalNetOffPerKg:'12.00',liquidTransportPerUnit:'2.36',maintenancePercent:'1',standardBoqFunded:'8984534.54',fuelPrices:[{fuelId:fo,benchmarkPrice:'73.30',adderPerUnit:'2.00'}],cylinderPrices,reason:'DEMO-PRICE sample copied from frontend/src/source/priority.json. Verify all prices before customer use.'});
  await resource('settings','organisation',{name:org.name,timezone:org.timezone,currency:'INR'});
  await resource('settings','field-policy',{siteRadiusMetres:200,unplannedStopMinutes:10,stopNotificationMinutes:20,missingSignalMinutes:30,locationIntervalMinutes:2});
  await resource('warehouses','MAIN',{name:'Main warehouse',officeId:office,active:true});
  console.log('Seeded organisation, Admin and initial configuration. No customer transactions were created.');
},{maxWait:30000,timeout:300000});
 }finally{await client.$disconnect();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
