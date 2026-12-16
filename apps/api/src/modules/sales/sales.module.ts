import { Module } from '@nestjs/common';
import { CompaniesModule } from '../../core/companies';
import { DocumentsService } from './documents.service';
import { PdfService } from './pdf.service';
import { ReceiptsService } from './receipts.service';
import { ReportsController, ReportsService } from './reports';
import { DocumentsController, ReceiptsController, SaftController } from './sales.controller';
import { SaftService } from './saft.service';
import { SeriesController, SeriesService } from './series';
import { SigningService } from './signing.service';

@Module({
  imports: [CompaniesModule],
  controllers: [SeriesController, DocumentsController, ReceiptsController, SaftController, ReportsController],
  providers: [SigningService, SeriesService, DocumentsService, ReceiptsService, PdfService, SaftService, ReportsService],
  exports: [DocumentsService, ReceiptsService],
})
export class SalesModule {}
