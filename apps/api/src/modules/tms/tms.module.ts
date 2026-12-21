import { Module } from '@nestjs/common';
import { TmsCarriersController, TmsCarriersService } from './carriers';
import { TmsCore } from './core';
import { TmsFleetController, TmsFleetService } from './fleet';
import { TmsIntelController, TmsIntelService } from './intel';
import { TmsOrdersController, TmsOrdersService } from './orders';
import { TmsPlanningController, TmsPlanningService } from './planning';
import { TmsSettingsController, TmsSettingsService } from './settings';

/** TMS — gestão de transportes (ordens, planeamento, frota, motoristas, transportadores, tracking, ePOD, custos e análises) */
@Module({
  controllers: [TmsOrdersController, TmsPlanningController, TmsFleetController, TmsCarriersController, TmsIntelController, TmsSettingsController],
  providers: [TmsCore, TmsOrdersService, TmsPlanningService, TmsFleetService, TmsCarriersService, TmsIntelService, TmsSettingsService],
  exports: [TmsCore, TmsOrdersService, TmsPlanningService, TmsFleetService, TmsCarriersService, TmsSettingsService],
})
export class TmsModule {}
