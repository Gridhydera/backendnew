import {config} from 'dotenv';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {PrismaService} from '../src/database/prisma.service';

config({path:resolve(__dirname,'../.env')});

const id=(organizationId:string,kind:string,code:string)=>createHash('sha256').update(`grid:${organizationId}:${kind}:${code}`).digest('hex').slice(0,32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,'$1-$2-$3-$4-$5');
const defaults=[
 ['master:visit-outcomes','positive-commercial-pending','Positive — technical agreement, commercial pending',1],
 ['master:visit-outcomes','positive-ready-proposal','Positive — ready for proposal',2],
 ['master:visit-outcomes','neutral-more-information','Neutral — more information needed',3],
 ['master:visit-outcomes','customer-not-available','Customer not available',4],
 ['master:visit-outcomes','negative-not-interested','Negative — not interested',5],
 ['master:next-step-types','send-revised-teaas-commercial','Send revised commercial with 7-year TEaaS',0],
 ['master:next-step-types','send-quotation','Send quotation',1],
 ['master:next-step-types','schedule-technical-meeting','Schedule technical meeting',2],
 ['master:next-step-types','arrange-site-survey','Arrange detailed site survey',3],
 ['master:next-step-types','follow-up-purchase-order','Follow up on purchase order',4],
 ['master:next-step-types','customer-to-revert','Customer to revert',5],
 ['master:next-step-types','close-lead-not-interested','Close lead — not interested',6],
 ['master:next-step-types','other','Other (write below)',7],
] as const;

async function main(){
 const email=process.env.ADMIN_EMAIL?.trim().toLowerCase();
 if(!email)throw new Error('ADMIN_EMAIL is required to locate the existing organisation.');
 const prisma=new PrismaService();await prisma.$connect();
 try{
  const admin=await prisma.user.findUnique({where:{email}});
  if(!admin)throw new Error('The configured Admin account was not found.');
  let inserted=0;
  await prisma.$transaction(async tx=>{
   for(const [kind,code,name,sortOrder] of defaults){
    const existing=await tx.resource.findFirst({where:{organizationId:admin.organizationId,kind,code}});
    if(existing)continue;
    await tx.resource.create({data:{
     id:id(admin.organizationId,kind,code),organizationId:admin.organizationId,kind,code,
     active:true,data:{name,active:true,sortOrder},createdBy:admin.id,updatedBy:admin.id,
    }});
    inserted++;
   }
  });
  console.log(`Added ${inserted} missing visit workflow master options; existing Admin values were preserved.`);
 }finally{await prisma.$disconnect();}
}

main().catch(error=>{console.error(error instanceof Error?error.message:'Visit workflow master seeding failed.');process.exitCode=1;});
