import { Module } from '@nestjs/common';
import { FinanceModule } from '../modules/finance/finance.module';
import { PurchasesModule } from '../modules/purchases/purchases.module';
import { SalesModule } from '../modules/sales/sales.module';
import { WmsModule } from '../modules/wms/wms.module';
import { DemoDataController, DemoDataService } from './demo-data';
import { SandboxController, SandboxService } from './sandbox';

@Module({ imports: [FinanceModule, PurchasesModule, SalesModule, WmsModule], providers: [SandboxService, DemoDataService], controllers: [SandboxController, DemoDataController] })
export class SandboxModule {}
