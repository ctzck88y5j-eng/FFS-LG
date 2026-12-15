import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { CompaniesService } from '../../core/companies';
import { DocumentsService } from './documents.service';
import { DOCUMENT_TYPES, type DocumentType, PAYMENT_METHODS } from './fiscal/document-types';
import { PdfService } from './pdf.service';
import { ReceiptsService } from './receipts.service';
import { SaftService } from './saft.service';

class LineDto {
  @IsUUID() productId: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsNumberString() quantity: string;
  @IsOptional() @IsNumberString() unitPrice?: string;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsUUID() taxRateId?: string;
  @IsOptional() @IsString() exemptionCode?: string;
  @IsOptional() @IsUUID() originLineId?: string;
}

class IssueDocumentDto {
  @IsIn(Object.keys(DOCUMENT_TYPES)) documentType: DocumentType;
  @IsOptional() @IsUUID() seriesId?: string;
  @IsUUID() customerId: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsUUID() salespersonId?: string | null;
  @IsOptional() @IsUUID() warehouseId?: string | null;
  @IsOptional() @IsUUID() originDocumentId?: string | null;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
  @IsOptional() @IsIn(Object.keys(PAYMENT_METHODS)) paymentMethod?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() returnToStock?: boolean;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => LineDto) lines: LineDto[];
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
  @IsOptional() @IsString() notes?: string;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ReceiptLineDto) lines: ReceiptLineDto[];
}

const COPIES: Record<string, string> = { '1': 'Original', '2': 'Duplicado', '3': 'Triplicado', '4': 'Quadruplicado' };

@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly svc: DocumentsService,
    private readonly pdf: PdfService,
    private readonly companies: CompaniesService,
  ) {}

  @Get('types') types() {
    return { documentTypes: Object.values(DOCUMENT_TYPES), paymentMethods: PAYMENT_METHODS };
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
  ) {
    return this.svc.list(c.companyId, { type, customerId, status, from, to, q, open: open === '1', salespersonId });
  }

  @Get('statement/:customerId') statement(@Company() c: CompanyContext, @Param('customerId', ParseUUIDPipe) customerId: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.customerStatement(c.companyId, customerId, from || undefined, to || undefined);
  }

  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }

  @Get(':id/template/:type') template(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Param('type') type: DocumentType) {
    return this.svc.template(c.companyId, id, type);
  }

  @Get(':id/pdf') async pdfFile(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('copy') copy: string, @Res() res: Response) {
    const d = await this.svc.get(c.companyId, id);
    const company = await this.companies.get(c.companyId);
    const buf = await this.pdf.document(company, d, COPIES[copy] ?? 'Original');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${d.fullNumber.replace(/[ /]/g, '_')}.pdf"`);
    res.send(buf);
  }

  @Post() issue(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: IssueDocumentDto) {
    return this.svc.issue(c, u, dto);
  }

  @Roles('MANAGER') @Post(':id/cancel') cancel(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto) {
    return this.svc.cancel(c, u, id, dto.reason);
  }
}

@Controller('receipts')
export class ReceiptsController {
  constructor(
    private readonly svc: ReceiptsService,
    private readonly pdf: PdfService,
    private readonly companies: CompaniesService,
  ) {}

  @Get() list(@Company() c: CompanyContext, @Query('customerId') customerId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.list(c.companyId, { customerId, from, to });
  }
  @Get('open/:customerId') open(@Company() c: CompanyContext, @Param('customerId', ParseUUIDPipe) customerId: string) {
    return this.svc.openDocuments(c.companyId, customerId);
  }
  @Get(':id') get(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(c.companyId, id);
  }
  @Get(':id/pdf') async pdfFile(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('copy') copy: string, @Res() res: Response) {
    const r = await this.svc.get(c.companyId, id);
    const company = await this.companies.get(c.companyId);
    const buf = await this.pdf.receipt(company, r, COPIES[copy] ?? 'Original');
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

  @Roles('MANAGER') @Get() async export(@Company() c: CompanyContext, @Query('from') from: string, @Query('to') to: string, @Res() res: Response) {
    const { filename, content } = await this.svc.generate(c.companyId, from, to);
    res.setHeader('Content-Type', 'application/xml; charset=windows-1252');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  }
}
