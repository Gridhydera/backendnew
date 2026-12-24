import {Graph} from '../../common/graph';
import {Data} from '../../common/types';
export const LEAD_EXPORT_COLUMNS=['Lead','Company','Type','Owner','State','City','Stage','Fuel','MonthlyConsumption','ConsumptionUnit','FuelPrice','MonthlySavings','AnnualSavings','HeatLoadKcalPerHour','SteamKgPerHour','MonthlyBill','SteamTariff','HeatTariff','BiomassType','TenureYears','Score','Priority','FollowUpDate','Phone','Email'];
export function leadExportRows(g:Graph,rows:Data[]):Data[]{
 const label=(kind:string,id:any)=>g.list(kind).find(row=>row.id===id)?.name||g.list(kind).find(row=>row.id===id)?.fullName||'';
 return rows.map(row=>{
  const calc=row.calculation||{},fuel=g.list('master:fuels').find(fuel=>fuel.id===row.fuelId);
  return {Lead:row.code||row.id,Company:row.companyName,Type:label('master:lead-types',row.leadTypeId),Owner:label('employees',row.ownerId),State:label('master:states',row.stateId),City:row.city,Stage:label('master:lead-stages',row.stageId),Fuel:label('master:fuels',row.fuelId),MonthlyConsumption:calc.monthlyConsumptionBase??row.monthlyConsumption,ConsumptionUnit:calc.fuelUnitCode||label('master:units',fuel?.unitId||row.monthlyUnitId),FuelPrice:row.customerFuelPrice,MonthlySavings:calc.monthlySavings,AnnualSavings:calc.annualSavings,HeatLoadKcalPerHour:calc.heatKcalPerHour??null,SteamKgPerHour:calc.steamKgPerHour??null,MonthlyBill:calc.monthlyBill??null,SteamTariff:row.steamTariff??null,HeatTariff:row.heatTariff??null,BiomassType:label('master:biomass-types',row.biomassTypeId),TenureYears:row.tenureYears??null,Score:row.score,Priority:row.priorityBand,FollowUpDate:row.followUpDate,Phone:row.phone,Email:row.email};
 });
}
