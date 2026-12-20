import { Controller, Get, Module, Query } from '@nestjs/common';
import { Company, type CompanyContext } from '../../common/auth.decorators';
import { RebatesService, type RebateFilter } from './rebates';
import { PurchasesAnalyticsService, type PurchaseFilter } from './purchases';
import { SalesAnalyticsService, type SalesFilter } from './sales';

@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly sales: SalesAnalyticsService,
    private readonly purchases: PurchasesAnalyticsService,
    private readonly rebates: RebatesService,
  ) {}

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

@Module({ controllers: [AnalyticsController], providers: [SalesAnalyticsService, PurchasesAnalyticsService, RebatesService] })
export class AnalyticsModule {}
