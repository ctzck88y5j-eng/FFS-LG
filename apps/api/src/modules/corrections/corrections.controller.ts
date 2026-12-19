import { Body, Controller, Get, Module, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, Length, ValidateNested } from 'class-validator';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { InventoryModule } from '../inventory/inventory.module';
import { PurchasesModule } from '../purchases/purchases.module';
import { SalesModule } from '../sales/sales.module';
import { CorrectionsService } from './corrections.service';

class LineDto {
  @IsUUID() productId: string;
  @IsOptional() @IsString() description?: string;
  @IsNumberString() quantity: string;
  @IsOptional() @IsNumberString() unitPrice?: string;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsNumberString() discount2Pct?: string;
}
class ShipDto {
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() postalCode?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() country?: string;
}
class Base {
  /** false (por omissão): só simula · true: aplica */
  @IsOptional() @IsBoolean() commit?: boolean;
}
class InvoiceReplacementDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() paymentMethod?: string;
  @IsOptional() @IsString() notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => LineDto) lines: LineDto[];
}
class InvoiceFixDto extends Base {
  @IsUUID() documentId: string;
  @IsIn(['cancel', 'credit']) mode: 'cancel' | 'credit';
  @IsString() @Length(3, 200) reason: string;
  @IsOptional() @ValidateNested() @Type(() => InvoiceReplacementDto) replacement?: InvoiceReplacementDto | null;
}
class ReissueDto {
  @IsUUID() customerId: string;
  @IsOptional() @IsNumberString() amount?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() paymentMethod?: string;
  @IsOptional() @IsUUID() accountId?: string | null;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) documentIds?: string[];
}
class ReceiptFixDto extends Base {
  @IsUUID() receiptId: string;
  @IsString() @Length(3, 200) reason: string;
  @IsOptional() @ValidateNested() @Type(() => ReissueDto) reissue?: ReissueDto | null;
}
class CountDto {
  @IsUUID() productId: string;
  @IsNumberString() counted: string;
}
class StockFixDto extends Base {
  @IsUUID() warehouseId: string;
  @IsString() @Length(3, 200) reason: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => CountDto) lines: CountDto[];
}
class DuplicateFixDto extends Base {
  @IsIn(['receipt', 'supplier_payment']) kind: 'receipt' | 'supplier_payment';
  @IsUUID() id: string;
  @IsString() @Length(3, 200) reason: string;
}
class GuideReplacementDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @ValidateNested() @Type(() => ShipDto) shipTo?: ShipDto | null;
  @IsOptional() @IsString() vehiclePlate?: string;
  @IsOptional() @IsDateString() movementStartTime?: string | null;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => LineDto) lines?: LineDto[];
}
class GuideFixDto extends Base {
  @IsUUID() documentId: string;
  @IsString() @Length(3, 200) reason: string;
  @IsOptional() @ValidateNested() @Type(() => GuideReplacementDto) replacement?: GuideReplacementDto | null;
}
class DeliveryFixDto extends Base {
  @IsUUID() documentId: string;
  @IsIn(['PENDING', 'IN_TRANSIT', 'DELIVERED', 'FAILED']) status: 'PENDING' | 'IN_TRANSIT' | 'DELIVERED' | 'FAILED';
  @IsOptional() @IsString() notes?: string;
}
class InvoiceGuidesDto extends Base {
  @IsArray() @ArrayMinSize(1) @IsUUID('all', { each: true }) documentIds: string[];
  @IsOptional() @IsDateString() date?: string;
}

/** Verificação de problemas e assistentes de correção (sempre simulados antes de aplicar). */
@Controller('corrections')
export class CorrectionsController {
  constructor(private readonly svc: CorrectionsService) {}

  @Get('checks') checks(@Company() c: CompanyContext) {
    return this.svc.checks(c.companyId);
  }

  @Get('lookup') lookup(@Company() c: CompanyContext, @Query('kind') kind: string, @Query('id') id: string) {
    return this.svc.lookup(c.companyId, kind, id);
  }

  @Roles('MANAGER') @Post('invoice') invoice(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: InvoiceFixDto) {
    return this.svc.invoice(c, u, dto, !!dto.commit);
  }
  @Roles('MANAGER') @Post('receipt') receipt(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ReceiptFixDto) {
    return this.svc.receipt(c, u, dto, !!dto.commit);
  }
  @Roles('MANAGER') @Post('stock') stock(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: StockFixDto) {
    return this.svc.stock(c, u, dto, !!dto.commit);
  }
  @Roles('MANAGER') @Post('duplicate') duplicate(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: DuplicateFixDto) {
    return this.svc.duplicate(c, u, dto, !!dto.commit);
  }
  @Roles('MANAGER') @Post('guide') guide(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: GuideFixDto) {
    return this.svc.guide(c, u, dto, !!dto.commit);
  }
  @Post('delivery') delivery(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: DeliveryFixDto) {
    return this.svc.delivery(c, u, dto, !!dto.commit);
  }
  @Post('invoice-guides') invoiceGuides(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: InvoiceGuidesDto) {
    return this.svc.invoiceGuides(c, u, dto, !!dto.commit);
  }
}

@Module({
  imports: [SalesModule, PurchasesModule, InventoryModule],
  providers: [CorrectionsService],
  controllers: [CorrectionsController],
})
export class CorrectionsModule {}
