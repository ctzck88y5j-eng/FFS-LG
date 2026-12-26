import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { InventoryService } from './inventory.service';
import { COUNT_REASONS, MANUAL_REASONS } from './reasons';

class WarehouseDto {
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsUUID() carrierId?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

class MovementDto {
  @IsUUID() productId: string;
  @IsUUID() warehouseId: string;
  @IsIn(['IN', 'OUT', 'ADJUST']) type: 'IN' | 'OUT' | 'ADJUST';
  @IsNumberString() quantity: string;
  @IsOptional() @IsNumberString() unitCost?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() reference?: string;
  @IsOptional() @IsString() notes?: string;
  /** Motivo do movimento (obrigatório nos movimentos manuais) */
  @IsString() @Length(1, 40) reason: string;
  /** Saídas e acertos negativos: colaborador responsável e se o valor lhe é imputado */
  @IsOptional() @IsUUID() responsibleId?: string | null;
  @IsOptional() @IsBoolean() chargeResponsible?: boolean;
}

class TransferDto {
  @IsUUID() productId: string;
  @IsUUID() fromWarehouseId: string;
  @IsUUID() toWarehouseId: string;
  @IsNumberString() quantity: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() notes?: string;
}

@Controller('inventory')
export class InventoryController {
  constructor(private readonly svc: InventoryService) {}

  @Get('warehouses') warehouses(@Company() c: CompanyContext) {
    return this.svc.listWarehouses(c.companyId);
  }
  @Roles('MANAGER') @Post('warehouses') createWarehouse(@Company() c: CompanyContext, @Body() dto: WarehouseDto) {
    return this.svc.saveWarehouse(c.companyId, null, dto);
  }
  @Roles('MANAGER') @Put('warehouses/:id') updateWarehouse(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WarehouseDto) {
    return this.svc.saveWarehouse(c.companyId, id, dto);
  }

  @Get('levels') levels(@Company() c: CompanyContext, @Query('warehouseId') w?: string) {
    return this.svc.levels(c.companyId, w || undefined);
  }
  @Get('analysis') analysis(
    @Company() c: CompanyContext,
    @Query('partnerId') partnerId?: string,
    @Query('supplierId') supplierId?: string,
    @Query('brandId') brandId?: string,
    @Query('familyId') familyId?: string,
  ) {
    const u = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
    return this.svc.analysis(c.companyId, { partnerId: partnerId === 'none' ? 'none' : u(partnerId), supplierId: u(supplierId), brandId: u(brandId), familyId: u(familyId) });
  }
  @Get('movements') movements(
    @Company() c: CompanyContext,
    @Query('productId') productId?: string,
    @Query('warehouseId') warehouseId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.movements(c.companyId, { productId: productId || undefined, warehouseId: warehouseId || undefined, from: from || undefined, to: to || undefined });
  }
  @Get('reasons') reasons() {
    return { manual: MANUAL_REASONS, count: COUNT_REASONS };
  }
  @Roles('MANAGER') @Post('movements') movement(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: MovementDto) {
    return this.svc.manualMovement(c.companyId, u.id, dto);
  }
  @Roles('MANAGER') @Post('transfers') transfer(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: TransferDto) {
    return this.svc.transfer(c.companyId, u.id, dto);
  }
}
