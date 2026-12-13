import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {PATH_METADATA,METHOD_METADATA} from '@nestjs/common/constants';
import {featureModules} from '../src/generated-modules';
import {MODULE_METADATA} from '@nestjs/common/constants';
import 'reflect-metadata';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';
import {bodyDefinition,validateBody} from '../src/common/input';
import {zonedTime} from '../src/common/clock';
test('all catalogue method/path pairs have concrete Nest controller routes',()=>{
 const methods:Record<number,string>={0:'GET',1:'POST',2:'PUT',3:'DELETE',4:'PATCH',5:'ALL',6:'OPTIONS',7:'HEAD'};
 const found=new Set<string>();
 for(const module of featureModules){
  for(const controller of Reflect.getMetadata(MODULE_METADATA.CONTROLLERS,module)||[]){
   const prefix=Reflect.getMetadata(PATH_METADATA,controller);
   for(const key of Object.getOwnPropertyNames(controller.prototype)){
    const fn=controller.prototype[key];if(typeof fn!=='function')continue;
    const route=Reflect.getMetadata(PATH_METADATA,fn),method=Reflect.getMetadata(METHOD_METADATA,fn);
    if(route===undefined||method===undefined)continue;
    const p=('/'+prefix+'/'+route).replace(/:([A-Za-z0-9]+)/g,'{$1}');
    found.add(methods[method]+' '+p);
   }
  }
 }
 assert.equal(found.size,catalogue.endpoints.length);
 for(const operation of catalogue.endpoints)assert.ok(found.has(operation.method+' '+operation.path),operation.path);
});
test('location batch DTO validates nested fields and blocks forged employee identity',()=>{
 const operation=catalogue.endpoints.find(o=>o.path==='/api/v1/field/location-batches')!;
 const payload={points:[{timestamp:'2026-12-13T10:00:00Z',latitude:17.3,longitude:78.5}]};
 assert.equal(validateBody(operation,payload).points.length,1);
 assert.throws(()=>validateBody(operation,{...payload,employeeId:'other-user'}));
 assert.throws(()=>validateBody(operation,{points:[{timestamp:'x',latitude:100,longitude:0}]}));
});
test('timezone scheduling uses organisation time',()=>{assert.equal(zonedTime('2026-12-13','10:00','Asia/Kolkata'),'2026-12-13T04:30:00.000Z');});
