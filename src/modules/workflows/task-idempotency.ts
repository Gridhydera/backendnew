import {BadRequestException,ConflictException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {Graph} from '../../common/graph';
import {Data,RecordRow} from '../../common/types';
// StoreService serializes writes per organization. Hashes live on the task resource;
// no schema migration, external cache, or title-based deduplication is needed.
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
export function createTaskOnce(g:Graph,body:Data,key:unknown,create:(g:Graph,body:Data)=>RecordRow){
 if(key===undefined)return create(g,body);
 if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{16,128}$/.test(key))throw new BadRequestException('Invalid Idempotency-Key');
 const keyHash=hash(g.actor.id+':'+key),payloadHash=hash(JSON.stringify(canonical(body)));
 const prior=g.list('tasks',undefined,true).find(task=>task.idempotencyKeyHash===keyHash);
 if(prior){
  if(prior.idempotencyPayloadHash!==payloadHash)throw new ConflictException('This submission key was already used with different task values');
  if(prior.deletedAt)throw new ConflictException('The original task was deleted; start a new task to create another');
  return prior;
 }
 return create(g,{...body,idempotencyKeyHash:keyHash,idempotencyPayloadHash:payloadHash});
}
