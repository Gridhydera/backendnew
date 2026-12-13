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
  super({adapter:new PrismaMariaDb({
   host:url.hostname,port:Number(url.port||3306),
   user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),
   database:decodeURIComponent(url.pathname.slice(1)),connectionLimit:10
  })});
 }
 async onModuleInit(){await this.$connect();}
 async onModuleDestroy(){await this.$disconnect();}
}
