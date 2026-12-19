import { Module } from '@nestjs/common';
import { InvoiceReaderService } from './invoice-reader';
import { PurchasesController } from './purchases.controller';
import { PurchasesService } from './purchases.service';
import { SuppliersController, SuppliersService } from './suppliers';

@Module({
  controllers: [SuppliersController, PurchasesController],
  providers: [SuppliersService, PurchasesService, InvoiceReaderService],
  exports: [SuppliersService, PurchasesService],
})
export class PurchasesModule {}
