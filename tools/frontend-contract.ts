import fs from 'node:fs';
import catalogue from '../docs/Grid-Backend-API-Catalog.json';
import {bodyDefinition} from '../src/common/input';
const operations=catalogue.endpoints.map(op=>({...op,body:bodyDefinition(op),params:[...op.path.matchAll(/\{([^}]+)\}/g)].map(m=>m[1])}));
const masters=Object.fromEntries(Object.keys(catalogue.masterTypes).map(type=>[type,bodyDefinition(catalogue.endpoints.find(o=>o.method==='POST'&&o.path==='/api/v1/masters/{masterType}')!,type)]));
fs.writeFileSync(process.argv[2]||'frontend-contract.json',JSON.stringify({operations,masters},null,2));
