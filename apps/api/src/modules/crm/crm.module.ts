import { Module } from '@nestjs/common';
import { MasterDataModule } from '../master-data/master-data.module';
import { CrmController, CrmService } from './crm';

@Module({ imports: [MasterDataModule], controllers: [CrmController], providers: [CrmService] })
export class CrmModule {}
