import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Company, type CompanyContext } from '../../common/auth.decorators';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { InventoryService } from '../inventory/inventory.service';

/** Vendas líquidas: faturas (FT, FS, FR, ND) menos notas de crédito, excluindo anulados. */
const NET = sql.raw(`case when d.document_type = 'NC' then -d.net_total else d.net_total end`);
const NET_LINE = sql.raw(`case when d.document_type = 'NC' then -l.net_amount else l.net_amount end`);
const SALES_DOCS = sql.raw(`d.status = 'N' and d.document_type in ('FT','FS','FR','ND','NC')`);

@Injectable()
export class ReportsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly inventory: InventoryService,
  ) {}

  private async rows<T>(q: ReturnType<typeof sql>) {
    const r = await this.db.execute(q);
    return r.rows as T[];
  }

  async dashboard(companyId: string) {
    const today = todayIso();
    const year = Number(today.slice(0, 4));
    const ytdStart = `${year}-01-01`;
    const prevStart = `${year - 1}-01-01`;
    const prevSameDay = `${year - 1}${today.slice(4)}`;
    const monthStart = today.slice(0, 8) + '01';

    const [kpi] = await this.rows<Record<string, string>>(sql`
      select
        coalesce(sum(${NET}) filter (where d.date >= ${monthStart}), 0) as month,
        coalesce(sum(${NET}) filter (where d.date >= ${ytdStart}), 0) as ytd,
        coalesce(sum(${NET}) filter (where d.date between ${prevStart} and ${prevSameDay}), 0) as prev_ytd,
        count(distinct d.customer_id) filter (where d.date >= ${ytdStart} and d.document_type <> 'NC') as active_customers
      from documents d where d.company_id = ${companyId} and ${SALES_DOCS} and d.date >= ${prevStart}`);

    const [recv] = await this.rows<Record<string, string>>(sql`
      select coalesce(sum(open_amount), 0) as open,
             coalesce(sum(open_amount) filter (where due_date < ${today} and open_amount > 0), 0) as overdue,
             count(*) filter (where due_date < ${today} and open_amount > 0) as overdue_docs
      from documents where company_id = ${companyId} and status = 'N' and open_amount <> 0`);

    const monthly = await this.rows<{ month: string; net: string; prev: string }>(sql`
      with m as (select generate_series(date_trunc('month', ${today}::date) - interval '11 months', date_trunc('month', ${today}::date), interval '1 month')::date as month)
      select to_char(m.month, 'YYYY-MM') as month,
        coalesce((select sum(${NET}) from documents d where d.company_id = ${companyId} and ${SALES_DOCS} and date_trunc('month', d.date) = m.month), 0) as net,
        coalesce((select sum(${NET}) from documents d where d.company_id = ${companyId} and ${SALES_DOCS} and date_trunc('month', d.date) = m.month - interval '1 year'), 0) as prev
      from m order by m.month`);

    const topCustomers = await this.rows<{ id: string; name: string; net: string }>(sql`
      select d.customer_id as id, max(d.customer_name) as name, sum(${NET}) as net
      from documents d where d.company_id = ${companyId} and ${SALES_DOCS} and d.date >= ${ytdStart}
      group by d.customer_id order by net desc limit 10`);

    const topProducts = await this.rows<{ code: string; description: string; qty: string; net: string }>(sql`
      select l.product_code as code, max(l.description) as description,
        sum(case when d.document_type = 'NC' then -l.quantity else l.quantity end) as qty, sum(${NET_LINE}) as net
      from document_lines l join documents d on d.id = l.document_id
      where d.company_id = ${companyId} and ${SALES_DOCS} and d.date >= ${ytdStart}
      group by l.product_code order by net desc limit 10`);

    const stock = await this.inventory.analysis(companyId);
    const stockAlerts = stock.filter((s) => ['Rutura', 'Falta próxima', 'Abaixo do mínimo'].includes(s.status));
    const stockValue = stock.reduce((s, r) => s + Number(r.value), 0);

    return { kpi: { ...kpi, ...recv, stockValue: stockValue.toFixed(2), stockAlerts: stockAlerts.length }, monthly, topCustomers, topProducts, stockAlerts: stockAlerts.slice(0, 15) };
  }

  /** Vendas agrupadas por dimensão (mês × vendedor / marca / cliente / artigo / família) */
  async sales(companyId: string, by: string, from: string, to: string) {
    const dims: Record<string, string> = {
      salesperson: `coalesce(sp.name, 'Sem vendedor')`,
      brand: `coalesce(b.name, 'Sem marca')`,
      partner: `coalesce(pa.name, 'Sem parceiro')`,
      customer: `d.customer_name`,
      product: `l.product_code || ' · ' || l.description`,
      family: `coalesce(nullif(p.family, ''), 'Sem família')`,
      family1: `coalesce(nullif(split_part(p.family, ' > ', 1), ''), 'Sem família')`,
      segment: `coalesce(nullif(c.segment, ''), 'Sem tipo')`,
      city: `coalesce(nullif(c.city, ''), 'Sem localidade')`,
    };
    const dim = sql.raw(dims[by] ?? dims.salesperson);
    return this.rows<{ key: string; month: string; net: string; qty: string; docs: string }>(sql`
      select ${dim} as key, to_char(d.date, 'YYYY-MM') as month, sum(${NET_LINE}) as net,
        sum(case when d.document_type = 'NC' then -l.quantity else l.quantity end) as qty,
        count(distinct d.id) as docs
      from document_lines l
      join documents d on d.id = l.document_id
      left join products p on p.id = l.product_id
      left join brands b on b.id = p.brand_id
      left join partners pa on pa.id = p.partner_id
      left join salespeople sp on sp.id = d.salesperson_id
      left join customers c on c.id = d.customer_id
      where d.company_id = ${companyId} and ${SALES_DOCS} and d.date between ${from} and ${to}
      group by 1, 2 order by 1, 2`);
  }

  /** Antiguidade de saldos (valores em aberto por cliente e escalão de atraso) */
  aging(companyId: string) {
    const today = todayIso();
    return this.rows<Record<string, string>>(sql`
      select d.customer_id as id, max(d.customer_name) as name, max(d.customer_tax_id) as tax_id,
        sum(d.open_amount) as total,
        coalesce(sum(d.open_amount) filter (where d.due_date >= ${today} or d.due_date is null), 0) as not_due,
        coalesce(sum(d.open_amount) filter (where d.due_date < ${today} and d.due_date >= ${today}::date - 30), 0) as d30,
        coalesce(sum(d.open_amount) filter (where d.due_date < ${today}::date - 30 and d.due_date >= ${today}::date - 60), 0) as d60,
        coalesce(sum(d.open_amount) filter (where d.due_date < ${today}::date - 60 and d.due_date >= ${today}::date - 90), 0) as d90,
        coalesce(sum(d.open_amount) filter (where d.due_date < ${today}::date - 90), 0) as over90
      from documents d where d.company_id = ${companyId} and d.status = 'N' and d.open_amount <> 0
      group by d.customer_id order by total desc`);
  }

  /** Mapa de IVA por taxa (apoio à declaração periódica) */
  vat(companyId: string, from: string, to: string) {
    return this.rows<Record<string, string>>(sql`
      select l.tax_region as region, l.tax_code as code, l.tax_percentage as pct,
        sum(${NET_LINE}) as base, round(sum(${NET_LINE}) * l.tax_percentage / 100, 2) as tax
      from document_lines l join documents d on d.id = l.document_id
      where d.company_id = ${companyId} and ${SALES_DOCS} and d.date between ${from} and ${to}
      group by 1, 2, 3 order by 1, 3 desc`);
  }
}

@Controller('reports')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}
  @Get('dashboard') dashboard(@Company() c: CompanyContext) {
    return this.svc.dashboard(c.companyId);
  }
  @Get('sales') sales(@Company() c: CompanyContext, @Query('by') by = 'salesperson', @Query('from') from?: string, @Query('to') to?: string) {
    const t = todayIso();
    return this.svc.sales(c.companyId, by, from || `${t.slice(0, 4)}-01-01`, to || t);
  }
  @Get('aging') aging(@Company() c: CompanyContext) {
    return this.svc.aging(c.companyId);
  }
  @Get('vat') vat(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    const t = todayIso();
    return this.svc.vat(c.companyId, from || t.slice(0, 8) + '01', to || t);
  }
}
