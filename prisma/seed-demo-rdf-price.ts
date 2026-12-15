import {config} from 'dotenv';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PrismaService} from '../src/database/prisma.service';

config({path:resolve(__dirname,'../.env')});
const htmlPriceJson=readFileSync(resolve(__dirname,'demo-fuel-prices.json'),'utf8').replace(/^\uFEFF/,'');
const htmlPrices: Array<{name:string;benchmarkPrice:string;adderPerUnit:string}> = JSON.parse(htmlPriceJson);
const priorityBasis=JSON.parse(readFileSync(resolve(__dirname,'demo-priority-price-basis.json'),'utf8').replace(/^\uFEFF/,'')) as {
 code:string;effectiveFrom:string;priceMonth:string;lpgPricePerKg:string;internalNetOffPerKg:string;liquidTransportPerUnit:string;maintenancePercent:string;standardBoqFunded:string;
 fuelPrices:Array<{fuelName:string;benchmarkPrice:string;adderPerUnit:string}>;cylinderPrices:Array<{cylinderCode:string;sellingPrice:string;marginPerCylinder:string}>;reason:string;
};
const id=(organizationId:string,kind:string,code:string)=>createHash('sha256').update(`grid:${organizationId}:${kind}:${code}`).digest('hex').slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5');
const decimal=(value:unknown)=>Number(value);

export async function seedPriorityPriceBasis(tx:any,organizationId:string,actorId:string,fuelIds:Map<string,string>){
 const existing=await tx.resource.findFirst({where:{organizationId,kind:'price-bases',code:priorityBasis.code}});
 if(existing)return false;
 const fuelPrices=priorityBasis.fuelPrices.map(row=>{
  const fuelId=fuelIds.get(row.fuelName.toLowerCase());
  if(!fuelId)throw new Error(`Cannot seed ${priorityBasis.code}: fuel master "${row.fuelName}" is missing.`);
  return {fuelId,benchmarkPrice:row.benchmarkPrice,adderPerUnit:row.adderPerUnit};
 });
 const cylinders=await tx.resource.findMany({where:{organizationId,kind:'master:cylinder-types'}});
 const cylinderIds=new Map<string,string>(cylinders.map((row:any)=>[String(row.code),row.id]));
 const cylinderPrices=priorityBasis.cylinderPrices.map(row=>{
  const cylinderTypeId=cylinderIds.get(row.cylinderCode);
  if(!cylinderTypeId)throw new Error(`Cannot seed ${priorityBasis.code}: cylinder type ${row.cylinderCode} is missing.`);
  return {cylinderTypeId,sellingPrice:row.sellingPrice,marginPerCylinder:row.marginPerCylinder};
 });
 const data={effectiveFrom:priorityBasis.effectiveFrom,priceMonth:priorityBasis.priceMonth,lpgPricePerKg:priorityBasis.lpgPricePerKg,internalNetOffPerKg:priorityBasis.internalNetOffPerKg,liquidTransportPerUnit:priorityBasis.liquidTransportPerUnit,maintenancePercent:priorityBasis.maintenancePercent,standardBoqFunded:priorityBasis.standardBoqFunded,fuelPrices,cylinderPrices,reason:priorityBasis.reason};
 await tx.resource.create({data:{id:id(organizationId,'price-bases',priorityBasis.code),organizationId,kind:'price-bases',code:priorityBasis.code,active:true,data,createdBy:actorId,updatedBy:actorId}});
 return true;
}

/** Idempotently imports the labelled HTML demo rows. Only the exact legacy seed FO value is upgraded; manual prices are preserved. */
export async function seedDemoFuelPrices(tx:any,organizationId:string,actorId:string){
 let basis=await tx.resource.findFirst({where:{organizationId,kind:'price-bases',code:{in:['DEMO-PRICE','PB-013']},deletedAt:null}});
 if(!basis){
  const basisData={effectiveFrom:'2026-12-01',priceMonth:'Dec-2026 · DEMO-PRICE',lpgPricePerKg:'129.70',internalNetOffPerKg:'12.00',liquidTransportPerUnit:'2.40',maintenancePercent:'1',standardBoqFunded:'8984534.54',fuelPrices:[],cylinderPrices:[],reason:'DEMO-PRICE sample copied from the supplied Priority parameters source. Verify sample prices before customer use.'};
  basis=await tx.resource.create({data:{id:id(organizationId,'price-bases','PB-013'),organizationId,kind:'price-bases',code:'PB-013',active:true,data:basisData,createdBy:actorId,updatedBy:actorId}});
 }
 const basisData=basis.data as Record<string,any>;
 const audits=await tx.auditEvent.findFirst({where:{organizationId,entityId:basis.id}});
 const fo=await tx.resource.findFirst({where:{organizationId,kind:'master:fuels',code:'FO',deletedAt:null}});
 const currentPrices=Array.isArray(basisData.fuelPrices)?[...basisData.fuelPrices]:[];
 const pristineSeed=!audits&&basisData.priceMonth==='Demo defaults'&&decimal(basisData.lpgPricePerKg)===129.70&&decimal(basisData.internalNetOffPerKg)===12&&decimal(basisData.liquidTransportPerUnit)===2.40&&decimal(basisData.maintenancePercent)===1;
 const previousDemo=new Map<string,[number,number]>([['Furnace oil (FO)',[73.30,2]],['LSHS (low-sulphur heavy stock)',[70,2]],['Light diesel oil (LDO)',[107,2]],['HSD / diesel',[95.65,0]],['Tyre pyrolysis oil (sold as LDO)',[58,2]],['Indian coal (G-grade)',[9,1]]]);
 const byName=new Map<string,string>();
 const byIdName=new Map<string,string>();
 for(const row of await tx.resource.findMany({where:{organizationId,kind:'master:fuels',deletedAt:null}})){const name=String((row.data as any)?.name||'').trim();byName.set(name.toLowerCase(),row.id);byIdName.set(row.id,name);}
 const expectedDemo=new Map<string,[number,number]>(htmlPrices.map((row)=>[row.name,[decimal(row.benchmarkPrice),decimal(row.adderPerUnit)]]));
 expectedDemo.set('Furnace oil (FO)',[73.30,2]);expectedDemo.set('Light diesel oil (LDO)',[107,2]);expectedDemo.set('HSD / diesel',[95.65,0]);expectedDemo.set('Tyre pyrolysis oil (sold as LDO)',[58,2]);expectedDemo.set('Indian coal (G-grade)',[9,1]);
 const safeUpgrade=!audits&&basisData.priceMonth==='Sep-2026 · DEMO-PRICE'&&decimal(basisData.lpgPricePerKg)===133.63&&decimal(basisData.internalNetOffPerKg)===12&&decimal(basisData.liquidTransportPerUnit)===2.36&&decimal(basisData.maintenancePercent)===1&&currentPrices.length===htmlPrices.length&&currentPrices.every((row:any)=>{const expected=expectedDemo.get(byIdName.get(row.fuelId)||'');return expected&&decimal(row.benchmarkPrice)===expected[0]&&decimal(row.adderPerUnit)===expected[1]});
 let inserted=0,skipped=0,updatedFuelSeed=false,priorityBasisInserted=false;
 for(const item of htmlPrices){
  const fuelId=byName.get(item.name.toLowerCase());
  if(!fuelId)throw new Error(`Cannot seed the HTML fuel price because master fuel "${item.name}" is missing; run db:seed:masters first.`);
  const existingIndex=currentPrices.findIndex((row:any)=>row.fuelId===fuelId);
   if(existingIndex>=0){
   const existing=currentPrices[existingIndex];
    const previous=previousDemo.get(item.name)||expectedDemo.get(item.name)||(item.name==='Furnace oil (FO)'?[74.8,2] as [number,number]:undefined);
    if((pristineSeed||safeUpgrade)&&previous&&decimal(existing.benchmarkPrice)===previous[0]&&decimal(existing.adderPerUnit)===previous[1]){
    currentPrices[existingIndex]={...existing,benchmarkPrice:item.benchmarkPrice,adderPerUnit:item.adderPerUnit};updatedFuelSeed=true;
   }
   skipped++;continue;
  }
  currentPrices.push({fuelId,benchmarkPrice:item.benchmarkPrice,adderPerUnit:item.adderPerUnit});inserted++;
 }
 const nextData={...basisData,fuelPrices:currentPrices};
 if(pristineSeed||safeUpgrade){
  Object.assign(nextData,{effectiveFrom:'2026-12-01',priceMonth:'Dec-2026 · DEMO-PRICE',lpgPricePerKg:'129.70',internalNetOffPerKg:'12.00',liquidTransportPerUnit:'2.40',maintenancePercent:'1',standardBoqFunded:basisData.standardBoqFunded??'8984534.54',reason:'DEMO-PRICE sample copied from the supplied Priority parameters source. Verify sample prices before customer use.'});
 }
 if(inserted||pristineSeed||safeUpgrade||updatedFuelSeed){
  const result=await tx.resource.updateMany({where:{id:basis.id,version:basis.version},data:{data:JSON.parse(JSON.stringify(nextData)),...((pristineSeed||safeUpgrade)?{code:'PB-013'}:{}),version:{increment:1},updatedBy:actorId}});
  if(result.count!==1)throw new Error('DEMO-PRICE changed during seed; retry after reviewing the latest basis.');
 }
 const savedBasis:Record<string,any>={...basisData,...nextData};
 const history=[
  {code:'PB-012',from:'2026-11-16',until:'2026-11-30',month:'Nov-2026',lpg:'131.85',ldo:'111.50',fo:'74.40',hsd:'96.40',tyre:'59.00',coal:'9.20',transport:'2.40',reason:'DEMO-PRICE sample · changed by admin · LDO up ₹2.50/L after the refinery revision'},
  {code:'PB-011',from:'2026-11-01',until:'2026-11-15',month:'Nov-2026',lpg:'131.85',ldo:'109.00',fo:'74.40',hsd:'96.40',tyre:'59.00',coal:'9.20',transport:'2.40',reason:'DEMO-PRICE sample · monthly HPCL notified price'},
  {code:'PB-010',from:'2026-10-01',until:'2026-10-31',month:'Oct-2026',lpg:'135.10',ldo:'108.20',fo:'73.90',hsd:'96.10',tyre:'58.00',coal:'9.00',transport:'2.36',reason:'DEMO-PRICE sample · monthly HPCL notified price'},
  {code:'PB-009',from:'2026-09-01',until:'2026-09-30',month:'Sep-2026',lpg:'133.63',ldo:'107.00',fo:'73.30',hsd:'95.65',tyre:'58.00',coal:'9.00',transport:'2.36',reason:'DEMO-PRICE sample · monthly HPCL notified price'},
  {code:'PB-008',from:'2026-08-01',until:'2026-08-31',month:'Aug-2026',lpg:'130.15',ldo:'105.80',fo:'72.00',hsd:'94.60',tyre:'57.00',coal:'8.80',transport:'2.30',reason:'DEMO-PRICE sample · monthly HPCL notified price'},
  {code:'PB-007',from:'2026-07-01',until:'2026-07-31',month:'Jul-2026',lpg:'128.40',ldo:'104.50',fo:'71.20',hsd:'94.10',tyre:'56.00',coal:'8.80',transport:'2.30',reason:'DEMO-PRICE sample · monthly HPCL notified price'},
 ];
 const existingHistory=await tx.resource.findMany({where:{organizationId,kind:'price-bases',code:{in:history.map(row=>row.code)},deletedAt:null}});
 if(!audits&&String(savedBasis.reason||'').startsWith('DEMO-PRICE'))for(const entry of history){
  if(existingHistory.some((row:any)=>row.code===entry.code))continue;
  const prices=(savedBasis.fuelPrices||[]).map((price:any)=>{const name=byIdName.get(price.fuelId);const replacement=name==='Furnace oil (FO)'?entry.fo:name==='Light diesel oil (LDO)'?entry.ldo:name==='HSD / diesel'?entry.hsd:name==='Tyre pyrolysis oil (sold as LDO)'?entry.tyre:name==='Indian coal (G-grade)'?entry.coal:null;return replacement===null?price:{...price,benchmarkPrice:replacement};});
  const historical={...savedBasis,effectiveFrom:entry.from,effectiveUntil:entry.until,priceMonth:entry.month+' · DEMO-PRICE',lpgPricePerKg:entry.lpg,liquidTransportPerUnit:entry.transport,fuelPrices:prices,reason:entry.reason};
  await tx.resource.create({data:{id:id(organizationId,'price-bases',entry.code),organizationId,kind:'price-bases',code:entry.code,active:true,data:historical,createdBy:actorId,updatedBy:actorId}});
 }
 priorityBasisInserted=await seedPriorityPriceBasis(tx,organizationId,actorId,byName);
 return {inserted,skipped,updatedBase:pristineSeed||safeUpgrade,priorityBasisInserted};
}

async function main(){
 const email=process.env.ADMIN_EMAIL?.trim().toLowerCase();
 if(!email)throw new Error('ADMIN_EMAIL is required to locate the existing organisation.');
 const prisma=new PrismaService();await prisma.$connect();
 try{
  const admin=await prisma.user.findUnique({where:{email}});
  if(!admin)throw new Error('Configured Admin account was not found. Run db:seed first.');
  await prisma.$transaction(async tx=>{
   const result=await seedDemoFuelPrices(tx,admin.organizationId,admin.id);
   console.log(`Demo fuel price backfill: ${result.inserted} fuel prices added, ${result.skipped} already set; base ${result.updatedBase?'aligned to HTML sample':'preserved'}; Priority sample basis ${result.priorityBasisInserted?'added':'already present'}.`);
  },{timeout:20000});
 }finally{await prisma.$disconnect();}
}
if(process.argv[1]?.endsWith('seed-demo-rdf-price.ts'))main().catch(error=>{console.error(error.message);process.exitCode=1;});
