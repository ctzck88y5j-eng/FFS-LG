import { Module } from '@nestjs/common';
import { MasterDataModule } from '../master-data/master-data.module';
import { CrmController, CrmService } from './crm';
import { ProposalsController, ProposalsService } from './proposals';

@Module({ imports: [MasterDataModule], controllers: [CrmController, ProposalsController], providers: [CrmService, ProposalsService] })
export class CrmModule {}
