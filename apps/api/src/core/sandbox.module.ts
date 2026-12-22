import { Module } from '@nestjs/common';
import { ExecutiveModule } from '../modules/executive/exec';
import { FinanceModule } from '../modules/finance/finance.module';
import { PeopleModule } from '../modules/people/people.module';
import { PurchasesModule } from '../modules/purchases/purchases.module';
import { SalesModule } from '../modules/sales/sales.module';
import { TmsModule } from '../modules/tms/tms.module';
import { WmsModule } from '../modules/wms/wms.module';
import { DemoDataController, DemoDataService } from './demo-data';
import { SandboxController, SandboxService } from './sandbox';

@Module({
  imports: [FinanceModule, PurchasesModule, SalesModule, WmsModule, TmsModule, PeopleModule, ExecutiveModule],
  providers: [SandboxService, DemoDataService],
  controllers: [SandboxController, DemoDataController],
})
export class SandboxModule {}
