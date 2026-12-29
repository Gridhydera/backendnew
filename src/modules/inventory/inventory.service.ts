import {BadRequestException,ConflictException} from '@nestjs/common';
import Decimal from 'decimal.js';
import {Graph,required,positive,finite,today,changedVersion} from '../../common/graph';
import {Data,RecordRow} from '../../common/types';
const D=(v:any)=>new Decimal(v||0);
export function stock(g:Graph,itemId:string,warehouseId?:string,excludeId?:string){
 let on=D(0),reserved=D(0),transit=D(0),receipts=D(0),cost=D(0);
 const serials:Record<string,Data>={};
 const moves=g.list('inventory-movements').filter(m=>m.id!==excludeId).sort((a,b)=>(a.effectiveAt||a.createdAt).localeCompare(b.effectiveAt||b.createdAt));
 for(const m of moves)for(const line of m.lines||[]){
  if(line.itemId!==itemId)continue;const q=D(line.quantity),inside=!warehouseId||warehouseId===m.warehouseId;
  if(m.status==='posted'){
   if(['open','grn','ret','adj'].includes(m.type)&&inside)on=on.plus(q);
   if(['open','grn'].includes(m.type)){receipts=receipts.plus(q);cost=cost.plus(q.mul(line.unitCost||0));}
   if(m.type==='xfer'&&warehouseId){if(warehouseId===m.sourceWarehouseId)on=on.minus(q);if(warehouseId===m.destinationWarehouseId)on=on.plus(q);}
  }
  if(m.type==='issue'&&inside){
   if(m.status==='approved')reserved=reserved.plus(q);
   if(['dispatched','delivered'].includes(m.status))on=on.minus(q);
   if(m.status==='dispatched')transit=transit.plus(q);
  }
  if(['posted','dispatched','delivered'].includes(m.status))for(const serial of line.serialNumbers||[])serials[serial]={serialNumber:serial,itemId,location:m.type==='issue'?(m.status==='delivered'?'customer:'+m.leadId:'transit'):m.type==='xfer'?m.destinationWarehouseId:m.type==='adj'&&q.lt(0)?'gone':m.warehouseId,movementId:m.id};
 }
 return {itemId,warehouseId:warehouseId||null,onHand:on.toString(),reserved:reserved.toString(),available:on.minus(reserved).toString(),inTransit:transit.toString(),averageCost:receipts.gt(0)?cost.div(receipts).toFixed(2):'0.00',serials:Object.values(serials).filter(x=>!warehouseId||x.location===warehouseId)};
}
function checkLines(g:Graph,m:Data,forDispatch=false){
 const seen=new Set<string>();
 const hasSerialTracked=(m.lines||[]).some((l:any)=>g.get('items',l.itemId).serialTracked&&(['grn','open','ret','xfer','adj'].includes(m.type)||forDispatch));
 const allSerials=hasSerialTracked?g.list('items').flatMap(item=>stock(g,item.id).serials):[];
 const combined:Record<string,Decimal>={};
 for(const l of m.lines){
  const item=g.get('items',l.itemId);const qty=finite(l.quantity);if(m.type!=='adj'&&qty<=0)throw new BadRequestException('Quantity must be positive');
  combined[l.itemId]=(combined[l.itemId]||D(0)).plus(qty);
  if(m.type==='grn')positive(l.unitCost,'unitCost');
  if(item.serialTracked&&(['grn','open','ret','xfer','adj'].includes(m.type)||forDispatch)){
   const serials=(l.serialNumbers||[]).map((s:string)=>s.trim().toUpperCase());
   if(serials.length!==Math.abs(qty))throw new BadRequestException('Serial count must equal quantity');
   for(const s of serials){
    if(!s||seen.has(s))throw new BadRequestException('Duplicate or empty serial number');
    seen.add(s);const existing=allSerials.find(x=>x.serialNumber===s);
    const source=m.sourceWarehouseId||m.warehouseId;
    if(forDispatch||m.type==='xfer'||m.type==='adj'&&qty<0){if(!existing||existing.itemId!==l.itemId||existing.location!==source)throw new ConflictException('Serial is not at the source warehouse');}
    else if(existing&&!['gone','customer:'+m.leadId].includes(existing.location))throw new ConflictException('Serial already exists in stock');
   }
   l.serialNumbers=serials;
  }
 }
 for(const [id,qty] of Object.entries(combined)){
  const source=m.sourceWarehouseId||m.warehouseId;
  if(m.type==='xfer'||m.type==='issue'||m.type==='adj'&&qty.lt(0)){
   const need=m.type==='adj'?qty.negated():qty;
   if(need.gt(stock(g,id,source,m.id).available))throw new ConflictException('Insufficient available stock');
  }
 }
}
const DOC_PREFIX:Record<string,string>={open:'OPN',grn:'GRN',issue:'ISS',xfer:'XFR',adj:'ADJ',ret:'RET'};
function nextDocNumber(g:Graph,type:string){
 const prefix=DOC_PREFIX[type]||String(type||'MOV').toUpperCase().slice(0,3);
 const existing=g.list('inventory-movements',undefined,true).filter(x=>x.type===type);
 let max=0;
 for(const x of existing){
  const m=String(x.documentNumber||'').match(new RegExp(`^${prefix}-(\\d+)$`,'i'));
  if(m)max=Math.max(max,Number(m[1]));
 }
 return `${prefix}-${String(Math.max(max,existing.length)+1).padStart(4,'0')}`;
}
export function createMovement(g:Graph,type:string,b:Data){
 required(b,'lines');if(!Array.isArray(b.lines)||!b.lines.length)throw new BadRequestException('At least one line required');
 if(type==='xfer'){required(b,'sourceWarehouseId','destinationWarehouseId');if(b.sourceWarehouseId===b.destinationWarehouseId)throw new BadRequestException('Warehouses must differ');g.get('warehouses',b.sourceWarehouseId);g.get('warehouses',b.destinationWarehouseId);}
 else{required(b,'warehouseId');g.get('warehouses',b.warehouseId);}
 if(type==='grn'){required(b,'vendorId');g.get('vendors',b.vendorId);}
 if(type==='issue'){required(b,'leadId');g.get('leads',b.leadId);}
 if(['open','adj'].includes(type))required(b,'reason');
 if(type==='ret'){
  required(b,'issueId');const issue=g.get('inventory-movements',b.issueId);
  if(issue.status!=='delivered')throw new BadRequestException('Return requires delivered issue');
  for(const l of b.lines){const sent=issue.lines.filter((x:Data)=>x.itemId===l.itemId).reduce((n:number,x:Data)=>n+Number(x.quantity),0);const returned=g.list('inventory-movements').filter(x=>x.type==='ret'&&x.issueId===issue.id&&!['cancelled','rejected'].includes(x.status)).flatMap(x=>x.lines).filter(x=>x.itemId===l.itemId).reduce((n,x)=>n+Number(x.quantity),0);if(positive(l.quantity)>sent-returned)throw new ConflictException('Return exceeds remaining delivered quantity');}
  b.leadId=issue.leadId;
 }
 const manager=['Admin','Manager'].includes(g.actor.roleCode);
 const m={...b,type,documentNumber:b.documentNumber||nextDocNumber(g,type),status:type==='issue'?(manager?'approved':'requested'):(manager?'posted':'pending'),ownerId:g.actor.employeeId||g.actor.id,effectiveAt:new Date().toISOString()};
 if(manager||type==='grn')checkLines(g,m);
 return g.create('inventory-movements',m);
}
export function inventoryAction(g:Graph,id:string,action:string,b:Data){
 const m=g.get('inventory-movements',id);changedVersion(m,b);
 if(action==='cancel'){if(m.createdBy!==g.actor.id)g.approval('inventory');if(!['requested','pending','approved'].includes(m.status))throw new ConflictException('Cannot cancel this state');return g.update(m,{status:'cancelled',reason:b.reason},false);}
 g.approval('inventory');
 if(action==='approve'){if(!['requested','pending'].includes(m.status))throw new ConflictException('Already decided');checkLines(g,m);return g.update(m,{status:m.type==='issue'?'approved':'posted',approvedBy:g.actor.id,approvedAt:new Date().toISOString()},false);}
 if(action==='reject'){required(b,'reason');if(!['requested','pending'].includes(m.status))throw new ConflictException('Cannot reject this state');return g.update(m,{status:'rejected',rejectionReason:b.reason,approvedBy:g.actor.id},false);}
 if(action==='dispatch'){
  if(m.type!=='issue'||m.status!=='approved')throw new ConflictException('Approve issue before dispatch');
  required(b,'vehicleNumber','driverName');
  for(let i=0;i<m.lines.length;i++)if(b.serialSelections?.[i])m.lines[i].serialNumbers=b.serialSelections[i];
  checkLines(g,m,true);
  const value=m.lines.reduce((a:number,l:Data)=>a+Number(l.quantity)*Number(stock(g,l.itemId).averageCost),0);
  if(value>=50000&&!/^\d{12}$/.test(String(b.ewayBillNumber||'').replace(/ /g,'')))throw new BadRequestException('This configured dispatch rule requires a 12-digit e-way bill number');
  return g.update(m,{status:'dispatched',dispatch:{...b,at:new Date().toISOString(),by:g.actor.id},challanNumber:'DC-'+m.id.slice(0,8).toUpperCase(),lines:m.lines},false);
 }
 if(action==='deliver'){
  if(m.status!=='dispatched')throw new ConflictException('Dispatch before delivery');required(b,'receiverName');if(!b.photoFileId&&!b.signatureFileId)throw new BadRequestException('Photo or signature required');
  return g.update(m,{status:'delivered',proofOfDelivery:{...b,at:new Date().toISOString(),by:g.actor.id}},false);
 }
 throw new BadRequestException('Unsupported inventory action');
}
