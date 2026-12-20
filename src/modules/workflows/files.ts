import {BadRequestException,ServiceUnavailableException} from '@nestjs/common';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import {Document,Packer,Paragraph,Table,TableRow,TableCell} from 'docx';
import JSZip from 'jszip';
import {parse} from 'csv-parse/sync';
import {Graph,required} from '../../common/graph';
import {Data} from '../../common/types';
import {canSee,redact} from './access';
import {saveLead} from '../leads/leads.service';
export const uploadDirectory=()=>path.resolve(process.env.UPLOAD_DIRECTORY||'uploads');
export function csvEscape(v:any){const s=String(v??'');const safe=typeof v!=='number'&&/^\s*[=+\-@\t\r]/.test(s)?"'"+s:s;return '"'+safe.replace(/"/g,'""')+'"';}
export async function storedFile(g:Graph,name:string,mimeType:string,bytes:Buffer){
 const filename=randomUUID();await fs.mkdir(uploadDirectory(),{recursive:true});await fs.writeFile(path.join(uploadDirectory(),filename),bytes,{flag:'wx'});
 return g.create('files',{originalName:name,mimeType,sizeBytes:bytes.length,storageName:filename,purpose:'generated',ownerId:g.actor.employeeId||g.actor.id});
}
export async function exportFile(g:Graph,name:string,rows:Data[],format:string,columns?:string[]){
 rows=redact(g,rows);
 if(format==='zip'){
  const zip=new JSZip();
  for(const childFormat of ['pdf','docx','xlsx']){
   const job=await exportFile(g,name,rows,childFormat);const file=g.get('files',job.resultFileId);
   zip.file(file.originalName,await fs.readFile(path.join(uploadDirectory(),file.storageName)));
  }
  const file=await storedFile(g,name+'.zip','application/zip',await zip.generateAsync({type:'nodebuffer'}));
  return g.create('jobs',{type:'export',status:'completed',resultFileId:file.id,progress:100,ownerId:g.actor.employeeId||g.actor.id});
 }
 if(!['csv','xlsx','pdf','docx'].includes(format))throw new BadRequestException('format must be csv, xlsx, pdf, docx or zip');
 const keys=columns||[...new Set(rows.flatMap(row=>Object.keys(row)))].filter(k=>!['storageName','encryptedCredentials','payload','bankDetails','internalNetOffPerKg','monthlyMargin','annualMargin','idempotencyKeyHash','idempotencyPayloadHash'].includes(k));
 const cell=(v:any)=>typeof v==='object'?JSON.stringify(v):v??'';
 let buffer:Buffer,mime:string;
 if(format==='csv'){buffer=Buffer.from('\ufeff'+[keys,...rows.map(row=>keys.map(k=>cell(row[k])))].map(row=>row.map(csvEscape).join(',')).join('\r\n'));mime='text/csv';}
 else if(format==='xlsx'){
  const book=new ExcelJS.Workbook();const sheet=book.addWorksheet('Data');sheet.columns=keys.map(key=>({header:key,key,width:24}));
  for(const row of rows)sheet.addRow(Object.fromEntries(keys.map(k=>[k,cell(row[k])])));
  buffer=Buffer.from(await book.xlsx.writeBuffer());mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
 }else if(format==='docx'){
  const table=new Table({rows:[new TableRow({children:keys.map(key=>new TableCell({children:[new Paragraph(key)]}))}),...rows.map(row=>new TableRow({children:keys.map(key=>new TableCell({children:[new Paragraph(String(cell(row[key])))]}))}))]});
  buffer=await Packer.toBuffer(new Document({sections:[{children:[new Paragraph(name),table]}]}));mime='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
 }else{
  const doc=new PDFDocument({margin:32,size:'A4',layout:'landscape'}),chunks:Buffer[]=[];
  const end=new Promise<Buffer>((resolve,reject)=>{doc.on('data',chunk=>chunks.push(chunk));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
  doc.fontSize(15).text(name).moveDown();doc.fontSize(8);
  for(const row of rows)doc.text(keys.map(k=>k+': '+cell(row[k])).join(' | ')).moveDown(.5);
  doc.end();buffer=await end;mime='application/pdf';
 }
 const file=await storedFile(g,name+'.'+format,mime,buffer);
 return g.create('jobs',{type:'export',status:'completed',resultFileId:file.id,progress:100,ownerId:g.actor.employeeId||g.actor.id});
}
export async function importPreview(g:Graph,root:string,b:Data){
 required(b,'fileId');const file=g.get('files',b.fileId);
 if(!canSee(g,file))throw new BadRequestException('File access denied');
 const buf=await fs.readFile(path.join(uploadDirectory(),file.storageName));let rows:Data[];
 if(file.originalName.toLowerCase().endsWith('.csv'))rows=parse(buf,{columns:true,skip_empty_lines:true,bom:true,max_record_size:100000});
 else if(file.originalName.toLowerCase().endsWith('.xlsx')){
  const book=new ExcelJS.Workbook();await book.xlsx.load(buf as any);const sheet=book.worksheets[0];if(!sheet)throw new BadRequestException('Empty workbook');
  const headers=(sheet.getRow(1).values as any[]).slice(1).map(String);rows=[];
  sheet.eachRow((row,n)=>{if(n>1)rows.push(Object.fromEntries(headers.map((h,i)=>[h,row.getCell(i+1).text])));});
 }else throw new BadRequestException('Import CSV or XLSX only');
 if(rows.length>10000)throw new BadRequestException('At most 10000 import rows');
 const mapped=rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[b.columnMappings?.[key]||key,value])));
 return g.create('import-previews',{module:root,rows:mapped,status:'preview',defaultLeadTypeId:b.defaultLeadTypeId,ownerId:g.actor.employeeId||g.actor.id,errors:mapped.flatMap((r,i)=>!r.companyName&&root==='leads'||!r.name&&root==='vendors'?[{row:i+2,error:'Name required'}]:[])});
}
export function importCommit(g:Graph,root:string,b:Data){
 const preview=g.get('import-previews',b.previewId);
 if(preview.createdBy!==g.actor.id||preview.module!==root)throw new BadRequestException('Preview access denied');
 if(preview.status!=='preview')throw new BadRequestException('Preview already committed');
 if(preview.errors.length)throw new BadRequestException({message:'Resolve import errors first',errors:preview.errors});
 if(!['skip','error'].includes(b.duplicateStrategy))throw new BadRequestException('Supported duplicate strategies are skip and error');
 const results=[];
 for(const row of preview.rows){
  const duplicate=g.list(root).find(r=>(r.companyName||r.name||'').trim().toLowerCase()===(row.companyName||row.name||'').trim().toLowerCase());
  if(duplicate){if(b.duplicateStrategy==='error')throw new BadRequestException('Duplicate record');results.push({skipped:true,id:duplicate.id});continue;}
  results.push(root==='leads'?saveLead(g,{...row,leadTypeId:row.leadTypeId||preview.defaultLeadTypeId}):g.create(root,{...row,ownerId:g.actor.employeeId||g.actor.id}));
 }
 g.update(preview,{status:'committed'},false);
 return g.create('jobs',{type:'import',status:'completed',results,ownerId:g.actor.employeeId||g.actor.id});
}
