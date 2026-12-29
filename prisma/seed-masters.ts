import {config} from 'dotenv';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {PrismaService} from '../src/database/prisma.service';
import masterData from './master-seed-data.json';
import {seedDemoFuelPrices} from './seed-demo-rdf-price';

config({path:resolve(__dirname,'../.env')});

type MasterRecord={kind:string;code:string;data:Record<string,unknown>};
const id=(organizationId:string,kind:string,code:string)=>createHash('sha256').update(`grid:${organizationId}:${kind}:${code}`).digest('hex').slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5');
const slug=(value:string)=>value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'other';
const stamp=(value:string)=>value.toUpperCase().replace(/[^A-Z0-9]+/g,'-').replace(/^-|-$/g,'');

async function main(){
 const email=process.env.ADMIN_EMAIL?.trim().toLowerCase();
 if(!email)throw new Error('ADMIN_EMAIL is required to locate the existing organisation.');
 const prisma=new PrismaService();await prisma.$connect();
 try{
  const admin=await prisma.user.findUnique({where:{email}});
  if(!admin)throw new Error('The configured Admin account was not found. Run the initial seed first.');
  const organizationId=admin.organizationId;
  let inserted=0,existing=0;
  await prisma.$transaction(async tx=>{
   const resources=await tx.resource.findMany({where:{organizationId}});
   const key=(kind:string,code:string)=>`${kind}\u0000${code}`;
   const resourceByCode=new Map<string,any>(resources.map((row:any)=>[key(row.kind,row.code||''),row] as [string,any]));
   const pending:Record<string,unknown>[]=[];
   const flush=async()=>{
    while(pending.length){
     const batch=pending.splice(0,200);
     await tx.resource.createMany({data:batch as any[],skipDuplicates:true});
    }
   };
   const ensure=async(kind:string,code:string,data:Record<string,unknown>)=>{
    const found=resourceByCode.get(key(kind,code));
    if(found){
     existing++;return found.id;
    }
    const rowId=id(organizationId,kind,code);
    const row={id:rowId,organizationId,kind,code,active:typeof data.active==='boolean'?data.active:true,data:JSON.parse(JSON.stringify(data)),createdBy:admin.id,updatedBy:admin.id};
    resourceByCode.set(key(kind,code),row);
    pending.push(row);
    inserted++;return rowId;
   };
   const toMaster=(key:string,code:string,data:Record<string,unknown>):MasterRecord=>({kind:`master:${key}`,code,data});

   // Base vocabulary first so all foreign keys below resolve to persisted IDs.
   const units=new Map<string,string>();
   const unitValues=[
    ['L','Litre','volume',1],['KL','Kilolitre','volume',1000],['kg','Kilogram','mass',1],
    ['kWh','Kilowatt-hour','energy',1],['SCM','Standard cubic metre','volume',1],
   ] as const;
   for(let i=0;i<unitValues.length;i++){
    const [code,name,dimension,multiplier]=unitValues[i];
    const unitId=await ensure('master:units',code,{name,dimension,conversionMultiplier:multiplier,...(code==='KL'?{baseUnitCode:'L'}:{}),active:true,sortOrder:i});
    units.set(code,unitId);
   }
   const groups=new Map<string,string>();
   for(const [sortOrder,[code,name]] of ['liquid','solid','electric','gaseous'].map((code,i)=>[i,[code,['Liquid','Solid','Electric','Gaseous'][i]] as const] as const)){
    groups.set(code,await ensure('master:fuel-groups',code,{name,active:true,sortOrder}));
   }

   // Initial operational masters already declared by the original seed.
   const simple:MasterRecord[]=[];
   for(const [code,name] of [['ind','Industrial'],['retail','Retail Business'],['teaas','SAAS / TEaaS']] as const)
    simple.push(toMaster('lead-types',code,{name,active:true,sortOrder:simple.length}));
   simple.push(toMaster('lead-sources','inbound',{name:'Website / inbound',active:true,sortOrder:0}));
   for(const [sortOrder,[code,name]] of [
    ['tender','Tender / award list'],['referral','Referral'],['cold-outreach','Cold outreach'],['other','Other'],
   ].entries())simple.push(toMaster('lead-sources',code,{name,active:true,sortOrder:sortOrder+1}));
   simple.push(toMaster('states','TS',{name:'Telangana',active:true,sortOrder:0}));
   for(const [sortOrder,name] of ['Hotel','Restaurant','Dhaba','Tiffin centre','Bakery','Sweet shop','Hostel','Hospital','Industrial canteen','Caterer','Other','Canteen'].entries())
    simple.push(toMaster('retail-business-types',slug(name),{name,active:true,sortOrder}));
   for(const [sortOrder,name] of ['Indane','Bharat','Super Gas','Total','Go Gas','Pure','Others'].entries())
    simple.push(toMaster('brands',slug(name),{name,active:true,sortOrder}));
   for(const [sortOrder,name] of ['Biomass briquettes / pellets','Rice husk','Bagasse','Saw dust / wood chips','Groundnut / coconut shell','Agro-waste (mustard husk, cotton stalk)','Charcoal','Cow-dung cake','RDF / MSW pellets','Other'].entries())
    simple.push(toMaster('biomass-types',slug(name),{name,active:true,sortOrder}));
   const cadence:Record<string,number>={New:2,Contacted:3,Qualified:7,'Site Survey':7,'Proposal Sent':3,Negotiation:2,'On Hold':30,Won:0,Lost:0};
   const points:Record<string,number>={New:2,Contacted:5,Qualified:8,'Site Survey':12,'Proposal Sent':15,Negotiation:18,'On Hold':3,Won:20,Lost:0};
   for(const [code,followUpDays] of Object.entries(cadence))simple.push(toMaster('lead-stages',code,{name:code,closesLead:['Won','Lost'].includes(code),points:points[code],followUpDays,active:true,sortOrder:simple.length}));
   for(const [code,name] of [['todo','To do'],['week','This week'],['prog','In progress'],['done','Done']] as const)simple.push(toMaster('task-statuses',code,{name,systemStateCode:code,completesTask:code==='done',active:true,sortOrder:simple.length}));
   for(const [rank,name] of ['Urgent','High','Medium','Low'].entries())simple.push(toMaster('task-priorities',name,{name,rank:rank+1,active:true,sortOrder:rank}));
   simple.push(toMaster('equipment-types','boiler',{name:'Boiler',active:true,sortOrder:0,specificationFields:{}}));
   simple.push(toMaster('equipment-types','tfh',{name:'Thermic fluid heater',active:true,sortOrder:1,specificationFields:{}}));
   for(const [sortOrder,[code,name]] of [
    ['positive-commercial-pending','Positive — technical agreement, commercial pending'],
    ['positive-ready-proposal','Positive — ready for proposal'],
    ['neutral-more-information','Neutral — more information needed'],
    ['customer-not-available','Customer not available'],
    ['negative-not-interested','Negative — not interested'],
   ].entries())simple.push(toMaster('visit-outcomes',code,{name,active:true,sortOrder:sortOrder+1}));
   for(const [sortOrder,[code,name]] of [
    ['send-revised-teaas-commercial','Send revised commercial with 7-year TEaaS'],
    ['send-quotation','Send quotation'],
    ['schedule-technical-meeting','Schedule technical meeting'],
    ['arrange-site-survey','Arrange detailed site survey'],
    ['follow-up-purchase-order','Follow up on purchase order'],
    ['customer-to-revert','Customer to revert'],
    ['close-lead-not-interested','Close lead — not interested'],
    ['other','Other (write below)'],
    ['follow-up','Follow up'],
   ].entries())simple.push(toMaster('next-step-types',code,{name,active:true,sortOrder:sortOrder+1}));
   for(const [key,code,name] of [
    ['vendor-types','OEM','OEM'],['vendor-categories','general','General'],['item-categories','equipment','Equipment'],
   ] as const)simple.push(toMaster(key,code,{name,active:true,sortOrder:0}));
   for(const [sortOrder,[code,name]] of [
    ['burner','Burner'],
    ['vaporiser','Vaporiser'],
    ['cylinder-manifold-lot','Cylinder manifold / LOT'],
    ['gas-detection','Gas detection'],
    ['fire-protection','Fire protection'],
    ['pipeline-and-fittings','Pipeline & fittings'],
    ['valves-and-instrumentation','Valves & instrumentation'],
    ['civil-and-shed','Civil & shed'],
    ['electrical-and-cabling','Electrical & cabling'],
    ['installation-contractor','Installation contractor'],
    ['scissor-lift-equipment','Scissor lift / equipment'],
    ['transport','Transport'],
    ['peso-consultant','PESO / consultant'],
   ].entries())simple.push(toMaster('vendor-categories',code,{name,active:true,sortOrder:sortOrder+1}));
   const leaveDefaults:Record<string,{annualEntitlement:number;accrualMethod:string;balanceTracked:boolean}>={
    Casual:{annualEntitlement:6,accrualMethod:'yearly',balanceTracked:true},Sick:{annualEntitlement:6,accrualMethod:'yearly',balanceTracked:true},
    Earned:{annualEntitlement:12,accrualMethod:'monthly',balanceTracked:true},WFH:{annualEntitlement:1,accrualMethod:'yearly',balanceTracked:false},
    Emergency:{annualEntitlement:0,accrualMethod:'yearly',balanceTracked:false},CompOff:{annualEntitlement:0,accrualMethod:'yearly',balanceTracked:true},
   };
   for(const [code,value] of Object.entries(leaveDefaults))simple.push(toMaster('leave-types',code,{name:code,paid:!['Emergency'].includes(code),balanceTracked:value.balanceTracked,active:true,sortOrder:simple.length}));
   for(const value of simple)await ensure(value.kind,value.code,value.data);
   // Reference approval examples are development fixtures. ensure() keys them by stable code and never overwrites existing records.
   const itemCategories=new Map<string,string>();
   const itemSubcategories=new Map<string,string>();
   for(const [categoryName,subcategoryName] of [
    ['Cylinders & LPG','Hoses, adaptors & pipes'],
    ['Filters & strainers','Gas filters & filter elements'],
    ['Gauges & instruments','Pressure gauges'],
   ] as const){
    const categoryCode=slug(categoryName);
    const categoryId=await ensure('master:item-categories',categoryCode,{name:categoryName,active:true});
    itemCategories.set(categoryName,categoryId);
    const subcategoryId=await ensure('master:item-subcategories',`${categoryCode}--${slug(subcategoryName)}`,{name:subcategoryName,categoryId,active:true});
    itemSubcategories.set(subcategoryName,subcategoryId);
   }
   const itemUnitId=await ensure('master:units','No.',{name:'Number',dimension:'count',conversionMultiplier:1,active:true});
   const gst18Id=await ensure('master:tax-rates','GST18',{name:'GST 18%',percent:18,active:true});
   const itemRequestSeed:Array<Record<string,any>>=[
    {code:'NI-0007',name:'LPG rubber hose 8 mm ID, 1.5 m with clamps (IS 9573)',category:'Cylinders & LPG',subcategory:'Hoses, adaptors & pipes',purchaseCost:'410',sellingPrice:'520',hsnCode:'40093100',packQuantity:'10',description:'Replacement hose for 19 kg commercial cylinders at hotel kitchens; ISI marked.',specifications:{notes:'ID 8 mm · length 1.5 m · IS 9573 Type IV · two SS clamps'},sku:'',make:'',status:'pending',origin:'items',submittedByName:'Ravi Kumar',submittedAt:'2026-12-02T16:40:00.000Z'},
    {code:'NI-0008',name:'Gas filter Madas FM25 (DN25, 6 bar, 50 µ)',category:'Filters & strainers',subcategory:'Gas filters & filter elements',purchaseCost:'4150',sellingPrice:'4980',hsnCode:'84213990',packQuantity:'1',description:'DN25 version of the Madas filter already in the master (DN20); needed for the K2 Infragen gas train.',specifications:{notes:'DN25 flanged · 6 bar · 50 µ element · aluminium body'},sku:'',make:'Madas',status:'pending',origin:'quote',submittedByName:'Sneha Verma',submittedAt:'2026-12-03T11:15:00.000Z',proposedQuote:{vendorName:'Gas-train dealer – Madas (Mumbai)',unitPrice:'4150',createdByName:'Sneha Verma',createdAt:'2026-12-03T11:18:00.000Z'}},
    {code:'NI-0006',name:'Pressure gauge 0–4 bar, 100 mm dial, glycerine filled',category:'Gauges & instruments',subcategory:'Pressure gauges',purchaseCost:'690',sellingPrice:'850',hsnCode:'90262000',packQuantity:'1',description:'For first-stage regulator outlets.',specifications:{notes:'0–4 bar · 100 mm · bottom entry ½ inch BSP · SS case'},sku:'',make:'',status:'approved',origin:'items',submittedByName:'Akshay',submittedAt:'2026-11-28T12:05:00.000Z',decisionAt:'2026-11-29T10:20:00.000Z',changedFields:['Selling price ₹820.00 → ₹850.00']},
    {code:'NI-0005',name:'Gas filter 1 inch (local make)',category:'Filters & strainers',subcategory:'Gas filters & filter elements',purchaseCost:'1200',sellingPrice:'1500',hsnCode:'',packQuantity:'1',description:'',specifications:{notes:''},sku:'',make:'',status:'rejected',origin:'quote',submittedByName:'Ravi Kumar',submittedAt:'2026-11-25T15:30:00.000Z',decisionAt:'2026-11-26T09:40:00.000Z',reason:'Duplicate of “FM060000-D20 Madas Make, Gas Filter” — use the master item; no make or pressure rating given.',proposedQuote:{vendorName:'Pipeline & fittings dealer (Hyderabad)',unitPrice:'1200',createdByName:'Ravi Kumar',createdAt:'2026-11-25T15:31:00.000Z'}},
   ];
   const approvedRequestId=id(organizationId,'item-requests','NI-0006');
   const employeeByName=new Map<string,string>(resources.filter((row:any)=>row.kind==='employees').map((row:any)=>[String((row.data as any)?.fullName||''),row.id] as [string,string]));
   const approvedOwnerId=employeeByName.get(itemRequestSeed[2].submittedByName)||admin.employeeId;
   const approvedItemId=await ensure('items','DEMO-NI-0006',{name:itemRequestSeed[2].name,categoryId:itemCategories.get(itemRequestSeed[2].category),subcategoryId:itemSubcategories.get(itemRequestSeed[2].subcategory),unitId:itemUnitId,gstRateId:gst18Id,hsnCode:itemRequestSeed[2].hsnCode,purchaseCost:itemRequestSeed[2].purchaseCost,sellingPrice:itemRequestSeed[2].sellingPrice,packQuantity:itemRequestSeed[2].packQuantity,description:itemRequestSeed[2].description,specifications:itemRequestSeed[2].specifications,status:'active',requestId:approvedRequestId,ownerId:approvedOwnerId,active:true});
   for(const sample of itemRequestSeed){
    const requestData:Record<string,unknown>={name:sample.name,categoryId:itemCategories.get(sample.category),subcategoryId:itemSubcategories.get(sample.subcategory),unitId:itemUnitId,gstRateId:gst18Id,purchaseCost:sample.purchaseCost,sellingPrice:sample.sellingPrice,packQuantity:sample.packQuantity,description:sample.description,specifications:sample.specifications,hsnCode:sample.hsnCode,sku:sample.sku,make:sample.make,status:sample.status,origin:sample.origin,submittedByName:sample.submittedByName,submittedAt:sample.submittedAt,ownerId:employeeByName.get(sample.submittedByName)||admin.employeeId,developmentSample:true,...(sample.proposedQuote?{proposedQuote:sample.proposedQuote}:{}),...(sample.code==='NI-0006'?{itemId:approvedItemId,decisionBy:admin.id,decisionAt:sample.decisionAt,changedFields:sample.changedFields}:{}),...(sample.code==='NI-0005'?{decisionBy:admin.id,decisionAt:sample.decisionAt,reason:sample.reason}:{})};
    await ensure('item-requests',sample.code,requestData);
   }
   // Keep the existing calculation defaults represented as persisted, repeatable score-rule records.
   // The engine still owns the factor formulas; the rule records supply the band thresholds and retail margin range.
   await flush();
   const fuelsForScoring=await tx.resource.findMany({where:{organizationId,kind:'master:fuels',deletedAt:null}});
   const fuelGroups=await tx.resource.findMany({where:{organizationId,kind:'master:fuel-groups',deletedAt:null}});
   const groupNames=new Map<string,string>(fuelGroups.map((row:any)=>[row.id,String((row.data as any)?.name||'').toLowerCase()] as [string,string]));
   const fuelFitMapping:Record<string,number>={};
   for(const fuel of fuelsForScoring){
    const name=String((fuel.data as any)?.name||'').toLowerCase(),code=String(fuel.code||'').toUpperCase(),group=groupNames.get(String((fuel.data as any)?.fuelGroupId||''))||'';
    fuelFitMapping[code]=/tyre pyrolysis/.test(name)?15:/furnace oil|lshs/.test(name)?13:/\bldo\b|light diesel oil/.test(name)?12:/hsd|diesel|sko|kerosene/.test(name)?10:group==='solid'||/coal|biomass/.test(name)?5:group==='gaseous'||group==='electric'?0:3;
   }
   const bandRule=(factorCode:string,maximumPoints:number,bands:{threshold:number;comparison:string;points:number}[],parameters:Record<string,unknown>={})=>({factorCode,conditionType:'bands',maximumPoints,bands,parameters:{defaultPoints:0,...parameters}});
   const indRules=[
    bandRule('volume',30,[{threshold:75000,comparison:'>=',points:30},{threshold:50000,comparison:'>=',points:25},{threshold:25000,comparison:'>=',points:18},{threshold:10000,comparison:'>=',points:10},{threshold:0,comparison:'>',points:4}]),
    bandRule('savings',20,[{threshold:500000,comparison:'>=',points:20},{threshold:300000,comparison:'>=',points:16},{threshold:150000,comparison:'>=',points:12},{threshold:50000,comparison:'>=',points:7},{threshold:0,comparison:'>',points:3}]),
    {factorCode:'fuelFit',conditionType:'mapping',maximumPoints:15,parameters:{mapping:fuelFitMapping,defaultPoints:3}},
   ];
   const teaRules=[
    bandRule('heatLoad',30,[{threshold:3000000,comparison:'>=',points:30},{threshold:1500000,comparison:'>=',points:25},{threshold:750000,comparison:'>=',points:18},{threshold:300000,comparison:'>=',points:10},{threshold:0,comparison:'>',points:4}]),
    bandRule('savings',20,[{threshold:500000,comparison:'>=',points:20},{threshold:300000,comparison:'>=',points:16},{threshold:150000,comparison:'>=',points:12},{threshold:50000,comparison:'>=',points:7},{threshold:0,comparison:'>',points:3}]),
    {factorCode:'fuelFit',conditionType:'mapping',maximumPoints:15,parameters:{mapping:fuelFitMapping,defaultPoints:3}},
   ];
   for(const code of ['ind','retail','teaas']){
    const leadType=await tx.resource.findFirst({where:{organizationId,kind:'master:lead-types',code,deletedAt:null}});
    if(!leadType)continue;
    const ruleCode=`default-${code}`;
    const ruleId=await ensure('priority-rules',ruleCode,{leadTypeId:leadType.id,effectiveFrom:'2026-01-01',highThreshold:70,mediumThreshold:45,rules:code==='ind'?indRules:code==='teaas'?teaRules:[],...(code==='retail'?{retailMarginZeroPoint:10000,retailMarginFullPoint:500000}:{}),notes:'Seeded defaults from the supplied Priority parameters page; calculations use the existing backend scoring engine.'});
    await flush();
    const rule=await tx.resource.findUnique({where:{id:ruleId}});
    if(rule&&String((rule.data as any)?.notes||'').startsWith('Seeded defaults from the supplied Priority parameters page;')){
     const audit=await tx.auditEvent.findFirst({where:{organizationId,entityId:ruleId}});
     const data={...(rule.data as Record<string,unknown>),rules:code==='ind'?indRules:code==='teaas'?teaRules:[],highThreshold:70,mediumThreshold:45,...(code==='retail'?{retailMarginZeroPoint:10000,retailMarginFullPoint:500000}:{})};
     if(!audit&&JSON.stringify(data)!==JSON.stringify(rule.data))await tx.resource.updateMany({where:{id:ruleId,version:rule.version},data:{data:JSON.parse(JSON.stringify(data)),version:{increment:1},updatedBy:admin.id}});
    }
   }

   const unitCodes=new Set<string>(unitValues.map(([code])=>code));
   const needUnits=[...new Set(masterData.fuels.map(fuel=>fuel.unit))];
   for(const code of needUnits)if(!unitCodes.has(code))throw new Error(`Missing seed unit ${code}`);
   const fuelGroupId=new Map<string,string>(groups);
   const industryIds=new Map<string,string>();
   const plants=masterData.plants;
   for(let index=0;index<plants.length;index++){
    const plant=plants[index],code=slug(plant.name);
    industryIds.set(plant.name,await ensure('master:industries',code,{name:plant.name,active:true,sortOrder:index}));
   }
   const plantIds=new Map<string,string>();
   for(let index=0;index<plants.length;index++){
    const plant=plants[index],code=slug(plant.name);
    plantIds.set(plant.name,await ensure('master:plant-types',code,{name:plant.name,industryId:industryIds.get(plant.name),otherAllowed:false,active:plant.active,sortOrder:index}));
   }

   // Equipment records include the conversion notes already in the Masters HTML.
   const equipmentByName=new Map<string,string>();
   const equipmentRows=new Map<string,{group:string;typicalFuel:string;gasSideChange:string}>();
   for(const item of masterData.equipment)equipmentRows.set(item.name,{group:item.group,typicalFuel:item.typicalFuel,gasSideChange:item.gasSideChange});
   for(const plant of plants)for(const name of plant.equipment)if(!equipmentRows.has(name))equipmentRows.set(name,{group:'Plant-specific',typicalFuel:'',gasSideChange:''});
   let equipmentOrder=0;
   for(const [name,details] of equipmentRows){
    const code=name==='Boiler'?'boiler':name==='Thermic fluid heater'?'tfh':slug(name);
    const equipmentId=await ensure('master:equipment-types',code,{name,active:true,sortOrder:equipmentOrder++,specificationFields:details});
    equipmentByName.set(name,equipmentId);
   }
   let mapOrder=0;
   for(const plant of plants){
    for(const name of plant.equipment){
     const equipmentId=equipmentByName.get(name);
     if(!equipmentId)throw new Error(`Missing equipment seed record ${name}`);
     const mapCode=`${slug(plant.name)}--${slug(name)}`;
     await ensure('master:plant-equipment-mappings',mapCode,{plantTypeId:plantIds.get(plant.name),equipmentTypeId:equipmentId,active:true,sortOrder:mapOrder++});
    }
   }

   const uniqueGroups=new Map<string,string>();
   for(const fuel of masterData.fuels){
    const code=slug(fuel.group);
    if(!uniqueGroups.has(code))uniqueGroups.set(code,fuelGroupId.get(code)||'');
   }
   const fuelCodes=new Set<string>();
   for(let index=0;index<masterData.fuels.length;index++){
    const fuel=masterData.fuels[index],code=fuel.name==='Furnace oil (FO)'?'FO':stamp(fuel.name);
    if(fuelCodes.has(code))continue;fuelCodes.add(code);
    const groupId=uniqueGroups.get(slug(fuel.group)),unitId=units.get(fuel.unit);
    if(!groupId||!unitId)throw new Error(`Unresolved fuel reference for ${fuel.name}`);
    await ensure('master:fuels',code,{name:fuel.name,fuelGroupId:groupId,unitId,...(fuel.density===null?{}:{density:fuel.density}),...(fuel.netCalorificValue===null?{}:{netCalorificValue:fuel.netCalorificValue}),...(fuel.efficiencyPercent===null?{}:{efficiencyPercent:fuel.efficiencyPercent}),...(fuel.lpgConversionFactor===null?{}:{lpgConversionFactor:fuel.lpgConversionFactor}),...(fuel.co2Factor===null?{}:{co2Factor:fuel.co2Factor}),active:true,sortOrder:index});
   }
   for(let index=0;index<masterData.equipment.length;index++){
    const item=masterData.equipment[index],code=item.name==='Boiler'?'boiler':item.name==='Thermic fluid heater'?'tfh':slug(item.name);
    await ensure('master:equipment-types',code,{name:item.name,active:true,sortOrder:index,specificationFields:{group:item.group,typicalFuel:item.typicalFuel,gasSideChange:item.gasSideChange}});
   }
   await flush();
   const demoPriceResult=await seedDemoFuelPrices(tx,organizationId,admin.id);
   console.log('DEMO-PRICE fuel backfill: '+demoPriceResult.inserted+' added, '+demoPriceResult.skipped+' existing preserved; base '+(demoPriceResult.updatedBase?'aligned to HTML sample':'preserved')+'; Priority sample basis '+(demoPriceResult.priorityBasisInserted?'added':'already present')+'.');
  },{timeout:60000});
  console.log(`Masters seed complete: ${inserted} inserted, ${existing} existing left unchanged.`);
 }finally{await prisma.$disconnect();}
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});
