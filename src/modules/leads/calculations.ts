import {BadRequestException} from '@nestjs/common';
import Decimal from 'decimal.js';
import {Data} from '../../common/types';
import {Graph,today} from '../../common/graph';
import path from 'node:path';
const {PE,PI}=require(path.resolve(__dirname,'../../../assets/proposal-engine.cjs'));
const num=(n:any)=>new Decimal(n||0);
export function effectivePrice(records:Data[],date:string){return records.filter(p=>p.effectiveFrom<=date).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom)||b.createdAt.localeCompare(a.createdAt)).find(p=>!p.effectiveUntil||p.effectiveUntil>=date)||records.filter(p=>p.effectiveFrom<=date).sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))[0];}
function applyRules(parts:Data,values:Data,rule?:Data){
 const result={...parts};
 for(const configured of rule?.rules||[]){
  const code=configured.factorCode;
  if(!(code in result))throw new BadRequestException('Unsupported score factor: '+code);
  const value=values[code];let points=Number(result[code]);
  if(configured.conditionType==='bands'){
   const band=(configured.bands||[]).find((b:Data)=>{const t=Number(b.threshold);switch(b.comparison){case '>=':return Number(value)>=t;case '>':return Number(value)>t;case '<=':return Number(value)<=t;case '<':return Number(value)<t;case '=':return String(value)===String(b.threshold);default:throw new BadRequestException('Unknown score comparison');}});
   points=band?Number(band.points):Number(configured.parameters?.defaultPoints||0);
  }else if(configured.conditionType==='mapping')points=Number(configured.parameters?.mapping?.[String(value)]??configured.parameters?.defaultPoints??0);
  else if(configured.conditionType==='fixed')points=Number(configured.parameters?.points||0);
  else throw new BadRequestException('Unsupported score conditionType');
  if(!Number.isFinite(points)||points<0||points>Number(configured.maximumPoints))throw new BadRequestException('Score points exceed configured limits');
  result[code]=points;
 }
 return result;
}
export function calculate(g:Graph,input:Data):Data{
 const type=g.get('master:lead-types',input.leadTypeId).code;
 const rules=g.list('priority-rules').filter(r=>r.leadTypeId===input.leadTypeId);
 const rule=effectivePrice(rules,input.asOfDate||today(g.timezone));
 const high=Number(rule?.highThreshold??70),medium=Number(rule?.mediumThreshold??45);
 const band=(score:number)=>score>=high?'High':score>=medium?'Medium':'Low';
 const price=effectivePrice(g.list('price-bases'),input.asOfDate||today(g.timezone));
 if(type==='retail'){
  let monthlyRevenue=new Decimal(0),monthlyMargin=new Decimal(0),cylinders=new Decimal(0);
  for(const line of input.cylinderLines||[]){
   const p=price?.cylinderPrices?.find((p:Data)=>p.cylinderTypeId===line.cylinderTypeId);
   if(!p)throw new BadRequestException('No effective cylinder price');
   const quantity=num(line.quantityPerMonth);if(quantity.lt(0))throw new BadRequestException('Quantity cannot be negative');
   monthlyRevenue=monthlyRevenue.plus(quantity.mul(line.ourPrice??p.sellingPrice));
   monthlyMargin=monthlyMargin.plus(quantity.mul(num(p.marginPerCylinder).minus(line.ourDiscount||0)));cylinders=cylinders.plus(quantity);
  }
  const low=num(rule?.retailMarginZeroPoint??10000),upper=num(rule?.retailMarginFullPoint??500000);
  if(!upper.gt(low))throw new BadRequestException('Invalid score range');
  const score=Math.max(0,Math.min(100,Math.round(monthlyMargin.minus(low).div(upper.minus(low)).mul(100).toNumber())));
  const out:Data={score,priorityBand:band(score),monthlyRevenue:monthlyRevenue.toFixed(2),annualRevenue:monthlyRevenue.mul(12).toFixed(2),cylinderQuantity:cylinders.toString(),priceBasisId:price?.id};
  Object.assign(out,{monthlyMargin:monthlyMargin.toFixed(2),annualMargin:monthlyMargin.mul(12).toFixed(2)});
  return out;
 }
 if(type==='teaas'){
  let heat=0,bill=0;
  for(const line of input.thermalEquipment||[]){
   const eq=g.get('master:equipment-types',line.equipmentTypeId);
   const steam=eq.code==='boiler';
   const k=steam?Number(line.steamKgPerHour||0)*600:Number(line.heatKcalPerHour||0);
   heat+=k;
   const work=Number(line.hoursPerDay)*Number(line.workingDaysPerMonth);
   bill+=steam?Number(line.steamKgPerHour||0)*work/1000*Number(input.steamTariff||0):k*work/1000*Number(input.heatTariff||0);
  }
  const cost=Number(input.currentFuelQuantity||0)*Number(input.currentFuelPrice||0);
  const savings=cost&&bill?cost-bill:null;
  const fuel:Data=input.fuelId?g.get('master:fuels',input.fuelId):{};
  const fuelFit=Number(fuel.scorePoints??3);
  const designation=(input.designation||'');
  const contact=(/MD|Managing|Director|Owner|Proprietor|Partner|CEO|Chairman|GM|General Manager|Plant Head|President|VP/i.test(designation)?8:/Manager|Engineer|Head|Supervisor|Incharge|In-charge|Chef|Officer/i.test(designation)?5:2)+(input.contactName?4:0)+(input.email?3:0);
  const stage:Data=input.stageId?g.get('master:lead-stages',input.stageId):{points:2};
  const parts={heatLoad:!heat?0:heat>=3e6?30:heat>=1.5e6?25:heat>=7.5e5?18:heat>=3e5?10:4,savings:savings==null?0:savings>=5e5?20:savings>=3e5?16:savings>=1.5e5?12:savings>=5e4?7:savings>0?3:0,fuelFit,contact:Math.min(15,contact),stage:Number(stage.points||0)};
  const configured=applyRules(parts,{heatLoad:heat,savings,fuelFit:fuel.code||input.fuelId,contact,stage:stage.code},rule);
  const score=Object.values(configured).reduce((a:number,b:any)=>a+Number(b),0);
  return {heatKcalPerHour:heat,monthlyBill:bill.toFixed(2),monthlySavings:savings?.toFixed(2)??null,score,priorityBand:band(score),parts:configured};
 }
 if(!price)throw new BadRequestException('No effective price basis. Configure Masters first.');
 const fuel=g.get('master:fuels',input.fuelId);
 const fp=price.fuelPrices?.find((x:Data)=>x.fuelId===input.fuelId);
 if(!fp)throw new BadRequestException('Fuel price missing from effective price basis');
 const daily=Number(input.dailyConsumption||0),max=Number(input.dailyConsumptionMax||daily);
 const unit=input.dailyUnitId?g.get('master:units',input.dailyUnitId):{conversionMultiplier:1};
 const dailyBase=(daily+max)/2*Number(unit.conversionMultiplier??1);
 const monthlyUnit=input.monthlyUnitId?g.get('master:units',input.monthlyUnitId):unit;
 const monthly=Number(input.monthlyConsumption||0)*Number(monthlyUnit.conversionMultiplier??1)||dailyBase*Number(input.workingDaysPerMonth||30);
 const customerPrice=Number(input.customerFuelPrice??fp.benchmarkPrice);
 const factor=Number(fp.conversionFactorOverride??fuel.lpgConversionFactor);
 if(!(factor>0))throw new BadRequestException('Fuel conversion factor is missing');
 const liquid=(customerPrice+Number(price.liquidTransportPerUnit||0))*(1+Number(price.maintenancePercent||0)/100)+Number(fp.adderPerUnit||0);
 const lpg=(Number(price.lpgPricePerKg)-Number(price.internalNetOffPerKg||0))*factor;
 const saving=(liquid-lpg)*monthly,kg=monthly*factor,hours=Number(input.operatingHoursPerDay||0);
 const scoreParts={volume:kg>=75000?30:kg>=50000?25:kg>=25000?18:kg>=10000?10:kg>0?4:0,savings:saving>=500000?20:saving>=300000?16:saving>=150000?12:saving>=50000?7:saving>0?3:0,fuelFit:Number(fuel.scorePoints??3),contact:(/MD|Director|Owner|GM|Plant Head/i.test(input.designation||'')?8:/Manager|Engineer/i.test(input.designation||'')?5:2)+(input.phone?4:0)+(input.email?3:0),stage:Number(input.stageId?g.get('master:lead-stages',input.stageId).points||0:2)};
 const configured=applyRules(scoreParts,{volume:kg,savings:saving,fuelFit:fuel.code,contact:scoreParts.contact,stage:input.stageId?g.get('master:lead-stages',input.stageId).code:'New'},rule);
 const score=Object.values(configured).reduce((a:number,b:any)=>a+Number(b),0);
 return {dailyConsumptionBase:dailyBase,monthlyConsumptionBase:monthly,lpgKgPerMonth:kg,monthlySavings:saving.toFixed(2),annualSavings:(saving*12).toFixed(2),hourlySavings:hours?((liquid-lpg)*dailyBase/hours).toFixed(2):null,co2AvoidedKg:monthly*Number(fuel.co2Factor||0)-kg*2.9816,score,priorityBand:band(score),parts:configured,priceBasisId:price.id};
}
export function proposalSizing(input:Data){return PE.sizing({industry:input.industry,plantType:input.plantType,dailyL:input.dailyConsumption,hours:input.operatingHoursPerDay,fuel:input.fuelCode||'FO',equipment:input.equipment},input.settings);}
export function calculateProposal(g:Graph,input:Data){
 const plant=input.plantTypeId?g.get('master:plant-types',input.plantTypeId):null;
 const industry=plant?.industryId?g.get('master:industries',plant.industryId):null;
 const fuel=g.get('master:fuels',input.fuelId);
 const selected=input.priceBasisId?g.get('price-bases',input.priceBasisId):effectivePrice(g.list('price-bases'),today(g.timezone));
 if(!selected)throw new BadRequestException('Configure price history before calculating proposals');
 const code=String(fuel.code||'').toUpperCase();
 if(!PE.FUELS[code])throw new BadRequestException('Original proposal engine supports FO, LDO, HSD and TYRE fuels');
 const records=g.list('price-bases').filter(p=>p.effectiveFrom<=selected.effectiveFrom);
 const prices=records.map(p=>{
  const row:Data={month:p.effectiveFrom.slice(0,7),date:p.effectiveFrom,LPG:Number(p.lpgPricePerKg)};
  for(const fp of p.fuelPrices||[]){const f=g.get('master:fuels',fp.fuelId);row[String(f.code).toUpperCase()]=Number(fp.benchmarkPrice);}
  return row;
 });
 const factor:Data={...PE.DEFAULT_SETTINGS.factor},preheat:Data={...PE.DEFAULT_SETTINGS.preheat};
 for(const fp of selected.fuelPrices||[]){const f=g.get('master:fuels',fp.fuelId);factor[String(f.code).toUpperCase()]=Number(fp.conversionFactorOverride??f.lpgConversionFactor);preheat[String(f.code).toUpperCase()]=Number(fp.adderPerUnit||0);}
 const items=(input.equipment||[]).map((line:Data)=>{const eq=g.get('master:equipment-types',line.equipmentTypeId);return {eq:PI.EQ[eq.code||'']?eq.code:'other',other:line.otherName||eq.name,qty:1,cap:line.capacity,unit:line.capacityUnitId?g.get('master:units',line.capacityUnitId).code:'',make:line.make||''};});
 const boq=(input.boqLines||[]).map((line:Data)=>{
  const item=g.get('items',line.itemId);
  const quote=line.vendorQuoteId?g.get('quotes',line.vendorQuoteId):g.list('quotes').filter(q=>q.itemId===item.id&&(!q.validUntil||q.validUntil>=today(g.timezone))).sort((a,b)=>Number(a.unitPrice)-Number(b.unitPrice))[0];
  const price=line.unitPrice??quote?.unitPrice??item.purchaseCost;
  if(price==null)throw new BadRequestException('No price for BOQ item '+item.name);
  return {item:item.name,qty:String(line.quantity),amount:Number(line.quantity)*Number(price),gst:Number(line.taxRateId?g.get('master:tax-rates',line.taxRateId).percent:18)};
 });
 const consumptionUnit=input.consumptionUnitId?g.get('master:units',input.consumptionUnitId):null;
 let conversion=Number(consumptionUnit?.conversionMultiplier??1);
 if(consumptionUnit?.dimension==='mass'){if(!(Number(fuel.density)>0))throw new BadRequestException('Fuel density is required for a mass-to-volume conversion');conversion/=Number(fuel.density);}
 const daily=Number(input.dailyConsumption||0)*conversion,monthly=Number(input.monthlyConsumption||0)*conversion||daily*Number(input.workingDaysPerMonth||30);
 const inp={company:input.companyName,shortName:input.shortName||input.companyName,address:input.address||'',attention:input.attention||'',industry:industry&&PI.IND[industry.code||'']?industry.code:(/asphalt|hot mix/i.test(plant?.name||'')?'asphalt':'other'),industryOther:plant?.name||'Industrial',items,fuel:code,dailyL:daily,monthlyL:monthly,hours:Number(input.operatingHoursPerDay),customerPrice:input.customerFuelPrice??'',installDays:input.installationDays,cylinders:input.cylinderCountOverride??'',vaporisers:input.vaporiserCountOverride??'',boq:boq.length?boq:[{item:'BOQ prices not supplied',qty:'',amount:0,gst:18}],date:today(g.timezone),model:'teaas'};
 const result=PE.compute(inp,prices,{...PE.DEFAULT_SETTINGS,factor,preheat,transport:Number(selected.liquidTransportPerUnit||0),maintPct:Number(selected.maintenancePercent||0),discount:Number(selected.internalNetOffPerKg||0)});
 if(!result.ok)throw new BadRequestException({code:'CALCULATION_INPUT_INVALID',message:'Proposal inputs incomplete',fields:result.errors});
 const latest=result.latest;
 return {engine:'Original HTML proposal engine',priceBasisId:selected.id,sizing:result.sizing,cylinders:result.cylinders,vaporisers:result.vaporisers,manifolds:result.manifolds,monthlyLpgKg:result.emissions.monthlyKg,co2AvoidedTonnesPerYear:result.emissions.co2YearT,savingsComparison:result.tableA,customerPriceComparison:result.tableB,boq:boq.length?result.boq:null,pricingStatus:boq.length?'priced':'incomplete',warnings:result.warnings,paybackMonths:result.payback};
}
