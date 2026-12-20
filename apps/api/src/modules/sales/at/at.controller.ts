import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import type { Response } from 'express';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../../common/auth.decorators';
import { AtService } from './at.service';

class AtSettingsDto {
  @IsOptional() @IsIn(['REALTIME', 'MONTHLY', 'MANUAL']) invoiceMode?: 'REALTIME' | 'MONTHLY' | 'MANUAL';
  @IsOptional() @IsIn(['REALTIME', 'MANUAL']) transportMode?: 'REALTIME' | 'MANUAL';
  @IsOptional() @IsInt() @Min(1) @Max(28) monthlyDay?: number;
  @IsOptional() @IsIn(['SIMULATION', 'TEST', 'PRODUCTION']) environment?: 'SIMULATION' | 'TEST' | 'PRODUCTION';
  @IsOptional() @IsString() username?: string;
  @IsOptional() @IsString() password?: string;
  @IsOptional() @IsString() atPublicKey?: string;
  @IsOptional() @IsString() clientCert?: string;
  @IsOptional() @IsString() clientCertPassword?: string;
  @IsOptional() @IsString() invoiceUrl?: string;
  @IsOptional() @IsString() transportUrl?: string;
}
class MonthlyDto {
  @IsOptional() @IsString() period?: string;
}

@Controller('at')
export class AtController {
  constructor(private readonly at: AtService) {}

  @Get('settings') settings(@Company() c: CompanyContext) {
    return this.at.settings(c.companyId);
  }
  @Roles('ADMIN') @Put('settings') save(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: AtSettingsDto) {
    return this.at.saveSettings(c, u, dto);
  }
  @Get('submissions') list(@Company() c: CompanyContext, @Query('status') status?: string, @Query('kind') kind?: string) {
    return this.at.list(c.companyId, { status: status || undefined, kind: kind || undefined });
  }
  @Get('summary') summary(@Company() c: CompanyContext) {
    return this.at.summary(c.companyId);
  }
  @Get('submissions/:id/file') async file(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.at.file(c.companyId, id);
    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.send(f.content);
  }
  @Roles('MANAGER') @Post('submissions/:id/retry') retry(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.at.retry(c, id);
  }
  @Roles('MANAGER') @Post('documents/:id') send(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.at.sendDocument(c, id);
  }
  @Roles('MANAGER') @Post('monthly') monthly(@Company() c: CompanyContext, @Body() dto: MonthlyDto) {
    return this.at.runMonthly(c, dto.period);
  }
}
