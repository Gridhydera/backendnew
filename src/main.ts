import 'reflect-metadata';
import 'dotenv/config';
import {NestFactory} from '@nestjs/core';
import {SwaggerModule,DocumentBuilder} from '@nestjs/swagger';
import {Catch,ExceptionFilter,ArgumentsHost,HttpException} from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import {randomUUID} from 'node:crypto';
import {AppModule} from './app.module';
import {PrismaService} from './database/prisma.service';
import {preventPublicApiCaching} from './common/api-cache';
import {compressJsonResponses} from './common/compression';
function startupErrorDetails(error:any){
 const cause=error?.cause||error;
 const raw=String(cause?.message||error?.message||'Unknown startup error');
 const message=raw.replace(/(?:mysql|mariadb):\/\/[^\s'"`]+/gi,'[DATABASE_URL redacted]').replace(/\b(password|user(?:name)?)\s*[:=]\s*[^,\s]+/gi,'$1=[redacted]');
 return {name:cause?.name||error?.name||'Error',code:cause?.code||error?.code||cause?.errno||'UNKNOWN',message};
}
@Catch()
class Errors implements ExceptionFilter{
 catch(error:any,host:ArgumentsHost){
  const ctx=host.switchToHttp(),req=ctx.getRequest(),res=ctx.getResponse();
  const status=error instanceof HttpException?error.getStatus():error.code==='P2002'?409:error.code?.startsWith('P1')?503:500;
  const details=error instanceof HttpException?error.getResponse():{code:status===409?'CONFLICT':'INTERNAL_ERROR',message:status===409?'Record already exists':'Request could not be completed'};
  res.status(status).json({error:typeof details==='string'?{message:details}:details,requestId:req.requestId});
 }
}
export async function bootstrap(){
 try {
  const {readZohoConfig,getZohoConfigDiagnostics}=await import('./modules/auth/zoho-oidc.service');
  const diag=getZohoConfigDiagnostics(readZohoConfig());
  const modeLabel=diag.mode==='organization_jit'?'organization-verified JIT':'legacy login';
  console.info(`[startup] Zoho OAuth mode: ${modeLabel} (configured=${diag.configured})`);
  if(!diag.configured)console.warn('[startup] Zoho OAuth is not fully configured:',JSON.stringify({mode:diag.mode,missing:diag.missing,invalid:diag.invalid}));
 }
 catch(error:any){ throw new Error(error?.message||'Authentication configuration is invalid'); }
 const app=await NestFactory.create(AppModule,{logger:['log','error','warn'],rawBody:true});
 app.use('/api/v1',preventPublicApiCaching);
 app.use('/api/v1',compressJsonResponses);
 app.use(cookieParser());app.use(helmet({crossOriginResourcePolicy:{policy:'cross-origin'}}));app.useGlobalFilters(new Errors());
 const origins=(process.env.CORS_ORIGINS||'http://localhost:3000').split(',').map(x=>x.trim());
 app.enableCors({origin:origins,credentials:true});
 const buckets=new Map<string,{count:number,until:number}>();
 app.use((req:any,res:any,next:any)=>{
  req.requestId=randomUUID();res.setHeader('X-Request-ID',req.requestId);
  if(req.headers.origin&&!origins.includes(req.headers.origin)&&!['GET','HEAD','OPTIONS'].includes(req.method))return res.status(403).json({error:{message:'Origin not allowed'}});
  if(req.path==='/api/v1/auth/login'){
   const key=req.ip||'unknown',now=Date.now(),old=buckets.get(key);
   const bucket=old&&old.until>now?old:{count:0,until:now+60000};bucket.count++;buckets.set(key,bucket);
   if(bucket.count>10)return res.status(429).json({error:{message:'Too many login attempts'}});
   if(buckets.size>10000)for(const [k,v] of buckets)if(v.until<now)buckets.delete(k);
  }
  next();
 });
 if(process.env.ENABLE_API_DOCS!=='false'){
  const config=new DocumentBuilder().setTitle('Grid CRM backend').setVersion('1.0').addCookieAuth('grid_session').build();
  const document=SwaggerModule.createDocument(app,config);
  SwaggerModule.setup('api/docs',app,document);
 }
 app.enableShutdownHooks();
 try{
  const db=app.get(PrismaService);
  await db.$queryRaw`SELECT 1`;
  console.info('[startup] Database connected.');
  const orgs=await db.organization.findMany({select:{id:true}});
  for(const org of orgs){
   const count=await db.resource.count({where:{organizationId:org.id,kind:'proposal-templates',deletedAt:null}});
   if(count===0){
    const indLt=await db.resource.findFirst({where:{organizationId:org.id,kind:'master:lead-types',code:'ind',deletedAt:null},select:{id:true}});
    const existingCode=await db.resource.findFirst({where:{organizationId:org.id,kind:'proposal-templates',code:'DEFAULT-IND'}});
    if(!existingCode){
     try{
      await db.resource.create({data:{id:randomUUID(),organizationId:org.id,kind:'proposal-templates',code:'DEFAULT-IND',version:1,createdBy:'system',updatedBy:'system',data:{name:'Standard Industrial LPG Conversion Proposal',leadTypeId:indLt?.id||null,active:true,sections:[{key:'cover',title:'Cover & Executive Summary',enabled:true},{key:'fuel_savings',title:'Fuel Cost & Savings Analysis',enabled:true},{key:'sizing',title:'LPG Installation Sizing',enabled:true},{key:'boq',title:'Equipment Scope & Commercials',enabled:true},{key:'terms',title:'Terms & Conditions',enabled:true}],terms:'Standard Clear Energy commercial terms apply.',branding:{company:'Clear Energy',tagline:'Clean industrial heating'}}}});
      console.info(`[startup] Initialized default proposal template for org ${org.id}`);
     }catch(err:any){if(err?.code!=='P2002')throw err;}
    }
   }
  }
 }catch(error){
  console.error('[startup] Database connection failed. API is not ready. Check DATABASE_URL and database availability.');
  console.error('[startup] Database probe error:',JSON.stringify(startupErrorDetails(error)));
  await app.close();
  throw new Error('Database startup check failed');
 }
 try{
  await app.listen(Number(process.env.PORT||4000),process.env.HOST||'127.0.0.1');
  console.info(`[startup] API ready at ${await app.getUrl()}`);
 }catch{
  console.error('[startup] API failed to start listening. Check HOST and PORT.');
  await app.close();
  throw new Error('API listen failed');
 }
 return app;
}
if(require.main===module)bootstrap().catch((error)=>{console.error('[startup] Backend startup failed. API is not ready.',JSON.stringify(startupErrorDetails(error)));process.exitCode=1;});
