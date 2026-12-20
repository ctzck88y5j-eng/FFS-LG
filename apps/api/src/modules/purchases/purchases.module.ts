import { Module } from '@nestjs/common';
import { SalesModule } from '../sales/sales.module';
import { InvoiceReaderService } from './invoice-reader';
import { NettingController, NettingService } from './netting';
import { PurchasesController } from './purchases.controller';
import { PurchasesService } from './purchases.service';
import { SuppliersController, SuppliersService } from './suppliers';

@Module({
  imports: [SalesModule],
  controllers: [SuppliersController, PurchasesController, NettingController],
  providers: [SuppliersService, PurchasesService, InvoiceReaderService, NettingService],
  exports: [SuppliersService, PurchasesService],
})
export class PurchasesModule {}
