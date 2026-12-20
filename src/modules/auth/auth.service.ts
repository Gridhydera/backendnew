import {Inject,Injectable,UnauthorizedException,BadRequestException,ForbiddenException,ServiceUnavailableException} from '@nestjs/common';
import {randomBytes,scrypt,scryptSync,timingSafeEqual,createHash,createHmac} from 'node:crypto';
import {promisify} from 'node:util';
import {PrismaService} from '../../database/prisma.service';
import {encrypt} from '../workflows/secrets';
import {Actor} from '../../common/types';
import {ZohoIdentity,ZohoOidcService,generatePkcePair,isZohoConfigured,readZohoConfig} from './zoho-oidc.service';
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
@Injectable()
export class AuthService{
 private readonly zoho=new ZohoOidcService();
 private signInCache=new Map<string,{at:number;allowedDomains:string[];webIdleMinutes:number}>();
 constructor(@Inject(PrismaService) private readonly db:PrismaService){}
 private authConfig(){return readZohoConfig();}
 async getSignInSettings(organizationId?:string){
  const cfg=this.authConfig();
  const orgId=organizationId||'default';
  const cached=this.signInCache.get(orgId);
  if(cached&&Date.now()-cached.at<60_000)return cached;
  let allowedDomains=cfg.defaultAllowedDomains;
  let webIdleMinutes=cfg.defaultWebIdleMinutes;
  if(organizationId&&this.db?.resource?.findFirst){
   const row=await this.db.resource.findFirst({where:{organizationId,kind:'settings',code:SIGNIN_SETTING_CODE,deletedAt:null},select:{data:true}});
   const data=(row?.data||{}) as any;
   if(Array.isArray(data.allowedDomains)&&data.allowedDomains.length)allowedDomains=data.allowedDomains.map(normalizeEmailDomain).filter(Boolean);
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
  const current=await this.getSignInSettings(organizationId);
  const idle=webIdleMinutes!==undefined?Number(webIdleMinutes):current.webIdleMinutes;
  if(!Number.isFinite(idle)||idle<5||idle>1440)throw new BadRequestException('Web inactivity timeout must be between 5 and 1440 minutes');
  const existing=await this.db.resource.findFirst({where:{organizationId,kind:'settings',code:SIGNIN_SETTING_CODE,deletedAt:null}});
  const nextData={allowedDomains:clean,webIdleMinutes:Math.round(idle)};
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
 async publicAuthConfig(){
  const cfg=this.authConfig();
  const org=this.db?.organization?.findFirst?await this.db.organization.findFirst({select:{id:true}}):null;
  const settings=await this.getSignInSettings(org?.id);
  return {
   authMode:cfg.authMode,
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
  const cookieValue=this.signOAuthCookie({
   state,
   nonce,
   codeVerifier,
   platform:platform==='app'?'APP':'WEB',
   returnTo:safeReturnTo,
   exp:Date.now()+10*60_000,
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
  const statePayload=this.verifyOAuthCookie(oauthCookieRaw);
  const platform:'WEB'|'APP'=statePayload?.platform==='APP'?'APP':'WEB';
  const org=this.db?.organization?.findFirst?await this.db.organization.findFirst({select:{id:true}}):null;
  const settings=await this.getSignInSettings(org?.id);
  const defaultDomain=settings.allowedDomains[0]||'clearenergy.ai';
  if(!statePayload||typeof query.state!=='string'||query.state!==statePayload.state||(!query.error&&typeof query.code!=='string')){
   await this.logAuthEvent(org?.id||'','anonymous','OAUTH_CALLBACK_INVALID',{provider:'zoho',platform,reason:'expired_or_invalid_state'});
   return {ok:false as const,reason:'expired',platform,domain:defaultDomain,cfg};
  }
  if(query.error){
   await this.logAuthEvent(org?.id||'','anonymous','SIGN_IN_REFUSED',{provider:'zoho',platform,reason:query.error==='access_denied'?'cancelled':'failed'});
   return {ok:false as const,reason:query.error==='access_denied'?'cancelled':'failed',platform,domain:defaultDomain,cfg};
  }
  let identity:ZohoIdentity;
  try{
   identity=await oidcService.identityFromCode(query.code!,statePayload.nonce,statePayload.codeVerifier,cfg);
  }catch{
   await this.logAuthEvent(org?.id||'','anonymous','OAUTH_CALLBACK_INVALID',{provider:'zoho',platform,reason:'token_exchange_or_verification_failed'});
   return {ok:false as const,reason:'failed',platform,domain:defaultDomain,cfg};
  }
  const checked=await this.checkZohoAccount(identity,platform,meta);
  if(!checked.ok)return {ok:false as const,reason:checked.reason,email:identity.email,platform,domain:defaultDomain,cfg};
  return {...checked,platform,returnTo:statePayload.returnTo||'/today',cfg};
 }
 async checkZohoAccount(identity:ZohoIdentity,platform:'WEB'|'APP',meta:{ip?:string;userAgent?:string}){
  const email=String(identity.email||'').trim().toLowerCase();
  const org=this.db?.organization?.findFirst?await this.db.organization.findFirst({select:{id:true}}):null;
  const user=typeof (this.db as any).$queryRaw==='function'
   ?(await (this.db as any).$queryRaw`SELECT * FROM User WHERE LOWER(email)=LOWER(${email}) LIMIT 1`)[0]||null
   :await this.db.user.findUnique({where:{email}});
  const orgId=user?.organizationId||org?.id||'';
  const settings=await this.getSignInSettings(orgId);
  const refuse=async(reason:'unverified'|'wrong_domain'|'not_added'|'turned_off',userId?:string|null)=>{
   await this.logAuthEvent(orgId,userId||'anonymous','SIGN_IN_REFUSED',{provider:'zoho',platform,email,reason});
   return {ok:false as const,reason};
  };
  if(!identity.emailVerified)return refuse('unverified',user?.id);
  if(!isAllowedEmailDomain(email,settings.allowedDomains))return refuse('wrong_domain',user?.id);
  if(!user)return refuse('not_added');
  if(!user.active||(user.lockedUntil&&user.lockedUntil>new Date()))return refuse('turned_off',user.id);
  if(user.employeeId&&this.db?.resource?.findFirst){
   const emp=await this.db.resource.findFirst({where:{id:user.employeeId,organizationId:user.organizationId,kind:'employees',deletedAt:null},select:{active:true}});
   if(!emp||emp.active===false)return refuse('turned_off',user.id);
  }
  const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
  const ttlMs=platform==='APP'?30*86400_000:settings.webIdleMinutes*60_000;
  if(platform==='APP'){
   const ticket=randomBytes(24).toString('base64url');
   await this.db.resource.create({data:{organizationId:user.organizationId,kind:'app-tickets',createdBy:user.id,updatedBy:user.id,data:{ticketHash:hashToken(ticket),userId:user.id,expiresAt:new Date(Date.now()+60_000).toISOString()}}});
   await this.logAuthEvent(user.organizationId,user.id,'SIGN_IN',{provider:'zoho',platform:'APP',email});
   return {ok:true as const,user,ticket,csrfToken:csrf,ttlMs};
  }
  await this.db.session.create({data:{userId:user.id,tokenHash:hashToken(token),csrfHash:hashToken(csrf),expiresAt:new Date(Date.now()+ttlMs)}});
  await this.logAuthEvent(user.organizationId,user.id,'SIGN_IN',{provider:'zoho',platform:'WEB',email,ip:meta.ip});
  return {ok:true as const,user,token,csrfToken:csrf,ttlMs};
 }
 async exchangeAppTicket(ticket:string){
  if(!ticket||typeof ticket!=='string')throw new BadRequestException('ticket is required');
  const ticketHash=hashToken(ticket);
  const rows=await this.db.resource.findMany({where:{kind:'app-tickets',deletedAt:null}});
  const match=rows.find((r:any)=>r.data?.ticketHash===ticketHash);
  if(!match)throw new UnauthorizedException('Ticket invalid or expired');
  await this.db.resource.delete({where:{id:match.id}});
  const ticketData=(match.data||{}) as any;
  if(new Date(ticketData.expiresAt)<new Date())throw new UnauthorizedException('Ticket expired');
  const user=await this.db.user.findUnique({where:{id:ticketData.userId}});
  if(!user||!user.active)throw new UnauthorizedException('Account disabled');
  const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
  await this.db.session.create({data:{userId:user.id,tokenHash:hashToken(token),csrfHash:hashToken(csrf),expiresAt:new Date(Date.now()+30*86400_000)}});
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
   if(this.authConfig().authMode==='zoho_only')throw new ForbiddenException('Password sign-in is disabled; use Sign in with Zoho');
   if(typeof body.email!=='string'||typeof body.password!=='string')throw new UnauthorizedException('Invalid credentials');
   const email=body.email.trim().toLowerCase();
   const u=await this.db.user.findUnique({where:{email}});
   if(!u||!u.active||(u.lockedUntil&&u.lockedUntil>new Date())||!(await passwordMatchesAsync(body.password,u.passwordHash))){
    if(u)await this.db.user.update({where:{id:u.id},data:{failedAttempts:{increment:1},lockedUntil:u.failedAttempts>=4?new Date(Date.now()+15*60000):undefined}});
    await this.logAuthEvent(u?.organizationId||'',u?.id||'anonymous','SIGN_IN_REFUSED',{provider:'password',email,reason:'invalid_credentials'});
    throw new UnauthorizedException('Invalid credentials');
   }
   const settings=await this.getSignInSettings(u.organizationId);
   const ttlMs=settings.webIdleMinutes*60_000;
   const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
   const [, , roleRows]=await Promise.all([
    (u.failedAttempts>0||u.lockedUntil!==null)?this.db.user.update({where:{id:u.id},data:{failedAttempts:0,lockedUntil:null}}):Promise.resolve(null),
    this.db.session.create({data:{userId:u.id,tokenHash:hashToken(token),csrfHash:hashToken(csrf),expiresAt:new Date(Date.now()+ttlMs)}}),
    this.db.resource.findMany({where:{organizationId:u.organizationId,kind:'roles',deletedAt:null},select:{code:true,data:true}}),
   ]);
   await this.logAuthEvent(u.organizationId,u.id,'SIGN_IN',{provider:'password',platform:'WEB',email});
   res.cookie('grid_session',token,{...this.webSessionCookieOptions(),maxAge:ttlMs});
   const publicUser={id:u.id,email:u.email,fullName:u.fullName,roleCode:u.roleCode,employeeId:u.employeeId,organizationId:u.organizationId};
   return {user:await this.identityFromUser(publicUser,roleRows),csrfToken:csrf};
  }
  if(path==='/auth/password/forgot'){
   if(this.authConfig().authMode==='zoho_only')throw new ForbiddenException('Password reset is disabled; use Sign in with Zoho');
   // Check encryption configuration before user lookup so configuration errors cannot reveal account existence.
   const encryptedProbe=encrypt({probe:true});
   if(typeof body.email!=='string')throw new BadRequestException('email is required');
   const user=await this.db.user.findUnique({where:{email:body.email.trim().toLowerCase()}});
   if(user&&user.active){
    const token=randomBytes(32).toString('hex');
    await this.db.$transaction(async tx=>{
     await tx.passwordResetToken.create({data:{tokenHash:hashToken(token),userId:user.id,expiresAt:new Date(Date.now()+30*60000)}});
     await tx.resource.create({data:{organizationId:user.organizationId,kind:'jobs',ownerId:user.employeeId,createdBy:user.id,updatedBy:user.id,data:{type:'account-email',status:'queued',attempts:0,payload:{recipient:user.email,title:'Reset your Grid password',encryptedMessage:encrypt('Reset token: '+token)}}}});
    });
   }
   return {accepted:true,message:'If an active account exists, password reset instructions have been queued.'};
  }
  if(path==='/auth/password/reset'){
   if(this.authConfig().authMode==='zoho_only')throw new ForbiddenException('Password reset is disabled; use Sign in with Zoho');
   if(!body.resetToken||!body.newPassword)throw new BadRequestException('resetToken and newPassword required');
   const token=await this.db.passwordResetToken.findUnique({where:{tokenHash:hashToken(body.resetToken)}});
   if(!token||token.usedAt||token.expiresAt<new Date())throw new BadRequestException('Reset token invalid or expired');
   await this.db.$transaction(async tx=>{
    const used=await tx.passwordResetToken.updateMany({where:{id:token.id,usedAt:null,expiresAt:{gt:new Date()}},data:{usedAt:new Date()}});
    if(used.count!==1)throw new BadRequestException('Reset token already used');
    await tx.user.update({where:{id:token.userId},data:{passwordHash:passwordHash(body.newPassword)}});
    await tx.session.deleteMany({where:{userId:token.userId}});
   });return {reset:true};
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
   await this.logAuthEvent(actor.organizationId,actor.id,'SIGN_OUT',{email:actor.email});
   res.clearCookie('grid_session',this.webSessionCookieOptions());
   return {loggedOut:true};
  }
  if(path==='/auth/sessions')return this.db.session.findMany({where:{userId:actor.id},select:{id:true,createdAt:true,expiresAt:true}});
  if(path==='/auth/sessions/{id}'){await this.db.session.deleteMany({where:{id:req.params.id,userId:actor.id}});return {revoked:true};}
  if(path==='/auth/password/change'){
   if(this.authConfig().authMode==='zoho_only')throw new ForbiddenException('Password change is disabled; use Sign in with Zoho');
   const user=await this.db.user.findUniqueOrThrow({where:{id:actor.id}});
   if(!passwordMatches(body.currentPassword||'',user.passwordHash))throw new UnauthorizedException('Current password is incorrect');
   await this.db.$transaction([this.db.user.update({where:{id:actor.id},data:{passwordHash:passwordHash(body.newPassword||'')}}),this.db.session.deleteMany({where:{userId:actor.id}})]);
   res.clearCookie('grid_session',this.webSessionCookieOptions());return {changed:true};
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
