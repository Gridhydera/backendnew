import {BadRequestException} from '@nestjs/common';
import Decimal from 'decimal.js';
import {Data} from '../../common/types';
import {Graph,today} from '../../common/graph';
import path from 'node:path';
const {PE,PI}=require(path.resolve(__dirname,'../../../assets/proposal-engine.cjs'));

const missing=(v:any)=>v===undefined||v===null||v==='';
function defaultFuelFitPoints(fuel:Data){
 const label=String(fuel?.name||fuel?.code||'').trim();
 if(!label)return 3;
 if(/tyre/i.test(label))return 15;
 if(/furnace|\bfo\b|lshs/i.test(label))return 13;
 if(/ldo|light diesel/i.test(label))return 12;
 if(/hsd|diesel|sko|kerosene/i.test(label))return 10;
 if(/png|lpg|natural gas|biogas|propane|cng/i.test(label))return 0;
 return 5;
}
function numeric(input:Data,key:string,label=key,options:{min?:number;max?:number;integer?:boolean}={}):number|undefined{
 const value=input[key];if(missing(value))return undefined;
 const n=typeof value==='number'?value:Number(typeof value==='string'?value.replace(/,/g,'').trim():value);
 if(!Number.isFinite(n))throw new BadRequestException(`${label} must be a finite number`);
 if(options.min!==undefined&&n<options.min)throw new BadRequestException(`${label} must be at least ${options.min}`);
 if(options.max!==undefined&&n>options.max)throw new BadRequestException(`${label} must be no more than ${options.max}`);
 if(options.integer&&!Number.isInteger(n))throw new BadRequestException(`${label} must be a whole number`);
 return n;
}
function positiveRecordValue(value:any,label:string,allowZero=true){
 const n=Number(value);if(!Number.isFinite(n)||(allowZero?n<0:n<=0))throw new BadRequestException(`${label} must be ${allowZero?'non-negative':'greater than zero'}`);return n;
}
function sortLatest(a:Data,b:Data){return String(b.effectiveFrom).localeCompare(String(a.effectiveFrom))||String(b.createdAt||'').localeCompare(String(a.createdAt||''));}
/** Returns only a record whose inclusive effective window covers `date`. */
export function effectivePrice(records:Data[],date:string){
 return records.filter(p=>p.active!==false&&p.effectiveFrom<=date&&(!p.effectiveUntil||p.effectiveUntil>=date)).sort(sortLatest)[0];
}
function requirePriceBasis(g:Graph,date:string){
 const price=effectivePrice(g.list('price-bases'),date);
 if(!price)throw new BadRequestException(`No price basis covers ${date}. Configure a price basis effective on that date.`);
 return price;
}
function unit(g:Graph,id:string|undefined,label:string):Data|undefined{
 if(!id)return undefined;
 const row=g.get('master:units',id),multiplier=positiveRecordValue(row.conversionMultiplier??1,`${label} conversion multiplier`,false);
 return {...row,conversionMultiplier:multiplier};
}
const unitFamily=(row:Data)=>String(row.baseUnitCode||row.code||'').toUpperCase();
/** Convert from the entered unit to the fuel's canonical master unit. */
function unitFactor(g:Graph,inputUnitId:string|undefined,fuel:Data,label:string){
 const target=unit(g,fuel.unitId,`${fuel.name} unit`),source=unit(g,inputUnitId,`${label} unit`);
 if(!source)return 1; // Existing clients that omit units retain their canonical-unit behavior.
 if(!target)return source.conversionMultiplier;
 const from=String(source.dimension||''),to=String(target.dimension||'');
 if(from===to){if(unitFamily(source)!==unitFamily(target))throw new BadRequestException(`${label} unit is incompatible with the fuel's master unit`);return source.conversionMultiplier/target.conversionMultiplier;}
 const density=Number(fuel.density);
 if(!((from==='mass'&&to==='volume')||(from==='volume'&&to==='mass')))throw new BadRequestException(`${label} unit is incompatible with the fuel's master unit`);
 if(!(density>0&&Number.isFinite(density)))throw new BadRequestException(`${fuel.name} needs a positive density for this unit conversion`);
 return from==='mass'?source.conversionMultiplier/(density*target.conversionMultiplier):source.conversionMultiplier*density/target.conversionMultiplier;
}
function validPriceBasisFields(price:Data){
 const lpg=positiveRecordValue(price.lpgPricePerKg,'LPG price',false);
 const netoff=positiveRecordValue(price.internalNetOffPerKg??0,'Internal LPG discount');
 if(netoff>lpg)throw new BadRequestException('Internal LPG discount cannot exceed LPG price');
 positiveRecordValue(price.liquidTransportPerUnit??0,'Liquid fuel transport');
 positiveRecordValue(price.maintenancePercent??0,'Maintenance percentage');
 return {lpg,netoff};
}
function applyRules(parts:Data,values:Data,rule?:Data){
 const result={...parts};
 for(const configured of rule?.rules||[]){
  const code=configured.factorCode;
  if(!(code in result))throw new BadRequestException('Unsupported score factor: '+code);
  const value=values[code];let points=Number(result[code]);
  if(configured.conditionType==='bands'){
   const band=(configured.bands||[]).find((b:Data)=>{const t=Number(b.threshold);switch(b.comparison){case '>=':return Number(value)>=t;case '>':return Number(value)>t;case '<=':return Number(value)<=t;case '<':return Number(value)<t;case '=':return String(value)===String(b.threshold);default:throw new BadRequestException('Unknown score comparison');}});
   points=band?Number(band.points):Number(configured.parameters?.defaultPoints??0);
  }else if(configured.conditionType==='mapping'){const mapped=configured.parameters?.mapping?.[String(value)];points=mapped!=null?Number(mapped):(code==='fuelFit'?Number(result[code]):Number(configured.parameters?.defaultPoints??0));}
  else if(configured.conditionType==='fixed')points=Number(configured.parameters?.points??0);
  else throw new BadRequestException('Unsupported score conditionType');
  if(!Number.isFinite(points)||points<0||points>Number(configured.maximumPoints))throw new BadRequestException('Score points exceed configured limits');
  result[code]=points;
 }
 return result;
}
export function calculate(g:Graph,input:Data):Data{
 const asOfDate=String(input.asOfDate||today(g.timezone));
 const type=g.get('master:lead-types',input.leadTypeId).code;
 const rules=g.list('priority-rules').filter(r=>r.leadTypeId===input.leadTypeId);
 const rule=effectivePrice(rules,asOfDate);
 const high=Number(rule?.highThreshold??70),medium=Number(rule?.mediumThreshold??45);
 const band=(score:number)=>score>=high?'High':score>=medium?'Medium':'Low';
 if(type==='retail'){
  const price=effectivePrice(g.list('price-bases'),asOfDate);
  const cylTypes=g.list('master:cylinder-types');
  let monthlyRevenue=new Decimal(0),monthlyMargin=new Decimal(0),cylinders=new Decimal(0);
  for(const line of input.cylinderLines||[]){
   const rawQty=line.quantityPerMonth??line.cylindersPerMonth??line.quantity;
   if(missing(rawQty))throw new BadRequestException('Retail quantity per month is required');
   const quantity=numeric({q:rawQty},'q','Retail quantity per month',{min:0})!;
   let cylTypeId=line.cylinderTypeId;
   if(!cylTypeId&&line.cylinderType){
    const target=String(line.cylinderType).trim().toLowerCase();
    const matched=cylTypes.find((c:Data)=>String(c.name||'').trim().toLowerCase()===target||String(c.code||'').trim().toLowerCase()===target||String(c.name||'').toLowerCase().includes(target));
    cylTypeId=matched?.id;
   }
   const p=price?.cylinderPrices?.find((x:Data)=>x.cylinderTypeId===cylTypeId);
   if(!p)throw new BadRequestException(`No cylinder price covers ${asOfDate}`);
   const defaultPrice=positiveRecordValue(p.sellingPrice,'Cylinder selling price');
   const margin=positiveRecordValue(p.marginPerCylinder,'Cylinder margin');
   const rawOurPrice=line.ourPrice!==undefined&&line.ourPrice!==''&&Number(line.ourPrice)>0?line.ourPrice:(line.sellingPrice!==undefined&&Number(line.sellingPrice)>0?line.sellingPrice:undefined);
   const ourPrice=rawOurPrice!==undefined?numeric({p:rawOurPrice},'p','Retail selling price',{min:0})!:defaultPrice;
   const rawDiscount=line.ourDiscount??line.offeredDiscount;
   const discount=rawDiscount!==undefined&&rawDiscount!==''?numeric({d:rawDiscount},'d','Retail discount',{min:0})!:0;
   if(discount>margin)throw new BadRequestException('Retail discount cannot exceed the configured cylinder margin');
   monthlyRevenue=monthlyRevenue.plus(new Decimal(quantity).mul(ourPrice));
   monthlyMargin=monthlyMargin.plus(new Decimal(quantity).mul(margin-discount));cylinders=cylinders.plus(quantity);
  }
  const low=new Decimal(rule?.retailMarginZeroPoint??10000),upper=new Decimal(rule?.retailMarginFullPoint??500000);
  if(!upper.gt(low))throw new BadRequestException('Invalid score range');
  const score=Math.max(0,Math.min(100,Math.round(monthlyMargin.minus(low).div(upper.minus(low)).mul(100).toNumber())));
  return {score,priorityBand:band(score),thresholds:{high,medium},monthlyRevenue:monthlyRevenue.toFixed(2),annualRevenue:monthlyRevenue.mul(12).toFixed(2),cylinderQuantity:cylinders.toString(),priceBasisId:price?.id,monthlyMargin:monthlyMargin.toFixed(2),annualMargin:monthlyMargin.mul(12).toFixed(2)};
 }
 if(type==='teaas'){
  const eqMaster=g.list('master:equipment-types');
  let heat=0,bill=0,steamKgPerHour=0,steamTonnesPerMonth=0,nonSteamKcalPerMonth=0;
  for(const line of input.thermalEquipment||[]){
   const eq=(line.equipmentTypeId?eqMaster.find((x:Data)=>x.id===line.equipmentTypeId):undefined)||{code:'',name:line.otherName||line.name||''};
   const specs=line.specifications&&typeof line.specifications==='object'?line.specifications:{};
   const specsText=typeof specs.specs==='string'?specs.specs:'';
   const parsedSteamMatch=/steam\s+([\d,.]+)\s*kg\/hr/i.exec(specsText);
   const rawSteam=line.steamKgPerHour!==undefined&&line.steamKgPerHour!==''?line.steamKgPerHour:(parsedSteamMatch?parsedSteamMatch[1]:undefined);
   const rawHeat=line.heatKcalPerHour!==undefined&&line.heatKcalPerHour!==''?line.heatKcalPerHour:line.heatLoadKcalPerHr;
   const kgph=rawSteam!==undefined?numeric({v:rawSteam},'v','Steam kg per hour',{min:0})??0:0;
   const kcalph=rawHeat!==undefined?numeric({v:rawHeat},'v','Heat kcal per hour',{min:0})??0:0;
   const eqLabel=`${eq.code||''} ${eq.name||''} ${line.otherName||''}`;
   const steam=eq.code==='boiler'||(/boiler|steam/i.test(eqLabel)&&!(kcalph>0&&kgph===0))||(kgph>0&&kcalph===0);
   const rawHours=line.hoursPerDay??specs.hoursPerDay;
   const rawDays=line.workingDaysPerMonth??specs.daysPerMonth??specs.workingDaysPerMonth;
   const hours=rawHours!==undefined&&rawHours!==''?numeric({v:rawHours},'v','Equipment hours per day',{min:0,max:24})??0:0;
   const days=rawDays!==undefined&&rawDays!==''?numeric({v:rawDays},'v','Equipment working days per month',{min:0,max:31,integer:true})??0:0;
   const k=steam?(kgph>0?kgph*600:kcalph):kcalph;
   heat+=k;
   const work=hours*days;
   if(steam){
    const effectiveKgph=kgph>0?kgph:(kcalph>0?kcalph/600:0);
    steamKgPerHour+=effectiveKgph;
    steamTonnesPerMonth+=effectiveKgph*work/1000;
   }else{
    nonSteamKcalPerMonth+=k*work;
   }
  }
  const steamTariff=numeric(input,'steamTariff','Steam tariff',{min:0})??0;
  const heatTariff=numeric(input,'heatTariff','Heat tariff',{min:0})??0;
  bill=(steamTariff>0?steamTonnesPerMonth*steamTariff:0)+(heatTariff>0?(nonSteamKcalPerMonth/1000)*heatTariff:0);
  const q=numeric(input,'currentFuelQuantity','Current fuel quantity',{min:0}),p=numeric(input,'currentFuelPrice','Current fuel price',{min:0});
  if((q===undefined)!==(p===undefined))throw new BadRequestException('Current fuel quantity and price must be provided together');
  const cost=q!==undefined&&p!==undefined?q*p:undefined;
  const hasCurrentCost=cost!==undefined&&cost>0;
  const hasProposedBill=bill>0;
  const explicitZeroPair=cost===0&&bill===0;
  // V101 reference rule (tcalc): savings require BOTH current fuel expenditure AND valid proposed TEaaS billing.
  // Never treat existing monthly fuel cost as 100% savings when equipment heat/steam demand or tariff is missing.
  const savings=hasCurrentCost&&hasProposedBill?cost!-bill:(explicitZeroPair?0:null);
  const fuel:Data=input.fuelId?(g.list('master:fuels').find((x:Data)=>x.id===input.fuelId)||{}):{name:input.fuelName||''};
  const fuelFit=fuel.scorePoints!=null?Number(fuel.scorePoints):defaultFuelFitPoints(fuel);
  const designation=String(input.designation||'');
  const contact=(/MD|Managing|Director|Owner|Proprietor|Partner|CEO|Chairman|GM|General Manager|Plant Head|President|VP/i.test(designation)?8:/Manager|Engineer|Head|Supervisor|Incharge|In-charge|Chef|Officer/i.test(designation)?5:2)+(input.contactName?4:0)+(input.email?3:0);
  const stage:Data=input.stageId?(g.list('master:lead-stages').find((x:Data)=>x.id===input.stageId)||{points:2}):{points:2};
  const parts={heatLoad:!heat?0:heat>=3e6?30:heat>=1.5e6?25:heat>=7.5e5?18:heat>=3e5?10:4,savings:savings===null?0:savings>=5e5?20:savings>=3e5?16:savings>=1.5e5?12:savings>=5e4?7:savings>0?3:0,fuelFit,contact:Math.min(15,contact),stage:Number(stage.points||0)};
  const configured=applyRules(parts,{heatLoad:heat,savings,fuelFit:fuel.code||input.fuelId,contact,stage:stage.code},rule);
  const score=Object.values(configured).reduce((a:number,b:any)=>a+Number(b),0);
  return {
   heatKcalPerHour:heat,
   steamKgPerHour,
   currentFuelCost:hasCurrentCost?cost!.toFixed(2):(cost===0?'0.00':null),
   monthlyBill:hasProposedBill||explicitZeroPair?bill.toFixed(2):null,
   monthlySavings:savings===null?null:savings.toFixed(2),
   annualSavings:savings===null?null:(savings*12).toFixed(2),
   score,
   priorityBand:band(score),
   thresholds:{high,medium},
   parts:configured,
  };
 }
 const price=requirePriceBasis(g,asOfDate),{lpg,netoff}=validPriceBasisFields(price);
 if(!input.fuelId)throw new BadRequestException('Select a fuel before calculating an industrial estimate');
 const fuel=g.get('master:fuels',input.fuelId),fp=price.fuelPrices?.find((x:Data)=>x.fuelId===input.fuelId);
 const customerPrice=numeric(input,'customerFuelPrice','Customer fuel price',{min:0})??(fp?positiveRecordValue(fp.benchmarkPrice,'Fuel benchmark price',false):undefined);
 if(customerPrice===undefined)throw new BadRequestException('Fuel price missing from the effective price basis; enter a customer price or configure this fuel for the requested date');
 const daily=numeric(input,'dailyConsumption','Daily consumption',{min:0}),max=numeric(input,'dailyConsumptionMax','Maximum daily consumption',{min:0})??daily;
 if(daily===undefined||daily<=0)throw new BadRequestException('Daily consumption must be greater than zero');
 if(max===undefined||max<daily)throw new BadRequestException('Maximum daily consumption must be greater than or equal to minimum daily consumption');
 const workingDays=numeric(input,'workingDaysPerMonth','Working days per month',{min:1,max:31,integer:true})??30;
 const hours=numeric(input,'operatingHoursPerDay','Operating hours per day',{min:Number.EPSILON,max:24});
 const dailyBase=(daily+max)/2*unitFactor(g,input.dailyUnitId,fuel,'Daily consumption');
 const monthlyRaw=numeric(input,'monthlyConsumption','Monthly consumption',{min:0});
 if(monthlyRaw!==undefined&&monthlyRaw<=0)throw new BadRequestException('Monthly consumption must be greater than zero when provided');
 const monthly=monthlyRaw===undefined?dailyBase*workingDays:monthlyRaw*unitFactor(g,input.monthlyUnitId||input.dailyUnitId,fuel,'Monthly consumption');
 if(!(monthly>0&&Number.isFinite(monthly)))throw new BadRequestException('Monthly consumption must be greater than zero');
 const factor=Number(fp?.conversionFactorOverride??fuel.lpgConversionFactor);
 if(!(factor>0&&Number.isFinite(factor)))throw new BadRequestException('Fuel conversion factor must be greater than zero');
 const transport=positiveRecordValue(price.liquidTransportPerUnit??0,'Liquid fuel transport');
 const maintenance=positiveRecordValue(price.maintenancePercent??0,'Maintenance percentage');
 const adder=positiveRecordValue(fp?.adderPerUnit??0,'Fuel adder');
 const liquid=(customerPrice+transport)*(1+maintenance/100)+adder,lpgUnit=(lpg-netoff)*factor;
 const savingPerUnit=liquid-lpgUnit,saving=savingPerUnit*monthly,kg=monthly*factor;
 const dailyLitres=dailyBase,lpgKgPerDay=dailyLitres*factor;
 const fuelUnitCode=fuel.unitId?g.get('master:units',fuel.unitId).code:'unit';
 const scoreParts={volume:kg>=75000?30:kg>=50000?25:kg>=25000?18:kg>=10000?10:kg>0?4:0,savings:saving>=500000?20:saving>=300000?16:saving>=150000?12:saving>=50000?7:saving>0?3:0,fuelFit:fuel.scorePoints!=null?Number(fuel.scorePoints):defaultFuelFitPoints(fuel),contact:(/MD|Director|Owner|GM|Plant Head/i.test(input.designation||'')?8:/Manager|Engineer/i.test(input.designation||'')?5:2)+(input.phone?4:0)+(input.email?3:0),stage:Number(input.stageId?g.get('master:lead-stages',input.stageId).points||0:2)};
 const configured=applyRules(scoreParts,{volume:kg,savings:saving,fuelFit:fuel.code,contact:scoreParts.contact,stage:input.stageId?g.get('master:lead-stages',input.stageId).code:'New'},rule);
 const score=Object.values(configured).reduce((a:number,b:any)=>a+Number(b),0);
 const co2AvoidedKg=monthly*Number(fuel.co2Factor||0)-kg*2.9816;
 const fuelCo2Baseline=monthly*Number(fuel.co2Factor||0);
 const co2ReductionPercent=fuelCo2Baseline>0?(co2AvoidedKg/fuelCo2Baseline)*100:null;
 const fuelKey=normalizeFuelKeyCode(fuel.code,fuel.name);
 const sharedSizing=proposalSizing({dailyConsumption:dailyLitres,operatingHoursPerDay:hours,fuelId:fuel.id,fuelCode:fuelKey,priceBasisId:price.id,equipment:input.equipment},g,asOfDate);
 const cylKg=Number(sharedSizing?.cylKg||425);
 return {dailyConsumptionBase:dailyBase,monthlyConsumptionBase:monthly,lpgKgPerMonth:kg,monthlySavings:saving.toFixed(2),annualSavings:(saving*12).toFixed(2),hourlySavings:hours?(savingPerUnit*dailyLitres/hours).toFixed(2):null,co2AvoidedKg,co2ReductionPercent,fuelName:fuel.name,fuelUnitCode,customerFuelPrice:customerPrice,fuelAllInCostPerUnit:liquid,lpgEquivalentCostPerUnit:lpgUnit,savingPerUnit,savingPercent:liquid?savingPerUnit/liquid*100:0,liquidFuelPerDay:dailyLitres,liquidFuelPerHour:hours?dailyLitres/hours:null,lpgKgPerDay:lpgKgPerDay,lpgKgPerHour:hours?lpgKgPerDay/hours:null,cylindersPerDay:lpgKgPerDay/cylKg,sizing:sharedSizing,lpgConversionFactor:factor,score,priorityBand:band(score),thresholds:{high,medium},parts:configured,priceBasisId:price.id};
}

function proposalUnitFactor(g:Graph,unitId:string|undefined,fuel:Data,label:string){
 const selected=unit(g,unitId,label);if(!selected)return 1;
 if(selected.dimension==='volume'&&unitFamily(selected)==='L')return selected.conversionMultiplier;
 if(selected.dimension==='volume')throw new BadRequestException(`${label} must use a litre-based unit for the proposal engine`);
 if(selected.dimension==='mass'){
  const density=Number(fuel.density);if(!(density>0&&Number.isFinite(density)))throw new BadRequestException(`${fuel.name} needs a positive density for a mass-to-volume conversion`);
  return selected.conversionMultiplier/density;
 }
 throw new BadRequestException(`${label} must use a mass or volume unit`);
}
function proposalDate(g:Graph){return today(g.timezone);}
function quoteValid(q:Data,date:string){return (!q.validFrom||q.validFrom<=date)&&(!q.validUntil||q.validUntil>=date);}
function compatibleUnit(g:Graph,aId:string|undefined,bId:string|undefined,label:string){
 const a=unit(g,aId,`${label} unit`),b=unit(g,bId,`${label} unit`);
 if(!a||!b)throw new BadRequestException(`${label} must have a defined unit`);
 if(String(a.dimension||'')!==String(b.dimension||'')||unitFamily(a)!==unitFamily(b))throw new BadRequestException(`${label} uses incompatible units`);
 return a.conversionMultiplier/b.conversionMultiplier;
}
function currencyKey(g:Graph,id:any){
 if(missing(id))return '';
 const row=g.list('master:currencies').find(x=>x.id===id||x.code===id);
 return String(row?.code||id).toUpperCase();
}
function proposalBoq(g:Graph,input:Data,date:string){
 const orgCurrency=String(g.setting('organisation').currency||'').toUpperCase();
 const warnings:string[]=[];
 const usedCurrencies=new Set<string>();
 const rawBoq=Array.isArray(input.boq)&&input.boq.length&&!(input.boqLines&&input.boqLines.length)
  ? input.boq.map((r:Data)=>({
      item:String(r.item||'').trim(),
      qty:String(r.qty??'1 No.'),
      amount:Number(String(r.amount??0).replace(/[^0-9.-]/g,''))||0,
      gst:Number(String(r.gst??18).replace(/[^0-9.]/g,''))===5?5:18,
    })).filter((r:Data)=>r.item||r.amount>0)
  : [];
 if(rawBoq.length)return {lines:rawBoq,warnings};
 const lines=(input.boqLines||[]).map((line:Data)=>{
  const item=g.get('items',line.itemId),itemUnitId=item.unitId;
  const quantity=numeric(line,'quantity','BOQ quantity',{min:0});
  if(quantity===undefined)throw new BadRequestException(`BOQ quantity is required for ${item.name}`);
  const lineUnitId=line.unitId||itemUnitId;
  if(!lineUnitId)throw new BadRequestException(`BOQ unit is required for ${item.name}`);
  compatibleUnit(g,lineUnitId,itemUnitId,'BOQ item');
  const manual=numeric(line,'unitPrice','Manual BOQ unit price',{min:0});
  let basePrice:number,quote:Data|undefined,priceCurrency=orgCurrency||'UNSPECIFIED';
  if(manual!==undefined){basePrice=manual;}
  else if(line.vendorQuoteId){
   quote=g.get('quotes',line.vendorQuoteId);
   if(quote.itemId!==item.id)throw new BadRequestException(`Selected quote does not belong to ${item.name}`);
   if(!quoteValid(quote,date))throw new BadRequestException(`Selected quote is not valid on ${date}`);
   const multiplier=compatibleUnit(g,lineUnitId,quote.unitId||itemUnitId,'Selected quote');
   basePrice=positiveRecordValue(quote.unitPrice,'Selected quote unit price')*multiplier;
   priceCurrency=currencyKey(g,quote.currencyId)||orgCurrency||'UNSPECIFIED';
  }else{
   const candidates=g.list('quotes').filter(q=>q.itemId===item.id&&quoteValid(q,date));
   const valid=candidates.map(q=>({q,multiplier:compatibleUnit(g,lineUnitId,q.unitId||itemUnitId,'Quote')}));
   const currencies=new Set(valid.map(({q})=>currencyKey(g,q.currencyId)||orgCurrency||'UNSPECIFIED'));
   if(currencies.size>1)throw new BadRequestException(`Valid quotes for ${item.name} use incompatible currencies; select a quote or resolve currency first`);
   const chosen=valid.sort((a,b)=>Number(a.q.unitPrice)*a.multiplier-Number(b.q.unitPrice)*b.multiplier)[0];
   if(chosen){quote=chosen.q;basePrice=positiveRecordValue(quote.unitPrice,'Quote unit price')*chosen.multiplier;priceCurrency=currencyKey(g,quote.currencyId)||orgCurrency||'UNSPECIFIED';}
   else if(item.purchaseCost!==undefined&&item.purchaseCost!==null)basePrice=positiveRecordValue(item.purchaseCost,'Item purchase cost')*compatibleUnit(g,lineUnitId,itemUnitId,'Item purchase cost');
   else throw new BadRequestException('No price for BOQ item '+item.name);
  }
  if(orgCurrency&&priceCurrency&&priceCurrency!==orgCurrency)throw new BadRequestException(`BOQ price for ${item.name} is in ${priceCurrency}, but the organisation currency is ${orgCurrency}`);
  usedCurrencies.add(priceCurrency||'UNSPECIFIED');
  const freight=quote?positiveRecordValue(quote.freightAmount??0,'Quote freight'):0;
  if(quote&&freight>0&&!quote.freightIncluded)warnings.push(`BOQ price for ${item.name} excludes quote freight; freight has not been added to the estimate.`);
  const taxId=line.taxRateId||quote?.gstRateId||item.gstRateId;
  const tax=taxId?positiveRecordValue(g.get('master:tax-rates',taxId).percent,'Tax rate'):18;
  if(tax>100)throw new BadRequestException('Tax rate cannot exceed 100 percent');
  return {item:item.name,qty:String(quantity),amount:quantity*basePrice,gst:tax};
 });
 if(usedCurrencies.size>1)throw new BadRequestException('BOQ lines use incompatible currencies; convert them to one organisation currency before calculating');
 return {lines,warnings};
}
function normalizeFuelKeyCode(c?:string|null,n?:string|null){
 const s=`${c||''} ${n||''}`.toUpperCase();
 if(/TYRE|PYROLYSIS/.test(s))return 'TYRE';
 if(/\bLDO\b|LIGHT.?DIESEL/.test(s))return 'LDO';
 if(/\bHSD\b|HIGH.?SPEED.?DIESEL/.test(s))return 'HSD';
 if(/\bFO\b|FURNACE/.test(s))return 'FO';
 return String(c||'FO').toUpperCase();
}
export function sizingSettingsFromMasters(g?:Graph,asOfDate?:string,selectedPriceBasis?:Data){
 const settings:Data={...PE.DEFAULT_SETTINGS,factor:{...PE.DEFAULT_SETTINGS.factor},preheat:{...PE.DEFAULT_SETTINGS.preheat}};
 if(!g)return settings;
 const date=asOfDate||today(g.timezone);
 const price=selectedPriceBasis||effectivePrice(g.list('price-bases'),date);
 const fuels=g.list('master:fuels');
 for(const f of fuels){
  const fk=normalizeFuelKeyCode(f.code,f.name);
  if(Number(f.lpgConversionFactor)>0)settings.factor[fk]=Number(f.lpgConversionFactor);
 }
 if(price){
  for(const fp of price.fuelPrices||[]){
   const f=fuels.find(x=>x.id===fp.fuelId);
   if(!f)continue;
   const fk=normalizeFuelKeyCode(f.code,f.name);
   if(Number(fp.conversionFactorOverride??f.lpgConversionFactor)>0)settings.factor[fk]=Number(fp.conversionFactorOverride??f.lpgConversionFactor);
   if(fp.adderPerUnit!=null&&Number.isFinite(Number(fp.adderPerUnit)))settings.preheat[fk]=Number(fp.adderPerUnit);
  }
  if(price.liquidTransportPerUnit!=null&&Number.isFinite(Number(price.liquidTransportPerUnit)))settings.transport=Number(price.liquidTransportPerUnit);
  if(price.maintenancePercent!=null&&Number.isFinite(Number(price.maintenancePercent)))settings.maintPct=Number(price.maintenancePercent);
  if(Number(price.cylinderCapacityKg)>0)settings.cylKg=Number(price.cylinderCapacityKg);
  if(Number(price.vaporiserRatingKgPerHr)>0)settings.vaporiserUnit=Number(price.vaporiserRatingKgPerHr);
  if(Number(price.kgLpgPerTonneMix)>0)settings.kgLpgPerTonneMix=Number(price.kgLpgPerTonneMix);
  if(Number(price.maxConnectedStorageKg)>0)settings.maxStorageKg=Number(price.maxConnectedStorageKg);
  if(Number(price.storageDays)>0)settings.storeDays=Number(price.storageDays);
 }
 if(!settings.cylKg){
  const cylTypes=g.list('master:cylinder-types');
  const bulkCyl=cylTypes.find(c=>Number(c.capacityKg||c.weightKg)>=400||/425|450/i.test(String(c.name||c.code||'')));
  const cap=Number(bulkCyl?.capacityKg||bulkCyl?.weightKg||0);
  if(cap>0)settings.cylKg=cap;
 }
 const sizingCfg=g.setting('proposal-sizing');
 if(Number(sizingCfg?.cylKg)>0)settings.cylKg=Number(sizingCfg.cylKg);
 if(Number(sizingCfg?.vaporiserUnit)>0)settings.vaporiserUnit=Number(sizingCfg.vaporiserUnit);
 if(Number(sizingCfg?.kgLpgPerTonneMix)>0)settings.kgLpgPerTonneMix=Number(sizingCfg.kgLpgPerTonneMix);
 if(Number(sizingCfg?.maxStorageKg)>0)settings.maxStorageKg=Number(sizingCfg.maxStorageKg);
 if(Number(sizingCfg?.storeDays)>0)settings.storeDays=Number(sizingCfg.storeDays);
 return settings;
}
export function proposalSizing(input:Data,g?:Graph,asOfDate?:string){
 const daily=numeric(input,'dailyConsumption','Daily consumption',{min:0}),hours=numeric(input,'operatingHoursPerDay','Operating hours per day',{min:0,max:24});
 if(daily!==undefined&&daily<=0)throw new BadRequestException('Daily consumption must be greater than zero when provided');
 if(hours!==undefined&&hours<=0)throw new BadRequestException('Operating hours per day must be greater than zero when provided');
 const selectedPriceBasis=g&&input.priceBasisId?g.get('price-bases',input.priceBasisId):undefined;
 const resolvedFuel=g&&input.fuelId?g.get('master:fuels',input.fuelId):null;
 const resolvedFuelCode=resolvedFuel?normalizeFuelKeyCode(resolvedFuel.code,resolvedFuel.name):normalizeFuelKeyCode(input.fuelCode||'FO','');
 const masterSettings=sizingSettingsFromMasters(g,asOfDate,selectedPriceBasis);
 const mergedSettings={
  ...masterSettings,
  ...(input.settings||{}),
  factor:{...masterSettings.factor,...(input.settings?.factor||{})},
  preheat:{...masterSettings.preheat,...(input.settings?.preheat||{})},
 };
 const items=Array.isArray(input.items)?input.items:(Array.isArray(input.equipment)?input.equipment.map((line:Data)=>({
  eq:line.eq||(/dryer|asphalt/i.test(String(line.otherName||line.name||''))?'dryerdrum':'other'),
  other:line.otherName||line.name||'',
  qty:Number(line.qty||line.specifications?.qty||1),
  cap:numeric(line,'capacity','Equipment capacity',{min:0}),
  unit:line.unit||line.specifications?.unit||'',
 })):undefined);
 const sized=PE.sizing({industry:input.industry,plantType:input.plantType,dailyL:daily,hours,fuel:resolvedFuelCode,items,equipment:input.equipment},mergedSettings);
 return {...sized,fuelCode:resolvedFuelCode,effectiveSettings:mergedSettings};
}
export function calculateProposal(g:Graph,input:Data){
 const date=proposalDate(g),plant=input.plantTypeId?g.get('master:plant-types',input.plantTypeId):null;
 const industry=plant?.industryId?g.get('master:industries',plant.industryId):null;
 const fuel=g.get('master:fuels',input.fuelId),selected=input.priceBasisId?g.get('price-bases',input.priceBasisId):requirePriceBasis(g,date);
 if(selected.effectiveFrom>date)throw new BadRequestException(`Selected price basis is not effective by proposal date ${date}`);
 validPriceBasisFields(selected);
 const normalizeFuelKey=(c?:string|null,n?:string|null)=>{const s=`${c||''} ${n||''}`.toUpperCase();if(/TYRE|PYROLYSIS/.test(s))return 'TYRE';if(/\bLDO\b|LIGHT.?DIESEL/.test(s))return 'LDO';if(/\bHSD\b|HIGH.?SPEED.?DIESEL/.test(s))return 'HSD';if(/\bFO\b|FURNACE/.test(s))return 'FO';return String(c||'').toUpperCase();};
 const code=normalizeFuelKey(fuel.code,fuel.name);
 if(!PE.FUELS[code])throw new BadRequestException('Original proposal engine supports FO, LDO, HSD and TYRE fuels');
 const records=g.list('price-bases').filter(p=>p.effectiveFrom<=selected.effectiveFrom).sort(sortLatest);
 const monthlyRecords=new Map<string,Data>();
 for(const row of records){const key=String(row.effectiveFrom).slice(0,7);if(!monthlyRecords.has(key))monthlyRecords.set(key,row);}
 const prices=[...monthlyRecords.values()].map(p=>{
  const row:Data={month:p.effectiveFrom.slice(0,7),date:p.effectiveFrom,LPG:Number(p.lpgPricePerKg)};
  for(const fp of p.fuelPrices||[]){const f=g.get('master:fuels',fp.fuelId);row[normalizeFuelKey(f.code,f.name)]=Number(fp.benchmarkPrice);}
  return row;
 });
 const masterSizing=sizingSettingsFromMasters(g,date,selected);
 const factor:Data={...masterSizing.factor},preheat:Data={...masterSizing.preheat};
 for(const fp of selected.fuelPrices||[]){const f=g.get('master:fuels',fp.fuelId);const fk=normalizeFuelKey(f.code,f.name);factor[fk]=Number(fp.conversionFactorOverride??f.lpgConversionFactor);preheat[fk]=Number(fp.adderPerUnit??0);}
 const items=(input.equipment||[]).map((line:Data)=>{const eq=line.equipmentTypeId?g.get('master:equipment-types',line.equipmentTypeId):null;if(!eq&&!String(line.otherName||'').trim())throw new BadRequestException('Equipment needs a mapped equipment type or an Other name');const capacity=numeric(line,'capacity','Equipment capacity',{min:0});const specQty=Number(line.specifications?.qty||1);return {eq:eq&&PI.EQ[eq.code||'']?eq.code:'other',other:line.otherName||eq?.name,qty:Number.isFinite(specQty)&&specQty>0?specQty:1,cap:capacity,unit:line.capacityUnitId?g.get('master:units',line.capacityUnitId).code:(line.specifications?.unit||''),make:line.make||''};});
 const boqResult=proposalBoq(g,input,date),boq=boqResult.lines;
 const dailyInput=numeric(input,'dailyConsumption','Daily consumption',{min:0}),monthlyInput=numeric(input,'monthlyConsumption','Monthly consumption',{min:0});
 if(dailyInput!==undefined&&dailyInput<=0)throw new BadRequestException('Daily consumption must be greater than zero when provided');
 if(monthlyInput!==undefined&&monthlyInput<=0)throw new BadRequestException('Monthly consumption must be greater than zero when provided');
 const days=numeric(input,'workingDaysPerMonth','Working days per month',{min:1,max:31,integer:true})??30;
 const hours=numeric(input,'operatingHoursPerDay','Operating hours per day',{min:Number.EPSILON,max:24});
 const conversion=proposalUnitFactor(g,input.consumptionUnitId,fuel,'Consumption');
 const daily=dailyInput===undefined?0:dailyInput*conversion,monthly=monthlyInput===undefined?daily*days:monthlyInput*conversion;
 const customerFuelPrice=numeric(input,'customerFuelPrice','Customer fuel price',{min:0});
 const cylinders=numeric(input,'cylinderCountOverride','Cylinder count override',{min:0,integer:true});
 const vaporisers=numeric(input,'vaporiserCountOverride','Vaporiser count override',{min:0,integer:true});
 if(cylinders!==undefined&&cylinders!==0&&cylinders%2!==0)throw new BadRequestException('Cylinder count override must be zero or an even number for paired manifolds');
 const installDays=numeric(input,'installationDays','Installation days',{min:0,integer:true})??numeric(input,'installDays','Installation days',{min:0,integer:true});
 const discountVal=numeric(input,'discount','LPG discount',{min:0})??Number(selected.internalNetOffPerKg||0);
 const indHint=String(input.industry||plant?.name||'').trim();
 const resolvedIndustry=industry&&PI.IND[industry.code||'']?industry.code:(/asphalt|hot\s*mix/i.test(indHint)?'asphalt':(/pharma|bulk\s*drug/i.test(indHint)?'pharma':(/agro|rice|food/i.test(indHint)?'food':'other')));
 const inp={company:input.companyName,shortName:input.shortName||input.companyName,address:input.address||'',attention:input.attention||'',industry:resolvedIndustry,industryOther:indHint||'Industrial',items,fuel:code,dailyL:daily,monthlyL:monthly,hours:hours??0,customerPrice:customerFuelPrice??'',discount:discountVal,installDays:installDays??PE.DEFAULT_SETTINGS.installDays,cylinders:cylinders??'',vaporisers:vaporisers??'',boq:boq.length?boq:[{item:'BOQ prices not supplied',qty:'',amount:0,gst:18}],date,model:input.model||'teaas'};
 const transportVal=selected.liquidTransportPerUnit!==undefined&&selected.liquidTransportPerUnit!==null?Number(selected.liquidTransportPerUnit):masterSizing.transport;
 const maintVal=selected.maintenancePercent!==undefined&&selected.maintenancePercent!==null?Number(selected.maintenancePercent):masterSizing.maintPct;
 const result=PE.compute(inp,prices,{...masterSizing,factor,preheat,transport:transportVal,maintPct:maintVal,discount:discountVal});
 if(!result.ok)throw new BadRequestException({code:'CALCULATION_INPUT_INVALID',message:'Proposal inputs incomplete',fields:result.errors});
 const sizing=result.sizing,capacityWarnings:string[]=[];
 if(sizing.dailyKg>0&&result.cylinders*PE.CYL_KG<sizing.dailyKg*sizing.storeDays)capacityWarnings.push(`Cylinder storage covers ${(result.cylinders*PE.CYL_KG/sizing.dailyKg).toFixed(2)} days, below the ${sizing.storeDays}-day sizing target.`);
 const warnings=[...result.warnings,...capacityWarnings,...boqResult.warnings];
 const defaultBoq=PE.defaultBoq(inp,result.cylinders,result.vaporisers,installDays??PE.DEFAULT_SETTINGS.installDays);
 const effectiveSettings={...masterSizing,factor,preheat,transport:transportVal,maintPct:maintVal,discount:discountVal,installDays:installDays??PE.DEFAULT_SETTINGS.installDays};
 return {engine:'Original HTML proposal engine',priceBasisId:selected.id,fuelCode:code,fuelName:fuel.name,sizing:{...sizing,factor:factor[code]??sizing?.factor,fuelCode:code},effectiveSettings,cylinders:result.cylinders,vaporisers:result.vaporisers,manifolds:result.manifolds,monthlyLpgKg:result.emissions.monthlyKg,co2AvoidedTonnesPerYear:result.emissions.co2YearT,co2ReductionPercent:Number.isFinite(Number(result.emissions.pct?.co2))?Number(result.emissions.pct.co2):null,savingsComparison:result.tableA,historicalPeriodsAvailable:result.tableA?.n??0,customerPriceComparison:result.tableB,boq:boq.length?result.boq:null,defaultBoq,pricingStatus:boq.length?'priced':'incomplete',warnings,paybackMonths:boq.length?result.payback:null};
}
