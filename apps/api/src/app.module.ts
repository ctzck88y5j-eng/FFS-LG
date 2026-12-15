import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditModule } from './common/audit.service';
import { AuthGuard } from './common/auth.guard';
import { AuthModule } from './core/auth';
import { CompaniesModule } from './core/companies';
import { DatabaseModule } from './database/database.module';
import { CrmModule } from './modules/crm/crm.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { MasterDataModule } from './modules/master-data/master-data.module';
import { SalesModule } from './modules/sales/sales.module';

/**
 * Módulos do ERP. Novos módulos (compras, contabilidade, RH, ...) entram aqui,
 * cada um na sua pasta em src/modules — ver docs/ARQUITETURA.md.
 */
@Module({
  imports: [DatabaseModule, AuditModule, AuthModule, CompaniesModule, MasterDataModule, InventoryModule, SalesModule, CrmModule],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
