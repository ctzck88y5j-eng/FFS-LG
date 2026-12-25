import { Module } from '@nestjs/common';
import { CustomersController, CustomersService } from './customers';
import { CustomerSitesController, CustomerSitesService } from './customer-sites';
import { VehiclesController, VehiclesService } from './vehicles';
import { CarriersController, CarriersService } from './carriers';
import { ExportController, ExportService } from './export';
import { FamiliesController, FamiliesService } from './families';
import { ImportController, ImportService } from './import';
import { ImportHistoryController, ImportHistoryService } from './import-history';
import { ProductsController, ProductsService } from './products';
import { BrandsController, BrandsService, PartnersController, PartnersService, SalespeopleController, SalespeopleService } from './salespeople-brands';
import { TaxesController, TaxesService } from './taxes';
import { UnitTypesController, UnitTypesService } from './unit-types';
import { ViesController, ViesService } from './vies';
import { PostalCodesController, PostalCodesService } from './postal-codes';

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
    CarriersController,
    ProductsController,
    ImportController,
    ImportHistoryController,
    ViesController,
    PostalCodesController,
    UnitTypesController,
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
    CarriersService,
    ProductsService,
    ImportService,
    ImportHistoryService,
    ViesService,
    PostalCodesService,
    UnitTypesService,
  ],
  exports: [CustomersService, CustomerSitesService, VehiclesService, ProductsService, FamiliesService],
})
export class MasterDataModule {}
