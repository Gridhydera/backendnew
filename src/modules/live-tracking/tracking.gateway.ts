import {Inject} from '@nestjs/common';
import {WebSocketGateway,WebSocketServer,OnGatewayConnection} from '@nestjs/websockets';
import {Server,Socket} from 'socket.io';
import {AuthService} from '../auth/auth.service';
import {TrackingService,TrackingActor} from './tracking.service';

@WebSocketGateway({namespace:'/tracking',cors:{origin:(process.env.CORS_ORIGINS||'http://localhost:3000').split(',').map(x=>x.trim()),credentials:true}})
export class TrackingGateway implements OnGatewayConnection{
 @WebSocketServer() server!:Server;
 constructor(@Inject(AuthService) private auth:AuthService,@Inject(TrackingService) private tracking:TrackingService){}
 async handleConnection(client:Socket){
  try{
   const cookies=Object.fromEntries(String(client.handshake.headers.cookie||'').split(';').map(part=>part.trim().split('=').map(decodeURIComponent)).filter(pair=>pair.length===2));
   const token=typeof client.handshake.auth?.token==='string'?client.handshake.auth.token:null;
   const req:any={headers:{authorization:token?`Bearer ${token}`:undefined,'x-grid-background':'1'},cookies,method:'GET'};
   await this.auth.authenticate(req);
   const actor=req.actor as TrackingActor;
   if(typeof this.tracking.assertFieldRead==='function')await this.tracking.assertFieldRead(actor);
   const employeeIds=await this.tracking.allowedIds(actor);
   for(const employeeId of employeeIds)client.join(`${actor.organizationId}:${employeeId}`);
   client.data.actor=actor;
   client.emit('tracking:connected',{employeeIds});
  }catch{client.emit('tracking:error',{message:'Authentication required'});client.disconnect(true);}
 }
 publish(organizationId:string,employeeId:string,point:any){this.server?.to(`${organizationId}:${employeeId}`).emit('tracking:location',point);}
 publishStatus(organizationId:string,employeeId:string,status:string){this.server?.to(`${organizationId}:${employeeId}`).emit('tracking:status',{employeeId,status});}
}
