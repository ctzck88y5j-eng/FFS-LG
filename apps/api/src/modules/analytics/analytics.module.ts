import { Controller, Get, Module, Query } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { ModulesAnalyticsService } from './modules';
import { Company, type CompanyContext } from '../../common/auth.decorators';
import { RebatesService, type RebateFilter } from './rebates';
import { PurchasesAnalyticsService, type PurchaseFilter } from './purchases';
import { SalesAnalyticsService, type SalesFilter } from './sales';

type Q = { from?: string; to?: string; compare?: string };

@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly sales: SalesAnalyticsService,
    private readonly purchases: PurchasesAnalyticsService,
    private readonly rebates: RebatesService,
    private readonly modules: ModulesAnalyticsService,
  ) {}

  @Get('stock') stock(@Company() c: CompanyContext, @Query() q: Q) {
    return this.modules.stock(c.companyId, q);
  }
  @Get('treasury') treasury(@Company() c: CompanyContext, @Query() q: Q) {
    return this.modules.treasury(c.companyId, q);
  }
  @Get('crm') crm(@Company() c: CompanyContext, @Query() q: Q) {
    return this.modules.crm(c.companyId, q);
  }
  @Get('logistics') logistics(@Company() c: CompanyContext, @Query() q: Q) {
    return this.modules.logistics(c.companyId, q);
  }
  @Get('hr') hr(@Company() c: CompanyContext, @Query() q: Q) {
    return this.modules.hr(c.companyId, q);
  }
  @Get('executive') executive(@Company() c: CompanyContext, @Query() q: Q) {
    return this.modules.executive(c.companyId, q);
  }

  @Get('rebates') rebateMap(@Company() c: CompanyContext, @Query() f: RebateFilter) {
    return this.rebates.analyse(c.companyId, f);
  }

  @Get('purchases/options') purchaseOptions(@Company() c: CompanyContext) {
    return this.purchases.options(c.companyId);
  }
  @Get('purchases') purchaseAnalysis(@Company() c: CompanyContext, @Query() f: PurchaseFilter) {
    return this.purchases.analyse(c.companyId, f);
  }
  @Get('purchases/evolution') purchaseEvolution(@Company() c: CompanyContext, @Query() f: PurchaseFilter & { dim?: string; months?: string; metric?: string }) {
    return this.purchases.evolution(c.companyId, f);
  }

  @Get('options') options(@Company() c: CompanyContext) {
    return this.sales.options(c.companyId);
  }
  @Get('sales') salesAnalysis(@Company() c: CompanyContext, @Query() f: SalesFilter) {
    return this.sales.analyse(c.companyId, f);
  }
  @Get('sales/evolution') evolution(@Company() c: CompanyContext, @Query() f: SalesFilter & { dim?: string; months?: string; metric?: string }) {
    return this.sales.evolution(c.companyId, f);
  }
  @Get('sales/rfm') rfm(@Company() c: CompanyContext, @Query() f: SalesFilter) {
    return this.sales.rfm(c.companyId, f);
  }
  @Get('sales/cohorts') cohorts(@Company() c: CompanyContext, @Query() f: SalesFilter) {
    return this.sales.cohorts(c.companyId, f);
  }
  @Get('sales/forecast') forecast(@Company() c: CompanyContext, @Query() f: SalesFilter) {
    return this.sales.forecast(c.companyId, f);
  }
}

@Module({ imports: [InventoryModule], controllers: [AnalyticsController], providers: [SalesAnalyticsService, PurchasesAnalyticsService, RebatesService, ModulesAnalyticsService] })
export class AnalyticsModule {}
