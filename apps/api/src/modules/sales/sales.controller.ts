import { portfolioOf } from '../../common/permissions';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { CompaniesService } from '../../core/companies';
import { SimulationService } from '../simulation/simulation.service';
import { DocumentsService } from './documents.service';
import { DELIVERY_STATUS, DOCUMENT_TYPES, type DocumentType, PAYMENT_METHODS } from './fiscal/document-types';
import { PrintService } from './print.service';
import { ReceiptsService } from './receipts.service';
import { SaftService } from './saft.service';

class LineDto {
  @IsUUID() productId: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsNumberString() quantity: string;
  @IsOptional() @IsString() @MaxLength(10) unit?: string;
  @IsOptional() @IsNumberString() unitPrice?: string;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsNumberString() discount2Pct?: string;
  @IsOptional() @IsBoolean() isOffer?: boolean;
  @IsOptional() @IsUUID() taxRateId?: string;
  @IsOptional() @IsString() exemptionCode?: string;
  @IsOptional() @IsUUID() originLineId?: string;
}

class ChequeDto {
  @IsString() @MaxLength(100) bank: string;
  @IsString() @MaxLength(40) number: string;
  @IsDateString() date: string;
}

class ShipAddressDto {
  @IsOptional() @IsString() @MaxLength(200) address?: string;
  @IsOptional() @IsString() @MaxLength(20) postalCode?: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @MaxLength(2) country?: string;
}

class IssueDocumentDto {
  @IsIn(Object.keys(DOCUMENT_TYPES)) documentType: DocumentType;
  @IsOptional() @IsUUID() seriesId?: string;
  @IsOptional() @IsString() @MaxLength(40) manualRef?: string | null;
  @IsOptional() @IsIn(['M', 'D']) manualKind?: 'M' | 'D' | null;
  @IsOptional() @IsUUID() customerId?: string | null;
  @IsOptional() @IsUUID() supplierId?: string | null;
  @IsOptional() @IsUUID() accountId?: string | null;
  @IsOptional() @ValidateNested() @Type(() => ChequeDto) cheque?: ChequeDto | null;
  @IsOptional() @ValidateNested() @Type(() => ShipAddressDto) shipFrom?: ShipAddressDto | null;
  @IsOptional() @ValidateNested() @Type(() => ShipAddressDto) shipTo?: ShipAddressDto | null;
  @IsOptional() @IsDateString() movementStartTime?: string | null;
  @IsOptional() @IsString() @MaxLength(20) vehiclePlate?: string;
  @IsOptional() @IsUUID() vehicleId?: string | null;
  @IsOptional() @IsUUID() carrierId?: string | null;
  @IsOptional() @IsString() @MaxLength(60) trackingNumber?: string;
  @IsOptional() @IsUUID() siteId?: string | null;
  @IsOptional() @IsUUID() toWarehouseId?: string | null;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsUUID() salespersonId?: string | null;
  @IsOptional() @IsUUID() warehouseId?: string | null;
  @IsOptional() @IsUUID() originDocumentId?: string | null;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
  @IsOptional() @IsIn(Object.keys(PAYMENT_METHODS)) paymentMethod?: string;
  @IsOptional() @IsString() @MaxLength(60) customerOrderRef?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() returnToStock?: boolean;
  @IsOptional() @IsUUID() sourceGuideId?: string;
  @IsOptional() @IsUUID() wmsReturnId?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => LineDto) lines: LineDto[];
}

class DeliveryDto {
  @IsIn(Object.keys(DELIVERY_STATUS)) status: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsString() @MaxLength(20) vehiclePlate?: string;
}

class AtCodeDto {
  @IsString() @MaxLength(200) code: string;
}

class CancelDto {
  @IsString() @MaxLength(200) reason: string;
}

class ReceiptLineDto {
  @IsUUID() documentId: string;
  @IsNumberString() amount: string;
}

class IssueReceiptDto {
  @IsUUID() customerId: string;
  @IsOptional() @IsUUID() seriesId?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsIn(Object.keys(PAYMENT_METHODS)) paymentMethod: string;
  @IsOptional() @IsUUID() accountId?: string | null;
  @IsOptional() @ValidateNested() @Type(() => ChequeDto) cheque?: ChequeDto | null;
  @IsOptional() @IsString() notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ReceiptLineDto) lines: ReceiptLineDto[];
  /** Valor recebido a mais: fica como crédito do cliente */
  @IsOptional() @IsNumberString() excessAmount?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ReceiptCreditDto) credits?: ReceiptCreditDto[];
}

class ReceiptCreditDto {
  @IsUUID() creditId: string;
  @IsNumberString() amount: string;
}

class RefundDto {
  @IsNumberString() amount: string;
  @IsOptional() @IsDateString() date?: string;
  @IsIn(Object.keys(PAYMENT_METHODS)) paymentMethod: string;
  @IsOptional() @IsUUID() accountId?: string | null;
  @IsOptional() @IsString() notes?: string;
}

@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly svc: DocumentsService,
    private readonly print: PrintService,
    private readonly companies: CompaniesService,
    private readonly sim: SimulationService,
  ) {}

  /** Simula a emissão: valida tudo, devolve o documento provisório e os efeitos, e não grava nada. */
  @Post('preview') preview(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: IssueDocumentDto) {
    return this.sim.run(c.companyId, (tx) => this.svc.issue(c, u, dto, tx));
  }

  @Roles('MANAGER') @Post(':id/cancel-preview') cancelPreview(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDto,
  ) {
    return this.sim.run(c.companyId, (tx) => this.svc.cancel(c, u, id, dto.reason || 'Simulação', tx));
  }

  @Get('types') types() {
    return { documentTypes: Object.values(DOCUMENT_TYPES), paymentMethods: PAYMENT_METHODS, deliveryStatus: DELIVERY_STATUS };
  }

  @Get() list(
    @Company() c: CompanyContext,
    @Query('type') type?: string,
    @Query('customerId') customerId?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
    @Query('open') open?: string,
    @Query('salespersonId') salespersonId?: string,
    @Query('deliveryStatus') deliveryStatus?: string,
  ) {
    return this.svc.list(c.companyId, { type, customerId, status, from, to, q, open: open === '1', salespersonId: portfolioOf(c) ?? salespersonId, deliveryStatus });
  }

  /** Pré-visualização do layout de impressão (Configurações → Empresa → Impressão) */
  @Get('print-sample') async printSample(@Company() c: CompanyContext, @Query('layout') layout: string, @Query('color') color: string, @Res() res: Response) {
    const o: Record<string, string> = {};
    if (['classico', 'moderno', 'simples'].includes(layout)) o.layout = layout;
    if (color != null && /^(#[0-9a-fA-F]{6})?$/.test(color)) o.color = color;
    const buf = await this.print.sample(c.companyId, o);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="pre-visualizacao.pdf"');
    res.send(buf);
  }

  @Get('balances') balances(
    @Company() c: CompanyContext,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('salespersonId') salespersonId?: string,
    @Query('q') q?: string,
  ) {
    return this.svc.customerBalances(c.companyId, from, to, portfolioOf(c) ?? (salespersonId || undefined), q || undefined);
  }

  @Get('statement/:customerId') statement(
    @Company() c: CompanyContext,
    @Param('customerId', ParseUUIDPipe) customerId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.customerStatement(c.companyId, customerId, from || undefined, to || undefined);
  }

  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }

  @Get(':id/template/:type') template(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Param('type') type: DocumentType) {
    return this.svc.template(c.companyId, id, type);
  }

  @Get(':id/pdf') async pdfFile(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('copy') copy: string,
    @Res() res: Response,
  ) {
    const { buf, doc: d } = await this.print.document(c.companyId, u.id, id, copy);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${d.fullNumber.replace(/[ /]/g, '_')}.pdf"`);
    res.send(buf);
  }

  @Post() issue(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: IssueDocumentDto) {
    return this.svc.issue(c, u, dto);
  }

  @Post(':id/close') close(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.close(c, u, id);
  }

  @Roles('MANAGER') @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto) {
    return this.svc.cancel(c, u, id, dto.reason);
  }

  @Post(':id/delivery') delivery(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DeliveryDto) {
    return this.svc.updateDelivery(c, u, id, dto);
  }

  @Roles('MANAGER') @Post(':id/at-code') atCode(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AtCodeDto) {
    return this.svc.setAtCode(c, u, id, dto.code);
  }
}

@Controller('receipts')
export class ReceiptsController {
  constructor(
    private readonly svc: ReceiptsService,
    private readonly print: PrintService,
    private readonly companies: CompaniesService,
    private readonly sim: SimulationService,
  ) {}

  @Post('preview') preview(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: IssueReceiptDto) {
    return this.sim.run(c.companyId, (tx) => this.svc.issue(c, u, dto, tx));
  }

  @Get() list(@Company() c: CompanyContext, @Query('customerId') customerId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.list(c.companyId, { customerId, from, to });
  }
  @Get('open/:customerId') open(@Company() c: CompanyContext, @Param('customerId', ParseUUIDPipe) customerId: string) {
    return this.svc.openDocuments(c.companyId, customerId);
  }
  /** Créditos de clientes (valores recebidos a mais) */
  @Get('credits') credits(@Company() c: CompanyContext, @Query('customerId') customerId?: string, @Query('open') open?: string) {
    return this.svc.credits(c.companyId, customerId || undefined, open === '1');
  }
  @Roles('MANAGER') @Post('credits/:id/refund') refund(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RefundDto) {
    return this.svc.refund(c, u, id, dto);
  }
  @Roles('MANAGER') @Post('credit-moves/:id/cancel') cancelRefund(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelRefund(c, u, id);
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Get(':id/pdf') async pdfFile(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('copy') copy: string,
    @Res() res: Response,
  ) {
    const { buf, doc: r } = await this.print.receipt(c.companyId, u.id, id, copy);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${r.fullNumber.replace(/[ /]/g, '_')}.pdf"`);
    res.send(buf);
  }
  @Post() issue(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: IssueReceiptDto) {
    return this.svc.issue(c, u, dto);
  }
  @Roles('MANAGER') @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto) {
    return this.svc.cancel(c, u, id, dto.reason);
  }
}

@Controller('saft')
export class SaftController {
  constructor(private readonly svc: SaftService) {}

  @Roles('MANAGER') @Get('validate') validate(@Company() c: CompanyContext, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.check(c.companyId, from, to);
  }

  @Roles('MANAGER') @Get() async export(@Company() c: CompanyContext, @Query('from') from: string, @Query('to') to: string, @Res() res: Response) {
    const { filename, content } = await this.svc.generate(c.companyId, from, to);
    res.setHeader('Content-Type', 'application/xml; charset=windows-1252');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  }
}
