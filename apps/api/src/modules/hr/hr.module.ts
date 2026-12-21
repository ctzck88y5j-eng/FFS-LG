import { Module } from '@nestjs/common';
import { CommissionsController, CommissionsService } from './commissions';
import { HrController } from './hr.controller';
import { HrService } from './hr.service';

@Module({ controllers: [HrController, CommissionsController], providers: [HrService, CommissionsService], exports: [HrService] })
export class HrModule {}
