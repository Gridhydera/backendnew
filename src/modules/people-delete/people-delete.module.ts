import { Module } from '@nestjs/common';
import { PeopleDeleteController } from './people-delete.controller';
import { PeopleDeleteService } from './people-delete.service';

@Module({
  controllers: [PeopleDeleteController],
  providers: [PeopleDeleteService],
  exports: [PeopleDeleteService],
})
export class PeopleDeleteModule {}
