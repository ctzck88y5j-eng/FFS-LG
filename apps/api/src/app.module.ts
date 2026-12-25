import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuditModule } from './common/audit.service';
import { AuthGuard } from './common/auth.guard';
import { AuthModule } from './core/auth';
import { CompaniesModule } from './core/companies';
import { PlatformModule } from './core/platform';
import { SandboxModule } from './core/sandbox.module';
import { ProfilesModule } from './core/profiles';
import { DatabaseModule } from './database/database.module';
import { CorrectionsModule } from './modules/corrections/corrections.controller';
import { CrmModule } from './modules/crm/crm.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { SimulationModule } from './modules/simulation/simulation.service';
import { MasterDataModule } from './modules/master-data/master-data.module';
import { HrModule } from './modules/hr/hr.module';
import { PeopleModule } from './modules/people/people.module';
import { ExecutiveModule } from './modules/executive/exec';
import { OpenItemsModule } from './modules/open-items/open-items';
import { PurchasesModule } from './modules/purchases/purchases.module';
import { SalesModule } from './modules/sales/sales.module';
import { TreasuryModule } from './modules/treasury/treasury.module';
import { FinanceModule } from './modules/finance/finance.module';
import { WmsModule } from './modules/wms/wms.module';
import { TmsModule } from './modules/tms/tms.module';

/**
 * Módulos do ERP. Novos módulos (contabilidade, ...) entram aqui,
 * cada um na sua pasta em src/modules — ver docs/ARQUITETURA.md.
 */
@Module({
  imports: [
    DatabaseModule,
    AuditModule,
    AuthModule,
    CompaniesModule,
    PlatformModule,
    SandboxModule,
    ProfilesModule,
    SimulationModule,
    MasterDataModule,
    InventoryModule,
    TreasuryModule,
    FinanceModule,
    SalesModule,
    CrmModule,
    PurchasesModule,
    HrModule,
    PeopleModule,
    ExecutiveModule,
    OpenItemsModule,
    CorrectionsModule,
    AnalyticsModule,
    WmsModule,
    TmsModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
