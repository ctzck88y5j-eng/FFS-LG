import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumberString, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { HrService } from './hr.service';
import { ABSENCE_TYPES, ALLOWANCE_TYPES } from './payroll-calc';

class AllowanceDto {
  @IsIn(ALLOWANCE_TYPES.map((t) => t.code)) code: string;
  @IsNumberString() amount: string;
  @IsOptional() @IsInt() @Min(0) @Max(50) quantity?: number;
  @IsOptional() @IsIn(['SEM_LIMITES', 'ALARGAMENTO', 'ACORDADO']) modality?: string;
  @IsOptional() @IsString() @MaxLength(100) description?: string;
  @IsOptional() @IsBoolean() irs?: boolean;
  @IsOptional() @IsBoolean() ss?: boolean;
  @IsOptional() @IsBoolean() lostOnUnjustified?: boolean;
}

class EmployeeDto {
  @IsOptional() @IsString() @Length(1, 20) number?: string;
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() taxId?: string;
  @IsOptional() @IsString() socialSecurityNumber?: string;
  @IsOptional() @IsDateString() birthDate?: string | null;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() postalCode?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() iban?: string;
  @IsOptional() @IsString() jobTitle?: string;
  @IsOptional() @IsString() department?: string;
  @IsOptional() @IsIn(['SEM_TERMO', 'TERMO_CERTO', 'TERMO_INCERTO', 'ESTAGIO', 'OUTRO']) contractType?: string;
  @IsDateString() hireDate: string;
  @IsOptional() @IsDateString() contractEndDate?: string | null;
  @IsOptional() @IsDateString() terminationDate?: string | null;
  @IsOptional() @IsNumberString() baseSalary?: string;
  @IsOptional() @IsNumberString() weeklyHours?: string;
  @IsOptional() @IsNumberString() mealAllowanceDaily?: string;
  @IsOptional() @IsIn(['CASH', 'CARD']) mealAllowanceType?: string;
  @IsOptional() @IsString() @MaxLength(10) irsTable?: string;
  @IsOptional() @IsInt() @Min(0) irsDependents?: number;
  @IsOptional() @IsNumberString() irsFixedRate?: string | null;
  @IsOptional() @IsNumberString() socialSecurityRate?: string;
  @IsOptional() @IsNumberString() employerSocialSecurityRate?: string;
  @IsOptional() @IsIn(['FULL', 'TWELFTHS']) subsidyMode?: string;
  @IsOptional() @IsInt() @Min(0) vacationDays?: number;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => AllowanceDto) allowances?: AllowanceDto[];
  @IsOptional() @IsString() @MaxLength(20) salesCode?: string;
  @IsOptional() @IsUUID() commissionPlanId?: string | null;
  @IsOptional() @IsNumberString() monthlySalesTarget?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class AbsenceDto {
  @IsUUID() employeeId: string;
  @IsIn(Object.keys(ABSENCE_TYPES)) type: string;
  @IsDateString() startDate: string;
  @IsDateString() endDate: string;
  @IsOptional() @IsString() notes?: string;
}

class SettingsDto {
  @IsOptional() @IsNumberString() mealExemptCash?: string;
  @IsOptional() @IsNumberString() mealExemptCard?: string;
  @IsOptional() @IsInt() @Min(1) @Max(12) holidaySubsidyMonth?: number;
  @IsOptional() @IsInt() @Min(1) @Max(12) christmasSubsidyMonth?: number;
  @IsOptional() @IsArray() @IsDateString({}, { each: true }) extraHolidays?: string[];
}

class CsvDto {
  @IsString() @MaxLength(2_000_000) csv: string;
}

class RunDto {
  @IsInt() @Min(2000) @Max(2100) year: number;
  @IsInt() @Min(1) @Max(12) month: number;
}

class AdjustmentDto {
  @IsString() @Length(1, 100) description: string;
  @IsNumberString() amount: string;
  @IsBoolean() irs: boolean;
  @IsBoolean() ss: boolean;
}

class AdjustmentsDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => AdjustmentDto) adjustments: AdjustmentDto[];
}

class PayDto {
  @IsOptional() @IsUUID() accountId?: string | null;
  @IsOptional() @IsDateString() paymentDate?: string;
}

@Roles('MANAGER')
class SimOverridesDto {
  @IsOptional() @IsNumberString() baseSalary?: string;
  @IsOptional() @IsNumberString() mealAllowanceDaily?: string;
  @IsOptional() @IsIn(['CASH', 'CARD']) mealAllowanceType?: string;
  @IsOptional() @IsString() @MaxLength(10) irsTable?: string;
  @IsOptional() @IsInt() @Min(0) irsDependents?: number;
  @IsOptional() @IsString() irsFixedRate?: string | null;
  @IsOptional() @IsNumberString() socialSecurityRate?: string;
  @IsOptional() @IsNumberString() employerSocialSecurityRate?: string;
  @IsOptional() @IsIn(['FULL', 'TWELFTHS']) subsidyMode?: string;
  @IsOptional() @IsDateString() hireDate?: string;
}
class SimAdjustmentDto {
  @IsOptional() @IsString() description?: string;
  @IsNumberString() amount: string;
  @IsOptional() @IsBoolean() irs?: boolean;
  @IsOptional() @IsBoolean() ss?: boolean;
}
class SimulationDto {
  @IsInt() @Min(2000) @Max(2100) year: number;
  @IsInt() @Min(1) @Max(12) month: number;
  @IsOptional() @IsUUID() employeeId?: string | null;
  @IsOptional() @ValidateNested() @Type(() => SimOverridesDto) overrides?: SimOverridesDto;
  @IsOptional() @IsBoolean() useRecordedAbsences?: boolean;
  @IsOptional() absenceDays?: Record<string, number>;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => SimAdjustmentDto) adjustments?: SimAdjustmentDto[];
  @IsOptional() @IsNumberString() targetNet?: string | null;
}

@Controller('hr')
export class HrController {
  constructor(private readonly svc: HrService) {}

  @Get('absence-types') absenceTypes() {
    return ABSENCE_TYPES;
  }
  /** Catálogo de subsídios e abonos (CCT) com o tratamento em IRS/SS e a base legal. */
  @Get('allowance-types') allowanceTypes() {
    return ALLOWANCE_TYPES;
  }

  @Get('employees') employees(@Company() c: CompanyContext, @Query('q') q?: string, @Query('all') all?: string) {
    return this.svc.listEmployees(c.companyId, q, all === '1');
  }
  @Get('employees/:id') employee(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getEmployee(c.companyId, id);
  }
  @Post('employees') createEmployee(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: EmployeeDto) {
    return this.svc.saveEmployee(c, u, null, dto);
  }
  @Put('employees/:id') updateEmployee(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EmployeeDto) {
    return this.svc.saveEmployee(c, u, id, dto);
  }

  @Get('absences') absences(@Company() c: CompanyContext, @Query('employeeId') employeeId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.listAbsences(c.companyId, { employeeId, from, to });
  }
  @Post('absences') createAbsence(@Company() c: CompanyContext, @Body() dto: AbsenceDto) {
    return this.svc.createAbsence(c.companyId, dto);
  }
  @Delete('absences/:id') deleteAbsence(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteAbsence(c.companyId, id);
  }
  @Get('vacations/:year') vacations(@Company() c: CompanyContext, @Param('year', ParseIntPipe) year: number) {
    return this.svc.vacationMap(c.companyId, year);
  }

  @Post('simulate') simulate(@Company() c: CompanyContext, @Body() dto: SimulationDto) {
    return this.svc.simulate(c.companyId, dto);
  }

  @Get('settings') settings(@Company() c: CompanyContext) {
    return this.svc.getSettings(c.companyId);
  }
  @Roles('ADMIN') @Put('settings') saveSettings(@Company() c: CompanyContext, @Body() dto: SettingsDto) {
    return this.svc.saveSettings(c.companyId, dto);
  }
  @Get('irs/:year') irs(@Company() c: CompanyContext, @Param('year', ParseIntPipe) year: number) {
    return this.svc.irsTables(c.companyId, year);
  }
  @Roles('ADMIN') @Post('irs/:year') importIrs(@Company() c: CompanyContext, @Param('year', ParseIntPipe) year: number, @Body() dto: CsvDto) {
    return this.svc.importIrs(c.companyId, year, dto.csv);
  }
  @Roles('ADMIN') @Delete('irs/:year/:table') deleteIrs(@Company() c: CompanyContext, @Param('year', ParseIntPipe) year: number, @Param('table') table: string) {
    return this.svc.deleteIrsTable(c.companyId, year, table);
  }

  @Get('payroll') runs(@Company() c: CompanyContext) {
    return this.svc.listRuns(c.companyId);
  }
  @Post('payroll') createRun(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: RunDto) {
    return this.svc.createRun(c, u, dto.year, dto.month);
  }
  @Get('payroll/:id') run(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getRun(c.companyId, id);
  }
  @Delete('payroll/:id') deleteRun(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteRun(c, id);
  }
  @Post('payroll/:id/recalculate') recalc(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.recalcRun(c, id);
  }
  @Put('payroll/:id/payslips/:slipId/adjustments') adjust(
    @Company() c: CompanyContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slipId', ParseUUIDPipe) slipId: string,
    @Body() dto: AdjustmentsDto,
  ) {
    return this.svc.setAdjustments(c, id, slipId, dto.adjustments);
  }
  @Post('payroll/:id/close') close(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setStatus(c, u, id, 'close');
  }
  @Roles('ADMIN') @Post('payroll/:id/reopen') reopen(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setStatus(c, u, id, 'reopen');
  }
  @Post('payroll/:id/pay') pay(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PayDto) {
    return this.svc.setStatus(c, u, id, 'pay', dto);
  }
  @Roles('ADMIN') @Post('payroll/:id/unpay') unpay(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setStatus(c, u, id, 'unpay');
  }
  @Get('payroll/:id/declarations') declarations(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.declarations(c.companyId, id);
  }
  @Get('payroll/:id/transfers') async transfers(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.svc.transfersCsv(c.companyId, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    if (f.missing.length) res.setHeader('X-Missing-Iban', encodeURIComponent(f.missing.join(', ')));
    res.send(f.content);
  }
  @Get('payroll/:id/pdf') async pdf(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Query('payslip') payslip: string | undefined, @Res() res: Response) {
    const buf = await this.svc.payslipPdf(c.companyId, id, payslip || undefined);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="recibos_${id.slice(0, 8)}.pdf"`);
    res.send(buf);
  }
}
