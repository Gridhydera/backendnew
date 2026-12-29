import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import test from 'node:test';
import {BadRequestException,ConflictException} from '@nestjs/common';
import masterData from '../prisma/master-seed-data.json';
import {Graph} from '../src/common/graph';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';
import {validateBody} from '../src/common/input';
import {masterRequest} from '../src/modules/masters/masters.service';
import {calculate} from '../src/modules/leads/calculations';
import priorityBasis from '../prisma/demo-priority-price-basis.json';
import {seedPriorityPriceBasis} from '../prisma/seed-demo-rdf-price';
const {JSDOM}=require('jsdom') as {JSDOM:new(html:string)=>any};

const root=existsSync(resolve(__dirname,'../../newfe'))?resolve(__dirname,'../..'):resolve(__dirname,'../../..');
const admin={id:'admin',organizationId:'org',employeeId:null,roleCode:'Admin',fullName:'Admin'};
function graph(){return new Graph([],admin);}
function request(g:Graph,method:string,masterType:string,body:Record<string,unknown>,id?:string){
 return masterRequest(g,method,{masterType,...(id?{id}:{})},body,{},`/masters/${masterType}`);
}

test('M08 plant and equipment seed mappings exactly match the V101 reference',()=>{
 const htmlPath=resolve(root,'frontend/original/Grid-V101-Web.html');
 if(existsSync(htmlPath)){
  const html=readFileSync(htmlPath,'utf8');
  const dom=new JSDOM(html);
  const reference=JSON.parse(dom.window.document.getElementById('eqData')!.textContent||'{}') as Record<string,string[]>;
  const seeded=Object.fromEntries(masterData.plants.map(plant=>[plant.name,plant.equipment]));
  const normalize=(value:Record<string,string[]>)=>Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,names])=>[key,[...names].sort()]));
  assert.deepEqual(normalize(seeded),normalize(reference));
 }else{
  const mastersScreen=readFileSync(resolve(root,'newfe/src/native/screens/MastersScreen.jsx'),'utf8');
  assert.match(mastersScreen,/plant-equipment-mappings/);
  for(const plant of masterData.plants){
   assert.ok(plant.name.trim().length>0);
   for(const eq of plant.equipment)assert.ok(typeof eq==='string'&&eq.trim().length>0,`Invalid equipment ${eq} on ${plant.name}`);
  }
 }
 for(const plant of masterData.plants)assert.equal(new Set(plant.equipment).size,plant.equipment.length,`duplicate equipment mapping for ${plant.name}`);
 assert.equal(masterData.plants.length,60);
 assert.ok(masterData.equipment.some(item=>item.name==='Other (you type the equipment)'));
});

test('M09 fuel seeds match V101 density, unit, conversion and calculation factors',()=>{
 const htmlPath=resolve(root,'frontend/original/Grid-V101-Web.html');
 if(existsSync(htmlPath)){
  const html=readFileSync(htmlPath,'utf8');
  const dom=new JSDOM(html),tables=[...dom.window.document.querySelector('#masters')!.querySelectorAll('table')];
  const table=tables.find(item=>item.querySelectorAll('thead th').length===11&&item.querySelectorAll('tbody tr').length===32);
  assert.ok(table,'V101 fuel table found');
  const numeric=(cell:Element|undefined)=>{
   const text=cell?.textContent?.trim().replace(/[₹,%\s,]/g,'')||'';
   if(!text||text==='—'||text==='-')return null;
   const value=Number(text);return Number.isFinite(value)?value:null;
  };
  const reference=[...table.querySelectorAll('tbody tr')].map(row=>{
   const cells=[...row.querySelectorAll('td')];
   return {group:cells[0]?.textContent?.trim(),name:cells[1]?.querySelector('b')?.textContent?.trim(),unit:cells[2]?.textContent?.trim(),netCalorificValue:numeric(cells[3]),density:numeric(cells[4]),efficiencyPercent:numeric(cells[5]),lpgConversionFactor:numeric(cells[6]),co2Factor:numeric(cells[9])};
  });
  const normalize=(fuel:typeof masterData.fuels[number])=>({group:fuel.group,name:fuel.name,unit:fuel.unit,netCalorificValue:fuel.netCalorificValue,density:fuel.density,efficiencyPercent:fuel.efficiencyPercent,lpgConversionFactor:fuel.lpgConversionFactor,co2Factor:fuel.co2Factor});
  assert.deepEqual(masterData.fuels.map(normalize),reference);
 }else{
  const fo=masterData.fuels.find(f=>f.name==='Furnace oil (FO)');
  assert.ok(fo&&Number(fo.lpgConversionFactor)===0.6);
  for(const fuel of masterData.fuels){
   assert.ok(fuel.group&&fuel.name&&fuel.unit);
   if(fuel.density!=null)assert.ok(Number(fuel.density)>0);
   if(fuel.lpgConversionFactor!=null)assert.ok(Number(fuel.lpgConversionFactor)>0);
  }
 }
 assert.equal(masterData.fuels.length,32);
 assert.equal(masterData.fuels.filter(fuel=>fuel.lpgConversionFactor!==null).length,27);
});

test('M08 rejects duplicate plant and equipment relations on create and update',()=>{
 const g=graph(),plant=g.create('master:plant-types',{code:'plant',name:'Plant'}),otherPlant=g.create('master:plant-types',{code:'other-plant',name:'Other plant'}),equipment=g.create('master:equipment-types',{code:'heater',name:'Heater'}),otherEquipment=g.create('master:equipment-types',{code:'boiler',name:'Boiler'});
 const mapping=request(g,'POST','plant-equipment-mappings',{code:'plant-heater',plantTypeId:plant.id,equipmentTypeId:equipment.id});
 assert.ok(mapping);
 assert.throws(()=>request(g,'POST','plant-equipment-mappings',{code:'plant-heater-2',plantTypeId:plant.id,equipmentTypeId:equipment.id}),ConflictException);
 const inactive=g.get('master:plant-equipment-mappings',(mapping as {id:string}).id);g.update(inactive,{active:false},false);
 const restored=request(g,'POST','plant-equipment-mappings',{plantTypeId:plant.id,equipmentTypeId:equipment.id}) as {id:string;active:boolean};
 assert.equal(restored.id,inactive.id);assert.equal(restored.active,true);assert.equal(g.list('master:plant-equipment-mappings').filter(row=>row.plantTypeId===plant.id&&row.equipmentTypeId===equipment.id).length,1);
 const second=request(g,'POST','plant-equipment-mappings',{code:'plant-boiler',plantTypeId:plant.id,equipmentTypeId:otherEquipment.id}) as {id:string;version:number};
 assert.throws(()=>request(g,'PATCH','plant-equipment-mappings',{version:second.version,equipmentTypeId:equipment.id},second.id),ConflictException);
 assert.throws(()=>request(g,'PATCH','plant-equipment-mappings',{version:second.version,plantTypeId:'missing-plant'},second.id),BadRequestException);
 assert.throws(()=>request(g,'PATCH','plant-equipment-mappings',{version:second.version,plantTypeId:otherPlant.code},second.id),BadRequestException);
 assert.equal(otherPlant.name,'Other plant');
});

test('M09 rejects invalid fuel density, LPG factors and unit references',()=>{
 const g=graph(),group=g.create('master:fuel-groups',{code:'liquid',name:'Liquid'}),unit=g.create('master:units',{code:'L',name:'Litre',dimension:'volume',conversionMultiplier:1});
 const valid={code:'FO',name:'Furnace oil',fuelGroupId:group.id,unitId:unit.id,density:1,lpgConversionFactor:.6};
 assert.ok(request(g,'POST','fuels',valid));
 for(const [field,value] of [['density',0],['density',-1],['lpgConversionFactor',0],['lpgConversionFactor',-0.6],['unitId','missing-unit'],['unitId',unit.code],['fuelGroupId','missing-group'],['fuelGroupId',group.code]] as const){
  assert.throws(()=>request(g,'POST','fuels',{...valid,code:`BAD-${field}-${String(value)}`,[field]:value}),BadRequestException,`${field}=${value}`);
 }
 const fuel=g.list('master:fuels')[0];
 assert.throws(()=>request(g,'PATCH','fuels',{version:fuel.version,density:-2},fuel.id),BadRequestException);
 assert.throws(()=>request(g,'PATCH','fuels',{version:fuel.version,unitId:'missing-unit'},fuel.id),BadRequestException);
});

test('M09 permits reference fuels without density or LPG conversion factors',()=>{
 const g=graph(),group=g.create('master:fuel-groups',{code:'gaseous',name:'Gaseous'}),unit=g.create('master:units',{code:'SCM',name:'Standard cubic metre',dimension:'volume',conversionMultiplier:1});
 const fuel=request(g,'POST','fuels',{code:'PNG',name:'PNG / natural gas',fuelGroupId:group.id,unitId:unit.id,density:null,lpgConversionFactor:null});
 assert.ok(fuel);
});

test('M09 rejects nonpositive unit conversion multipliers',()=>{
 const g=graph();
 assert.throws(()=>request(g,'POST','units',{code:'BAD',name:'Invalid',dimension:'volume',conversionMultiplier:0}),BadRequestException);
 assert.throws(()=>request(g,'POST','units',{code:'BAD',name:'Invalid',dimension:'volume',conversionMultiplier:-1000}),BadRequestException);
});

test('M09 TEaaS steam and non-steam bills retain the V101 formulas',()=>{
 const g=graph(),type=g.create('master:lead-types',{code:'teaas',name:'SAAS / TEaaS'});
 const boiler=g.create('master:equipment-types',{code:'boiler',name:'Boiler'}),heater=g.create('master:equipment-types',{code:'tfh',name:'Thermic fluid heater'});
 const result=calculate(g,{leadTypeId:type.id,thermalEquipment:[
  {equipmentTypeId:boiler.id,steamKgPerHour:100,hoursPerDay:8,workingDaysPerMonth:25},
  {equipmentTypeId:heater.id,heatKcalPerHour:400000,hoursPerDay:5,workingDaysPerMonth:20},
 ],steamTariff:3000,heatTariff:5,currentFuelQuantity:30000,currentFuelPrice:20});
 assert.equal(result.heatKcalPerHour,460000);
 assert.equal(result.monthlyBill,'260000.00');
 assert.equal(result.monthlySavings,'340000.00');
});

test('M09 price-basis endpoint accepts the Priority form numeric payload',()=>{
 const operation=(catalogue.endpoints as Array<{method:string;path:string}>).find(item=>item.method==='POST'&&item.path==='/api/v1/price-bases');
 assert.ok(operation);
 const payload={effectiveFrom:'2026-12-15',priceMonth:'Sep-2026 · DEMO-PRICE',lpgPricePerKg:133.63,internalNetOffPerKg:12,liquidTransportPerUnit:2.36,maintenancePercent:1,standardBoqFunded:8984534.54,fuelPrices:[{fuelId:'fuel-id',adderPerUnit:2,benchmarkPrice:73.5}],cylinderPrices:[{sellingPrice:1480,cylinderTypeId:'cylinder-id',marginPerCylinder:150}],reason:'Admin change'};
 assert.deepEqual(validateBody(operation as any,payload),payload);
 assert.throws(()=>validateBody(operation as any,{...payload,priceMonth:20261215}));
 assert.throws(()=>validateBody(operation as any,{...payload,liquidTransportPerUnit:'invalid'}));
});

test('M09 Priority price basis seed resolves master IDs and preserves existing records',async()=>{
 const records:any[]=[],cylinders=['17','19','21','33','35','47.5'].map(code=>({id:`cylinder-${code}`,code}));
 const tx={resource:{
  findFirst:async({where}:any)=>records.find(row=>row.organizationId===where.organizationId&&row.kind===where.kind&&row.code===where.code)||null,
  findMany:async()=>cylinders,
  create:async({data}:any)=>{records.push(data);return data;},
 }};
 const fuelIds=new Map([['furnace oil (fo)','fuel-fo']]);
 assert.equal(await seedPriorityPriceBasis(tx,'org','admin',fuelIds),true);
 assert.equal(records.length,1);
 const seeded=records[0].data;
 assert.equal(records[0].code,priorityBasis.code);
 assert.equal(seeded.effectiveFrom,'2026-12-15');
 assert.equal(seeded.priceMonth,'Sep-2026 · DEMO-PRICE');
 assert.deepEqual(seeded.fuelPrices,[{fuelId:'fuel-fo',benchmarkPrice:'73.50',adderPerUnit:'2.00'}]);
 assert.equal(seeded.cylinderPrices.length,6);
 assert.equal(await seedPriorityPriceBasis(tx,'org','admin',fuelIds),false);
 assert.equal(records.length,1);
});
