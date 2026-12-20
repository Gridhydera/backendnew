import test from 'node:test';
import assert from 'node:assert/strict';
import {Graph} from '../src/common/graph';
import {calculate,effectivePrice} from '../src/modules/leads/calculations';
import {projectLeadCalculation} from '../src/modules/leads/leads.service';
import {createTaskOnce} from '../src/modules/workflows/task-idempotency';
import {validateEmployeeHierarchy} from '../src/common/dispatcher.service';
import {csvEscape} from '../src/modules/workflows/files';
import {leadExportRows} from '../src/modules/workflows/structured-exports';
const actor={id:'actor',organizationId:'org',employeeId:null,roleCode:'Admin',fullName:'Operator'};
function fixture(){
 const g=new Graph([],actor);const type=g.create('master:lead-types',{code:'ind',name:'Industrial'}),source=g.create('master:lead-sources',{name:'Inbound'}),stage=g.create('master:lead-stages',{code:'New',name:'New',points:2});
 const litres=g.create('master:units',{code:'L',baseUnitCode:'L',dimension:'volume',conversionMultiplier:1});
 const kl=g.create('master:units',{code:'KL',baseUnitCode:'L',dimension:'volume',conversionMultiplier:1000});
 const fuel=g.create('master:fuels',{name:'Furnace Oil',unitId:litres.id,lpgConversionFactor:0.6,scorePoints:5});
 g.create('price-bases',{effectiveFrom:'2020-01-01',lpgPricePerKg:120,internalNetOffPerKg:0,liquidTransportPerUnit:0,maintenancePercent:0,fuelPrices:[{fuelId:fuel.id,benchmarkPrice:45,adderPerUnit:0}]});
 g.create('priority-rules',{leadTypeId:type.id,effectiveFrom:'2020-01-01',highThreshold:60,mediumThreshold:20,rules:Object.entries({volume:12,savings:0,fuelFit:5,contact:3,stage:2}).map(([factorCode,points])=>({factorCode,conditionType:'fixed',maximumPoints:30,parameters:{points}}))});
 const lead={companyName:'Calculation fixture',leadTypeId:type.id,sourceId:source.id,stageId:stage.id,fuelId:fuel.id,dailyConsumption:1.8,dailyConsumptionMax:2.2,dailyUnitId:kl.id,workingDaysPerMonth:26,operatingHoursPerDay:10,customerFuelPrice:45};return {g,lead};
}
test('Industrial canonical units, negative savings and configured score are consistent in read projection',()=>{
 const {g,lead}=fixture();const result=calculate(g,lead),projected=projectLeadCalculation(g,lead);
 assert.equal(result.monthlyConsumptionBase,52000);assert.equal(result.lpgKgPerMonth,31200);assert.equal(result.lpgKgPerDay,1200);assert.equal(result.lpgKgPerHour,120);assert.ok(Math.abs(result.cylindersPerDay-1200/425)<1e-9);assert.ok(Number(result.monthlySavings)<0);
 assert.equal(result.score,22);assert.equal(result.priorityBand,'Medium');assert.equal(projected.score,result.score);assert.deepEqual(projected.calculation.parts,result.parts);
});
test('Inactive/expired prices are excluded and incomplete calculations cannot retain stale scores',()=>{
 const {g,lead}=fixture();assert.equal(effectivePrice([{effectiveFrom:'2020-01-01',effectiveUntil:'2020-12-31'},{effectiveFrom:'2020-01-01',active:false}], '2026-12-18'),undefined);
 const result=projectLeadCalculation(g,{...lead,fuelId:'missing',score:66,calculation:{score:66},priorityBand:'Medium'});assert.equal(result.score,null);assert.equal(result.calculation,null);assert.equal(result.calculationStatus,'incomplete');
});
test('Task submission keys deduplicate only retries; legitimate separate tasks stay separate',()=>{
 const g=new Graph([],actor),body={title:'Actual saved task'},create=(graph:Graph,data:any)=>graph.create('tasks',data);
 const first=createTaskOnce(g,body,'request_key_00001',create),again=createTaskOnce(g,body,'request_key_00001',create);assert.equal(first.id,again.id);assert.equal(g.list('tasks').length,1);
 createTaskOnce(g,body,'request_key_00002',create);assert.equal(g.list('tasks').length,2);assert.throws(()=>createTaskOnce(g,{title:'Changed'},'request_key_00001',create));
});
test('Reporting person eligibility is independent of system role and cycles are rejected',()=>{
 const g=new Graph([],actor),member=g.create('roles',{code:'Member',permissions:[{moduleCode:'tasks',scope:'own',actions:['read']}]}),one=g.create('employees',{fullName:'One',roleId:member.id}),two=g.create('employees',{fullName:'Two',roleId:member.id});
 assert.doesNotThrow(()=>validateEmployeeHierarchy(g,one.id,{reportingManagerId:two.id}));
 assert.throws(()=>validateEmployeeHierarchy(g,one.id,{reportingManagerId:one.id}));two.reportingManagerId=one.id;assert.throws(()=>validateEmployeeHierarchy(g,one.id,{reportingManagerId:two.id}));
});
test('Structured lead export resolves names and CSV protects formula-like text without corrupting negative numbers',()=>{
 const {g,lead}=fixture();const row=leadExportRows(g,[projectLeadCalculation(g,lead)])[0];assert.equal(row.Type,'Industrial');assert.equal(row.Fuel,'Furnace Oil');assert.equal(row.MonthlyConsumption,52000);
 assert.equal(csvEscape(-123.5),'"-123.5"');assert.equal(csvEscape(' =1+1'),'"\' =1+1"');assert.equal(csvEscape('a,"b"'),'"a,""b"""');
});
