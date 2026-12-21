import { Global, Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { StockCountsController, StockCountsService } from './stock-counts';

@Global()
@Module({ controllers: [InventoryController, StockCountsController], providers: [InventoryService, StockCountsService], exports: [InventoryService, StockCountsService] })
export class InventoryModule {}
