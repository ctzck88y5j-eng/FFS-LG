import { Module } from '@nestjs/common';
import { CustomersController, CustomersService } from './customers';
import { CustomerSitesController, CustomerSitesService } from './customer-sites';
import { VehiclesController, VehiclesService } from './vehicles';
import { ExportController, ExportService } from './export';
import { FamiliesController, FamiliesService } from './families';
import { ImportController, ImportService } from './import';
import { ProductsController, ProductsService } from './products';
import { BrandsController, BrandsService, PartnersController, PartnersService, SalespeopleController, SalespeopleService } from './salespeople-brands';
import { TaxesController, TaxesService } from './taxes';

@Module({
  controllers: [
    ExportController,
    TaxesController,
    FamiliesController,
    SalespeopleController,
    BrandsController,
    PartnersController,
    CustomerSitesController,
    CustomersController,
    VehiclesController,
    ProductsController,
    ImportController,
  ],
  providers: [
    ExportService,
    TaxesService,
    FamiliesService,
    SalespeopleService,
    BrandsService,
    PartnersService,
    CustomersService,
    CustomerSitesService,
    VehiclesService,
    ProductsService,
    ImportService,
  ],
  exports: [CustomersService, CustomerSitesService, VehiclesService, ProductsService, FamiliesService],
})
export class MasterDataModule {}
