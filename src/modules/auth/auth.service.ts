import {Inject,Injectable,UnauthorizedException,BadRequestException,ServiceUnavailableException} from '@nestjs/common';
import {randomBytes,scrypt,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {PrismaService} from '../../database/prisma.service';
import {encrypt} from '../workflows/secrets';
import {Actor} from '../../common/types';
const scryptAsync=promisify(scrypt);
export const hashToken=(s:string)=>createHash('sha256').update(s).digest('hex');
export function passwordHash(password:string){if(password.length<8)throw new BadRequestException('Password needs at least 8 characters');const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(password,salt,64).toString('hex');}
export function passwordMatches(password:string,stored:string){try{const [salt,hash]=stored.split(':');return timingSafeEqual(Buffer.from(hash,'hex'),scryptSync(password,salt,64));}catch{return false;}}
export async function passwordMatchesAsync(password:string,stored:string){try{const [salt,hash]=stored.split(':');if(!salt||!hash)return false;const derived=(await scryptAsync(password,salt,64)) as Buffer;return timingSafeEqual(Buffer.from(hash,'hex'),derived);}catch{return false;}}
@Injectable()
export class AuthService{
 constructor(@Inject(PrismaService) private readonly db:PrismaService){}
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
   if(typeof body.email!=='string'||typeof body.password!=='string')throw new UnauthorizedException('Invalid credentials');
   const email=body.email.trim().toLowerCase();
   const u=await this.db.user.findUnique({where:{email}});
   if(!u||!u.active||(u.lockedUntil&&u.lockedUntil>new Date())||!(await passwordMatchesAsync(body.password,u.passwordHash))){
    if(u)await this.db.user.update({where:{id:u.id},data:{failedAttempts:{increment:1},lockedUntil:u.failedAttempts>=4?new Date(Date.now()+15*60000):undefined}});
    throw new UnauthorizedException('Invalid credentials');
   }
   const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
   const [, , roleRows]=await Promise.all([
    (u.failedAttempts>0||u.lockedUntil!==null)?this.db.user.update({where:{id:u.id},data:{failedAttempts:0,lockedUntil:null}}):Promise.resolve(null),
    this.db.session.create({data:{userId:u.id,tokenHash:hashToken(token),csrfHash:hashToken(csrf),expiresAt:new Date(Date.now()+8*3600000)}}),
    this.db.resource.findMany({where:{organizationId:u.organizationId,kind:'roles',deletedAt:null},select:{code:true,data:true}}),
   ]);
   res.cookie('grid_session',token,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:process.env.NODE_ENV==='production'?'none':'lax',path:'/',maxAge:8*3600000});
   const publicUser={id:u.id,email:u.email,fullName:u.fullName,roleCode:u.roleCode,employeeId:u.employeeId,organizationId:u.organizationId};
   return {user:await this.identityFromUser(publicUser,roleRows),csrfToken:csrf};
  }
  if(path==='/auth/password/forgot'){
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
   if(actor.email)return this.identityFromUser({id:actor.id,email:actor.email,fullName:actor.fullName,roleCode:actor.roleCode,employeeId:actor.employeeId??null,organizationId:actor.organizationId},actor.prefetchedRoles);
   return this.identity(actor.id);
  }
  if(path==='/auth/logout'){await this.db.session.deleteMany({where:{tokenHash:hashToken(req.cookies.grid_session)}});res.clearCookie('grid_session',{path:'/'});return {loggedOut:true};}
  if(path==='/auth/sessions')return this.db.session.findMany({where:{userId:actor.id},select:{id:true,createdAt:true,expiresAt:true}});
  if(path==='/auth/sessions/{id}'){await this.db.session.deleteMany({where:{id:req.params.id,userId:actor.id}});return {revoked:true};}
  if(path==='/auth/password/change'){
   const user=await this.db.user.findUniqueOrThrow({where:{id:actor.id}});
   if(!passwordMatches(body.currentPassword||'',user.passwordHash))throw new UnauthorizedException('Current password is incorrect');
   await this.db.$transaction([this.db.user.update({where:{id:actor.id},data:{passwordHash:passwordHash(body.newPassword||'')}}),this.db.session.deleteMany({where:{userId:actor.id}})]);
   res.clearCookie('grid_session',{path:'/'});return {changed:true};
  }
 }
 async authenticate(req:any,includeRoles=false){
  const token=req.cookies?.grid_session;if(!token)throw new UnauthorizedException();
  const tokenHash=hashToken(token);
  if(includeRoles&&this.db?.constructor?.name==='PrismaService'&&typeof (this.db as any).$queryRaw==='function'){
   const rows=await (this.db as any).$queryRaw`SELECT s.expiresAt, s.csrfHash, u.id, u.email, u.fullName, u.roleCode, u.employeeId, u.organizationId, u.active, r.code AS roleRowCode, r.data AS roleData FROM Session s INNER JOIN User u ON u.id = s.userId LEFT JOIN Resource r ON r.organizationId = u.organizationId AND r.kind = 'roles' AND r.deletedAt IS NULL WHERE s.tokenHash = ${tokenHash}`;
   const first=Array.isArray(rows)?rows[0]:null;
   if(!first||new Date(first.expiresAt)<new Date()||!first.active)throw new UnauthorizedException();
   if(!['GET','HEAD','OPTIONS'].includes(req.method)){
    const csrf=req.headers['x-csrf-token'];
    if(typeof csrf!=='string'||hashToken(csrf)!==first.csrfHash)throw new UnauthorizedException('CSRF token required');
   }
   const prefetchedRoles=rows.filter((row:any)=>row.roleRowCode!=null||row.roleData!=null).map((row:any)=>({code:row.roleRowCode,data:typeof row.roleData==='string'?JSON.parse(row.roleData):row.roleData}));
   req.actor={id:first.id,email:first.email,organizationId:first.organizationId,employeeId:first.employeeId,roleCode:first.roleCode,fullName:first.fullName,prefetchedRoles} satisfies Actor & {email:string;prefetchedRoles:any[]};
   return;
  }
  const s=await this.db.session.findUnique({where:{tokenHash},include:{user:true}});
  if(!s||s.expiresAt<new Date()||!s.user.active)throw new UnauthorizedException();
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
   const csrf=req.headers['x-csrf-token'];
   if(typeof csrf!=='string'||hashToken(csrf)!==s.csrfHash)throw new UnauthorizedException('CSRF token required');
  }
  const u=s.user;req.actor={id:u.id,email:u.email,organizationId:u.organizationId,employeeId:u.employeeId,roleCode:u.roleCode,fullName:u.fullName} satisfies Actor & {email:string};
 }
}
