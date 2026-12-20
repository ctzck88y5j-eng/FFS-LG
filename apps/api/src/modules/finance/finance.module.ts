import { Module } from '@nestjs/common';
import { AccountingController, AccountingService } from './accounting';
import { AnalysisController, AnalysisService } from './analysis';
import { AssetsController, AssetsService } from './assets';
import { LedgerService } from './ledger';
import { OperationsController, OperationsService } from './operations';
import { PlanningController, PlanningService } from './planning';
import { TaxController, TaxService } from './tax';

@Module({
  controllers: [AccountingController, OperationsController, AssetsController, TaxController, PlanningController, AnalysisController],
  providers: [LedgerService, AccountingService, OperationsService, AssetsService, TaxService, PlanningService, AnalysisService],
  exports: [LedgerService, AccountingService, OperationsService, AssetsService, PlanningService, AnalysisService],
})
export class FinanceModule {}
