import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { PurchasesModule } from '../purchases/purchases.module';
import { SalesModule } from '../sales/sales.module';
import { WmsCore } from './core';
import { WmsCountsController, WmsCountsService } from './counts';
import { WmsInboundController, WmsInboundService } from './inbound';
import { WmsIntelController, WmsIntelService } from './intel';
import { WmsInternalController, WmsInternalService } from './internal';
import { WmsLayoutController, WmsLayoutService } from './layout';
import { WmsOutboundController, WmsOutboundService } from './outbound';
import { WmsResourcesController, WmsResourcesService } from './resources';
import { WmsReturnsController, WmsReturnsService } from './returns';
import { WmsSettingsController, WmsSettingsService } from './settings';
import { WmsStockController, WmsStockService } from './stock';
import { WmsYardController, WmsYardService } from './yard';

/** WMS — gestão de armazém (posições, lotes, receção, picking, packing, expedição, inventários, parque, recursos e análises) */
@Module({
  imports: [InventoryModule, PurchasesModule, SalesModule],
  controllers: [
    WmsLayoutController,
    WmsStockController,
    WmsInboundController,
    WmsInternalController,
    WmsCountsController,
    WmsOutboundController,
    WmsReturnsController,
    WmsResourcesController,
    WmsYardController,
    WmsIntelController,
    WmsSettingsController,
  ],
  providers: [
    WmsCore,
    WmsLayoutService,
    WmsStockService,
    WmsInboundService,
    WmsInternalService,
    WmsCountsService,
    WmsOutboundService,
    WmsReturnsService,
    WmsResourcesService,
    WmsYardService,
    WmsIntelService,
    WmsSettingsService,
  ],
  exports: [WmsCore, WmsLayoutService, WmsStockService, WmsResourcesService, WmsYardService, WmsInboundService],
})
export class WmsModule {}
