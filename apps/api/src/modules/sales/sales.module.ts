import { AtController } from './at/at.controller';
import { AtService } from './at/at.service';
import { Module } from '@nestjs/common';
import { CompaniesModule } from '../../core/companies';
import { CommercialController } from './commercial.controller';
import { CommercialService } from './commercial';
import { DocumentsService } from './documents.service';
import { PdfService } from './pdf.service';
import { PrintService } from './print.service';
import { CertificationController, CertificationService } from './certification';
import { PickingController, PickingService } from './picking';
import { DeliveryRoutesController, DeliveryRoutesService } from './delivery-routes';
import { ReceiptsService } from './receipts.service';
import { ReportsController, ReportsService } from './reports';
import { DocumentsController, ReceiptsController, SaftController } from './sales.controller';
import { SaftService } from './saft.service';
import { SeriesController, SeriesService } from './series';
import { SigningService } from './signing.service';

@Module({
  imports: [CompaniesModule],
  controllers: [
    SeriesController,
    CertificationController,
    DocumentsController,
    ReceiptsController,
    SaftController,
    ReportsController,
    PickingController,
    AtController,
    DeliveryRoutesController,
    CommercialController,
  ],
  providers: [
    SigningService,
    SeriesService,
    DocumentsService,
    ReceiptsService,
    PdfService,
    PrintService,
    CertificationService,
    SaftService,
    ReportsService,
    PickingService,
    AtService,
    DeliveryRoutesService,
    CommercialService,
  ],
  exports: [DocumentsService, ReceiptsService, CommercialService, PickingService, DeliveryRoutesService],
})
export class SalesModule {}
