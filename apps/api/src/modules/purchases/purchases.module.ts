import { Module } from '@nestjs/common';
import { SalesModule } from '../sales/sales.module';
import { InvoiceReaderService } from './invoice-reader';
import { NettingController, NettingService } from './netting';
import { PurchasesController } from './purchases.controller';
import { PurchasesService } from './purchases.service';
import { ProcurementController, ProcurementService } from './procurement';
import { SuppliersController, SuppliersService } from './suppliers';
import { PurchaseTargetsController, PurchaseTargetsToSalesController, SalesTargetsController, TargetsService } from './targets';

@Module({
  imports: [SalesModule],
  controllers: [
    ProcurementController,
    SuppliersController,
    PurchasesController,
    NettingController,
    PurchaseTargetsToSalesController,
    PurchaseTargetsController,
    SalesTargetsController,
  ],
  providers: [ProcurementService, SuppliersService, PurchasesService, InvoiceReaderService, NettingService, TargetsService],
  exports: [SuppliersService, PurchasesService, ProcurementService],
})
export class PurchasesModule {}
