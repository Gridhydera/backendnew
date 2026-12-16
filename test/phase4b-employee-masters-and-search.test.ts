import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Graph} from '../src/common/graph';
import {Actor,Operation} from '../src/common/types';
import {saveLead} from '../src/modules/leads/leads.service';
import {masterRequest} from '../src/modules/masters/masters.service';
import {execute} from '../src/modules/workflows/engine';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';

const op=(method:string,path:string):Operation=>(catalogue.endpoints as any[]).find(x=>x.path===`/api/v1${path}`&&x.method===method) as Operation;

test('Phase 4B: Employee masters (departments, designations, employment-types) support CRUD, status, reorder, and duplicate/ref validation',()=>{
 const admin:Actor={id:'u-admin',organizationId:'org-1',employeeId:'e-admin',roleCode:'Admin',fullName:'Admin'};
 const g=new Graph([],admin);

 const dept=masterRequest(g,'POST',{masterType:'departments'},{code:'sales',name:'Sales',active:true,sortOrder:0},{},'/masters/departments');
 assert.equal(dept.name,'Sales');
 assert.throws(()=>masterRequest(g,'POST',{masterType:'departments'},{code:'sales',name:'Sales Dup',active:true},{},'/masters/departments'),/already exists/i);

 const desig=masterRequest(g,'POST',{masterType:'designations'},{code:'fse',name:'Field Sales Engineer',departmentId:dept.id,active:true,sortOrder:0},{},'/masters/designations');
 assert.equal(desig.departmentId,dept.id);
 assert.throws(()=>masterRequest(g,'POST',{masterType:'designations'},{code:'bad',name:'Bad',departmentId:'nonexistent'},{},'/masters/designations'));

 const empType=masterRequest(g,'POST',{masterType:'employment-types'},{code:'ft',name:'Full-Time',active:true,sortOrder:0},{},'/masters/employment-types');
 assert.equal(empType.name,'Full-Time');

 const toggled=masterRequest(g,'PATCH',{masterType:'employment-types',id:empType.id},{active:false,version:empType.version},{},'/masters/employment-types/'+empType.id+'/status');
 assert.equal(toggled.active,false);

 const dept2=masterRequest(g,'POST',{masterType:'departments'},{code:'ops',name:'Operations',active:true,sortOrder:1},{},'/masters/departments');
 const reordered=masterRequest(g,'PUT',{masterType:'departments'},{orderedIds:[dept2.id,dept.id]},{},'/masters/departments/order');
 assert.equal(reordered[0].id,dept2.id);
});

test('Phase 4B: Global Search enforces record-level visibility and module-level permissions across Admin, Manager, and Employee',()=>{
 const admin:Actor={id:'u-admin',organizationId:'org-1',employeeId:'e-admin',roleCode:'Admin',fullName:'Admin'};
 const g=new Graph([],admin);
 const office=g.create('offices',{name:'HQ',active:true});
 g.create('roles',{code:'ScopedEmp',name:'Scoped Employee',permissions:[
  {moduleCode:'today',actions:['read'],scope:'own'},
  {moduleCode:'dashboard',actions:['read'],scope:'own'},
  {moduleCode:'tasks',actions:['read','write'],scope:'own'},
  {moduleCode:'leads',actions:['read','write'],scope:'own'},
 ]});
 g.create('roles',{code:'ScopedMgr',name:'Scoped Manager',permissions:[
  {moduleCode:'today',actions:['read'],scope:'team'},
  {moduleCode:'dashboard',actions:['read'],scope:'team'},
  {moduleCode:'tasks',actions:['read','write'],scope:'team'},
  {moduleCode:'leads',actions:['read','write'],scope:'team'},
 ]});
 const mgr=g.create('employees',{id:'e-mgr',fullName:'Gaurav Test Manager',roleCode:'ScopedMgr',officeId:office.id,active:true});
 const emp=g.create('employees',{id:'e-emp',fullName:'Test Employee',roleCode:'ScopedEmp',reportingManagerId:mgr.id,officeId:office.id,active:true});
 const peer=g.create('employees',{id:'e-peer',fullName:'Peer Rep',roleCode:'ScopedEmp',officeId:office.id,active:true});

 const lt=g.create('master:lead-types',{code:'ind',name:'Industrial'});
 const src=g.create('master:lead-sources',{code:'inbound',name:'Inbound'});
 g.create('master:lead-stages',{code:'New',name:'New',closesLead:false,followUpDays:3,points:2,sortOrder:1});

 const empLead=saveLead(g,{companyName:'Alpha Foundry',phone:'9000000011',leadTypeId:lt.id,sourceId:src.id,ownerId:emp.id});
 const peerLead=saveLead(g,{companyName:'Alpha Peer Co',phone:'9000000012',leadTypeId:lt.id,sourceId:src.id,ownerId:peer.id});
 const secretVendor=g.create('vendors',{name:'Alpha Secret Vendor',ownerId:admin.employeeId});

 const empGraph=new Graph(g.rows,{id:'u-emp',organizationId:'org-1',employeeId:emp.id,roleCode:'ScopedEmp',fullName:'Test Employee'});
 const empResults=execute(empGraph,op('GET','/search'),{},{},{q:'Alpha'}).data;
 assert.equal(empResults.some((r:any)=>r.id===empLead.id),true);
 assert.equal(empResults.some((r:any)=>r.id===peerLead.id),false);
 assert.equal(empResults.some((r:any)=>r.id===secretVendor.id),false);

 const mgrGraph=new Graph(g.rows,{id:'u-mgr',organizationId:'org-1',employeeId:mgr.id,roleCode:'ScopedMgr',fullName:'Gaurav Test Manager'});
 const mgrResults=execute(mgrGraph,op('GET','/search'),{},{},{q:'Alpha'}).data;
 assert.equal(mgrResults.some((r:any)=>r.id===empLead.id),true);
 assert.equal(mgrResults.some((r:any)=>r.id===peerLead.id),false);
 assert.equal(mgrResults.some((r:any)=>r.id===secretVendor.id),false);

 const adminResults=execute(g,op('GET','/search'),{},{},{q:'Alpha'}).data;
 assert.equal(adminResults.some((r:any)=>r.id===empLead.id),true);
 assert.equal(adminResults.some((r:any)=>r.id===peerLead.id),true);
 assert.equal(adminResults.some((r:any)=>r.id===secretVendor.id),true);
});
