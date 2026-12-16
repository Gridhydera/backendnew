import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Graph} from '../src/common/graph';
import {Actor,Operation} from '../src/common/types';
import {saveLead} from '../src/modules/leads/leads.service';
import {execute} from '../src/modules/workflows/engine';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';

const op=(method:string,path:string):Operation=>(catalogue.endpoints as any[]).find(x=>x.path===`/api/v1${path}`&&x.method===method) as Operation;

test('Phase 4 RBAC: Admin, Test Employee (own), and Gaurav Manager (team) enforce module & record isolation',()=>{
 const admin:Actor={id:'u-admin',organizationId:'org-1',employeeId:'e-admin',roleCode:'Admin',fullName:'Admin'};
 const g=new Graph([],admin);
 const office=g.create('offices',{name:'HQ',active:true});
 const roleEmp=g.create('roles',{code:'TestEmployee',name:'Test Employee',permissions:[
  {moduleCode:'today',actions:['read'],scope:'own'},
  {moduleCode:'dashboard',actions:['read'],scope:'own'},
  {moduleCode:'tasks',actions:['read','write'],scope:'own'},
  {moduleCode:'leads',actions:['read','write'],scope:'own'},
 ]});
 const roleMgr=g.create('roles',{code:'Manager',name:'Manager',permissions:[
  {moduleCode:'today',actions:['read'],scope:'team'},
  {moduleCode:'dashboard',actions:['read'],scope:'team'},
  {moduleCode:'tasks',actions:['read','write'],scope:'team'},
  {moduleCode:'leads',actions:['read','write'],scope:'team'},
 ]});
 const gauravEmp=g.create('employees',{id:'e-gaurav',fullName:'Gaurav (Test Manager)',roleCode:'Manager',officeId:office.id,active:true});
 const testEmp=g.create('employees',{id:'e-test',fullName:'Test Employee',roleCode:'TestEmployee',reportingManagerId:gauravEmp.id,officeId:office.id,active:true});
 const otherEmp=g.create('employees',{id:'e-other',fullName:'Other Rep',roleCode:'TestEmployee',officeId:office.id,active:true});

 const lt=g.create('master:lead-types',{code:'ind',name:'Industrial'});
 const src=g.create('master:lead-sources',{code:'inbound',name:'Inbound'});
 g.create('master:lead-stages',{code:'New',name:'New',closesLead:false,followUpDays:3,points:2,sortOrder:1});

 const empLead=saveLead(g,{companyName:'Emp Own Co',phone:'9000000001',leadTypeId:lt.id,sourceId:src.id,ownerId:testEmp.id});
 const otherLead=saveLead(g,{companyName:'Other Rep Co',phone:'9000000002',leadTypeId:lt.id,sourceId:src.id,ownerId:otherEmp.id});

 // Test Employee sees ONLY own lead/task, blocked from Admin endpoints
 const empGraph=new Graph(g.rows,{id:'u-test',organizationId:'org-1',employeeId:testEmp.id,roleCode:roleEmp.code!,fullName:'Test Employee'});
 const empLeads=execute(empGraph,op('GET','/leads'),{},{},{}).data;
 assert.deepEqual(empLeads.map((l:any)=>l.id),[empLead.id]);
 assert.throws(()=>execute(empGraph,op('GET','/roles'),{},{},{}));
 assert.throws(()=>execute(empGraph,op('GET','/offices'),{},{},{}));
 assert.throws(()=>execute(empGraph,op('GET','/priority-rules'),{},{},{}));
 assert.throws(()=>execute(empGraph,op('POST','/masters/{masterType}'),{masterType:'fuels'},{name:'X',code:'X'},{}));

 // Gaurav Manager sees own + direct report (Test Employee), NOT unrelated Other Rep, and blocked from Admin endpoints
 const mgrGraph=new Graph(g.rows,{id:'u-gaurav',organizationId:'org-1',employeeId:gauravEmp.id,roleCode:roleMgr.code!,fullName:'Gaurav (Test Manager)'});
 const mgrLeads=execute(mgrGraph,op('GET','/leads'),{},{},{}).data;
 assert.deepEqual(mgrLeads.map((l:any)=>l.id),[empLead.id]);
 assert.ok(!mgrLeads.some((l:any)=>l.id===otherLead.id));
 assert.throws(()=>execute(mgrGraph,op('GET','/users'),{},{},{}));
 assert.throws(()=>execute(mgrGraph,op('PUT','/roles/{id}/permissions'),{id:roleEmp.id},{permissions:[]},{}));

 // Admin sees all leads and Admin endpoints
 const adminLeads=execute(g,op('GET','/leads'),{},{},{}).data;
 assert.equal(adminLeads.length,2);
 assert.ok(execute(g,op('GET','/roles'),{},{},{}).data.length>=2);
});
