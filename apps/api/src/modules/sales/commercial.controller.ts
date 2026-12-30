import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumberString, IsObject, IsOptional, IsString, IsUUID, Length, MaxLength, Min, ValidateNested } from 'class-validator';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { addDays, todayIso } from '../../common/util';
import { CommercialService, ISSUE_KINDS, ISSUE_REASONS, STAGES } from './commercial';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const d = (v: string | undefined, def: string) => (v && DATE.test(v) ? v : def);
const yearStart = () => `${todayIso().slice(0, 4)}-01-01`;
const UUID = /^[0-9a-f-]{36}$/i;

class SettingsDto {
  @IsOptional() @IsObject() policies?: Record<string, unknown>;
  @IsOptional() @IsObject() automations?: Record<string, unknown>;
  @IsOptional() @IsObject() types?: Record<string, { enabled?: boolean }>;
  @IsOptional() @IsArray() growthPlan?: Array<Record<string, unknown>>;
}
class GroupDto {
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 120) name: string;
  @IsOptional() @IsUUID() priceListId?: string | null;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsInt() @Min(0) paymentTermsDays?: number | null;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class AssignDto {
  @IsIn(['groupId', 'salespersonId', 'territoryId']) field: 'groupId' | 'salespersonId' | 'territoryId';
  @IsOptional() @IsUUID() value?: string | null;
  @IsArray() @IsUUID('all', { each: true }) customerIds: string[];
  /** Estabelecimentos (só para o vendedor): cada um pode ter vendedor próprio */
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) siteIds?: string[];
}
class OpportunityDto {
  @IsString() @Length(1, 200) title: string;
  @IsOptional() @IsUUID() customerId?: string | null;
  @IsOptional() @IsUUID() leadId?: string | null;
  @IsOptional() @IsUUID() salespersonId?: string | null;
  @IsOptional() @IsIn(Object.keys(STAGES)) stage?: string;
  @IsOptional() @IsNumberString() value?: string;
  @IsOptional() @IsInt() probability?: number;
  @IsOptional() @IsDateString() expectedClose?: string | null;
  @IsOptional() @IsUUID() proposalId?: string | null;
  @IsOptional() @IsString() @MaxLength(40) source?: string;
  @IsOptional() @IsString() @MaxLength(200) lostReason?: string;
  @IsOptional() @IsString() notes?: string;
}
class StageDto {
  @IsIn(Object.keys(STAGES)) stage: string;
  @IsOptional() @IsString() @MaxLength(200) lostReason?: string;
}
class PriceListDto {
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 120) name: string;
  @IsOptional() @IsDateString() validFrom?: string | null;
  @IsOptional() @IsDateString() validTo?: string | null;
  @IsOptional() @IsNumberString() adjustPct?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class ListItemDto {
  @IsUUID() productId: string;
  @IsNumberString() price: string;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsNumberString() minQty?: string;
}
class FillDto {
  @IsString() pct: string;
  @IsOptional() @IsUUID() familyId?: string;
  @IsOptional() @IsBoolean() overwrite?: boolean;
}
class PromotionDto {
  @IsString() @Length(1, 160) name: string;
  @IsIn(['PERCENT', 'PRICE', 'OFFER']) kind: string;
  @IsDateString() startDate: string;
  @IsDateString() endDate: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) productIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) familyIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) brandIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) groupIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) channels?: string[];
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsNumberString() price?: string | null;
  @IsOptional() @IsNumberString() buyQty?: string;
  @IsOptional() @IsNumberString() freeQty?: string;
  @IsOptional() @IsNumberString() budget?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class TierDto {
  @IsNumberString() from: string;
  @IsNumberString() pct: string;
}
class ContractDto {
  @IsUUID() customerId: string;
  @IsOptional() @IsString() @MaxLength(60) reference?: string;
  @IsString() @Length(1, 200) title: string;
  @IsIn(['CONTRACT', 'AGREEMENT', 'RAPPEL']) kind: string;
  @IsDateString() startDate: string;
  @IsOptional() @IsDateString() endDate?: string | null;
  @IsOptional() @IsInt() @Min(0) paymentTermsDays?: number | null;
  @IsOptional() @IsNumberString() discountPct?: string;
  @IsOptional() @IsNumberString() minValue?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => TierDto) rappelTiers?: TierDto[];
  @IsOptional() @IsUUID() familyId?: string | null;
  @IsOptional() @IsUUID() brandId?: string | null;
  @IsOptional() @IsNumberString() rappelPaid?: string;
  @IsOptional() @IsUUID() partnerId?: string | null;
  @IsOptional() @IsIn(['TIERS', 'PCT', 'STEP']) rappelMode?: string;
  @IsOptional() @IsNumberString() rappelPct?: string;
  @IsOptional() @IsNumberString() rappelStep?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ContractItemDto) items?: ContractItemDto[];
  @IsOptional() @IsBoolean() autoRenew?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() notes?: string;
}
class ContractItemDto {
  @IsUUID() productId: string;
  @IsNumberString() discountPct: string;
}
class ExtendDto {
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) priceIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) contractIds?: string[];
}
class PrepDto {
  @IsIn(['', 'PREP', 'READY']) status: string;
}
class ProofDto {
  @IsString() @Length(1, 120) receivedBy: string;
  @IsOptional() @IsString() signature?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}
class IssueDto {
  @IsIn(Object.keys(ISSUE_KINDS)) kind: string;
  @IsOptional() @IsDateString() date?: string;
  @IsUUID() customerId: string;
  @IsOptional() @IsUUID() documentId?: string | null;
  @IsOptional() @IsUUID() productId?: string | null;
  @IsOptional() @IsString() @MaxLength(40) reason?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumberString() quantity?: string;
  @IsOptional() @IsNumberString() value?: string;
}
class IssueUpdateDto {
  @IsOptional() @IsIn(['OPEN', 'PROGRESS', 'RESOLVED', 'REJECTED']) status?: string;
  @IsOptional() @IsString() @MaxLength(40) reason?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumberString() quantity?: string;
  @IsOptional() @IsNumberString() value?: string;
  @IsOptional() @IsIn(['', 'CREDIT', 'REPLACE', 'DISCOUNT', 'NONE']) resolutionType?: string;
  @IsOptional() @IsString() resolution?: string;
  @IsOptional() @IsUUID() creditDocumentId?: string | null;
}
class TerritoryDto {
  @IsString() @Length(1, 20) code: string;
  @IsString() @Length(1, 120) name: string;
  @IsOptional() @IsUUID() salespersonId?: string | null;
  @IsOptional() @IsArray() @IsString({ each: true }) cities?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) postalPrefixes?: string[];
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}
class ApplyDto {
  @IsOptional() @IsBoolean() withSalesperson?: boolean;
}
class ApprovalDto {
  @IsIn(['DISCOUNT', 'MARGIN', 'CREDIT']) kind: string;
  @IsOptional() @IsUUID() customerId?: string | null;
  @IsOptional() @IsUUID() documentId?: string | null;
  @IsOptional() @IsUUID() productId?: string | null;
  @IsOptional() @IsNumberString() requested?: string;
  @IsOptional() @IsNumberString() reference?: string;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}
class DecisionDto extends ApprovalDto {
  @IsOptional() @IsUUID() id?: string;
  @IsIn(['A', 'R']) decision: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
class BlockDto {
  @IsBoolean() blocked: boolean;
}

@Controller('commercial')
export class CommercialController {
  constructor(private readonly svc: CommercialService) {}

  // configurações
  @Get('settings') settings(@Company() c: CompanyContext) {
    return this.svc.settings(c.companyId);
  }
  @Roles('MANAGER') @Put('settings') saveSettings(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: SettingsDto) {
    return this.svc.saveSettings(c, u, dto);
  }

  // dashboard
  @Get('dashboard') dashboard(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.dashboard(c.companyId, d(from, yearStart()), d(to, todayIso()));
  }
  @Get('kpis') kpis(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.kpis(c.companyId, d(from, yearStart()), d(to, todayIso()));
  }
  @Get('alerts') alerts(@Company() c: CompanyContext) {
    return this.svc.alerts(c.companyId);
  }

  // clientes
  @Get('segmentation') segmentation(@Company() c: CompanyContext) {
    return this.svc.segmentation(c.companyId);
  }
  @Get('customers/:id/360') c360(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.customer360(c.companyId, id);
  }
  @Get('customers/:id/history') history(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.history(c.companyId, id);
  }
  @Get('groups') groups(@Company() c: CompanyContext) {
    return this.svc.groups(c.companyId);
  }
  @Roles('MANAGER') @Post('groups') createGroup(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: GroupDto) {
    return this.svc.saveGroup(c, u, null, dto);
  }
  @Roles('MANAGER') @Put('groups/:id') updateGroup(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: GroupDto) {
    return this.svc.saveGroup(c, u, id, dto);
  }
  @Roles('MANAGER') @Delete('groups/:id') removeGroup(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeGroup(c, u, id);
  }
  @Roles('MANAGER') @Post('assign') assign(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: AssignDto) {
    return this.svc.assign(c, u, dto.field, dto.value ?? null, dto.customerIds, dto.siteIds ?? []);
  }

  // CRM
  @Get('prospecting') prospecting(@Company() c: CompanyContext) {
    return this.svc.prospecting(c.companyId);
  }
  @Get('opportunities') opportunities(@Company() c: CompanyContext) {
    return this.svc.opportunities(c.companyId);
  }
  @Post('opportunities') createOpportunity(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: OpportunityDto) {
    return this.svc.saveOpportunity(c, u, null, dto);
  }
  @Put('opportunities/:id') updateOpportunity(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OpportunityDto) {
    return this.svc.saveOpportunity(c, u, id, dto);
  }
  @Post('opportunities/:id/stage') moveOpportunity(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StageDto) {
    return this.svc.moveOpportunity(c, u, id, dto.stage, dto.lostReason);
  }
  @Delete('opportunities/:id') removeOpportunity(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeOpportunity(c, u, id);
  }
  @Get('contacts') contacts(@Company() c: CompanyContext) {
    return this.svc.contacts(c.companyId);
  }

  // preços e condições
  @Get('price-lists') priceLists(@Company() c: CompanyContext) {
    return this.svc.priceLists(c.companyId);
  }
  @Get('price-lists/:id') priceList(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.priceList(c.companyId, id);
  }
  @Roles('MANAGER') @Post('price-lists') createList(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PriceListDto) {
    return this.svc.savePriceList(c, u, null, dto);
  }
  @Roles('MANAGER') @Put('price-lists/:id') updateList(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PriceListDto,
  ) {
    return this.svc.savePriceList(c, u, id, dto);
  }
  @Roles('MANAGER') @Delete('price-lists/:id') removeList(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removePriceList(c, u, id);
  }
  @Roles('MANAGER') @Put('price-lists/:id/items') saveItem(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ListItemDto,
  ) {
    return this.svc.saveListItem(c, u, id, dto);
  }
  @Roles('MANAGER') @Delete('price-lists/:id/items/:itemId') removeItem(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.svc.removeListItem(c, u, id, itemId);
  }
  @Roles('MANAGER') @Post('price-lists/:id/fill') fill(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FillDto) {
    return this.svc.fillList(c, u, id, dto);
  }
  @Get('customer-prices') customerPrices(@Company() c: CompanyContext) {
    return this.svc.customerPricesAll(c.companyId);
  }
  @Get('discounts') discounts(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.discounts(c.companyId, d(from, yearStart()), d(to, todayIso()));
  }
  @Get('promotions') promotions(@Company() c: CompanyContext) {
    return this.svc.promotions(c.companyId);
  }
  @Roles('MANAGER') @Post('promotions') createPromo(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: PromotionDto) {
    return this.svc.savePromotion(c, u, null, dto);
  }
  @Roles('MANAGER') @Put('promotions/:id') updatePromo(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PromotionDto,
  ) {
    return this.svc.savePromotion(c, u, id, dto);
  }
  @Roles('MANAGER') @Delete('promotions/:id') removePromo(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removePromotion(c, u, id);
  }
  @Get('contracts') contracts(@Company() c: CompanyContext) {
    return this.svc.contracts(c.companyId);
  }
  @Roles('MANAGER') @Post('contracts') createContract(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ContractDto) {
    return this.svc.saveContract(c, u, null, dto);
  }
  @Roles('MANAGER') @Put('contracts/:id') updateContract(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContractDto,
  ) {
    return this.svc.saveContract(c, u, id, dto);
  }
  @Roles('MANAGER') @Delete('contracts/:id') removeContract(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeContract(c, u, id);
  }
  /** Condições especiais (preços e rappel) que terminam no fim do ano ou já terminaram */
  @Get('special-conditions/expiring') expiring(@Company() c: CompanyContext) {
    return this.svc.expiringConditions(c.companyId);
  }
  @Roles('MANAGER') @Post('special-conditions/extend') extend(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ExtendDto) {
    return this.svc.extendConditions(c, u, dto.priceIds ?? [], dto.contractIds ?? []);
  }
  @Get('rappel') rappel(@Company() c: CompanyContext) {
    return this.svc.rappel(c.companyId);
  }

  // encomendas
  @Get('orders') orders(@Company() c: CompanyContext, @Query('view') view?: string, @Query('from') from?: string, @Query('to') to?: string) {
    const v = view === 'prep' || view === 'history' ? view : 'pending';
    return this.svc.orders(c.companyId, v, d(from, addDays(todayIso(), -365)), d(to, todayIso()));
  }
  @Post('orders/:id/prep') prep(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PrepDto) {
    return this.svc.setPrep(c, u, id, dto.status);
  }

  // expedição
  @Get('deliveries') deliveries(@Company() c: CompanyContext, @Query('view') view?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.deliveries(c.companyId, view === 'proofs' ? 'proofs' : 'pending', d(from, addDays(todayIso(), -60)), d(to, todayIso()));
  }
  @Get('deliveries/:id/proof') proof(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.proof(c.companyId, id);
  }
  @Post('deliveries/:id/proof') saveProof(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProofDto) {
    return this.svc.saveProof(c, u, id, dto);
  }

  // devoluções e reclamações
  @Get('issues/meta') issueMeta() {
    return { kinds: ISSUE_KINDS, reasons: ISSUE_REASONS };
  }
  @Get('issues') issues(@Company() c: CompanyContext, @Query('kind') kind?: string, @Query('status') status?: string) {
    return this.svc.issues(c.companyId, kind && ISSUE_KINDS[kind] ? kind : undefined, status || undefined);
  }
  @Post('issues') createIssue(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: IssueDto) {
    return this.svc.createIssue(c, u, dto);
  }
  @Put('issues/:id') updateIssue(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IssueUpdateDto) {
    return this.svc.updateIssue(c, u, id, dto);
  }
  @Get('credits') credits(@Company() c: CompanyContext) {
    return this.svc.credits(c.companyId);
  }

  // equipa comercial
  @Get('salespeople') salespeople(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.salespeoplePerformance(c.companyId, d(from, yearStart()), d(to, todayIso()));
  }
  @Get('portfolios') portfolios(@Company() c: CompanyContext) {
    return this.svc.portfolios(c.companyId);
  }
  @Get('territories') territories(@Company() c: CompanyContext) {
    return this.svc.territoriesList(c.companyId);
  }
  @Roles('MANAGER') @Post('territories') createTerritory(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: TerritoryDto) {
    return this.svc.saveTerritory(c, u, null, dto);
  }
  @Roles('MANAGER') @Put('territories/:id') updateTerritory(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TerritoryDto,
  ) {
    return this.svc.saveTerritory(c, u, id, dto);
  }
  @Roles('MANAGER') @Delete('territories/:id') removeTerritory(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeTerritory(c, u, id);
  }
  @Roles('MANAGER') @Post('territories/:id/apply') applyTerritory(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplyDto,
  ) {
    return this.svc.applyTerritory(c, u, id, !!dto.withSalesperson);
  }

  // sales intelligence
  @Get('profitability') profitability(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string, @Query('dim') dim?: string) {
    return this.svc.profitability(c.companyId, d(from, yearStart()), d(to, todayIso()), dim ?? 'customer');
  }
  @Get('markets') markets(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.markets(c.companyId, d(from, yearStart()), d(to, todayIso()));
  }

  // planeamento
  @Get('baseline') baseline(@Company() c: CompanyContext) {
    return this.svc.baseline(c.companyId);
  }
  @Get('growth-plan') growthPlan(@Company() c: CompanyContext) {
    return this.svc.growthContext(c.companyId);
  }

  // inteligência artificial
  @Get('ai/growth') aiGrowth(@Company() c: CompanyContext) {
    return this.svc.growth(c.companyId);
  }
  @Get('ai/risk') aiRisk(@Company() c: CompanyContext) {
    return this.svc.risk(c.companyId);
  }
  @Get('ai/suggestions') aiSuggestions(@Company() c: CompanyContext, @Query('customerId') customerId?: string) {
    return this.svc.suggestions(c.companyId, customerId && UUID.test(customerId) ? customerId : undefined);
  }
  @Get('ai/next-orders') aiNext(@Company() c: CompanyContext) {
    return this.svc.nextOrders(c.companyId);
  }
  @Get('ai/recommendations') aiRecs(@Company() c: CompanyContext) {
    return this.svc.recommendations(c.companyId);
  }

  // aprovações e controlo
  @Get('approvals') approvals(@Company() c: CompanyContext, @Query('kind') kind?: string) {
    return this.svc.approvals(c.companyId, kind === 'MARGIN' || kind === 'CREDIT' ? kind : 'DISCOUNT');
  }
  @Post('approvals') request(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: ApprovalDto) {
    return this.svc.requestApproval(c, u, dto);
  }
  @Roles('MANAGER') @Post('approvals/decide') decide(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: DecisionDto) {
    return this.svc.decide(c, u, dto);
  }
  @Roles('MANAGER') @Post('customers/:id/credit-block') block(
    @Company() c: CompanyContext,
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BlockDto,
  ) {
    return this.svc.setCreditBlock(c, u, id, dto.blocked);
  }
  @Roles('MANAGER') @Get('audit') audit(
    @Company() c: CompanyContext,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
    @Query('action') action?: string,
  ) {
    return this.svc.auditLog(c.companyId, { from: d(from, addDays(todayIso(), -30)), to: d(to, todayIso()), q: q || undefined, action: action || undefined });
  }
}
