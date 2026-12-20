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
        sum(case when d.document_type = 'NC' then -1 else 1 end * l.quantity * l.unit_factor) as qty, sum(${NET_LINE}) as net
      from document_lines l join documents d on d.id = l.document_id
      where d.company_id = ${companyId} and ${SALES_DOCS} and d.date >= ${ytdStart}
      group by l.product_code order by net desc limit 10`);

    const stock = await this.inventory.analysis(companyId);
    const stockAlerts = stock.filter((s) => ['Rutura', 'Falta próxima', 'Abaixo do mínimo'].includes(s.status));
    const stockValue = stock.reduce((s, r) => s + Number(r.value), 0);

    return {
      kpi: { ...kpi, ...recv, stockValue: stockValue.toFixed(2), stockAlerts: stockAlerts.length },
      monthly,
      topCustomers,
      topProducts,
      stockAlerts: stockAlerts.slice(0, 15),
    };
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
        sum(case when d.document_type = 'NC' then -1 else 1 end * l.quantity * l.unit_factor) as qty,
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

  /**
   * Mapa recapitulativo de vendas por cliente (NIF): bases por taxa, IVA e total, notas de crédito a abater.
   * scope: all | national | intra (UE, base da Declaração Recapitulativa) | extra (fora da UE)
   */
  async recap(companyId: string, from: string, to: string, min: number, scope: string) {
    const eu = sql.raw(EU.map((c) => `'${c}'`).join(','));
    const scopeCond =
      scope === 'national'
        ? sql`and d.customer_country = 'PT'`
        : scope === 'intra'
          ? sql`and d.customer_country in (${eu}) and d.customer_country <> 'PT'`
          : scope === 'extra'
            ? sql`and d.customer_country not in (${eu})`
            : sql``;
    const rows = await this.rows<Record<string, any>>(sql`
      select d.customer_tax_id as tax_id, max(d.customer_name) as name, max(d.customer_country) as country,
        count(distinct d.id) filter (where d.document_type <> 'NC') as docs,
        count(distinct d.id) filter (where d.document_type = 'NC') as credits,
        coalesce(sum(${NET_LINE}) filter (where l.tax_code = 'NOR'), 0) as base_nor,
        coalesce(sum(${NET_LINE}) filter (where l.tax_code = 'INT'), 0) as base_int,
        coalesce(sum(${NET_LINE}) filter (where l.tax_code = 'RED'), 0) as base_red,
        coalesce(sum(${NET_LINE}) filter (where l.tax_code not in ('NOR','INT','RED') or l.tax_percentage = 0), 0) as base_ise,
        coalesce(sum(${NET_LINE}) filter (where l.exemption_code = 'M16'), 0) as intra_goods,
        coalesce(sum(${NET_LINE}) filter (where l.exemption_code = 'M40'), 0) as intra_services,
        coalesce(sum(${NET_LINE}), 0) as base,
        coalesce(sum(case when d.document_type = 'NC' then -l.tax_amount else l.tax_amount end), 0) as tax
      from document_lines l join documents d on d.id = l.document_id
      where d.company_id = ${companyId} and ${SALES_DOCS} and d.date between ${from} and ${to} ${scopeCond}
      group by d.customer_tax_id order by base desc`);
    const n = (v: any) => Math.round(Number(v ?? 0) * 100) / 100;
    const all = rows.map((r) => {
      const base = n(r.base);
      const tax = n(r.tax);
      const final = r.tax_id === '999999990';
      return {
        taxId: r.tax_id,
        vatNumber: final ? '' : `${r.country}${r.tax_id}`,
        name: final ? 'Consumidores finais (sem NIF)' : r.name,
        country: r.country,
        docs: Number(r.docs),
        credits: Number(r.credits),
        baseNor: n(r.base_nor),
        baseInt: n(r.base_int),
        baseRed: n(r.base_red),
        baseIse: n(r.base_ise),
        intraGoods: n(r.intra_goods),
        intraServices: n(r.intra_services),
        base,
        tax,
        total: n(base + tax),
        finalConsumer: final,
      };
    });
    const listed = all.filter((r) => Math.abs(r.base) >= min);
    const sum = (arr: typeof all, k: keyof (typeof all)[number]) => n(arr.reduce((a, r) => a + Number(r[k] || 0), 0));
    const keys = ['baseNor', 'baseInt', 'baseRed', 'baseIse', 'intraGoods', 'intraServices', 'base', 'tax', 'total'] as const;
    return {
      from,
      to,
      min,
      scope,
      rows: listed,
      totals: Object.fromEntries(keys.map((k) => [k, sum(listed, k)])),
      grand: Object.fromEntries(keys.map((k) => [k, sum(all, k)])),
      customers: all.length,
      listedCustomers: listed.length,
    };
  }
}

/** Estados-membros da UE (código ISO; a Grécia aparece como GR nos dados de cliente) */
const EU = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'EL', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];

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
  @Get('recap') recap(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string, @Query('min') min?: string, @Query('scope') scope?: string) {
    const t = todayIso();
    const sc = ['all', 'national', 'intra', 'extra'].includes(scope ?? '') ? scope! : 'all';
    return this.svc.recap(c.companyId, from || `${t.slice(0, 4)}-01-01`, to || t, Math.max(0, Number(min) || 0), sc);
  }
  @Get('vat') vat(@Company() c: CompanyContext, @Query('from') from?: string, @Query('to') to?: string) {
    const t = todayIso();
    return this.svc.vat(c.companyId, from || t.slice(0, 8) + '01', to || t);
  }
}
