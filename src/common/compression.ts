import type {NextFunction,Request,Response} from 'express';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';

const gzipAsync=promisify(gzip);

function acceptsGzip(header:string):boolean{
 return header.split(',').some(part=>{
  const [enc,...params]=part.trim().toLowerCase().split(';');
  if(enc!=='gzip')return false;
  const qParam=params.find(p=>p.trim().startsWith('q='));
  if(!qParam)return true;
  const q=Number(qParam.trim().slice(2));
  return Number.isFinite(q)&&q>0;
 });
}

export function compressJsonResponses(req:Request,res:Response,next:NextFunction){
 const accept=String(req.headers['accept-encoding']||'');
 if(!acceptsGzip(accept)||req.path.startsWith('/api/v1/auth/')){next();return;}
 const origJson=res.json.bind(res);
 res.json=(body:any)=>{
  if(res.headersSent||res.statusCode>=400||res.getHeader('Content-Encoding'))return origJson(body);
  const json=JSON.stringify(body);
  if(!json||Buffer.byteLength(json)<1024)return origJson(body);
  res.setHeader('Vary','Accept-Encoding');
  gzipAsync(Buffer.from(json,'utf8')).then(compressed=>{
   if(res.headersSent)return;
   res.setHeader('Content-Encoding','gzip');
   res.setHeader('Content-Type','application/json; charset=utf-8');
   res.setHeader('Content-Length',String(compressed.length));
   res.send(compressed);
  }).catch(()=>{
   if(!res.headersSent)origJson(body);
  });
  return res;
 };
 next();
}
