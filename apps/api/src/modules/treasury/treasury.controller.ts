import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { TreasuryService } from './treasury.service';

class AccountDto {
  @IsString() @MaxLength(20) code: string;
  @IsString() @MaxLength(200) name: string;
  @IsOptional() @IsIn(['BANK', 'CASH']) type?: 'BANK' | 'CASH';
  @IsOptional() @IsString() @MaxLength(50) iban?: string;
  @IsOptional() @IsString() @MaxLength(20) swift?: string;
  @IsOptional() @IsNumberString() openingBalance?: string;
  @IsOptional() @IsDateString() openingDate?: string | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

class MovementDto {
  @IsUUID() accountId: string;
  @IsOptional() @IsDateString() date?: string;
  @IsString() @MaxLength(200) description: string;
  @IsNumberString() amount: string;
  @IsOptional() @IsString() @MaxLength(60) category?: string;
  @IsOptional() @IsString() @MaxLength(100) reference?: string;
}

class TransferDto {
  @IsUUID() fromAccountId: string;
  @IsUUID() toAccountId: string;
  @IsNumberString() amount: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
}

class DepositDto {
  @IsOptional() @IsDateString() date?: string;
  @IsUUID() accountId: string;
  @IsOptional() @IsUUID('all', { each: true }) movementIds?: string[];
  @IsOptional() @IsUUID('all', { each: true }) chequeIds?: string[];
  @IsOptional() @IsString() @MaxLength(100) bankReference?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

class StatementDto {
  @IsString() @MaxLength(10_000_000) csv: string;
}

class MatchDto {
  @IsUUID() movementId: string;
}

class FromLineDto {
  @IsOptional() @IsString() @MaxLength(60) category?: string;
}

@Controller('treasury')
export class TreasuryController {
  constructor(private readonly svc: TreasuryService) {}

  @Get('accounts') accounts(@Company() c: CompanyContext) {
    return this.svc.accounts(c.companyId);
  }
  @Roles('MANAGER') @Post('accounts') createAccount(@Company() c: CompanyContext, @Body() dto: AccountDto) {
    return this.svc.saveAccount(c.companyId, null, dto);
  }
  @Roles('MANAGER') @Put('accounts/:id') updateAccount(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AccountDto) {
    return this.svc.saveAccount(c.companyId, id, dto);
  }

  @Get('movements') movements(
    @Company() c: CompanyContext,
    @Query('accountId') accountId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
    @Query('reconciled') reconciled?: string,
  ) {
    return this.svc.movements(c.companyId, { accountId, from, to, q, reconciled });
  }
  @Roles('MANAGER') @Post('movements') createMovement(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: MovementDto) {
    return this.svc.createManual(c.companyId, u.id, dto);
  }
  @Roles('MANAGER') @Delete('movements/:id') deleteMovement(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteManual(c.companyId, id);
  }
  @Get('cheques') cheques(@Company() c: CompanyContext, @Query('status') status?: string) {
    return this.svc.cheques(c.companyId, ['C', 'D', 'A', 'ALL'].includes(status ?? '') ? status : 'C');
  }
  @Get('deposit-sheet') depositSheet(@Company() c: CompanyContext, @Query('date') date?: string, @Query('cashAccountId') cashAccountId?: string) {
    return this.svc.depositSheet(c.companyId, date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined, cashAccountId || undefined);
  }
  @Get('deposits') deposits(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.deposits(c.companyId, { from, to });
  }
  @Get('deposits/:id') deposit(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deposit(c.companyId, id);
  }
  @Post('deposits') createDeposit(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: DepositDto) {
    return this.svc.createDeposit(c.companyId, u.id, dto);
  }
  @Roles('MANAGER') @Post('deposits/:id/cancel') cancelDeposit(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelDeposit(c.companyId, id);
  }
  @Roles('MANAGER') @Post('transfers') transfer(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: TransferDto) {
    return this.svc.transfer(c.companyId, u.id, dto);
  }

  @Get('accounts/:id/statement') statement(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('pending') pending?: string) {
    return this.svc.statementLines(c.companyId, id, pending === '1');
  }
  @Roles('MANAGER') @Post('accounts/:id/statement') importStatement(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatementDto) {
    return this.svc.importStatement(c.companyId, id, dto.csv);
  }
  @Roles('MANAGER') @Post('accounts/:id/auto-match') autoMatch(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.autoMatch(c.companyId, id).then((matched) => ({ matched }));
  }
  @Get('statement-lines/:id/suggestions') suggestions(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.suggestions(c.companyId, id);
  }
  @Roles('MANAGER') @Post('statement-lines/:id/match') match(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MatchDto) {
    return this.svc.match(c.companyId, id, dto.movementId);
  }
  @Roles('MANAGER') @Post('statement-lines/:id/unmatch') unmatch(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.unmatch(c.companyId, id);
  }
  @Roles('MANAGER') @Post('statement-lines/:id/create-movement') fromLine(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FromLineDto,
  ) {
    return this.svc.createFromLine(c.companyId, u.id, id, dto.category ?? '');
  }
  @Roles('MANAGER') @Delete('statement-lines/:id') deleteLine(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteStatementLine(c.companyId, id);
  }

  @Get('forecast') forecast(@Company() c: CompanyContext, @Query('weeks') weeks?: string) {
    return this.svc.forecast(c.companyId, Math.min(Math.max(Number(weeks) || 12, 1), 52));
  }
}
