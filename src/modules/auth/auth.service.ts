import {Inject,Injectable,UnauthorizedException,BadRequestException,ServiceUnavailableException} from '@nestjs/common';
import {randomBytes,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import {PrismaService} from '../../database/prisma.service';
import {encrypt} from '../workflows/secrets';
import {Actor} from '../../common/types';
export const hashToken=(s:string)=>createHash('sha256').update(s).digest('hex');
export function passwordHash(password:string){if(password.length<8)throw new BadRequestException('Password needs at least 8 characters');const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(password,salt,64).toString('hex');}
export function passwordMatches(password:string,stored:string){try{const [salt,hash]=stored.split(':');return timingSafeEqual(Buffer.from(hash,'hex'),scryptSync(password,salt,64));}catch{return false;}}
@Injectable()
export class AuthService{
 constructor(@Inject(PrismaService) private readonly db:PrismaService){}
 private async identity(userId:string){
  const user=await this.db.user.findUnique({where:{id:userId},select:{id:true,email:true,fullName:true,roleCode:true,employeeId:true,organizationId:true}});
  if(!user)return null;
  const roleRows=await this.db.resource.findMany({where:{organizationId:user.organizationId,kind:'roles',deletedAt:null},select:{code:true,data:true}});
  const role=roleRows.find((row:any)=>row.code===user.roleCode||(row.data as any)?.name===user.roleCode);
  const permissions=Array.isArray((role?.data as any)?.permissions)?(role?.data as any).permissions.map((grant:any)=>({moduleCode:grant.moduleCode,actions:Array.isArray(grant.actions)?grant.actions:[],scope:grant.scope})):[];
  const {organizationId,...publicUser}=user;
  return {...publicUser,modulePermissions:permissions};
 }
 async handle(path:string,method:string,req:any,res:any){
  const body=req.body||{};
  if(path==='/auth/login'){
   if(typeof body.email!=='string'||typeof body.password!=='string')throw new UnauthorizedException('Invalid credentials');
   const email=body.email.trim().toLowerCase();
   const u=await this.db.user.findUnique({where:{email}});
   if(!u||!u.active||u.lockedUntil&&u.lockedUntil>new Date()||!passwordMatches(body.password,u.passwordHash)){
    if(u)await this.db.user.update({where:{id:u.id},data:{failedAttempts:{increment:1},lockedUntil:u.failedAttempts>=4?new Date(Date.now()+15*60000):undefined}});
    throw new UnauthorizedException('Invalid credentials');
   }
   await this.db.user.update({where:{id:u.id},data:{failedAttempts:0,lockedUntil:null}});
   const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');
   await this.db.session.create({data:{userId:u.id,tokenHash:hashToken(token),csrfHash:hashToken(csrf),expiresAt:new Date(Date.now()+8*3600000)}});
   res.cookie('grid_session',token,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:process.env.NODE_ENV==='production'?'none':'lax',path:'/',maxAge:8*3600000});
   return {user:await this.identity(u.id),csrfToken:csrf};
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
  const actor=req.actor as Actor;
  if(path==='/auth/me')return this.identity(actor.id);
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
 async authenticate(req:any){
  const token=req.cookies?.grid_session;if(!token)throw new UnauthorizedException();
  const s=await this.db.session.findUnique({where:{tokenHash:hashToken(token)},include:{user:true}});
  if(!s||s.expiresAt<new Date()||!s.user.active)throw new UnauthorizedException();
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
   const csrf=req.headers['x-csrf-token'];
   if(typeof csrf!=='string'||hashToken(csrf)!==s.csrfHash)throw new UnauthorizedException('CSRF token required');
  }
  const u=s.user;req.actor={id:u.id,organizationId:u.organizationId,employeeId:u.employeeId,roleCode:u.roleCode,fullName:u.fullName} satisfies Actor;
 }
}
