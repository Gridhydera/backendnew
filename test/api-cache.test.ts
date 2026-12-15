import {test} from 'node:test';
import assert from 'node:assert/strict';
import {preventPublicApiCaching} from '../src/common/api-cache';

test('API responses receive private no-store headers before the route runs',()=>{
 const headers=new Map<string,string>();
 let continued=false;
 preventPublicApiCaching({} as any,{setHeader:(name:string,value:string)=>headers.set(name,value)} as any,()=>{continued=true});
 assert.equal(headers.get('Cache-Control'),'private, no-store');
 assert.equal(continued,true);
});
