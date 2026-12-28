import {Inject,Injectable,UnauthorizedException,BadRequestException,ForbiddenException,ServiceUnavailableException} from '@nestjs/common';
import {randomBytes,scrypt,scryptSync,timingSafeEqual,createHash,createHmac} from 'node:crypto';
import {promisify} from 'node:util';
import {PrismaService} from '../../database/prisma.service';
import {encrypt} from '../workflows/secrets';
import {Actor} from '../../common/types';
import {extractDeviceMetadata,upsertDeviceRecord} from '../notifications/expo-push.service';
import {ZohoIdentity,ZohoOidcService,REQUIRED_EMAIL_DOMAIN,generatePkcePair,isCustomDirectoryOidc,isZohoConfigured,readZohoConfig} from './zoho-oidc.service';
const scryptAsync=promisify(scrypt);
export const hashToken=(s:string)=>createHash('sha256').update(s).digest('hex');
export function passwordHash(password:string){if(password.length<8)throw new BadRequestException('Password needs at least 8 characters');const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(password,salt,64).toString('hex');}
export function passwordMatches(password:string,stored:string){try{const [salt,hash]=stored.split(':');return timingSafeEqual(Buffer.from(hash,'hex'),scryptSync(password,salt,64));}catch{return false;}}
export async function passwordMatchesAsync(password:string,stored:string){try{const [salt,hash]=stored.split(':');if(!salt||!hash)return false;const derived=(await scryptAsync(password,salt,64)) as Buffer;return timingSafeEqual(Buffer.from(hash,'hex'),derived);}catch{return false;}}
export function normalizeEmailDomain(domain:string){return String(domain||'').trim().toLowerCase().replace(/^@/,'');}
export function isValidDomainName(domain:string){return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(domain);}
export function isAllowedEmailDomain(email:string,allowedDomains:string[]){
 const parts=String(email||'').trim().toLowerCase().split('@');
 if(parts.length!==2||!parts[0]||!parts[1])return false;
 return allowedDomains.map(normalizeEmailDomain).includes(parts[1]);
}
const SIGNIN_SETTING_CODE='signin';
type OAuthStateEntry = { platform: 'APP' | 'WEB'; nonce: string; codeVerifier: string; returnTo: string; exp: number };
@Injectable()
export class AuthService{
 private readonly zoho=new ZohoOidcService();
 private readonly oauthStateStore = new Map<string, OAuthStateEntry>();
 private signInCache=new Map<string,{at:number;allowedDomains:string[];webIdleMinutes:number}>();
 constructor(@Inject(PrismaService) private readonly db:PrismaService){}
 private authConfig(){return readZohoConfig();}
 async getSignInSettings(organizationId?:string){
  const cfg=this.authConfig();
  const orgId=organizationId||'default';
  const cached=this.signInCache.get(orgId);
  if(cached&&Date.now()-cached.at<60_000)return cached;
  let allowedDomains=[REQUIRED_EMAIL_DOMAIN];
  let webIdleMinutes=cfg.defaultWebIdleMinutes;
  if(organizationId&&this.db?.resource?.findFirst){
   const row=await this.db.resource.findFirst({where:{organizationId,kind:'settings',code:SIGNIN_SETTING_CODE,deletedAt:null},select:{data:true}});
   const data=(row?.data||{}) as any;
   if(typeof data.webIdleMinutes==='number'&&data.webIdleMinutes>=5&&data.webIdleMinutes<=1440)webIdleMinutes=data.webIdleMinutes;
  }
  const entry={at:Date.now(),allowedDomains,webIdleMinutes};
  this.signInCache.set(orgId,entry);
  return entry;
 }
 async saveSignInSettings(organizationId:string,actorId:string,domains:string[],webIdleMinutes?:number){
  const clean=[...new Set((Array.isArray(domains)?domains:[]).map(normalizeEmailDomain).filter(Boolean))];
  if(!clean.length)throw new BadRequestException('Keep at least one allowed email domain');
  for(const d of clean)if(!isValidDomainName(d))throw new BadRequestException(`Invalid email domain: ${d}`);
  if(clean.some((d)=>d!==REQUIRED_EMAIL_DOMAIN))throw new BadRequestException(`Only @${REQUIRED_EMAIL_DOMAIN} accounts are allowed`);
  const current=await this.getSignInSettings(organizationId);
  const idle=webIdleMinutes!==undefined?Number(webIdleMinutes):current.webIdleMinutes;
  if(!Number.isFinite(idle)||idle<5||idle>1440)throw new BadRequestException('Web inactivity timeout must be between 5 and 1440 minutes');
  const existing=await this.db.resource.findFirst({where:{organizationId,kind:'settings',code:SIGNIN_SETTING_CODE,deletedAt:null}});
  const nextData={allowedDomains:[REQUIRED_EMAIL_DOMAIN],webIdleMinutes:Math.round(idle)};
  if(existing){
   await this.db.resource.update({where:{id:existing.id},data:{data:nextData,version:{increment:1},updatedBy:actorId}});
  }else{
   await this.db.resource.create({data:{organizationId,kind:'settings',code:SIGNIN_SETTING_CODE,createdBy:actorId,updatedBy:actorId,data:nextData}});
  }
  this.signInCache.delete(organizationId);
  await this.logAuthEvent(organizationId,actorId,'SIGNIN_SETTINGS_UPDATED',{allowedDomains:clean,webIdleMinutes:Math.round(idle)});
  return nextData;
 }
 async logAuthEvent(organizationId:string,actorId:string,actionCode:string,details:Record<string,unknown>){
  if(!this.db?.auditEvent?.create||!organizationId)return;
  try{
   await this.db.auditEvent.create({data:{organizationId,actorId:actorId||'anonymous',moduleCode:'auth',actionCode,entityId:null,changes:details as any}});
  }catch{}
 }
 signOAuthCookie(payload:Record<string,unknown>){
  const cfg=this.authConfig();
  const body=Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig=createHmac('sha256',cfg.stateSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
 }
 verifyOAuthCookie(raw?:string):Record<string,any>|null{
  if(!raw||typeof raw!=='string')return null;
  const [body,sig]=raw.split('.');
  if(!body||!sig||raw.split('.').length!==2)return null;
  const cfg=this.authConfig();
  const expected=createHmac('sha256',cfg.stateSecret).update(body).digest('base64url');
  const a=Buffer.from(sig),b=Buffer.from(expected);
  if(a.length!==b.length||!timingSafeEqual(a,b))return null;
  try{
   const parsed=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
   return typeof parsed?.exp==='number'&&parsed.exp>Date.now()?parsed:null;
  }catch{return null;}
 }
 webSessionCookieOptions(){
  const cfg=this.authConfig(),production=process.env.NODE_ENV==='production';
  return {httpOnly:true,secure:production,sameSite:production?'none' as const:'lax' as const,domain:cfg.cookieDomain,path:'/'};
 }
 private passwordLoginEnabled(){
  return process.env.ENABLE_PASSWORD_LOGIN==='true';
 }
 async publicAuthConfig(){
  const cfg=this.authConfig();
  const org=this.db?.organization?.findFirst?await this.db.organization.findFirst({select:{id:true}}):null;
  const settings=await this.getSignInSettings(org?.id);
  return {
   authMode:cfg.authMode,
   passwordLoginEnabled:this.passwordLoginEnabled(),
   zohoConfigured:isZohoConfigured(cfg),
   zohoAccountsUrl:cfg.accountsBaseUrl,
   allowedDomains:settings.allowedDomains,
   webIdleMinutes:settings.webIdleMinutes,
  };
 }
 async startZohoAuth(platform:string,returnTo:string,oidcService:ZohoOidcService=this.zoho){
  const cfg=this.authConfig();
  const state=randomBytes(16).toString('base64url');
  const nonce=randomBytes(16).toString('base64url');
  const {codeVerifier,codeChallenge}=generatePkcePair();
  const safeReturnTo=typeof returnTo==='string'&&returnTo.startsWith('/')&&!returnTo.startsWith('//')&&!/[\\\x00-\x20]/.test(returnTo)?returnTo:'/today';
  const resolvedPlatform: OAuthStateEntry['platform'] = platform === 'app' ? 'APP' : 'WEB';
  const entry: OAuthStateEntry = { platform: resolvedPlatform, nonce, codeVerifier, returnTo: safeReturnTo, exp: Date.now() + 10 * 60_000 };
  this.oauthStateStore.set(state, entry);
  if (this.oauthStateStore.size > 500) {
   const now = Date.now();
   for (const [k, v] of this.oauthStateStore) if (v.exp < now) this.oauthStateStore.delete(k);
  }
  console.info(`[zoho:start] platform=${resolvedPlatform}`);
  const cookieValue=this.signOAuthCookie({
   state,
   nonce,
   codeVerifier,
   platform:resolvedPlatform,
   returnTo:safeReturnTo,
   exp:entry.exp,
  });
  const url=await oidcService.authorizeUrl(state,nonce,codeChallenge,cfg);
  return {url,cookieValue,cfg};
 }
 async completeZohoCallback(
  query:{code?:string;state?:string;error?:string},
  oauthCookieRaw:string|undefined,
  meta:{ip?:string;userAgent?:string},
  oidcService:ZohoOidcService=this.zoho,
 ){
  const cfg=this.authConfig();
  const stateStr = typeof query.state === 'string' ? query.state : '';
  // Server-side store (primary — works regardless of cookie delivery)
  const serverEntry = stateStr ? this.oauthStateStore.get(stateStr) : undefined;
  if (serverEntry) this.oauthStateStore.delete(stateStr); // single-use
  const serverValid = !!serverEntry && serverEntry.exp > Date.now();
  // Cookie fallback (secondary)
  const cookiePayload = this.verifyOAuthCookie(oauthCookieRaw);
  const cookieValid = !!cookiePayload && cookiePayload.state === stateStr;
  // Server store wins
  const authPayload = serverValid ? serverEntry : cookieValid ? cookiePayload : null;
  const platform:'WEB'|'APP' = authPayload?.platform === 'APP' ? 'APP' : 'WEB';
  const org=this.db?.organization?.findFirst?await this.db.organization.findFirst({select:{id:true}}):null;
  const settings=await this.getSignInSettings(org?.id);
  const defaultDomain=settings.allowedDomains[0]||'clearenergy.ai';
  if(!authPayload||!stateStr||(!query.error&&typeof query.code!=='string')){
   await this.logAuthEvent(org?.id||'','anonymous','OAUTH_CALLBACK_INVALID',{provider:'zoho',platform,reason:'expired_or_invalid_state'});
   return {ok:false as const,reason:'expired',platform,domain:defaultDomain,cfg};
  }
  if(query.error){
   await this.logAuthEvent(org?.id||'','anonymous','SIGN_IN_REFUSED',{provider:'zoho',platform,reason:query.error==='access_denied'?'cancelled':'failed'});
   return {ok:false as const,reason:query.error==='access_denied'?'cancelled':'failed',platform,domain:defaultDomain,cfg};
  }
  let identity:ZohoIdentity;
  try{
   identity=await oidcService.identityFromCode(query.code!,authPayload.nonce,authPayload.codeVerifier,cfg);
  }catch(error:any){
   console.warn('[zoho:callback] OIDC token exchange or verification failed:',JSON.stringify({message:error?.message||'Unknown error',platform}));
   await this.logAuthEvent(org?.id||'','anonymous','OAUTH_CALLBACK_INVALID',{provider:'zoho',platform,reason:'token_exchange_or_verification_failed'});
   return {ok:false as const,reason:'failed',platform,domain:defaultDomain,cfg};
  }
  const checked=await this.checkZohoAccount(identity,platform,meta);
  if(!checked.ok)return {ok:false as const,reason:checked.reason,email:identity.email,platform,domain:defaultDomain,cfg};
  return {...checked,platform,returnTo:authPayload.returnTo||'/today',cfg};
 }
 async checkZohoAccount(identity:ZohoIdentity,platform:'WEB'|'APP',meta:{ip?:string;userAgent?:string}){
  const email=String(identity.email||'').trim().toLowerCase();
  const org=this.db?.organization?.findFirst?await this.db.organization.findFirst({select:{id:true}}):null;
  let user=typeof (this.db as any).$queryRaw==='function'
   ?(await (this.db as any).$queryRaw`SELECT * FROM User WHERE LOWER(email)=LOWER(${email}) LIMIT 1`)[0]||null
   :await this.db.user.findUnique({where:{email}});
  if(!user&&typeof (this.db as any).$queryRaw==='function'){
   user=(await (this.db as any).$queryRaw`SELECT * FROM User WHERE LOWER(TRIM(email))=LOWER(${email}) LIMIT 1`)[0]||null;
  }
  const orgId=user?.organizationId||org?.id||'';
  const settings=await this.getSignInSettings(orgId);
  const refuse=async(reason:'unverified'|'wrong_domain'|'not_added'|'turned_off'|'failed',userId?:string|null)=>{
   await this.logAuthEvent(orgId,userId||'anonymous','SIGN_IN_REFUSED',{provider:'zoho',platform,email,reason});
   return {ok:false as const,reason};
  };
  if(!identity.emailVerified)return refuse('unverified',user?.id);
  if(!isAllowedEmailDomain(email,settings.allowedDomains))return refuse('wrong_domain',user?.id);
  const cfg=this.authConfig();
  if(cfg.organizationId){
   if(identity.organizationId!==cfg.organizationId)return refuse('unverified',user?.id);
   if(!user){
    if(isCustomDirectoryOidc(cfg))return refuse('not_added');
    if(!org?.id)return refuse('failed');
    try{
     user=await this.db.$transaction(async(tx)=>{
      const existing=await tx.user.findUnique({where:{email}});
      if(existing)return existing;
      const employees=await tx.resource.findMany({where:{organizationId:org.id,kind:'employees',deletedAt:null},select:{id:true,active:true,data:true}});
      const matching=employees.filter((row)=>String((row.data as any)?.workEmail||'').trim().toLowerCase()===email);
      if(matching.length>1)throw new Error('Duplicate employee email');
      if(matching[0]?.active===false)throw new Error('Inactive employee');
      const roles=await tx.resource.findMany({where:{organizationId:org.id,kind:'roles',deletedAt:null}});
      const existingRole=matching[0] && roles.find((row)=>row.id===(matching[0].data as any)?.roleId);
      const roleCode=existingRole?.code || (existingRole?.data as any)?.name || cfg.defaultRoleCode;
      const role=roles.find((row)=>row.code===roleCode||(row.data as any)?.name===roleCode);
      if(!role)throw new Error('Default role is not configured');
      const fullName=String(identity.name||email).trim().slice(0,191);
      const employee=matching[0]||await tx.resource.create({data:{organizationId:org.id,kind:'employees',active:true,createdBy:'zoho-jit',updatedBy:'zoho-jit',data:{fullName,workEmail:email,roleId:role.id,roleCode,canSignIn:true}}});
      const created=await tx.user.create({data:{organizationId:org.id,email,fullName,passwordHash:passwordHash(randomBytes(32).toString('hex')),roleCode,employeeId:employee.id,active:true}});
      await tx.auditEvent.create({data:{organizationId:org.id,actorId:created.id,moduleCode:'auth',actionCode:'ZOHO_JIT_PROVISIONED',entityId:employee.id,changes:{email,roleCode}}});
      return created;
     });
    }catch(error:any){
     console.warn('[zoho:jit] Employee JIT provisioning failed:',JSON.stringify({message:error?.message||'Unknown error',organizationId:org.id}));
     user=await this.db.user.findUnique({where:{email}});
     if(!user)return refuse('failed');
    }
   }
  }else if(!user){
   return refuse('not_added');
  }
  if(!user.active||(user.lockedUntil&&user.lockedUntil>new Date()))return refuse('turned_off',user.id);
  if(user.employeeId&&this.db?.resource?.findFirst){
   const emp=await this.db.resource.findFirst({where:{id:user.employeeId,organizationId:user.organizationId,kind:'employees',deletedAt:null},select:{active:true}});
   if(!emp||emp.active===false)return refuse('turned_off',user.id);
  }
  const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
  const ttlMs=platform==='APP'?30*86400_000:settings.webIdleMinutes*60_000;
  if(platform==='APP'){
   const ticket=randomBytes(24).toString('base64url');
   await this.db.resource.create({data:{organizationId:user.organizationId,kind:'app-tickets',createdBy:user.id,updatedBy:user.id,data:{ticketHash:hashToken(ticket),userId:user.id,organizationId:user.organizationId,expiresAt:new Date(Date.now()+60_000).toISOString()}}});
   await this.logAuthEvent(user.organizationId,user.id,'SIGN_IN',{provider:'zoho',platform:'APP',email});
   return {ok:true as const,user,ticket,csrfToken:csrf,ttlMs};
  }
  await this.db.session.create({data:{userId:user.id,tokenHash:hashToken(token),csrfHash:hashToken(csrf),expiresAt:new Date(Date.now()+ttlMs)}});
  await this.logAuthEvent(user.organizationId,user.id,'SIGN_IN',{provider:'zoho',platform:'WEB',email,ip:meta.ip});
  return {ok:true as const,user,token,csrfToken:csrf,ttlMs};
 }
 async exchangeAppTicket(ticket:string,body?:Record<string,any>,headers?:Record<string,any>){
  if(!ticket||typeof ticket!=='string')throw new BadRequestException('ticket is required');
  const ticketHash=hashToken(ticket);
  const rows=await this.db.resource.findMany({where:{kind:'app-tickets',deletedAt:null}});
  const match=rows.find((r:any)=>r.data?.ticketHash===ticketHash);
  if(!match)throw new UnauthorizedException('Ticket invalid or expired');
  await this.db.resource.delete({where:{id:match.id}});
  const ticketData=(match.data||{}) as any;
  if(new Date(ticketData.expiresAt)<new Date())throw new UnauthorizedException('Ticket expired');
  const user=await this.db.user.findUnique({where:{id:ticketData.userId}});
  if(!user||!user.active||(user.lockedUntil&&user.lockedUntil>new Date()))throw new UnauthorizedException('Account disabled');
  if(ticketData.organizationId&&user.organizationId!==ticketData.organizationId)throw new UnauthorizedException('Ticket invalid or expired');
  if(!isAllowedEmailDomain(user.email,[REQUIRED_EMAIL_DOMAIN]))throw new UnauthorizedException(`Only @${REQUIRED_EMAIL_DOMAIN} accounts can sign in`);
  if(user.employeeId&&this.db?.resource?.findFirst){
   const emp=await this.db.resource.findFirst({where:{id:user.employeeId,organizationId:user.organizationId,kind:'employees',deletedAt:null},select:{active:true}});
   if(!emp||emp.active===false)throw new UnauthorizedException('Account disabled');
  }
  const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
  await this.db.session.create({data:{userId:user.id,tokenHash:hashToken(token),csrfHash:hashToken(csrf),expiresAt:new Date(Date.now()+30*86400_000)}});
  const meta=extractDeviceMetadata(body,headers);
  const nowIso=new Date().toISOString();
  if(meta.deviceId){
   await upsertDeviceRecord(this.db,{id:user.id,organizationId:user.organizationId,employeeId:user.employeeId||null,roleCode:user.roleCode,fullName:user.fullName},meta,{lastSignInAt:nowIso});
  }
  await this.logAuthEvent(user.organizationId,user.id,'SIGN_IN',{provider:'zoho',platform:meta.platform!=='unknown'?meta.platform.toUpperCase():'APP',deviceId:meta.deviceId,model:meta.model,manufacturer:meta.manufacturer,osVersion:meta.osVersion,appVersion:meta.appVersion,email:user.email});
  return {token,csrfToken:csrf};
 }
 private permissionsFromRoles(roleRows:any[],roleCode:string){
  const role=roleRows.find((row:any)=>row.code===roleCode||(row.data as any)?.name===roleCode);
  return Array.isArray((role?.data as any)?.permissions)?(role?.data as any).permissions.map((grant:any)=>({moduleCode:grant.moduleCode,actions:Array.isArray(grant.actions)?grant.actions:[],scope:grant.scope})):[];
 }
 private async identityFromUser(user:{id:string;email?:string;fullName:string;roleCode:string;employeeId:string|null;organizationId:string},prefetchedRoles?:any[]){
  const roleRows=prefetchedRoles??await this.db.resource.findMany({where:{organizationId:user.organizationId,kind:'roles',deletedAt:null},select:{code:true,data:true}});
  const {organizationId,...publicUser}=user;
  return {...publicUser,modulePermissions:this.permissionsFromRoles(roleRows,user.roleCode)};
 }
 private async identity(userId:string){
  const user=await this.db.user.findUnique({where:{id:userId},select:{id:true,email:true,fullName:true,roleCode:true,employeeId:true,organizationId:true}});
  if(!user)return null;
  return this.identityFromUser(user);
 }
 async handle(path:string,method:string,req:any,res:any){
  const body=req.body||{};
  if(path==='/auth/login'){
   if(!this.passwordLoginEnabled()){
    throw new ForbiddenException('Password sign-in is disabled; use Sign in with Zoho');
   }
   const email=String(body.email||'').trim().toLowerCase();
   const password=String(body.password||'');
   if(!email||!password)throw new BadRequestException('Email and password are required');
   const user=await this.db.user.findUnique({where:{email}});
   if(!user||!user.active||(user.lockedUntil&&user.lockedUntil>new Date())||!(await passwordMatchesAsync(password,user.passwordHash))){
    throw new UnauthorizedException('Invalid email or password');
   }
   if(user.employeeId&&this.db?.resource?.findFirst){
    const emp=await this.db.resource.findFirst({where:{id:user.employeeId,organizationId:user.organizationId,kind:'employees',deletedAt:null},select:{active:true}});
    if(!emp||emp.active===false)throw new UnauthorizedException('Account disabled');
   }
   const settings=await this.getSignInSettings(user.organizationId);
   const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
   const ttlMs=settings.webIdleMinutes*60_000;
   await this.db.session.create({data:{userId:user.id,tokenHash:hashToken(token),csrfHash:hashToken(csrf),expiresAt:new Date(Date.now()+ttlMs)}});
   await this.logAuthEvent(user.organizationId,user.id,'SIGN_IN',{provider:'password',platform:'WEB',email});
   res.cookie('grid_session',token,{...this.webSessionCookieOptions(),maxAge:ttlMs});
   return {...(await this.identityFromUser(user)),csrfToken:csrf};
  }
  if(path==='/auth/password/forgot'){
   throw new ForbiddenException('Password reset is disabled; use Sign in with Zoho');
  }
  if(path==='/auth/password/reset'){
   throw new ForbiddenException('Password reset is disabled; use Sign in with Zoho');
  }
  const actor=req.actor as Actor & {email?:string;prefetchedRoles?:any[]};
  if(path==='/auth/me'){
   const base=actor.email
    ?await this.identityFromUser({id:actor.id,email:actor.email,fullName:actor.fullName,roleCode:actor.roleCode,employeeId:actor.employeeId??null,organizationId:actor.organizationId},actor.prefetchedRoles)
    :await this.identity(actor.id);
   if(req.query?.bootstrapCsrf==='1'&&req.cookies?.grid_session&&this.db?.session?.updateMany){
    const csrfToken=randomBytes(32).toString('hex');
    await this.db.session.updateMany({where:{tokenHash:hashToken(req.cookies.grid_session)},data:{csrfHash:hashToken(csrfToken)}});
    return {...base,csrfToken};
   }
   return base;
  }
  if(path==='/auth/logout'){
   if(req.cookies?.grid_session)await this.db.session.deleteMany({where:{tokenHash:hashToken(req.cookies.grid_session)}});
   if(actor.employeeId&&(this.db as any).trackingSession?.updateMany){
    await (this.db as any).trackingSession.updateMany({where:{organizationId:actor.organizationId,employeeId:actor.employeeId,status:'active'},data:{status:'stopped',endedAt:new Date()}}).catch(()=>{});
   }
   await this.logAuthEvent(actor.organizationId,actor.id,'SIGN_OUT',{email:actor.email});
   res.clearCookie('grid_session',this.webSessionCookieOptions());
   return {loggedOut:true};
  }
  if(path==='/auth/sessions')return this.db.session.findMany({where:{userId:actor.id},select:{id:true,createdAt:true,expiresAt:true}});
  if(path==='/auth/sessions/{id}'){await this.db.session.deleteMany({where:{id:req.params.id,userId:actor.id}});return {revoked:true};}
  if(path==='/auth/password/change'){
   throw new ForbiddenException('Password change is disabled; use Sign in with Zoho');
  }
 }
 async authenticate(req:any,includeRoles=false){
  const bearer=typeof req.headers?.authorization==='string'&&req.headers.authorization.startsWith('Bearer ')?req.headers.authorization.slice(7).trim():undefined;
  const token=bearer||req.cookies?.grid_session;if(!token)throw new UnauthorizedException();
  const tokenHash=hashToken(token);
  const now=new Date();
  const isBackground=req.headers?.['x-grid-background']==='1'||includeRoles;
  if(includeRoles&&this.db?.constructor?.name==='PrismaService'&&typeof (this.db as any).$queryRaw==='function'){
   const rows=await (this.db as any).$queryRaw`SELECT s.id AS sessionId, s.expiresAt, s.csrfHash, u.id, u.email, u.fullName, u.roleCode, u.employeeId, u.organizationId, u.active, r.code AS roleRowCode, r.data AS roleData FROM Session s INNER JOIN User u ON u.id = s.userId LEFT JOIN Resource r ON r.organizationId = u.organizationId AND r.kind = 'roles' AND r.deletedAt IS NULL WHERE s.tokenHash = ${tokenHash}`;
   const first=Array.isArray(rows)?rows[0]:null;
   if(!first||!first.active)throw new UnauthorizedException();
   if(new Date(first.expiresAt)<now){
    if(this.db?.session?.deleteMany)await this.db.session.deleteMany({where:{tokenHash}});
    await this.logAuthEvent(first.organizationId,first.id,'SESSION_EXPIRED',{reason:'idle'});
    throw new UnauthorizedException({reason:'idle'});
   }
   if(!bearer&&!['GET','HEAD','OPTIONS'].includes(req.method)){
    const csrf=req.headers['x-csrf-token'];
    if(typeof csrf!=='string'||hashToken(csrf)!==first.csrfHash)throw new UnauthorizedException('CSRF token required');
   }
   const prefetchedRoles=rows.filter((row:any)=>row.roleRowCode!=null||row.roleData!=null).map((row:any)=>({code:row.roleRowCode,data:typeof row.roleData==='string'?JSON.parse(row.roleData):row.roleData}));
   req.actor={id:first.id,email:first.email,organizationId:first.organizationId,employeeId:first.employeeId,roleCode:first.roleCode,fullName:first.fullName,prefetchedRoles} satisfies Actor & {email:string;prefetchedRoles:any[]};
   return;
  }
  const s=await this.db.session.findUnique({where:{tokenHash},include:{user:true}});
  if(!s||!s.user.active)throw new UnauthorizedException();
  if(s.expiresAt<now){
   if(this.db?.session?.deleteMany)await this.db.session.deleteMany({where:{tokenHash}});
   await this.logAuthEvent(s.user.organizationId,s.user.id,'SESSION_EXPIRED',{reason:'idle'});
   throw new UnauthorizedException({reason:'idle'});
  }
  if(!bearer&&!['GET','HEAD','OPTIONS'].includes(req.method)){
   const csrf=req.headers['x-csrf-token'];
   if(typeof csrf!=='string'||hashToken(csrf)!==s.csrfHash)throw new UnauthorizedException('CSRF token required');
  }
  if(!bearer&&!isBackground&&this.db?.session?.updateMany){
   const settings=await this.getSignInSettings(s.user.organizationId);
   const ttlMs=settings.webIdleMinutes*60_000;
   if(s.expiresAt.getTime()-now.getTime()<ttlMs-60_000){
    void this.db.session.updateMany({where:{tokenHash},data:{expiresAt:new Date(now.getTime()+ttlMs)}}).catch(()=>{});
   }
  }
  const u=s.user;req.actor={id:u.id,email:u.email,organizationId:u.organizationId,employeeId:u.employeeId,roleCode:u.roleCode,fullName:u.fullName} satisfies Actor & {email:string};
 }
}
