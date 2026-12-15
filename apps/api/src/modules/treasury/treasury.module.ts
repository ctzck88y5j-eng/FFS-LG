import { Global, Module } from '@nestjs/common';
import { TreasuryController } from './treasury.controller';
import { TreasuryService } from './treasury.service';

/** Tesouraria — global para que vendas, compras e RH registem movimentos. */
@Global()
@Module({ controllers: [TreasuryController], providers: [TreasuryService], exports: [TreasuryService] })
export class TreasuryModule {}
