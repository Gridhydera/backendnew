import {Injectable,OnModuleInit,OnModuleDestroy} from '@nestjs/common';
import {PrismaMariaDb} from '@prisma/adapter-mariadb';
import {PrismaClient} from '../generated/prisma/client';
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit,OnModuleDestroy {
 constructor(){
  const raw=process.env.DATABASE_URL;
  if(!raw) throw new Error('DATABASE_URL is required');
  const url=new URL(raw);
  if(!['mysql:','mariadb:'].includes(url.protocol)) throw new Error('DATABASE_URL must use MySQL');
  const loopback=['localhost','127.0.0.1','::1','[::1]'].includes(url.hostname.toLowerCase());
  super({adapter:new PrismaMariaDb({
   host:url.hostname,port:Number(url.port||3306),
   user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),
   database:decodeURIComponent(url.pathname.slice(1)),connectionLimit:10,
   connectTimeout:Number(url.searchParams.get('connectTimeout')||10000),
   // MySQL 8 can require RSA key retrieval for caching_sha2_password. Keep it
   // opt-in for remote DBs; loopback development DBs can retrieve the key safely.
   allowPublicKeyRetrieval:loopback||url.searchParams.get('allowPublicKeyRetrieval')==='true'
  })});
 }
 async onModuleInit(){await this.$connect();}
 async onModuleDestroy(){await this.$disconnect();}
}
