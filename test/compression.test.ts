import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {compressJsonResponses} from '../src/common/compression';

function runMiddleware(path:string,acceptEncoding?:string,statusCode=200,body:any={items:Array.from({length:100},(_,i)=>({id:i,name:'item-'+i}))}){
 return new Promise<any>(resolve=>{
  const headers:Record<string,string>={'cache-control':'private, no-store'};
  const req:any={path,headers:acceptEncoding===undefined?{}:{'accept-encoding':acceptEncoding}};
  const res:any={
   statusCode,
   headersSent:false,
   getHeader:(k:string)=>headers[k.toLowerCase()],
   setHeader:(k:string,v:string)=>{headers[k.toLowerCase()]=v;},
   json:(payload:any)=>{resolve({compressed:false,headers,payload});return res;},
   send:(buf:Buffer)=>{resolve({compressed:true,headers,buf});return res;},
  };
  compressJsonResponses(req,res,()=>res.json(body));
 });
}

test('compresses large JSON when Accept-Encoding includes gzip and preserves Cache-Control',async()=>{
 const out=await runMiddleware('/api/v1/leads/form-options','gzip, deflate');
 assert.equal(out.compressed,true);
 assert.equal(out.headers['content-encoding'],'gzip');
 assert.equal(out.headers['vary'],'Accept-Encoding');
 assert.equal(out.headers['cache-control'],'private, no-store');
 assert.equal(JSON.parse(gunzipSync(out.buf).toString('utf8')).items.length,100);
});

test('skips compression for gzip;q=0, missing Accept-Encoding, small payloads, errors, and /auth/*',async()=>{
 assert.equal((await runMiddleware('/api/v1/leads/form-options','gzip;q=0')).compressed,false);
 assert.equal((await runMiddleware('/api/v1/leads/form-options',undefined)).compressed,false);
 assert.equal((await runMiddleware('/api/v1/leads/form-options','br')).compressed,false);
 assert.equal((await runMiddleware('/api/v1/today','gzip',200,{ok:true})).compressed,false);
 assert.equal((await runMiddleware('/api/v1/leads/form-options','gzip',400)).compressed,false);
 assert.equal((await runMiddleware('/api/v1/auth/me','gzip')).compressed,false);
});
