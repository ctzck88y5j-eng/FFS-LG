import { Module } from '@nestjs/common';
import { HrModule } from '../hr/hr.module';
import { PeopleCore } from './core';
import { PeopleCrudController, PeopleCrudService } from './crud';
import { PeopleIntelController, PeopleIntelService } from './intel';
import { PeopleWorkflowController, PeopleWorkflowService } from './workflows';

@Module({
  imports: [HrModule],
  controllers: [PeopleCrudController, PeopleWorkflowController, PeopleIntelController],
  providers: [PeopleCore, PeopleCrudService, PeopleWorkflowService, PeopleIntelService],
  exports: [PeopleCore, PeopleCrudService, PeopleWorkflowService, HrModule],
})
export class PeopleModule {}
