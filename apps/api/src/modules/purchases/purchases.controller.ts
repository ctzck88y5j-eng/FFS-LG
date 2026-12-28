import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { PAYMENT_METHODS } from '../sales/fiscal/document-types';
import { SimulationService } from '../simulation/simulation.service';
import { InvoiceReaderService } from './invoice-reader';
import { DIFFERENCE_REASONS, PURCHASE_TYPES, PurchasesService, type PurchaseType } from './purchases.service';

class ReadInvoiceDto {
  /** Conteúdo do código QR da AT, lido no browser */
  @IsOptional() @IsString() @MaxLength(2000) qr?: string;
  @IsOptional() @IsString() @MaxLength(60) mediaType?: string;
  /** Ficheiro em base64 (PDF ou imagem), até ~24 MB */
  @IsOptional() @IsString() @MaxLength(26_000_000) data?: string;
  /** invoice (fatura/NC) ou transport (guia de remessa/transporte) */
  @IsOptional() @IsIn(['invoice', 'transport']) kind?: 'invoice' | 'transport';
}

class PurchaseLineDto {
  @IsUUID() productId: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsNumberString() quantity: string;
  @IsOptional() @IsString() @MaxLength(10) unit?: string;
  @IsOptional() @IsNumberString() unitCost?: string;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsNumberString() taxPercentage?: string;
  /** IVA da linha tal como está na fatura (acerto de arredondamento do fornecedor, até 0,05 € ou 0,2 %) */
  @IsOptional() @IsNumberString() taxAmount?: string;
  @IsOptional() @IsUUID() originLineId?: string | null;
  @IsOptional() @IsNumberString() documentQuantity?: string | null;
  @IsOptional() @IsIn(['', ...DIFFERENCE_REASONS]) differenceReason?: string;
  @IsOptional() @IsString() @MaxLength(200) differenceNote?: string;
}

class PurchaseFileDto {
  @IsString() @MaxLength(200) name: string;
  @IsString() @MaxLength(100) mimeType: string;
  @IsString() @MaxLength(21_000_000) data: string;
}

class PurchaseDto {
  @IsIn(Object.keys(PURCHASE_TYPES)) documentType: PurchaseType;
  @IsUUID() supplierId: string;
  @IsOptional() @IsString() @MaxLength(60) supplierReference?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsDateString() expectedDate?: string;
  @IsOptional() @IsUUID() warehouseId?: string | null;
  @IsOptional() @IsUUID() originId?: string | null;
  @IsOptional() @IsBoolean() returnStock?: boolean;
  @IsOptional() @IsUUID() wmsReturnId?: string;
  @IsOptional() @IsIn(Object.keys(PAYMENT_METHODS)) paymentMethod?: string;
  @IsOptional() @IsUUID() accountId?: string | null;
  @IsOptional() @IsString() notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => PurchaseLineDto) lines: PurchaseLineDto[];
  @IsOptional() @ValidateNested() @Type(() => PurchaseFileDto) file?: PurchaseFileDto | null;
}

class PaymentLineDto {
  @IsUUID() documentId: string;
  @IsNumberString() amount: string;
}

class PaymentDto {
  @IsUUID() supplierId: string;
  @IsOptional() @IsDateString() date?: string;
  @IsIn(Object.keys(PAYMENT_METHODS)) paymentMethod: string;
  @IsOptional() @IsUUID() accountId?: string | null;
  @IsOptional() @IsString() notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => PaymentLineDto) lines: PaymentLineDto[];
}

class CancelDto {
  @IsString() @MaxLength(200) reason: string;
}

@Controller('purchases')
export class PurchasesController {
  constructor(
    private readonly svc: PurchasesService,
    private readonly sim: SimulationService,
    private readonly reader: InvoiceReaderService,
  ) {}

  /** Lê uma fatura de fornecedor (QR da AT e, se configurado, linhas pelo Claude). Não grava nada. */
  @Get('read-invoice') readStatus() {
    return { aiAvailable: this.reader.aiAvailable };
  }
  /** Contador das leituras automáticas do mês (o que vai ser debitado) */
  @Get('read-invoice/usage') usage(@Company() c: CompanyContext, @Query('month') month?: string) {
    return this.reader.usage(c.companyId, month);
  }
  /** Artigo genérico para lançar pelos totais do QR (uma linha por taxa de IVA) */
  @Post('read-invoice/generic-item') genericItem(@Company() c: CompanyContext) {
    return this.reader.genericItem(c.companyId);
  }
  @Post('read-invoice') read(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ReadInvoiceDto) {
    return this.reader.read(c.companyId, dto, u.id);
  }

  @Post('preview') preview(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PurchaseDto) {
    return this.sim.run(c.companyId, (tx) => this.svc.issue(c, u, dto, tx));
  }
  @Roles('MANAGER') @Post('payments/preview') payPreview(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PaymentDto) {
    return this.sim.run(c.companyId, (tx) => this.svc.pay(c, u, dto, tx));
  }

  @Get('types') types() {
    return Object.values(PURCHASE_TYPES);
  }
  @Get('reorder') reorder(@Company() c: CompanyContext, @Query('supplierId') supplierId?: string) {
    return this.svc.reorderSuggestions(c.companyId, supplierId || undefined);
  }
  @Get('balances') balances(@Company() c: CompanyContext, @Query('from') from: string, @Query('to') to: string, @Query('q') q?: string) {
    return this.svc.balances(c.companyId, from, to, q || undefined);
  }
  @Get('statement/:supplierId') statement(
    @Company() c: CompanyContext,
    @Param('supplierId', ParseUUIDPipe) supplierId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.statement(c.companyId, supplierId, from || undefined, to || undefined);
  }
  /** Para devolver um artigo: fornecedor habitual (ou o da última compra) e taxa de IVA */
  @Get('return-hint/:productId') returnHint(@Company() c: CompanyContext, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.svc.returnHint(c.companyId, productId);
  }
  /** Faturas e receções do fornecedor de onde se pode devolver (com o preço de compra do artigo, se indicado) */
  @Get('returnable/:supplierId') returnable(@Company() c: CompanyContext, @Param('supplierId', ParseUUIDPipe) supplierId: string, @Query('productId') productId?: string) {
    return this.svc.returnable(c.companyId, supplierId, productId || undefined);
  }
  @Get('open/:supplierId') open(@Company() c: CompanyContext, @Param('supplierId', ParseUUIDPipe) supplierId: string) {
    return this.svc.openDocuments(c.companyId, supplierId);
  }
  @Get('payments') payments(@Company() c: CompanyContext, @Query('supplierId') supplierId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.listPayments(c.companyId, { supplierId, from, to });
  }
  @Get('payments/:id') payment(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getPayment(c.companyId, id);
  }
  @Roles('MANAGER') @Post('payments') pay(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PaymentDto) {
    return this.svc.pay(c, u, dto);
  }
  @Roles('MANAGER') @Post('payments/:id/cancel') cancelPayment(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDto,
  ) {
    return this.svc.cancelPayment(c, u, id, dto.reason);
  }

  @Get() list(
    @Company() c: CompanyContext,
    @Query('type') type?: string,
    @Query('supplierId') supplierId?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
    @Query('open') open?: string,
  ) {
    return this.svc.list(c.companyId, { type, supplierId, status, from, to, q, open: open === '1' });
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Get('files/:fileId') async file(@Company() c: CompanyContext, @Param('fileId', ParseUUIDPipe) fileId: string, @Query('download') download: string, @Res() res: Response) {
    const f = await this.svc.file(c.companyId, fileId);
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.send(f.data);
  }
  @Get(':id/template/:type') template(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Param('type') type: PurchaseType) {
    return this.svc.template(c.companyId, id, type);
  }
  @Post() issue(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PurchaseDto) {
    return this.svc.issue(c, u, dto);
  }
  @Roles('MANAGER') @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto) {
    return this.svc.cancel(c, u, id, dto.reason);
  }
}
