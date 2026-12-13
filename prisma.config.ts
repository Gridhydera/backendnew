import 'dotenv/config';
import {defineConfig} from 'prisma/config';
export default defineConfig({
 schema:'prisma/schema.prisma',
 migrations:{path:'prisma/migrations',seed:'node --import tsx prisma/seed.ts'},
 datasource:{url:process.env.DATABASE_URL ?? 'mysql://grid:grid@127.0.0.1:3306/grid_crm'}
});
