import { Module } from '@nestjs/common';
import { SalesModule } from '../sales/sales.module';
import { InvoiceReaderService } from './invoice-reader';
import { NettingController, NettingService } from './netting';
import { PurchasesController } from './purchases.controller';
import { PurchasesService } from './purchases.service';
import { SuppliersController, SuppliersService } from './suppliers';
import { PurchaseTargetsController, PurchaseTargetsToSalesController, SalesTargetsController, TargetsService } from './targets';

@Module({
  imports: [SalesModule],
  controllers: [SuppliersController, PurchasesController, NettingController, PurchaseTargetsToSalesController, PurchaseTargetsController, SalesTargetsController],
  providers: [SuppliersService, PurchasesService, InvoiceReaderService, NettingService, TargetsService],
  exports: [SuppliersService, PurchasesService],
})
export class PurchasesModule {}
