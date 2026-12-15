import { Module } from '@nestjs/common';
import { CustomersController, CustomersService } from './customers';
import { ImportController, ImportService } from './import';
import { ProductsController, ProductsService } from './products';
import { BrandsController, BrandsService, SalespeopleController, SalespeopleService } from './salespeople-brands';
import { TaxesController, TaxesService } from './taxes';

@Module({
  controllers: [TaxesController, SalespeopleController, BrandsController, CustomersController, ProductsController, ImportController],
  providers: [TaxesService, SalespeopleService, BrandsService, CustomersService, ProductsService, ImportService],
  exports: [CustomersService, ProductsService],
})
export class MasterDataModule {}
