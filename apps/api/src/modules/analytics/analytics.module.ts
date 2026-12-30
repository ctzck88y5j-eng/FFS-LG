import { Body, Controller, Delete, Get, Module, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { InventoryModule } from '../inventory/inventory.module';
import { ModulesAnalyticsService } from './modules';
import { Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import type { AuthUser } from '../../common/auth.decorators';
import { ExtractorDto, ExtractorsService } from './extractors';
import { RebatesService, type RebateFilter } from './rebates';
import { PurchasesAnalyticsService, type PurchaseFilter } from './purchases';
import { SalesAnalyticsService, type SalesFilter } from './sales';
import { PartnerActionsController, PartnerSummaryController, PartnersService } from './partners';
import { PartnerAiService } from './partner-ai';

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

/** Extratores: ficheiros enviados automaticamente aos parceiros */
@Controller('extractors')
export class ExtractorsController {
  constructor(private readonly ex: ExtractorsService) {}

  @Get() list(@Company() c: CompanyContext) {
    return this.ex.list(c.companyId);
  }
  @Roles('MANAGER') @Post() create(@Company() c: CompanyContext, @Body() dto: ExtractorDto) {
    return this.ex.create(c.companyId, dto);
  }
  @Roles('MANAGER') @Put(':id') update(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExtractorDto) {
    return this.ex.update(c.companyId, id, dto);
  }
  @Roles('MANAGER') @Delete(':id') remove(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.ex.remove(c.companyId, id);
  }
  @Get(':id/runs') runs(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.ex.runs(c.companyId, id);
  }
  /** Gera já: com send=true envia aos destinatários; sem send só gera (fica no histórico para descarregar) */
  @Roles('MANAGER') @Post(':id/run') run(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: { from?: string; to?: string; send?: boolean },
  ) {
    return this.ex.run(c.companyId, id, { from: b?.from, to: b?.to, send: !!b?.send, userId: u.id });
  }
  @Get('runs/:runId/file') async file(@Company() c: CompanyContext, @Param('runId', ParseUUIDPipe) runId: string, @Res() res: Response) {
    const f = await this.ex.runFile(c.companyId, runId);
    res.setHeader('Content-Type', 'text/csv; charset=windows-1252');
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
    res.send(f.buffer);
  }
}

@Module({
  imports: [InventoryModule],
  controllers: [AnalyticsController, ExtractorsController, PartnerActionsController, PartnerSummaryController],
  providers: [SalesAnalyticsService, PurchasesAnalyticsService, RebatesService, ModulesAnalyticsService, ExtractorsService, PartnersService, PartnerAiService],
})
export class AnalyticsModule {}
