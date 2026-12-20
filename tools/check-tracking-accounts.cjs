require('dotenv').config();
const {PrismaService}=require('../src/database/prisma.service.ts');
const db=new PrismaService();
(async()=>{const rows=await db.user.findMany({select:{roleCode:true,employeeId:true,active:true}});console.log(JSON.stringify(rows.map(r=>({role:r.roleCode,hasEmployee:!!r.employeeId,active:r.active}))));await db.$disconnect()})().catch(async e=>{console.error(e.name);await db.$disconnect();process.exitCode=1});
