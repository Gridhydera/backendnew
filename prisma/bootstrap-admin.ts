import {config} from 'dotenv';
import {resolve} from 'node:path';
import {PrismaService} from '../src/database/prisma.service';
import {passwordHash} from '../src/modules/auth/auth.service';
import {randomBytes,randomUUID} from 'node:crypto';

config({path:resolve(__dirname,'../.env')});
export type BootstrapDb=any;
export async function bootstrapAdmin(db:BootstrapDb,email:string,approved:boolean,password:string,promote=false){
 const normalized=email.trim().toLowerCase();
 if(!/^[^@\s]+@clearenergy\.ai$/.test(normalized))throw new Error('Email must belong to clearenergy.ai');
 const existing=await db.user.findFirst({where:{email:normalized},select:{id:true,roleCode:true,active:true}});
 if(existing){
  if(existing.roleCode==='Admin')return {status:'exists' as const,roleCode:existing.roleCode,active:existing.active};
  if(!promote)return {status:'existing_user_unchanged' as const,roleCode:existing.roleCode,active:existing.active};
  if(!approved)return {status:'would_promote' as const,roleCode:'Admin',active:existing.active};
  await db.user.update({where:{id:existing.id},data:{roleCode:'Admin'}});
  return {status:'promoted' as const,roleCode:'Admin',active:existing.active};
 }
 if(!approved)return {status:'would_create' as const,roleCode:'Admin',active:true};
 if(password&&password.length<8)throw new Error('ADMIN_PASSWORD must contain at least 8 characters when provided');
 const org=await db.organization.findFirst({select:{id:true}});
 if(!org)throw new Error('No organization exists; bootstrap will not create unrelated organization data');
 const storedHash=passwordHash(password||randomBytes(32).toString('hex'));
 await db.user.create({data:{id:randomUUID(),organizationId:org.id,email:normalized,fullName:'Grid Administrator',passwordHash:storedHash,roleCode:'Admin',active:true}});
 return {status:'created' as const,roleCode:'Admin',active:true};
}
async function main(){
 const email=process.argv.find(x=>x.startsWith('--email='))?.slice(8)||'';
 const approved=process.argv.includes('--confirm-create');
 if(!email.trim())throw new Error('Pass --email=<clearenergy.ai address>');
 const url=process.env.DATABASE_URL;
 if(!url)throw new Error('DATABASE_URL is required');
 const target=new URL(url);
 if(!['mysql:','mariadb:'].includes(target.protocol))throw new Error('DATABASE_URL must target MySQL');
 if(!['localhost','127.0.0.1','::1','[::1]'].includes(target.hostname.toLowerCase()))throw new Error('Refusing bootstrap against non-local database target');
 console.info(`[bootstrap] database target ${target.hostname}:${target.port||3306}/${decodeURIComponent(target.pathname.slice(1))}`);
 const db=new PrismaService();
 try{await db.$connect();const result=await bootstrapAdmin(db,email,approved,process.env.ADMIN_PASSWORD||'',process.argv.includes('--confirm-promote'));console.info(`[bootstrap] ${result.status}; role=${result.roleCode}; active=${result.active}`);}
 finally{await db.$disconnect();}
}
if(require.main===module)main().catch(e=>{console.error(`[bootstrap] ${e.message}`);process.exitCode=1;});
