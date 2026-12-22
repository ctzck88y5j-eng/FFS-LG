import { Body, Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsIn, IsNumberString, IsOptional, IsString, IsUUID, Length, ValidateNested } from 'class-validator';
import { and, asc, desc, eq, gte, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { attachments, customerSites, customers, documents, leads, proposals, tasks, visits } from '../../database/schema';
import { ContactDto, CustomersService } from '../master-data/customers';

export const LEAD_STATUS = ['Novo', 'Contactado', 'Em negociação', 'Convertido', 'Perdido'] as const;
export const WEEK_DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'] as const;

class LeadDto {
  @IsString() @Length(1, 200) name: string;
  @IsOptional() @IsString() taxId?: string;
  @IsOptional() @IsString() segment?: string;
  @IsOptional() @IsString() subsegment?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() email?: string;
  @IsOptional() @IsUUID() salespersonId?: string | null;
  @IsOptional() @IsString() visitDay?: string;
  @IsOptional() @IsIn(LEAD_STATUS) status?: string;
  @IsOptional() @IsNumberString() potential?: string;
  @IsOptional() @IsString() nextAction?: string;
  @IsOptional() @IsDateString() nextActionDate?: string | null;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ContactDto) contacts?: ContactDto[];
  @IsOptional() @IsString() notes?: string;
}

class VisitDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsOptional() @IsUUID() siteId?: string | null;
  @IsOptional() @IsUUID() salespersonId?: string | null;
  @IsDateString() date: string;
  @IsBoolean() ordered: boolean;
  @IsOptional() @IsString() reason?: string;
  @IsOptional() @IsString() notes?: string;
}

class TaskDto {
  @IsOptional() @IsUUID() customerId?: string | null;
  @IsOptional() @IsUUID() leadId?: string | null;
  @IsString() @Length(1, 200) title: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsDateString() dueDate?: string | null;
  @IsOptional() @IsBoolean() done?: boolean;
  @IsOptional() @IsUUID() assignedTo?: string | null;
}

@Injectable()
export class CrmService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly customersSvc: CustomersService,
    private readonly audit: AuditService,
  ) {}

  // ───── prospetos ─────
  listLeads(companyId: string, status?: string, salespersonId?: string) {
    const conds: SQL[] = [eq(leads.companyId, companyId)];
    if (status) conds.push(eq(leads.status, status));
    if (salespersonId) conds.push(eq(leads.salespersonId, salespersonId));
    return this.db
      .select({
        lead: leads,
        lastVisit: sql<string | null>`(select max(v.date) from visits v where v.lead_id = "leads"."id")`,
      })
      .from(leads)
      .where(and(...conds))
      .orderBy(asc(leads.name))
      .then((r) => r.map((x) => ({ ...x.lead, lastVisit: x.lastVisit })));
  }

  async getLead(companyId: string, id: string) {
    const [l] = await this.db
      .select()
      .from(leads)
      .where(and(eq(leads.companyId, companyId), eq(leads.id, id)));
    if (!l) throw notFound('Prospeto');
    return l;
  }

  async createLead(companyId: string, dto: LeadDto) {
    const [l] = await this.db
      .insert(leads)
      .values({ ...dto, companyId } as never)
      .returning();
    return l;
  }

  async updateLead(companyId: string, id: string, dto: LeadDto) {
    await this.getLead(companyId, id);
    const [l] = await this.db
      .update(leads)
      .set({ ...dto, updatedAt: new Date() } as never)
      .where(eq(leads.id, id))
      .returning();
    return l;
  }

  async deleteLead(companyId: string, id: string) {
    await this.getLead(companyId, id);
    await this.db.delete(leads).where(eq(leads.id, id));
  }

  /** Converte o prospeto em cliente (copia contactos, vendedor, tipo, dia de visita). */
  async convertLead(ctx: CompanyContext, user: AuthUser, id: string) {
    const l = await this.getLead(ctx.companyId, id);
    if (l.convertedCustomerId) throw bad('Prospeto já convertido');
    const c = await this.customersSvc.create(ctx, user, {
      name: l.name,
      taxId: l.taxId || undefined,
      address: l.address,
      city: l.city,
      email: l.email,
      phone: l.phone,
      salespersonId: l.salespersonId,
      segment: l.segment,
      subsegment: l.subsegment,
      visitDay: l.visitDay,
      contacts: l.contacts as ContactDto[],
      notes: l.notes,
    });
    await this.db.update(leads).set({ status: 'Convertido', convertedCustomerId: c.id, updatedAt: new Date() }).where(eq(leads.id, id));
    // a pasta de documentos e as propostas do prospeto passam para o novo cliente
    await this.db
      .update(attachments)
      .set({ customerId: c.id })
      .where(and(eq(attachments.companyId, ctx.companyId), eq(attachments.leadId, id)));
    await this.db
      .update(proposals)
      .set({ customerId: c.id })
      .where(and(eq(proposals.companyId, ctx.companyId), eq(proposals.leadId, id)));
    await this.db.update(visits).set({ customerId: c.id }).where(eq(visits.leadId, id));
    await this.db.update(tasks).set({ customerId: c.id }).where(eq(tasks.leadId, id));
    await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CONVERT', entity: 'lead', entityId: id, data: { customerId: c.id } });
    return c;
  }

  // ───── visitas ─────
  listVisits(companyId: string, f: { customerId?: string; leadId?: string; from?: string; to?: string; salespersonId?: string }) {
    const conds: SQL[] = [eq(visits.companyId, companyId)];
    if (f.customerId) conds.push(eq(visits.customerId, f.customerId));
    if (f.leadId) conds.push(eq(visits.leadId, f.leadId));
    if (f.from) conds.push(gte(visits.date, f.from));
    if (f.to) conds.push(lte(visits.date, f.to));
    if (f.salespersonId) conds.push(eq(visits.salespersonId, f.salespersonId));
    return this.db
      .select({ visit: visits, customerName: customers.name, leadName: leads.name, siteName: customerSites.name })
      .from(visits)
      .leftJoin(customers, eq(customers.id, visits.customerId))
      .leftJoin(customerSites, eq(customerSites.id, visits.siteId))
      .leftJoin(leads, eq(leads.id, visits.leadId))
      .where(and(...conds))
      .orderBy(desc(visits.date))
      .limit(1000)
      .then((r) => r.map((x) => ({ ...x.visit, customerName: x.customerName, leadName: x.leadName, siteName: x.siteName })));
  }

  async createVisit(ctx: CompanyContext, user: AuthUser, dto: VisitDto) {
    if (!dto.customerId === !dto.leadId) throw bad('Indique o cliente ou o prospeto (apenas um)');
    if (!dto.ordered && !dto.reason) throw bad('Indique o motivo de não haver encomenda');
    let siteSp: string | null = null;
    if (dto.siteId) {
      const [st] = await this.db
        .select()
        .from(customerSites)
        .where(and(eq(customerSites.companyId, ctx.companyId), eq(customerSites.id, dto.siteId)));
      if (!st || st.customerId !== dto.customerId) throw bad('O estabelecimento não pertence a este cliente');
      siteSp = st.salespersonId;
    }
    const [v] = await this.db
      .insert(visits)
      .values({ ...dto, companyId: ctx.companyId, salespersonId: dto.salespersonId ?? siteSp ?? ctx.salespersonId, createdBy: user.id })
      .returning();
    return v;
  }

  async deleteVisit(companyId: string, id: string) {
    await this.db.delete(visits).where(and(eq(visits.companyId, companyId), eq(visits.id, id)));
  }

  /**
   * Agenda do dia: clientes e prospetos com esse dia de visita, por ordem,
   * com a última visita, última compra, saldo vencido e pendentes em aberto.
   */
  async agenda(companyId: string, day: string, salespersonId?: string) {
    const today = todayIso();
    const spFilter = salespersonId ? sql`and c.salesperson_id = ${salespersonId}` : sql``;
    const spFilterL = salespersonId ? sql`and l.salesperson_id = ${salespersonId}` : sql``;
    const spFilterS = salespersonId ? sql`and coalesce(s.salesperson_id, c.salesperson_id) = ${salespersonId}` : sql``;
    const r = await this.db.execute(sql`
      select 'customer' as kind, c.id, c.name, c.city, c.segment, c.visit_order as "order", c.phone, null::uuid as site_id, null::text as customer_name,
        (select max(v.date) from visits v where v.customer_id = c.id) as last_visit,
        (select max(d.date) from documents d where d.customer_id = c.id and d.status <> 'A' and d.document_type in ('FT','FR','FS')) as last_purchase,
        (select coalesce(sum(d.open_amount), 0) from documents d where d.customer_id = c.id and d.status = 'N' and d.due_date < ${today} and d.open_amount > 0) as overdue,
        (select count(*) from tasks t where t.customer_id = c.id and not t.done) as open_tasks
      from customers c where c.company_id = ${companyId} and c.active and c.visit_day = ${day} ${spFilter}
        and not exists (select 1 from customer_sites s0 where s0.customer_id = c.id and s0.active and s0.visit_day = ${day})
      union all
      select 'site', c.id, s.name, s.city, coalesce(nullif(s.type, ''), c.segment), s.visit_order, coalesce(nullif(s.phone, ''), c.phone), s.id, c.name,
        (select max(v.date) from visits v where v.site_id = s.id),
        (select max(d.date) from documents d where d.site_id = s.id and d.status <> 'A' and d.document_type in ('FT','FR','FS')),
        (select coalesce(sum(d.open_amount), 0) from documents d where d.customer_id = c.id and (d.site_id = s.id or (d.site_id is null and s.is_default))
          and d.status = 'N' and d.due_date < ${today} and d.open_amount > 0),
        (select count(*) from tasks t where t.customer_id = c.id and not t.done)
      from customer_sites s join customers c on c.id = s.customer_id
      where s.company_id = ${companyId} and s.active and c.active and s.visit_day = ${day} ${spFilterS}
      union all
      select 'lead', l.id, l.name, l.city, l.segment, null, l.phone, null, null,
        (select max(v.date) from visits v where v.lead_id = l.id), null, 0,
        (select count(*) from tasks t where t.lead_id = l.id and not t.done)
      from leads l where l.company_id = ${companyId} and l.visit_day = ${day} and l.status not in ('Convertido','Perdido') ${spFilterL}
      order by 6 nulls last, 3`);
    return r.rows;
  }

  // ───── pendentes ─────
  listTasks(companyId: string, f: { customerId?: string; leadId?: string; open?: boolean }) {
    const conds: SQL[] = [eq(tasks.companyId, companyId)];
    if (f.customerId) conds.push(eq(tasks.customerId, f.customerId));
    if (f.leadId) conds.push(eq(tasks.leadId, f.leadId));
    if (f.open) conds.push(eq(tasks.done, false));
    return this.db
      .select({ task: tasks, customerName: customers.name, leadName: leads.name })
      .from(tasks)
      .leftJoin(customers, eq(customers.id, tasks.customerId))
      .leftJoin(leads, eq(leads.id, tasks.leadId))
      .where(and(...conds))
      .orderBy(asc(tasks.done), sql`${tasks.dueDate} nulls last`, desc(tasks.createdAt))
      .then((r) => r.map((x) => ({ ...x.task, customerName: x.customerName, leadName: x.leadName })));
  }

  async createTask(ctx: CompanyContext, user: AuthUser, dto: TaskDto) {
    const [t] = await this.db
      .insert(tasks)
      .values({ ...dto, companyId: ctx.companyId, createdBy: user.id, doneAt: dto.done ? new Date() : null })
      .returning();
    return t;
  }

  async updateTask(companyId: string, id: string, dto: TaskDto) {
    const [cur] = await this.db
      .select()
      .from(tasks)
      .where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)));
    if (!cur) throw notFound('Pendente');
    const doneAt = dto.done ? (cur.doneAt ?? new Date()) : null;
    const [t] = await this.db
      .update(tasks)
      .set({ ...dto, doneAt })
      .where(eq(tasks.id, id))
      .returning();
    return t;
  }

  async deleteTask(companyId: string, id: string) {
    await this.db.delete(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, id)));
  }

  /** Resumo comercial de um cliente para a ficha (vendas por mês, últimos artigos, visitas) */
  async customerSummary(companyId: string, customerId: string) {
    const monthly = await this.db.execute(sql`
      select to_char(d.date, 'YYYY-MM') as month,
        sum(case when d.document_type = 'NC' then -d.net_total else d.net_total end) as net
      from documents d where d.company_id = ${companyId} and d.customer_id = ${customerId} and d.status = 'N'
        and d.document_type in ('FT','FS','FR','ND','NC') and d.date >= (current_date - interval '24 months')
      group by 1 order by 1`);
    const productsBought = await this.db.execute(sql`
      select l.product_id as "productId", l.product_code as code, max(l.description) as description,
        count(distinct d.id) as invoices, max(d.date) as last_date,
        (array_agg(l.unit_price order by d.date desc))[1] as last_price,
        (array_agg(l.discount_pct order by d.date desc))[1] as last_discount
      from document_lines l join documents d on d.id = l.document_id
      where d.company_id = ${companyId} and d.customer_id = ${customerId} and d.status <> 'A' and d.document_type in ('FT','FS','FR')
      group by l.product_id, l.product_code order by invoices desc limit 50`);
    return { monthly: monthly.rows, products: productsBought.rows };
  }
}

@Controller('crm')
export class CrmController {
  constructor(private readonly svc: CrmService) {}

  @Get('meta') meta() {
    return { leadStatus: LEAD_STATUS, weekDays: WEEK_DAYS };
  }

  @Get('leads') leads(@Company() c: CompanyContext, @Query('status') status?: string, @Query('salespersonId') sp?: string) {
    return this.svc.listLeads(c.companyId, status || undefined, sp || undefined);
  }
  @Get('leads/:id') lead(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getLead(c.companyId, id);
  }
  @Post('leads') createLead(@Company() c: CompanyContext, @Body() dto: LeadDto) {
    return this.svc.createLead(c.companyId, dto);
  }
  @Put('leads/:id') updateLead(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LeadDto) {
    return this.svc.updateLead(c.companyId, id, dto);
  }
  @Delete('leads/:id') deleteLead(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteLead(c.companyId, id);
  }
  @Post('leads/:id/convert') convert(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.convertLead(c, u, id);
  }

  @Get('visits') visits(
    @Company() c: CompanyContext,
    @Query('customerId') customerId?: string,
    @Query('leadId') leadId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.listVisits(c.companyId, { customerId, leadId, from, to });
  }
  @Post('visits') createVisit(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: VisitDto) {
    return this.svc.createVisit(c, u, dto);
  }
  @Delete('visits/:id') deleteVisit(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteVisit(c.companyId, id);
  }
  @Get('agenda') agenda(@Company() c: CompanyContext, @Query('day') day: string, @Query('salespersonId') sp?: string) {
    return this.svc.agenda(c.companyId, day, sp || undefined);
  }

  @Get('tasks') tasks(@Company() c: CompanyContext, @Query('customerId') customerId?: string, @Query('leadId') leadId?: string, @Query('open') open?: string) {
    return this.svc.listTasks(c.companyId, { customerId, leadId, open: open === '1' });
  }
  @Post('tasks') createTask(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: TaskDto) {
    return this.svc.createTask(c, u, dto);
  }
  @Put('tasks/:id') updateTask(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TaskDto) {
    return this.svc.updateTask(c.companyId, id, dto);
  }
  @Delete('tasks/:id') deleteTask(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deleteTask(c.companyId, id);
  }

  @Get('customers/:id/summary') summary(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.customerSummary(c.companyId, id);
  }
}
