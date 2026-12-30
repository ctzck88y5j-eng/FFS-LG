import { Injectable } from '@nestjs/common';
import { customerInPortfolio, customerSalespeopleNames, documentSalesperson } from '../../common/portfolio';
import Decimal from 'decimal.js';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import {
  customerContracts,
  customerGroups,
  customerSites,
  customers,
  documents,
  opportunities,
  priceListItems,
  priceLists,
  products,
  salesApprovals,
  salesIssues,
  salesPromotions,
  salesSettings,
  territories,
} from '../../database/schema';
import { DocumentsService } from './documents.service';
import { municipalityLookup } from '../master-data/municipalities';
import { DEFAULT_COPIES, DEFAULT_SALES_AUTOMATIONS, DEFAULT_SALES_POLICIES, loadSalesSettings, SALES_DOC_TYPES } from './sales-settings';

type Row = Record<string, any>;
export const num = (v: unknown) => Number(v ?? 0) || 0;
export const r2 = (v: number) => Math.round(v * 100) / 100;
export const pctOf = (a: number, b: number) => (b ? r2((a / b) * 100) : null);
export const change = (a: number, b: number) => (b ? r2(((a - b) / Math.abs(b)) * 100) : null);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const iso = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
const eurTxt = (v: number) => `${v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** Vendas líquidas: faturas e notas de débito menos notas de crédito */
export const SALE = sql.raw(`d.status <> 'A' and d.document_type in ('FT','FS','FR','ND','NC')`);
export const SG = sql.raw(`(case when d.document_type = 'NC' then -1 else 1 end)`);
/** Quantidade (base) já faturada ou expedida de cada linha de encomenda */
const DONE = sql.raw(`(select l2.origin_line_id id, sum(l2.quantity * l2.unit_factor) q from document_lines l2 join documents c on c.id = l2.document_id
  where c.status <> 'A' and c.document_type in ('FT','FS','FR','GT','GR') and l2.origin_line_id is not null group by 1)`);

export const ISSUE_KINDS: Record<string, string> = { RET: 'Devolução', CLAIM: 'Reclamação', NC: 'Não conformidade' };
export const ISSUE_REASONS = [
  'Produto danificado',
  'Produto fora de validade',
  'Erro na encomenda',
  'Quantidade errada',
  'Artigo trocado',
  'Atraso na entrega',
  'Preço ou desconto errado',
  'Qualidade',
  'Atendimento',
  'Outro',
];
export const STAGES: Record<string, { label: string; probability: number }> = {
  QUALIFY: { label: 'Qualificação', probability: 20 },
  PROPOSAL: { label: 'Proposta', probability: 50 },
  NEGOTIATION: { label: 'Negociação', probability: 75 },
  WON: { label: 'Ganha', probability: 100 },
  LOST: { label: 'Perdida', probability: 0 },
};

@Injectable()
export class CommercialService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
    private readonly docs: DocumentsService,
  ) {}

  rows<T = Row>(q: SQL): Promise<T[]> {
    return this.db.execute(q).then((r) => r.rows as T[]);
  }

  private log(ctx: CompanyContext, user: AuthUser, action: string, entity: string, entityId: string, data?: Record<string, unknown>) {
    return this.audit.log({ companyId: ctx.companyId, userId: user.id, action, entity, entityId, data });
  }

  // ═════════════ configurações ═════════════

  async settings(companyId: string) {
    const s = await loadSalesSettings(this.db, companyId);
    return { ...s, defaults: { policies: DEFAULT_SALES_POLICIES, automations: DEFAULT_SALES_AUTOMATIONS }, docTypes: SALES_DOC_TYPES, defaultCopies: DEFAULT_COPIES };
  }

  async saveSettings(ctx: CompanyContext, user: AuthUser, dto: { policies?: Row; automations?: Row; types?: Row; growthPlan?: Row[] }) {
    const cur = await loadSalesSettings(this.db, ctx.companyId);
    const pick = <T extends Row>(defs: T, v?: Row) =>
      v
        ? Object.fromEntries(
            Object.keys(defs)
              .filter((k) => k in v)
              .map((k) => [k, v[k]]),
          )
        : undefined;
    const values = {
      policies: { ...cur.policies, ...(pick(DEFAULT_SALES_POLICIES, dto.policies) ?? {}) },
      automations: { ...cur.automations, ...(pick(DEFAULT_SALES_AUTOMATIONS, dto.automations) ?? {}) },
      types: dto.types ?? cur.types,
      growthPlan: (dto.growthPlan ?? cur.growthPlan).slice(0, 100),
    };
    await this.db
      .insert(salesSettings)
      .values({ companyId: ctx.companyId, ...values })
      .onConflictDoUpdate({ target: salesSettings.companyId, set: { ...values, updatedAt: new Date() } });
    await this.log(ctx, user, 'UPDATE', 'sales_settings', ctx.companyId, { keys: Object.keys(dto) });
    return this.settings(ctx.companyId);
  }

  // ═════════════ dashboard ═════════════

  private async totals(companyId: string, from: string, to: string) {
    const [r] = await this.rows(sql`select coalesce(sum(${SG} * d.net_total), 0) net, count(*) filter (where d.document_type <> 'NC') docs,
        count(distinct d.customer_id) customers, coalesce(sum(d.discount_total * ${SG}), 0) discount
      from documents d where d.company_id = ${companyId} and ${SALE} and d.date between ${from} and ${to}`);
    const [c] = await this.rows(sql`select coalesce(sum(${SG} * l.quantity * coalesce(l.unit_cost, 0)), 0) cost
      from documents d join document_lines l on l.document_id = d.id where d.company_id = ${companyId} and ${SALE} and d.date between ${from} and ${to}`);
    const net = num(r.net);
    const cost = num(c.cost);
    return {
      net: r2(net),
      cost: r2(cost),
      margin: r2(net - cost),
      marginPct: pctOf(net - cost, net),
      docs: num(r.docs),
      customers: num(r.customers),
      discount: r2(num(r.discount)),
      avgTicket: num(r.docs) ? r2(net / num(r.docs)) : 0,
    };
  }

  private prevYear(d: string) {
    return `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`.replace('-02-29', '-02-28');
  }

  async dashboard(companyId: string, from: string, to: string) {
    const today = todayIso();
    const [cur, prev] = await Promise.all([this.totals(companyId, from, to), this.totals(companyId, this.prevYear(from), this.prevYear(to))]);
    const start12 = `${addDays(to, -365).slice(0, 7)}-01`;
    const monthly = await this.rows(sql`select to_char(d.date, 'YYYY-MM') m, sum(${SG} * d.net_total) v from documents d
      where d.company_id = ${companyId} and ${SALE} and d.date between ${this.prevYear(start12)} and ${to} group by 1 order by 1`);
    const months: string[] = [];
    for (let m = start12.slice(0, 7); m <= to.slice(0, 7); ) {
      months.push(m);
      const [y, mm] = m.split('-').map(Number);
      m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`;
    }
    const mv = new Map(monthly.map((r) => [r.m, num(r.v)]));
    const series = { labels: months, cur: months.map((m) => r2(mv.get(m) ?? 0)), prev: months.map((m) => r2(mv.get(`${Number(m.slice(0, 4)) - 1}${m.slice(4)}`) ?? 0)) };
    const [topCustomers, topProducts, bySalesperson] = await Promise.all([
      this.rows(sql`select d.customer_id id, max(d.customer_name) label, sum(${SG} * d.net_total) value from documents d
        where d.company_id = ${companyId} and ${SALE} and d.date between ${from} and ${to} group by 1 order by 3 desc limit 10`),
      this.rows(sql`select l.product_id id, max(l.description) label, sum(${SG} * l.net_amount) value from documents d join document_lines l on l.document_id = d.id
        where d.company_id = ${companyId} and ${SALE} and d.date between ${from} and ${to} group by 1 order by 3 desc limit 10`),
      this.rows(sql`select coalesce(sp.id::text, '-') id, coalesce(sp.name, 'Sem vendedor') label, sum(${SG} * d.net_total) value from documents d
        left join salespeople sp on sp.id = d.salesperson_id where d.company_id = ${companyId} and ${SALE} and d.date between ${from} and ${to} group by 1, 2 order by 3 desc`),
    ]);
    const [orders] = await this.rows(sql`select count(distinct d.id) n, coalesce(sum(case when l.quantity * l.unit_factor > 0
        then greatest(l.quantity * l.unit_factor - coalesce(x.q, 0), 0) / (l.quantity * l.unit_factor) * l.net_amount else 0 end), 0) v
      from documents d join document_lines l on l.document_id = d.id left join ${DONE} x on x.id = l.id
      where d.company_id = ${companyId} and d.document_type = 'NE' and d.status = 'N'`);
    const [recv] = await this.rows(sql`select coalesce(sum(open_amount), 0) open, coalesce(sum(open_amount) filter (where due_date < ${today} and open_amount > 0), 0) overdue
      from documents where company_id = ${companyId} and status = 'N' and open_amount <> 0`);
    const [pipe] = await this.rows(sql`select count(*) n, coalesce(sum(value), 0) v, coalesce(sum(value * probability / 100.0), 0) w from opportunities
      where company_id = ${companyId} and stage not in ('WON','LOST')`);
    const [news] = await this.rows(sql`select count(*) n from (select d.customer_id, min(d.date) f from documents d where d.company_id = ${companyId} and ${SALE} group by 1) x
      where x.f between ${from} and ${to}`);
    const [quotes] = await this.rows(sql`select count(*) n, count(*) filter (where exists (select 1 from documents c where c.origin_document_id = d.id and c.status <> 'A')) conv
      from documents d where d.company_id = ${companyId} and d.document_type = 'OR' and d.status <> 'A' and d.date between ${from} and ${to}`);
    return {
      period: { from, to },
      cur,
      prev,
      growth: change(cur.net, prev.net),
      series,
      topCustomers: topCustomers.map((r) => ({ ...r, value: r2(num(r.value)) })),
      topProducts: topProducts.map((r) => ({ ...r, value: r2(num(r.value)) })),
      bySalesperson: bySalesperson.map((r) => ({ ...r, value: r2(num(r.value)) })),
      openOrders: { count: num(orders.n), value: r2(num(orders.v)) },
      receivables: { open: r2(num(recv.open)), overdue: r2(num(recv.overdue)) },
      pipeline: { count: num(pipe.n), value: r2(num(pipe.v)), weighted: r2(num(pipe.w)) },
      newCustomers: num(news.n),
      quotes: { count: num(quotes.n), converted: num(quotes.conv), rate: pctOf(num(quotes.conv), num(quotes.n)) },
    };
  }

  /** Indicadores de desempenho comercial (período e período homólogo) */
  async kpis(companyId: string, from: string, to: string) {
    const pf = this.prevYear(from);
    const pt = this.prevYear(to);
    const days = Math.max(1, daysBetween(from, to) + 1);
    const block = async (a: string, b: string) => {
      const t = await this.totals(companyId, a, b);
      const [x] = await this.rows(sql`select
          (select coalesce(sum(net_total), 0) from documents d where d.company_id = ${companyId} and d.document_type = 'NC' and d.status <> 'A' and d.date between ${a} and ${b}) credits,
          (select count(*) from documents d where d.company_id = ${companyId} and d.document_type = 'OR' and d.status <> 'A' and d.date between ${a} and ${b}) quotes,
          (select count(*) from documents d where d.company_id = ${companyId} and d.document_type = 'OR' and d.status <> 'A' and d.date between ${a} and ${b}
             and exists (select 1 from documents c where c.origin_document_id = d.id and c.status <> 'A')) quotes_ok,
          (select count(*) from proposals p where p.company_id = ${companyId} and p.date between ${a} and ${b} and p.status in ('Enviada','Aceite','Recusada')) props,
          (select count(*) from proposals p where p.company_id = ${companyId} and p.date between ${a} and ${b} and p.status = 'Aceite') props_ok,
          (select count(*) from opportunities o where o.company_id = ${companyId} and o.stage in ('WON','LOST') and o.closed_at::date between ${a} and ${b}) opp_closed,
          (select count(*) from opportunities o where o.company_id = ${companyId} and o.stage = 'WON' and o.closed_at::date between ${a} and ${b}) opp_won,
          (select count(*) from visits v where v.company_id = ${companyId} and v.date between ${a} and ${b}) visits,
          (select count(*) from visits v where v.company_id = ${companyId} and v.date between ${a} and ${b} and v.ordered) visits_ok,
          (select avg(f.date - d.date) from documents d join lateral (select min(c.date) date from documents c where c.origin_document_id = d.id and c.status <> 'A') f on f.date is not null
             where d.company_id = ${companyId} and d.document_type = 'NE' and d.status <> 'A' and d.date between ${a} and ${b}) fill_days,
          (select count(*) from documents d where d.company_id = ${companyId} and d.document_type in ('GT','GR') and d.status <> 'A' and d.date between ${a} and ${b} and d.delivery_status = 'DELIVERED') delivered,
          (select count(*) from documents d where d.company_id = ${companyId} and d.document_type in ('GT','GR') and d.status <> 'A' and d.date between ${a} and ${b} and d.delivery_status = 'FAILED') failed,
          (select count(*) from (select d.customer_id, min(d.date) f from documents d where d.company_id = ${companyId} and ${SALE} group by 1) n where n.f between ${a} and ${b}) new_customers,
          (select count(distinct d.customer_id) from documents d where d.company_id = ${companyId} and ${SALE} and d.date between (${a}::date - ${days}::int) and (${a}::date - 1)
             and not exists (select 1 from documents e where e.customer_id = d.customer_id and e.company_id = ${companyId} and e.status <> 'A' and e.document_type in ('FT','FS','FR') and e.date between ${a} and ${b})) lost_customers`);
      const gross = t.net + t.discount;
      return {
        net: t.net,
        marginPct: t.marginPct,
        avgTicket: t.avgTicket,
        docs: t.docs,
        customers: t.customers,
        avgDiscountPct: pctOf(t.discount, gross),
        returnsPct: pctOf(num(x.credits), t.net + num(x.credits)),
        quoteConversion: pctOf(num(x.quotes_ok), num(x.quotes)),
        proposalConversion: pctOf(num(x.props_ok), num(x.props)),
        winRate: pctOf(num(x.opp_won), num(x.opp_closed)),
        visits: num(x.visits),
        visitConversion: pctOf(num(x.visits_ok), num(x.visits)),
        fillDays: x.fill_days == null ? null : r2(num(x.fill_days)),
        deliveryOk: pctOf(num(x.delivered), num(x.delivered) + num(x.failed)),
        newCustomers: num(x.new_customers),
        lostCustomers: num(x.lost_customers),
        salesPerDay: r2(t.net / days),
      };
    };
    const [c, p] = await Promise.all([block(from, to), block(pf, pt)]);
    const today = todayIso();
    const [recv] = await this.rows(sql`select coalesce(sum(open_amount), 0) open from documents where company_id = ${companyId} and status = 'N' and open_amount > 0`);
    const [s90] = await this.rows(
      sql`select coalesce(sum(${SG} * d.net_total * 1.23), 0) v from documents d where d.company_id = ${companyId} and ${SALE} and d.date > (${today}::date - 90)`,
    );
    const dso = num(s90.v) > 0 ? Math.round((num(recv.open) / num(s90.v)) * 90) : null;
    const DEF: Array<[keyof typeof c, string, string, boolean?, string?]> = [
      ['net', 'Vendas líquidas', 'eur'],
      ['salesPerDay', 'Vendas por dia', 'eur'],
      ['marginPct', 'Margem bruta', 'pct'],
      ['avgTicket', 'Valor médio por documento', 'eur'],
      ['docs', 'Documentos de venda', 'int'],
      ['customers', 'Clientes com compras', 'int'],
      ['newCustomers', 'Clientes novos', 'int'],
      ['lostCustomers', 'Clientes que deixaram de comprar', 'int', true, 'Compraram no período anterior de igual duração e não neste'],
      ['avgDiscountPct', 'Desconto médio concedido', 'pct', true],
      ['returnsPct', 'Peso das notas de crédito', 'pct', true],
      ['quoteConversion', 'Conversão de orçamentos', 'pct'],
      ['proposalConversion', 'Conversão de propostas', 'pct'],
      ['winRate', 'Taxa de sucesso das oportunidades', 'pct'],
      ['visits', 'Visitas comerciais', 'int'],
      ['visitConversion', 'Visitas com encomenda', 'pct'],
      ['fillDays', 'Dias da encomenda à fatura', 'days', true],
      ['deliveryOk', 'Entregas com sucesso', 'pct'],
    ];
    return {
      period: { from, to },
      rows: [
        ...DEF.map(([key, label, fmt, invert, hint]) => ({ key, label, fmt, invert: !!invert, hint: hint ?? '', value: c[key], prev: p[key] })),
        {
          key: 'dso',
          label: 'Prazo médio de recebimento (PMR)',
          fmt: 'days',
          invert: true,
          hint: 'Saldo em dívida sobre as vendas c/ IVA dos últimos 90 dias',
          value: dso,
          prev: null,
        },
      ],
    };
  }

  /** Alertas inteligentes do comercial */
  async alerts(companyId: string) {
    const today = todayIso();
    const { policies: p } = await loadSalesSettings(this.db, companyId);
    const out: Array<{ level: 'bad' | 'warn' | 'info'; area: string; title: string; detail: string; count: number; value?: number; link: string }> = [];
    const add = (level: 'bad' | 'warn' | 'info', area: string, title: string, detail: string, count: number, link: string, value?: number) => {
      if (count > 0) out.push({ level, area, title, detail, count, link, value });
    };
    const credit = await this.creditRows(companyId);
    add(
      'bad',
      'Crédito',
      'Clientes acima do limite de crédito',
      'Saldo em dívida superior ao limite aprovado',
      credit.filter((c) => c.state === 'OVER').length,
      '/vendas/aprovacoes/credito',
    );
    add(
      'warn',
      'Crédito',
      `Clientes perto do limite (≥ ${p.creditAlertPct}%)`,
      'Convém rever antes da próxima encomenda',
      credit.filter((c) => c.state === 'NEAR').length,
      '/vendas/aprovacoes/credito',
    );
    const [od] = await this.rows(sql`select count(distinct customer_id) n, coalesce(sum(open_amount), 0) v from documents where company_id = ${companyId} and status = 'N'
      and open_amount > 0 and due_date < (${today}::date - ${Number(p.overdueBlockDays) || 30}::int)`);
    add('bad', 'Cobranças', `Dívida vencida há mais de ${Number(p.overdueBlockDays) || 30} dias`, eurTxt(num(od.v)), num(od.n), '/financeiro/receber/cobrancas', num(od.v));
    const late = (await this.orders(companyId, 'pending')).filter((o) => o.ageDays > Number(p.lateOrderDays));
    add(
      'warn',
      'Encomendas',
      `Encomendas pendentes há mais de ${p.lateOrderDays} dias`,
      eurTxt(late.reduce((s, o) => s + o.pendingValue, 0)),
      late.length,
      '/vendas/encomendas/pendentes',
    );
    const [dl] = await this
      .rows(sql`select count(*) filter (where delivery_status = 'FAILED') failed, count(*) filter (where delivery_status in ('PENDING','IN_TRANSIT') and date < ${today}::date - 2) late
      from documents where company_id = ${companyId} and status <> 'A' and document_type in ('GT','GR')`);
    add('bad', 'Entregas', 'Entregas falhadas', 'Reagendar ou abrir reclamação', num(dl.failed), '/vendas/expedicao/estado');
    add('warn', 'Entregas', 'Guias por entregar há mais de 2 dias', 'Confirmar a entrega ou o comprovativo', num(dl.late), '/vendas/expedicao/pendentes');
    const [ct] = await this.rows(
      sql`select count(*) n from customer_contracts where company_id = ${companyId} and active and end_date between ${today} and (${today}::date + ${Number(p.contractNoticeDays) || 30}::int)`,
    );
    add('warn', 'Contratos', `Contratos a terminar (${p.contractNoticeDays} dias)`, 'Renovar ou renegociar', num(ct.n), '/vendas/precos/contratos');
    const [qt] = await this
      .rows(sql`select count(*) n, coalesce(sum(net_total), 0) v from documents d where d.company_id = ${companyId} and d.document_type = 'OR' and d.status = 'N'
      and d.date < (${today}::date - ${Number(p.quoteValidityDays) || 30}::int) and d.date > (${today}::date - 180) and not exists (select 1 from documents c where c.origin_document_id = d.id and c.status <> 'A')`);
    add('info', 'Propostas', 'Orçamentos caducados sem resposta', eurTxt(num(qt.v)), num(qt.n), '/vendas/encomendas/propostas');
    const [pr] = await this.rows(sql`select count(*) n from proposals where company_id = ${companyId} and status = 'Enviada' and valid_until < ${today}`);
    add('info', 'Propostas', 'Propostas enviadas fora da validade', 'Fazer seguimento ou dar como recusadas', num(pr.n), '/vendas/encomendas/propostas');
    const [op] = await this.rows(
      sql`select count(*) n, coalesce(sum(value), 0) v from opportunities where company_id = ${companyId} and stage not in ('WON','LOST') and expected_close < ${today}`,
    );
    add('warn', 'Oportunidades', 'Oportunidades com fecho previsto ultrapassado', eurTxt(num(op.v)), num(op.n), '/vendas/crm/pipeline');
    const [cl] = await this.rows(sql`select count(*) n from sales_issues where company_id = ${companyId} and status in ('OPEN','PROGRESS') and date < (${today}::date - 7)`);
    add('warn', 'Reclamações', 'Reclamações e devoluções abertas há mais de 7 dias', 'Resolver ou responder ao cliente', num(cl.n), '/vendas/devolucoes/reclamacoes');
    const [pm] = await this.rows(sql`select count(*) n from sales_promotions where company_id = ${companyId} and active and end_date between ${today} and (${today}::date + 7)`);
    add('info', 'Campanhas', 'Campanhas a terminar esta semana', 'Avaliar resultados ou prolongar', num(pm.n), '/vendas/precos/campanhas');
    const [tk] = await this.rows(sql`select count(*) n from tasks where company_id = ${companyId} and not done and due_date < ${today}`);
    add('warn', 'Atividades', 'Tarefas em atraso', 'Contactos e seguimentos por fazer', num(tk.n), '/vendas/crm/contactos');
    const risk = (await this.risk(companyId)).filter((r) => r.level === 'HIGH');
    add(
      'warn',
      'Clientes',
      'Clientes em risco de abandono',
      'Compram com menos frequência do que o habitual',
      risk.length,
      '/vendas/ia/risco',
      r2(risk.reduce((s, r) => s + r.sales12, 0)),
    );
    const appr = await this.approvals(companyId, 'DISCOUNT');
    const marg = await this.approvals(companyId, 'MARGIN');
    add('warn', 'Aprovações', 'Descontos excecionais por rever', `Acima de ${p.maxDiscountPct}%`, appr.pending.length, '/vendas/aprovacoes/descontos');
    add('warn', 'Aprovações', 'Vendas com margem abaixo do mínimo', `Abaixo de ${p.minMarginPct}%`, marg.pending.length, '/vendas/aprovacoes/margens');
    const order = { bad: 0, warn: 1, info: 2 };
    return out.sort((a, b) => order[a.level] - order[b.level]);
  }

  // ═════════════ clientes ═════════════

  /** Valores por cliente nos últimos 12 meses (base da segmentação, carteiras e IA) */
  private customerStats(companyId: string) {
    const today = todayIso();
    return this.rows(sql`select c.id, c.code, c.name, c.city, c.segment, c.channel, c.group_id "groupId", c.salesperson_id "salespersonId", c.territory_id "territoryId",
        c.credit_limit "creditLimit", c.active,
        coalesce(s.net, 0) net, coalesce(s.cost, 0) cost, coalesce(s.docs, 0) docs, s.last, s.first,
        coalesce(p.net, 0) prev_net, coalesce(o.open, 0) open
      from customers c
      left join (select d.customer_id id, sum(${SG} * d.net_total) net, count(*) filter (where d.document_type <> 'NC') docs, max(d.date) last, min(d.date) first,
          sum(${SG} * coalesce(lc.cost, 0)) cost
        from documents d
        left join (select l.document_id, sum(l.quantity * coalesce(l.unit_cost, 0)) cost from document_lines l join documents d2 on d2.id = l.document_id
          where d2.company_id = ${companyId} and d2.date > (${today}::date - 365) group by 1) lc on lc.document_id = d.id
        where d.company_id = ${companyId} and ${SALE} and d.date > (${today}::date - 365) group by 1) s on s.id = c.id
      left join (select d.customer_id id, sum(${SG} * d.net_total) net from documents d where d.company_id = ${companyId} and ${SALE}
        and d.date > (${today}::date - 730) and d.date <= (${today}::date - 365) group by 1) p on p.id = c.id
      left join (select customer_id id, sum(open_amount) open from documents where company_id = ${companyId} and status = 'N' and open_amount <> 0 group by 1) o on o.id = c.id
      where c.company_id = ${companyId}`);
  }

  async segmentation(companyId: string) {
    const today = todayIso();
    const all = (await this.customerStats(companyId)).filter((c) => c.active);
    const buyers = all.filter((c) => num(c.net) > 0);
    const quint = (vals: number[], v: number) => {
      const s = [...vals].sort((a, b) => a - b);
      const idx = s.findIndex((x) => x >= v);
      return Math.min(5, 1 + Math.floor(((idx < 0 ? s.length - 1 : idx) / Math.max(1, s.length)) * 5));
    };
    const recencies = buyers.map((c) => daysBetween(iso(c.last), today));
    const freqs = buyers.map((c) => num(c.docs));
    const nets = buyers.map((c) => num(c.net));
    const total = nets.reduce((a, b) => a + b, 0);
    let acc = 0;
    const abc = new Map<string, string>();
    [...buyers]
      .sort((a, b) => num(b.net) - num(a.net))
      .forEach((c) => {
        acc += num(c.net);
        abc.set(c.id, acc <= total * 0.8 ? 'A' : acc <= total * 0.95 ? 'B' : 'C');
      });
    const rows = all.map((c) => {
      const net = num(c.net);
      if (net <= 0) return { ...this.pickCustomer(c), net: 0, docs: 0, recency: null, r: 0, f: 0, m: 0, rfm: 'Sem compras', abc: '-' };
      const rec = daysBetween(iso(c.last), today);
      const r = 6 - quint(recencies, rec);
      const f = quint(freqs, num(c.docs));
      const m = quint(nets, net);
      const first = daysBetween(iso(c.first), today);
      const label =
        first <= 90 && num(c.prev_net) <= 0
          ? 'Novos'
          : r >= 4 && f >= 4 && m >= 4
            ? 'Campeões'
            : r >= 3 && f >= 3
              ? 'Leais'
              : r >= 4 && f <= 2
                ? 'Promissores'
                : r <= 2 && (f >= 3 || m >= 4)
                  ? 'Em risco'
                  : r <= 1
                    ? 'Perdidos'
                    : 'A acompanhar';
      return {
        ...this.pickCustomer(c),
        net: r2(net),
        docs: num(c.docs),
        recency: rec,
        r,
        f,
        m,
        rfm: label,
        abc: abc.get(c.id) ?? 'C',
        growth: change(net, num(c.prev_net)),
        marginPct: pctOf(net - num(c.cost), net),
      };
    });
    const groupBy = (key: (r: Row) => string) => {
      const m = new Map<string, { label: string; count: number; net: number }>();
      rows.forEach((r) => {
        const k = key(r) || '(sem)';
        const g = m.get(k) ?? { label: k, count: 0, net: 0 };
        g.count++;
        g.net += r.net;
        m.set(k, g);
      });
      return [...m.values()].map((g) => ({ ...g, net: r2(g.net) })).sort((a, b) => b.net - a.net);
    };
    const groups = await this.db.select({ id: customerGroups.id, name: customerGroups.name }).from(customerGroups).where(eq(customerGroups.companyId, companyId));
    const gName = new Map(groups.map((g) => [g.id, g.name]));
    return {
      rows: rows.sort((a, b) => b.net - a.net),
      byRfm: groupBy((r) => r.rfm),
      byAbc: groupBy((r) => r.abc),
      bySegment: groupBy((r) => r.segment),
      byChannel: groupBy((r) => r.channel),
      byGroup: groupBy((r) => gName.get(r.groupId) ?? ''),
    };
  }

  private pickCustomer(c: Row) {
    return {
      id: c.id,
      code: c.code,
      name: c.name,
      city: c.city,
      segment: c.segment,
      channel: c.channel,
      groupId: c.groupId,
      salespersonId: c.salespersonId,
      territoryId: c.territoryId,
    };
  }

  /** Histórico comercial de um cliente: documentos, recibos, visitas, propostas, ocorrências e oportunidades */
  async history(companyId: string, customerId: string) {
    const [c] = await this.db
      .select()
      .from(customers)
      .where(and(eq(customers.companyId, companyId), eq(customers.id, customerId)));
    if (!c) throw notFound('Cliente');
    const events = await this.rows(sql`
      select * from (
        select 'DOC' kind, d.id, d.date, d.document_type || ' · ' || d.full_number title, d.net_total * (case when d.document_type = 'NC' then -1 else 1 end) value,
          (case d.status when 'A' then 'Anulado' when 'F' then 'Concluído' else '' end) state, '/vendas/documentos/' || d.id link
          from documents d where d.company_id = ${companyId} and d.customer_id = ${customerId}
        union all select 'REC', r.id, r.date, 'Recibo ' || r.full_number, r.amount, (case r.status when 'A' then 'Anulado' else '' end), null from receipts r where r.company_id = ${companyId} and r.customer_id = ${customerId}
        union all select 'VISIT', v.id, v.date, 'Visita' || (case when v.reason <> '' then ' · ' || v.reason else '' end), null, (case when v.ordered then 'Com encomenda' else '' end), null
          from visits v where v.company_id = ${companyId} and v.customer_id = ${customerId}
        union all select 'PROP', p.id, p.date, 'Proposta ' || p.year || '/' || p.number || (case when p.title <> '' then ' · ' || p.title else '' end), p.net_total, p.status, null
          from proposals p where p.company_id = ${companyId} and p.customer_id = ${customerId}
        union all select 'ISSUE', i.id, i.date, i.kind || ' ' || i.year || '/' || i.number || ' · ' || i.reason, i.value, i.status, null
          from sales_issues i where i.company_id = ${companyId} and i.customer_id = ${customerId}
        union all select 'OPP', o.id, o.created_at::date, 'Oportunidade · ' || o.title, o.value, o.stage, null from opportunities o where o.company_id = ${companyId} and o.customer_id = ${customerId}
      ) x order by date desc limit 400`);
    const years = await this.rows(sql`select extract(year from d.date)::int y, sum(${SG} * d.net_total) net, count(*) filter (where d.document_type <> 'NC') docs
      from documents d where d.company_id = ${companyId} and d.customer_id = ${customerId} and ${SALE} group by 1 order by 1 desc`);
    const products_ = await this
      .rows(sql`select l.product_id id, max(l.description) description, sum(${SG} * l.net_amount) net, sum(${SG} * l.quantity * l.unit_factor) qty, max(d.date) last
      from documents d join document_lines l on l.document_id = d.id where d.company_id = ${companyId} and d.customer_id = ${customerId} and ${SALE}
      group by 1 order by 3 desc limit 30`);
    return {
      customer: { id: c.id, code: c.code, name: c.name },
      events: events.map((e) => ({ ...e, date: iso(e.date), value: e.value == null ? null : r2(num(e.value)) })),
      years: years.map((y) => ({ year: y.y, net: r2(num(y.net)), docs: num(y.docs) })),
      products: products_.map((p) => ({ ...p, net: r2(num(p.net)), qty: num(p.qty), last: iso(p.last) })),
    };
  }

  /** Customer 360°: o essencial do cliente numa só resposta */
  async customer360(companyId: string, customerId: string) {
    const today = todayIso();
    const [c] = await this.rows(sql`select c.*, g.name group_name, pl.name price_list_name, t.name territory_name, sp.name salesperson_name
      from customers c left join customer_groups g on g.id = c.group_id left join price_lists pl on pl.id = c.price_list_id
      left join territories t on t.id = c.territory_id left join salespeople sp on sp.id = c.salesperson_id
      where c.company_id = ${companyId} and c.id = ${customerId}`);
    if (!c) throw notFound('Cliente');
    const [s] = await this.rows(sql`select coalesce(sum(${SG} * d.net_total) filter (where d.date > ${today}::date - 365), 0) y1,
        coalesce(sum(${SG} * d.net_total) filter (where d.date > ${today}::date - 730 and d.date <= ${today}::date - 365), 0) y0,
        max(d.date) last, count(*) filter (where d.document_type <> 'NC' and d.date > ${today}::date - 365) docs
      from documents d where d.company_id = ${companyId} and d.customer_id = ${customerId} and ${SALE}`);
    const [o] = await this.rows(sql`select coalesce(sum(open_amount), 0) open, coalesce(sum(open_amount) filter (where due_date < ${today} and open_amount > 0), 0) overdue
      from documents where company_id = ${companyId} and customer_id = ${customerId} and status = 'N' and open_amount <> 0`);
    const [cnt] = await this.rows(sql`select
      (select count(*) from sales_issues where company_id = ${companyId} and customer_id = ${customerId} and status in ('OPEN','PROGRESS')) issues,
      (select count(*) from opportunities where company_id = ${companyId} and customer_id = ${customerId} and stage not in ('WON','LOST')) opps,
      (select count(*) from customer_contracts where company_id = ${companyId} and customer_id = ${customerId} and active and (end_date is null or end_date >= ${today})) contracts,
      (select count(*) from customer_prices where customer_id = ${customerId}) prices,
      (select max(date) from visits where company_id = ${companyId} and customer_id = ${customerId}) last_visit`);
    // vendas e vendedor por estabelecimento (cada um pode ter vendedor próprio)
    const sitesSales = await this.rows(sql`select s.id, s.code, s.name, s.city, sp.name salesperson, (s.salesperson_id is not null) own,
        coalesce((select sum(${SG} * d.net_total) from documents d where d.customer_id = s.customer_id and ${SALE} and d.date > ${today}::date - 365
          and (d.site_id = s.id or (d.site_id is null and s.is_default))), 0) net,
        coalesce((select sum(d.open_amount) from documents d where d.customer_id = s.customer_id and d.status = 'N' and d.open_amount <> 0
          and d.document_type in ('FT','ND','NC') and (d.site_id = s.id or (d.site_id is null and s.is_default))), 0) open
      from customer_sites s join customers c on c.id = s.customer_id left join salespeople sp on sp.id = coalesce(s.salesperson_id, c.salesperson_id)
      where s.company_id = ${companyId} and s.customer_id = ${customerId} and s.active order by s.is_default desc, s.code`);
    const risk = (await this.risk(companyId)).find((r) => r.id === customerId) ?? null;
    const next = (await this.nextOrders(companyId)).find((r) => r.id === customerId) ?? null;
    const sugg = (await this.suggestions(companyId, customerId)).slice(0, 5);
    const limit = num(c.credit_limit);
    return {
      customer: {
        id: c.id,
        code: c.code,
        name: c.name,
        group: c.group_name,
        priceList: c.price_list_name,
        territory: c.territory_name,
        salesperson: c.salesperson_name,
        salespeople: [...new Set([c.salesperson_name, ...sitesSales.map((x) => x.salesperson)].filter(Boolean))],
        channel: c.channel,
        segment: c.segment,
        creditBlocked: c.credit_blocked,
      },
      sites: sitesSales.map((x) => ({
        id: x.id,
        code: x.code,
        name: x.name,
        city: x.city,
        salesperson: x.salesperson ?? null,
        ownSalesperson: !!x.own,
        sales12: r2(num(x.net)),
        open: r2(num(x.open)),
      })),
      sales12: r2(num(s.y1)),
      salesPrev12: r2(num(s.y0)),
      growth: change(num(s.y1), num(s.y0)),
      docs12: num(s.docs),
      lastPurchase: s.last ? iso(s.last) : null,
      lastVisit: cnt.last_visit ? iso(cnt.last_visit) : null,
      open: r2(num(o.open)),
      overdue: r2(num(o.overdue)),
      creditLimit: limit,
      creditUsePct: limit ? pctOf(num(o.open), limit) : null,
      openIssues: num(cnt.issues),
      openOpportunities: num(cnt.opps),
      activeContracts: num(cnt.contracts),
      specialPrices: num(cnt.prices),
      risk,
      nextOrder: next,
      suggestions: sugg,
    };
  }

  // ─── grupos ───

  async groups(companyId: string) {
    const today = todayIso();
    return this.rows(
      sql`select g.*, pl.name "priceListName", (select count(*) from customers c where c.group_id = g.id) customers,
        (select coalesce(sum(${SG} * d.net_total), 0) from documents d join customers c on c.id = d.customer_id where c.group_id = g.id and ${SALE} and d.date > ${today}::date - 365) sales12
      from customer_groups g left join price_lists pl on pl.id = g.price_list_id where g.company_id = ${companyId} order by g.name`,
    ).then((r) =>
      r.map((g) => ({
        id: g.id,
        code: g.code,
        name: g.name,
        priceListId: g.price_list_id,
        priceListName: g.priceListName,
        discountPct: g.discount_pct,
        paymentTermsDays: g.payment_terms_days,
        notes: g.notes,
        active: g.active,
        customers: num(g.customers),
        sales12: r2(num(g.sales12)),
      })),
    );
  }

  async saveGroup(ctx: CompanyContext, user: AuthUser, id: string | null, dto: Row) {
    const v = {
      code: String(dto.code).trim(),
      name: String(dto.name).trim(),
      priceListId: dto.priceListId || null,
      discountPct: dto.discountPct ?? '0',
      paymentTermsDays: dto.paymentTermsDays ?? null,
      notes: dto.notes ?? '',
      active: dto.active ?? true,
    };
    const [g] = id
      ? await this.db
          .update(customerGroups)
          .set({ ...v, updatedAt: new Date() })
          .where(and(eq(customerGroups.companyId, ctx.companyId), eq(customerGroups.id, id)))
          .returning()
      : await this.db
          .insert(customerGroups)
          .values({ ...v, companyId: ctx.companyId })
          .returning();
    if (!g) throw notFound('Grupo');
    await this.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'customer_group', g.id, { name: g.name });
    return g;
  }

  async removeGroup(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.db
      .update(customers)
      .set({ groupId: null })
      .where(and(eq(customers.companyId, ctx.companyId), eq(customers.groupId, id)));
    await this.db.delete(customerGroups).where(and(eq(customerGroups.companyId, ctx.companyId), eq(customerGroups.id, id)));
    await this.log(ctx, user, 'DELETE', 'customer_group', id);
    return { ok: true };
  }

  /** Atribui clientes a um grupo, vendedor ou território (null retira) */
  async assign(ctx: CompanyContext, user: AuthUser, field: 'groupId' | 'salespersonId' | 'territoryId', value: string | null, customerIds: string[], siteIds: string[] = []) {
    if (!customerIds.length && !siteIds.length) return { updated: 0 };
    let updated = 0;
    if (customerIds.length) {
      const r = await this.db
        .update(customers)
        .set({ [field]: value, updatedAt: new Date() })
        .where(and(eq(customers.companyId, ctx.companyId), inArray(customers.id, customerIds)))
        .returning({ id: customers.id });
      updated += r.length;
      await this.log(ctx, user, 'UPDATE', 'customer', 'bulk', { field, value, count: r.length });
    }
    if (siteIds.length) {
      if (field !== 'salespersonId') throw bad('Nos estabelecimentos só se atribui o vendedor');
      const r = await this.db
        .update(customerSites)
        .set({ salespersonId: value })
        .where(and(eq(customerSites.companyId, ctx.companyId), inArray(customerSites.id, siteIds)))
        .returning({ id: customerSites.id });
      updated += r.length;
      await this.log(ctx, user, 'UPDATE', 'customer_site', 'bulk', { field, value, count: r.length });
    }
    return { updated };
  }

  // ═════════════ CRM e oportunidades ═════════════

  async prospecting(companyId: string) {
    const today = todayIso();
    const funnel = await this.rows(sql`select status, count(*) n, coalesce(sum(potential), 0) v from leads where company_id = ${companyId} group by 1`);
    const order = ['Novo', 'Contactado', 'Em negociação', 'Convertido', 'Perdido'];
    const bySp = await this
      .rows(sql`select coalesce(sp.name, 'Sem vendedor') label, count(*) n, count(*) filter (where l.status = 'Convertido') won, coalesce(sum(l.potential), 0) v
      from leads l left join salespeople sp on sp.id = l.salesperson_id where l.company_id = ${companyId} group by 1 order by 2 desc`);
    const due = await this.rows(sql`select l.id, l.name, l.city, l.status, l.next_action "nextAction", l.next_action_date "nextActionDate", l.potential, sp.name salesperson
      from leads l left join salespeople sp on sp.id = l.salesperson_id
      where l.company_id = ${companyId} and l.status not in ('Convertido','Perdido') and (l.next_action_date is null or l.next_action_date <= ${today}::date + 7)
      order by l.next_action_date nulls first limit 100`);
    const visits = await this.rows(sql`select v.id, v.date, l.name, v.reason, v.notes, sp.name salesperson from visits v join leads l on l.id = v.lead_id
      left join salespeople sp on sp.id = v.salesperson_id where v.company_id = ${companyId} order by v.date desc limit 30`);
    const [conv] = await this.rows(sql`select avg(c.first_doc - l.created_at::date) days from leads l
      join lateral (select min(d.date) first_doc from documents d where d.customer_id = l.converted_customer_id and d.status <> 'A') c on c.first_doc is not null
      where l.company_id = ${companyId} and l.status = 'Convertido'`);
    const total = funnel.reduce((s, f) => s + num(f.n), 0);
    const won = num(funnel.find((f) => f.status === 'Convertido')?.n);
    return {
      funnel: order.map((s) => ({ status: s, count: num(funnel.find((f) => f.status === s)?.n), potential: r2(num(funnel.find((f) => f.status === s)?.v)) })),
      conversionRate: pctOf(won, total),
      daysToConvert: conv?.days == null ? null : Math.round(num(conv.days)),
      bySalesperson: bySp.map((r) => ({ label: r.label, leads: num(r.n), converted: num(r.won), potential: r2(num(r.v)) })),
      due: due.map((d) => ({
        ...d,
        nextActionDate: d.nextActionDate ? iso(d.nextActionDate) : null,
        overdue: !!d.nextActionDate && iso(d.nextActionDate) < today,
        potential: num(d.potential),
      })),
      leadVisits: visits.map((v) => ({ ...v, date: iso(v.date) })),
    };
  }

  async opportunities(companyId: string) {
    const rows = await this.rows(sql`select o.*, c.name customer_name, l.name lead_name, sp.name salesperson_name, p.year || '/' || p.number proposal_ref
      from opportunities o left join customers c on c.id = o.customer_id left join leads l on l.id = o.lead_id
      left join salespeople sp on sp.id = o.salesperson_id left join proposals p on p.id = o.proposal_id
      where o.company_id = ${companyId} order by o.expected_close nulls last, o.created_at desc`);
    const list = rows.map((o) => ({
      id: o.id,
      title: o.title,
      customerId: o.customer_id,
      leadId: o.lead_id,
      salespersonId: o.salesperson_id,
      who: o.customer_name ?? o.lead_name ?? '',
      salesperson: o.salesperson_name ?? '',
      stage: o.stage,
      stageLabel: STAGES[o.stage]?.label ?? o.stage,
      value: num(o.value),
      probability: num(o.probability),
      weighted: r2((num(o.value) * num(o.probability)) / 100),
      expectedClose: o.expected_close ? iso(o.expected_close) : null,
      proposalId: o.proposal_id,
      proposalRef: o.proposal_ref,
      source: o.source,
      lostReason: o.lost_reason,
      notes: o.notes,
      closedAt: o.closed_at,
    }));
    const stages = Object.entries(STAGES).map(([k, s]) => {
      const it = list.filter((o) => o.stage === k);
      return { stage: k, label: s.label, count: it.length, value: r2(it.reduce((a, o) => a + o.value, 0)), weighted: r2(it.reduce((a, o) => a + o.weighted, 0)) };
    });
    return { rows: list, stages, meta: STAGES };
  }

  async saveOpportunity(ctx: CompanyContext, user: AuthUser, id: string | null, dto: Row) {
    if (!dto.customerId && !dto.leadId) throw bad('Indique o cliente ou o cliente potencial');
    const stage = STAGES[dto.stage] ? dto.stage : 'QUALIFY';
    const [cur] = id
      ? await this.db
          .select()
          .from(opportunities)
          .where(and(eq(opportunities.companyId, ctx.companyId), eq(opportunities.id, id)))
      : [];
    if (id && !cur) throw notFound('Oportunidade');
    const closing = ['WON', 'LOST'].includes(stage);
    const v = {
      title: String(dto.title).trim(),
      customerId: dto.customerId || null,
      leadId: dto.leadId || null,
      salespersonId: dto.salespersonId || null,
      stage,
      value: dto.value ?? '0',
      probability: dto.probability != null ? Math.max(0, Math.min(100, Number(dto.probability))) : STAGES[stage].probability,
      expectedClose: dto.expectedClose || null,
      proposalId: dto.proposalId || null,
      source: dto.source ?? '',
      lostReason: stage === 'LOST' ? (dto.lostReason ?? '') : '',
      notes: dto.notes ?? '',
      closedAt: closing ? (cur?.closedAt ?? new Date()) : null,
    };
    if (closing) v.probability = STAGES[stage].probability;
    const [o] = id
      ? await this.db
          .update(opportunities)
          .set({ ...v, updatedAt: new Date() })
          .where(eq(opportunities.id, id))
          .returning()
      : await this.db
          .insert(opportunities)
          .values({ ...v, companyId: ctx.companyId, createdBy: user.id })
          .returning();
    await this.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'opportunity', o.id, { title: o.title, stage });
    return o;
  }

  async moveOpportunity(ctx: CompanyContext, user: AuthUser, id: string, stage: string, lostReason?: string) {
    const [o] = await this.db
      .select()
      .from(opportunities)
      .where(and(eq(opportunities.companyId, ctx.companyId), eq(opportunities.id, id)));
    if (!o) throw notFound('Oportunidade');
    return this.saveOpportunity(ctx, user, id, { ...o, stage, lostReason: lostReason ?? o.lostReason, probability: STAGES[stage]?.probability });
  }

  async removeOpportunity(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.db.delete(opportunities).where(and(eq(opportunities.companyId, ctx.companyId), eq(opportunities.id, id)));
    await this.log(ctx, user, 'DELETE', 'opportunity', id);
    return { ok: true };
  }

  /** Contactos de clientes e clientes potenciais */
  async contacts(companyId: string) {
    const r = await this
      .rows(sql`select 'C' kind, c.id, c.name company, c.city, x.value->>'role' role, x.value->>'name' name, x.value->>'phone' phone, x.value->>'email' email, x.value->>'birthday' birthday
        from customers c, jsonb_array_elements(c.contacts) x where c.company_id = ${companyId} and c.active
      union all select 'L', l.id, l.name, l.city, x.value->>'role', x.value->>'name', x.value->>'phone', x.value->>'email', x.value->>'birthday'
        from leads l, jsonb_array_elements(l.contacts) x where l.company_id = ${companyId} and l.status not in ('Convertido','Perdido')
      order by 3, 6`);
    return r;
  }

  // ═════════════ preços e condições ═════════════

  async priceLists(companyId: string) {
    return this.rows(
      sql`select pl.id, pl.code, pl.name, pl.valid_from "validFrom", pl.valid_to "validTo", pl.adjust_pct "adjustPct", pl.notes, pl.active,
        (select count(*) from price_list_items i where i.price_list_id = pl.id) items,
        (select count(*) from customers c where c.price_list_id = pl.id) customers,
        (select count(*) from customer_groups g where g.price_list_id = pl.id) groups
      from price_lists pl where pl.company_id = ${companyId} order by pl.name`,
    ).then((r) => r.map((x) => ({ ...x, items: num(x.items), customers: num(x.customers), groups: num(x.groups) })));
  }

  async priceList(companyId: string, id: string) {
    const [pl] = await this.db
      .select()
      .from(priceLists)
      .where(and(eq(priceLists.companyId, companyId), eq(priceLists.id, id)));
    if (!pl) throw notFound('Tabela de preços');
    const items = await this
      .rows(sql`select i.id, i.product_id "productId", p.code, p.description, p.price base, i.price, i.discount_pct "discountPct", i.min_qty "minQty", p.average_cost cost
      from price_list_items i join products p on p.id = i.product_id where i.price_list_id = ${id} order by p.code`);
    return {
      ...pl,
      items: items.map((i) => ({
        ...i,
        diffPct: change(num(i.price), num(i.base)),
        marginPct: pctOf(num(i.price) * (1 - num(i.discountPct) / 100) - num(i.cost), num(i.price) * (1 - num(i.discountPct) / 100)),
      })),
    };
  }

  async savePriceList(ctx: CompanyContext, user: AuthUser, id: string | null, dto: Row) {
    const v = {
      code: String(dto.code).trim(),
      name: String(dto.name).trim(),
      validFrom: dto.validFrom || null,
      validTo: dto.validTo || null,
      adjustPct: dto.adjustPct ?? '0',
      notes: dto.notes ?? '',
      active: dto.active ?? true,
    };
    const [pl] = id
      ? await this.db
          .update(priceLists)
          .set({ ...v, updatedAt: new Date() })
          .where(and(eq(priceLists.companyId, ctx.companyId), eq(priceLists.id, id)))
          .returning()
      : await this.db
          .insert(priceLists)
          .values({ ...v, companyId: ctx.companyId })
          .returning();
    if (!pl) throw notFound('Tabela de preços');
    await this.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'price_list', pl.id, { name: pl.name });
    return pl;
  }

  async removePriceList(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.db
      .update(customers)
      .set({ priceListId: null })
      .where(and(eq(customers.companyId, ctx.companyId), eq(customers.priceListId, id)));
    await this.db
      .update(customerGroups)
      .set({ priceListId: null })
      .where(and(eq(customerGroups.companyId, ctx.companyId), eq(customerGroups.priceListId, id)));
    await this.db.delete(priceLists).where(and(eq(priceLists.companyId, ctx.companyId), eq(priceLists.id, id)));
    await this.log(ctx, user, 'DELETE', 'price_list', id);
    return { ok: true };
  }

  async saveListItem(ctx: CompanyContext, user: AuthUser, listId: string, dto: { productId: string; price: string; discountPct?: string; minQty?: string }) {
    await this.priceList(ctx.companyId, listId);
    if (new Decimal(dto.price).lt(0)) throw bad('Preço inválido');
    const v = { price: dto.price, discountPct: dto.discountPct ?? '0' };
    await this.db
      .insert(priceListItems)
      .values({ companyId: ctx.companyId, priceListId: listId, productId: dto.productId, minQty: dto.minQty ?? '0', ...v })
      .onConflictDoUpdate({ target: [priceListItems.priceListId, priceListItems.productId, priceListItems.minQty], set: v });
    await this.log(ctx, user, 'UPDATE', 'price_list', listId, { productId: dto.productId, price: dto.price });
    return { ok: true };
  }

  async removeListItem(ctx: CompanyContext, user: AuthUser, listId: string, itemId: string) {
    await this.db.delete(priceListItems).where(and(eq(priceListItems.companyId, ctx.companyId), eq(priceListItems.priceListId, listId), eq(priceListItems.id, itemId)));
    await this.log(ctx, user, 'DELETE', 'price_list', listId, { itemId });
    return { ok: true };
  }

  /** Preenche a tabela com os PVP dos artigos (de uma família, opcionalmente) ajustados em X % */
  async fillList(ctx: CompanyContext, user: AuthUser, listId: string, dto: { pct: string; familyId?: string; overwrite?: boolean }) {
    await this.priceList(ctx.companyId, listId);
    const factor = new Decimal(100).plus(dto.pct || 0).div(100);
    const prods = await this.db
      .select({ id: products.id, price: products.price })
      .from(products)
      .where(and(eq(products.companyId, ctx.companyId), eq(products.active, true), dto.familyId ? eq(products.familyId, dto.familyId) : undefined));
    let n = 0;
    for (const p of prods) {
      const price = new Decimal(p.price).times(factor).toDecimalPlaces(6).toString();
      const q = this.db.insert(priceListItems).values({ companyId: ctx.companyId, priceListId: listId, productId: p.id, price, minQty: '0' });
      await (dto.overwrite
        ? q.onConflictDoUpdate({ target: [priceListItems.priceListId, priceListItems.productId, priceListItems.minQty], set: { price } })
        : q.onConflictDoNothing());
      n++;
    }
    await this.log(ctx, user, 'UPDATE', 'price_list', listId, { filled: n, pct: dto.pct });
    return { count: n };
  }

  /** Todos os preços personalizados por cliente */
  async customerPricesAll(companyId: string) {
    const r = await this.rows(sql`select cp.id, cp.customer_id "customerId", c.code customer_code, c.name customer_name, cp.product_id "productId", p.code, p.description,
        p.price base, cp.price, cp.discount_pct "discountPct", p.average_cost cost, cp.mode, cp.start_date::text "startDate", cp.end_date::text "endDate"
      from customer_prices cp join customers c on c.id = cp.customer_id join products p on p.id = cp.product_id
      where c.company_id = ${companyId} order by c.name, p.code limit 3000`);
    const today = todayIso();
    return r.map((x) => {
      const eff = (x.mode === 'DISCOUNT' ? num(x.base) : num(x.price)) * (1 - num(x.discountPct) / 100);
      const state = !x.endDate
        ? 'Sem validade'
        : x.endDate < today
          ? 'Expirado'
          : x.startDate && x.startDate > today
            ? 'Agendado'
            : daysBetween(today, x.endDate) <= 31
              ? 'A terminar'
              : 'Em vigor';
      return { ...x, net: r2(eff), state, diffPct: change(eff, num(x.base)), marginPct: pctOf(eff - num(x.cost), eff) };
    });
  }

  /** Descontos e bonificações: regras em vigor e o que foi concedido */
  async discounts(companyId: string, from: string, to: string) {
    const { policies } = await loadSalesSettings(this.db, companyId);
    const max = num(policies.maxDiscountPct);
    const rules = await this.rows(sql`
      select 'Cliente' kind, c.name label, c.default_discount_pct pct, '' scope from customers c where c.company_id = ${companyId} and c.active and c.default_discount_pct > 0
      union all select 'Grupo', g.name, g.discount_pct, (select count(*) from customers c where c.group_id = g.id)::text || ' clientes' from customer_groups g where g.company_id = ${companyId} and g.active and g.discount_pct > 0
      union all select 'Contrato', c.name || ' · ' || k.title, k.discount_pct, coalesce(f.name, b.name, 'Todos os artigos') from customer_contracts k join customers c on c.id = k.customer_id
        left join product_families f on f.id = k.family_id left join brands b on b.id = k.brand_id
        where k.company_id = ${companyId} and k.active and k.kind <> 'RAPPEL' and k.discount_pct > 0 and (k.end_date is null or k.end_date >= current_date)
      union all select 'Campanha', name, discount_pct, to_char(start_date, 'DD/MM') || '–' || to_char(end_date, 'DD/MM') from sales_promotions
        where company_id = ${companyId} and active and kind = 'PERCENT' and end_date >= current_date
      order by 1, 3 desc`);
    const lines = sql`documents d join document_lines l on l.document_id = d.id`;
    const gross = sql`(l.quantity * l.unit_price)`;
    const eff = sql`(100 - (100 - l.discount_pct) * (100 - l.discount2_pct) / 100)`;
    const byCustomer = await this.rows(sql`select d.customer_id id, max(d.customer_name) label, sum(${SG} * ${gross}) gross, sum(${SG} * l.net_amount) net,
        sum(${SG} * ${gross}) filter (where l.is_offer) offers, count(*) filter (where not l.is_offer and ${eff} > ${max}) over_max
      from ${lines} where d.company_id = ${companyId} and ${SALE} and d.date between ${from} and ${to} group by 1 order by (sum(${SG} * ${gross}) - sum(${SG} * l.net_amount)) desc limit 100`);
    const bySp = await this
      .rows(sql`select coalesce(sp.name, 'Sem vendedor') label, sum(${SG} * ${gross}) gross, sum(${SG} * l.net_amount) net, sum(${SG} * ${gross}) filter (where l.is_offer) offers
      from ${lines} left join salespeople sp on sp.id = d.salesperson_id where d.company_id = ${companyId} and ${SALE} and d.date between ${from} and ${to} group by 1 order by 1`);
    const map = (r: Row) => {
      const g = num(r.gross);
      const n = num(r.net);
      return { id: r.id, label: r.label, gross: r2(g), net: r2(n), discount: r2(g - n - num(r.offers)), offers: r2(num(r.offers)), pct: pctOf(g - n, g), overMax: num(r.over_max) };
    };
    const c = byCustomer.map(map);
    const tot = c.reduce((a, x) => ({ gross: a.gross + x.gross, discount: a.discount + x.discount, offers: a.offers + x.offers }), { gross: 0, discount: 0, offers: 0 });
    return {
      maxDiscountPct: max,
      rules: rules.map((r) => ({ ...r, pct: num(r.pct) })),
      byCustomer: c,
      bySalesperson: bySp.map(map),
      totals: { gross: r2(tot.gross), discount: r2(tot.discount), offers: r2(tot.offers), pct: pctOf(tot.discount + tot.offers, tot.gross) },
    };
  }

  // ─── campanhas ───

  async promotions(companyId: string) {
    const list = await this.db
      .select()
      .from(salesPromotions)
      .where(eq(salesPromotions.companyId, companyId))
      .orderBy(sql`${salesPromotions.startDate} desc`);
    const today = todayIso();
    const ids = [...new Set(list.flatMap((p) => p.productIds))];
    const names = new Map(
      ids.length
        ? (
            await this.db
              .select({ id: products.id, code: products.code, description: products.description })
              .from(products)
              .where(and(eq(products.companyId, companyId), inArray(products.id, ids)))
          ).map((x) => [x.id, `${x.code} · ${x.description}`])
        : [],
    );
    const out = [];
    for (const p of list) {
      const scope: SQL[] = [];
      if (p.productIds.length)
        scope.push(
          sql`l.product_id in (${sql.join(
            p.productIds.map((i) => sql`${i}`),
            sql`, `,
          )})`,
        );
      if (p.familyIds.length)
        scope.push(
          sql`pr.family_id in (${sql.join(
            p.familyIds.map((i) => sql`${i}`),
            sql`, `,
          )})`,
        );
      if (p.brandIds.length)
        scope.push(
          sql`pr.brand_id in (${sql.join(
            p.brandIds.map((i) => sql`${i}`),
            sql`, `,
          )})`,
        );
      const where = scope.length ? sql`(${sql.join(scope, sql` or `)})` : sql`true`;
      const len = daysBetween(p.startDate, p.endDate) + 1;
      const end = p.endDate < today ? p.endDate : today;
      const q = (a: string, b: string) =>
        this.rows(
          sql`select coalesce(sum(${SG} * l.net_amount), 0) net, coalesce(sum(${SG} * l.quantity * l.unit_factor), 0) qty, count(distinct d.customer_id) customers
          from documents d join document_lines l on l.document_id = d.id left join products pr on pr.id = l.product_id
          where d.company_id = ${companyId} and ${SALE} and d.date between ${a} and ${b} and ${where}`,
        ).then((r) => r[0]);
      const started = p.startDate <= today;
      const [cur, before] = started ? await Promise.all([q(p.startDate, end), q(addDays(p.startDate, -len), addDays(p.startDate, -1))]) : [null, null];
      const days = started ? daysBetween(p.startDate, end) + 1 : 0;
      const curDaily = cur ? num(cur.net) / Math.max(1, days) : 0;
      const prevDaily = before ? num(before.net) / len : 0;
      out.push({
        ...p,
        productRefs: p.productIds.map((id) => ({ id, label: names.get(id) ?? 'Artigo' })),
        state: !p.active ? 'Inativa' : p.startDate > today ? 'Agendada' : p.endDate < today ? 'Terminada' : 'Em curso',
        sales: cur ? r2(num(cur.net)) : 0,
        qty: cur ? num(cur.qty) : 0,
        customers: cur ? num(cur.customers) : 0,
        before: before ? r2(num(before.net)) : 0,
        liftPct: started ? change(curDaily, prevDaily) : null,
      });
    }
    return out;
  }

  async savePromotion(ctx: CompanyContext, user: AuthUser, id: string | null, dto: Row) {
    if (dto.endDate < dto.startDate) throw bad('A data de fim é anterior à de início');
    if (!['PERCENT', 'PRICE', 'OFFER'].includes(dto.kind)) throw bad('Tipo de campanha inválido');
    const v = {
      name: String(dto.name).trim(),
      kind: dto.kind,
      startDate: dto.startDate,
      endDate: dto.endDate,
      productIds: dto.productIds ?? [],
      familyIds: dto.familyIds ?? [],
      brandIds: dto.brandIds ?? [],
      groupIds: dto.groupIds ?? [],
      channels: dto.channels ?? [],
      discountPct: dto.discountPct ?? '0',
      price: dto.kind === 'PRICE' ? (dto.price ?? null) : null,
      buyQty: dto.buyQty ?? '0',
      freeQty: dto.freeQty ?? '0',
      budget: dto.budget ?? '0',
      notes: dto.notes ?? '',
      active: dto.active ?? true,
    };
    if (!v.productIds.length && !v.familyIds.length && !v.brandIds.length) throw bad('Escolha os artigos, famílias ou marcas da campanha');
    const [p] = id
      ? await this.db
          .update(salesPromotions)
          .set({ ...v, updatedAt: new Date() })
          .where(and(eq(salesPromotions.companyId, ctx.companyId), eq(salesPromotions.id, id)))
          .returning()
      : await this.db
          .insert(salesPromotions)
          .values({ ...v, companyId: ctx.companyId })
          .returning();
    if (!p) throw notFound('Campanha');
    await this.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'sales_promotion', p.id, { name: p.name });
    return p;
  }

  async removePromotion(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.db.delete(salesPromotions).where(and(eq(salesPromotions.companyId, ctx.companyId), eq(salesPromotions.id, id)));
    await this.log(ctx, user, 'DELETE', 'sales_promotion', id);
    return { ok: true };
  }

  // ─── contratos e rappel ───

  private async contractSales(
    companyId: string,
    k: { customerId: string; startDate: string; endDate: string | null; familyId: string | null; brandId: string | null; partnerId?: string | null },
  ) {
    const end = k.endDate && k.endDate < todayIso() ? k.endDate : todayIso();
    const [r] = await this
      .rows(sql`select coalesce(sum(${SG} * l.net_amount), 0) v from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id
      where d.company_id = ${companyId} and d.customer_id = ${k.customerId} and ${SALE} and d.date between ${k.startDate} and ${end}
      ${k.familyId ? sql`and p.family_id = ${k.familyId}` : sql``} ${k.brandId ? sql`and p.brand_id = ${k.brandId}` : sql``}
      ${k.partnerId ? sql`and p.partner_id = ${k.partnerId}` : sql``}`);
    return num(r?.v);
  }

  async contracts(companyId: string) {
    const today = todayIso();
    const { policies } = await loadSalesSettings(this.db, companyId);
    const list = await this
      .rows(sql`select k.*, c.name customer_name, f.name family_name, b.name brand_name, pt.name partner_name from customer_contracts k join customers c on c.id = k.customer_id
      left join product_families f on f.id = k.family_id left join brands b on b.id = k.brand_id left join partners pt on pt.id = k.partner_id
      where k.company_id = ${companyId} order by k.end_date nulls last`);
    // artigos das condições ao artigo (código e descrição para mostrar)
    const ids = [...new Set(list.flatMap((k) => ((k.items ?? []) as Array<{ productId: string }>).map((i) => i.productId)))];
    const prods = ids.length
      ? await this.rows(
          sql`select id, code, description, price from products where company_id = ${companyId} and id in (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
        )
      : [];
    const pmap = new Map(prods.map((p) => [p.id, p]));
    const out = [];
    for (const k of list) {
      const start = iso(k.start_date);
      const endD = k.end_date ? iso(k.end_date) : null;
      const sales = await this.contractSales(companyId, {
        customerId: k.customer_id,
        startDate: start,
        endDate: endD,
        familyId: k.family_id,
        brandId: k.brand_id,
        partnerId: k.partner_id,
      });
      const daysLeft = endD ? daysBetween(today, endD) : null;
      out.push({
        id: k.id,
        customerId: k.customer_id,
        customerName: k.customer_name,
        reference: k.reference,
        title: k.title,
        kind: k.kind,
        startDate: start,
        endDate: endD,
        paymentTermsDays: k.payment_terms_days,
        discountPct: k.discount_pct,
        minValue: num(k.min_value),
        rappelTiers: k.rappel_tiers,
        familyId: k.family_id,
        brandId: k.brand_id,
        partnerId: k.partner_id,
        partnerName: k.partner_name,
        scope: [k.partner_name && `Parceiro ${k.partner_name}`, k.family_name, k.brand_name].filter(Boolean).join(' · ') || 'Todos os artigos',
        rappelPaid: num(k.rappel_paid),
        rappelMode: k.rappel_mode as 'TIERS' | 'PCT' | 'STEP',
        rappelPct: num(k.rappel_pct),
        rappelStep: num(k.rappel_step),
        items: ((k.items ?? []) as Array<{ productId: string; discountPct: string }>).map((i) => ({
          ...i,
          code: pmap.get(i.productId)?.code ?? '',
          description: pmap.get(i.productId)?.description ?? '(artigo apagado)',
          price: num(pmap.get(i.productId)?.price),
        })),
        autoRenew: k.auto_renew,
        active: k.active,
        notes: k.notes,
        sales: r2(sales),
        progressPct: num(k.min_value) ? pctOf(sales, num(k.min_value)) : null,
        daysLeft,
        state: !k.active
          ? 'Inativo'
          : start > today
            ? 'Agendado'
            : daysLeft != null && daysLeft < 0
              ? 'Expirado'
              : daysLeft != null && daysLeft <= Number(policies.contractNoticeDays)
                ? 'A terminar'
                : 'Em vigor',
      });
    }
    return out;
  }

  async saveContract(ctx: CompanyContext, user: AuthUser, id: string | null, dto: Row) {
    if (dto.endDate && dto.endDate < dto.startDate) throw bad('A data de fim é anterior à de início');
    const tiers = (dto.rappelTiers ?? []).filter((t: Row) => t.from !== '' && t.pct !== '').sort((a: Row, b: Row) => num(a.from) - num(b.from));
    const mode = dto.kind === 'RAPPEL' ? (dto.rappelMode ?? 'TIERS') : 'TIERS';
    if (dto.kind === 'RAPPEL' && mode === 'TIERS' && !tiers.length) throw bad('Indique pelo menos um escalão de rappel');
    if (dto.kind === 'RAPPEL' && mode !== 'TIERS' && !(num(dto.rappelPct) > 0)) throw bad('Indique a percentagem de rappel');
    if (dto.kind === 'RAPPEL' && mode === 'STEP' && !(num(dto.rappelStep) > 0)) throw bad('Indique o valor de cada escalão (y €)');
    const v = {
      customerId: dto.customerId,
      reference: dto.reference ?? '',
      title: String(dto.title).trim(),
      kind: dto.kind,
      startDate: dto.startDate,
      endDate: dto.endDate || null,
      paymentTermsDays: dto.paymentTermsDays ?? null,
      discountPct: dto.discountPct ?? '0',
      minValue: dto.minValue ?? '0',
      rappelTiers: tiers,
      familyId: dto.familyId || null,
      brandId: dto.brandId || null,
      rappelPaid: dto.rappelPaid ?? '0',
      partnerId: dto.partnerId || null,
      rappelMode: mode,
      rappelPct: dto.rappelPct ?? '0',
      rappelStep: dto.rappelStep ?? '0',
      items: ((dto.items ?? []) as Array<{ productId: string; discountPct: string }>)
        .filter((i) => i.productId && num(i.discountPct) > 0)
        .map((i) => ({ productId: i.productId, discountPct: String(i.discountPct) })),
      autoRenew: !!dto.autoRenew,
      active: dto.active ?? true,
      notes: dto.notes ?? '',
    };
    const [k] = id
      ? await this.db
          .update(customerContracts)
          .set({ ...v, updatedAt: new Date() })
          .where(and(eq(customerContracts.companyId, ctx.companyId), eq(customerContracts.id, id)))
          .returning()
      : await this.db
          .insert(customerContracts)
          .values({ ...v, companyId: ctx.companyId })
          .returning();
    if (!k) throw notFound('Contrato');
    await this.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'customer_contract', k.id, { title: k.title, customerId: k.customerId });
    return k;
  }

  async removeContract(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.db.delete(customerContracts).where(and(eq(customerContracts.companyId, ctx.companyId), eq(customerContracts.id, id)));
    await this.log(ctx, user, 'DELETE', 'customer_contract', id);
    return { ok: true };
  }

  /** Rappel de clientes: escalão atingido, valor a pagar e quanto falta para o escalão seguinte */
  async rappel(companyId: string) {
    const today = todayIso();
    const list = (await this.contracts(companyId)).filter((k) => k.kind === 'RAPPEL');
    return list.map((k) => {
      const tiers = (k.rappelTiers as Array<{ from: string; pct: string }>).map((t) => ({ from: num(t.from), pct: num(t.pct) })).sort((a, b) => a.from - b.from);
      const elapsed = Math.max(1, daysBetween(k.startDate, k.endDate && k.endDate < today ? k.endDate : today) + 1);
      const total = k.endDate ? daysBetween(k.startDate, k.endDate) + 1 : 365;
      const projected = r2((k.sales / elapsed) * total);
      // Rappel devido para um valor de vendas líquidas, conforme o tipo de acordo
      const calc = (v: number) => {
        if (k.rappelMode === 'PCT') return { pct: k.rappelPct, due: r2((Math.max(0, v) * k.rappelPct) / 100) };
        if (k.rappelMode === 'STEP') {
          // x % sobre cada bloco completo de y € de vendas líquidas
          const blocks = k.rappelStep > 0 ? Math.floor(Math.max(0, v) / k.rappelStep) : 0;
          return { pct: k.rappelPct, due: r2((blocks * k.rappelStep * k.rappelPct) / 100), blocks };
        }
        const t = [...tiers].reverse().find((x) => v >= x.from) ?? null;
        return { pct: t?.pct ?? 0, due: t ? r2((v * t.pct) / 100) : 0 };
      };
      const cur = calc(k.sales);
      const next =
        k.rappelMode === 'STEP' && k.rappelStep > 0
          ? (() => {
              const from = ((cur as { blocks?: number }).blocks! + 1) * k.rappelStep;
              return { from, pct: k.rappelPct, missing: r2(from - k.sales) };
            })()
          : k.rappelMode === 'PCT'
            ? null
            : (() => {
                const t = tiers.find((x) => x.from > k.sales);
                return t ? { from: t.from, pct: t.pct, missing: r2(t.from - k.sales) } : null;
              })();
      const rule =
        k.rappelMode === 'PCT'
          ? `${k.rappelPct}% sobre as vendas líquidas`
          : k.rappelMode === 'STEP'
            ? `${k.rappelPct}% por cada ${eurTxt(k.rappelStep)} de vendas líquidas`
            : tiers.map((t) => `${t.pct}% a partir de ${eurTxt(t.from)}`).join(' · ');
      return {
        ...k,
        rule,
        tierPct: cur.pct,
        due: cur.due,
        balance: r2(cur.due - k.rappelPaid),
        nextTier: next,
        projected,
        projectedDue: calc(projected).due,
      };
    });
  }

  // ─── fim de validade das condições especiais ───

  /**
   * Preços especiais e acordos de rappel que terminam até ao fim do ano (a partir de dezembro, ou nos próximos 31 dias)
   * ou que terminaram nos últimos 90 dias sem terem sido prolongados.
   */
  async expiringConditions(companyId: string) {
    const today = todayIso();
    const yearEnd = `${today.slice(0, 4)}-12-31`;
    const until = today.slice(5, 7) === '12' ? yearEnd : iso(new Date(Date.parse(today) + 31 * 86400000));
    const prices = await this.rows(sql`select cp.id, cp.customer_id "customerId", c.name customer, p.code, p.description, cp.mode, cp.price, cp.discount_pct "discountPct",
        cp.start_date::text "startDate", cp.end_date::text "endDate"
      from customer_prices cp join customers c on c.id = cp.customer_id join products p on p.id = cp.product_id
      where cp.company_id = ${companyId} and cp.end_date is not null and cp.end_date <= ${until} and cp.end_date >= (${today}::date - 90)
      order by cp.end_date, c.name, p.code`);
    const rappels = await this.rows(sql`select k.id, k.customer_id "customerId", c.name customer, k.title, k.start_date::text "startDate", k.end_date::text "endDate",
        k.rappel_mode "rappelMode", pt.name partner
      from customer_contracts k join customers c on c.id = k.customer_id left join partners pt on pt.id = k.partner_id
      where k.company_id = ${companyId} and k.kind = 'RAPPEL' and k.active and not k.auto_renew and k.end_date is not null
        and k.end_date <= ${until} and k.end_date >= (${today}::date - 90)
        and not exists (select 1 from customer_contracts n where n.company_id = k.company_id and n.customer_id = k.customer_id and n.kind = 'RAPPEL'
          and n.start_date > k.end_date and n.title = k.title)
      order by k.end_date, c.name`);
    return {
      today,
      until,
      prices: prices.map((x) => ({ ...x, expired: x.endDate < today })),
      rappels: rappels.map((x) => ({ ...x, expired: x.endDate < today })),
      customers: new Set([...prices, ...rappels].map((x) => x.customerId)).size,
    };
  }

  /**
   * Prolonga por mais um ano: os preços especiais passam a terminar um ano depois; os acordos de rappel dão origem
   * a um novo acordo para o ano seguinte (o rappel conta por período, por isso o ano que fecha fica como está).
   */
  async extendConditions(ctx: CompanyContext, user: AuthUser, priceIds: string[], contractIds: string[]) {
    let prices = 0;
    let rappels = 0;
    if (priceIds.length) {
      const r = await this.db.execute(sql`update customer_prices set end_date = (end_date + interval '1 year')::date
        where company_id = ${ctx.companyId} and end_date is not null and id in (${sql.join(
          priceIds.map((i) => sql`${i}`),
          sql`, `,
        )})`);
      prices = r.rowCount ?? 0;
    }
    for (const id of contractIds) {
      const [k] = await this.db
        .select()
        .from(customerContracts)
        .where(and(eq(customerContracts.companyId, ctx.companyId), eq(customerContracts.id, id)));
      if (!k || !k.endDate) continue;
      const start = iso(new Date(Date.parse(k.endDate) + 86400000));
      const end = iso(new Date(Date.UTC(Number(k.endDate.slice(0, 4)) + 1, Number(k.endDate.slice(5, 7)) - 1, Number(k.endDate.slice(8, 10)))));
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = k;
      await this.db.insert(customerContracts).values({ ...rest, startDate: start, endDate: end, rappelPaid: '0' });
      rappels++;
    }
    await this.log(ctx, user, 'UPDATE', 'special_conditions', ctx.companyId, { extended: { prices, rappels } });
    return { prices, rappels };
  }

  // ═════════════ encomendas ═════════════

  async orders(companyId: string, view: 'pending' | 'prep' | 'history', from?: string, to?: string) {
    const today = todayIso();
    const rows = await this
      .rows(sql`select d.id, d.full_number "fullNumber", d.date, d.customer_id "customerId", d.customer_name "customerName", d.net_total "netTotal", d.gross_total "grossTotal",
        d.status, d.prep_status "prepStatus", sp.name salesperson,
        exists (select 1 from picking_list_orders o join picking_lists p on p.id = o.picking_id where o.document_id = d.id and p.status = 'OPEN') "inPicking",
        coalesce(sum(case when l.quantity * l.unit_factor > 0 then greatest(l.quantity * l.unit_factor - coalesce(x.q, 0), 0) / (l.quantity * l.unit_factor) * l.net_amount else 0 end), 0) pending,
        coalesce(sum(l.net_amount), 0) total,
        (select max(c.date) from documents c where c.origin_document_id = d.id and c.status <> 'A') "lastDelivery"
      from documents d join document_lines l on l.document_id = d.id left join ${DONE} x on x.id = l.id left join salespeople sp on sp.id = d.salesperson_id
      where d.company_id = ${companyId} and d.document_type = 'NE'
        ${view === 'history' ? sql`and d.date between ${from ?? addDays(today, -365)} and ${to ?? today}` : sql`and d.status = 'N'`}
      group by d.id, sp.name order by d.date ${view === 'history' ? sql`desc` : sql`asc`} limit 1000`);
    const list = rows.map((r): Row => {
      const pending = r2(num(r.pending));
      const total = num(r.total);
      const prep = r.prepStatus === 'PREP' || r.prepStatus === 'READY' || r.inPicking;
      const state =
        r.status === 'A'
          ? 'Anulada'
          : r.status === 'F' || pending <= 0
            ? 'Concluída'
            : r.prepStatus === 'READY'
              ? 'Pronta a expedir'
              : prep
                ? 'Em preparação'
                : pending < total - 0.005
                  ? 'Parcial'
                  : 'Pendente';
      return {
        ...r,
        date: iso(r.date),
        netTotal: num(r.netTotal),
        grossTotal: num(r.grossTotal),
        pendingValue: pending,
        servedPct: total ? pctOf(total - pending, total) : null,
        ageDays: daysBetween(iso(r.date), today),
        state,
        prep: !!prep,
      };
    });
    if (view === 'pending') return list.filter((o) => o.pendingValue > 0 && !o.prep);
    if (view === 'prep') return list.filter((o) => o.pendingValue > 0 && o.prep);
    return list;
  }

  async setPrep(ctx: CompanyContext, user: AuthUser, id: string, status: string) {
    if (!['', 'PREP', 'READY'].includes(status)) throw bad('Estado de preparação inválido');
    const [d] = await this.db
      .update(documents)
      .set({ prepStatus: status })
      .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, id), eq(documents.documentType, 'NE'), eq(documents.status, 'N')))
      .returning({ id: documents.id, fullNumber: documents.fullNumber });
    if (!d) throw bad('Só as encomendas em aberto têm estado de preparação');
    await this.log(ctx, user, 'UPDATE', 'document', id, { fullNumber: d.fullNumber, prepStatus: status });
    return { ok: true };
  }

  // ═════════════ expedição e entregas ═════════════

  async deliveries(companyId: string, view: 'pending' | 'proofs', from?: string, to?: string) {
    const today = todayIso();
    const rows = await this.rows(sql`select d.id, d.document_type "documentType", d.full_number "fullNumber", d.date, d.customer_name "customerName", d.ship_to "shipTo",
        d.delivery_status "deliveryStatus", d.delivered_at "deliveredAt", d.delivery_notes "deliveryNotes", d.received_by "receivedBy", (d.delivery_signature is not null) "hasSignature",
        d.vehicle_plate "vehiclePlate", d.gross_total "grossTotal"
      from documents d where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('GT','GR','GD')
      ${view === 'pending' ? sql`and d.delivery_status in ('PENDING','IN_TRANSIT','FAILED')` : sql`and d.delivery_status = 'DELIVERED' and d.delivered_at::date between ${from ?? addDays(today, -60)} and ${to ?? today}`}
      order by ${view === 'pending' ? sql`d.date asc` : sql`d.delivered_at desc`} limit 1000`);
    const ready =
      view === 'pending'
        ? (await this.orders(companyId, 'prep'))
            .filter((o) => o.prepStatus === 'READY')
            .map((o) => ({ id: o.id, documentType: 'NE', fullNumber: o.fullNumber, date: o.date, customerName: o.customerName, deliveryStatus: 'READY', grossTotal: o.grossTotal }))
        : [];
    return [...ready, ...rows.map((r) => ({ ...r, date: iso(r.date), ageDays: daysBetween(iso(r.date), today), grossTotal: num(r.grossTotal) }))];
  }

  async proof(companyId: string, id: string) {
    const [d] = await this.db
      .select({
        id: documents.id,
        fullNumber: documents.fullNumber,
        receivedBy: documents.receivedBy,
        signature: documents.deliverySignature,
        deliveredAt: documents.deliveredAt,
        notes: documents.deliveryNotes,
      })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.id, id)));
    if (!d) throw notFound('Documento');
    return d;
  }

  async saveProof(ctx: CompanyContext, user: AuthUser, id: string, dto: { receivedBy: string; signature?: string | null; notes?: string }) {
    if (dto.signature && !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(dto.signature)) throw bad('Assinatura inválida');
    if (dto.signature && dto.signature.length > 400_000) throw bad('Assinatura demasiado grande');
    return this.db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, id)));
      if (!d) throw notFound('Documento');
      if (d.deliveryStatus !== 'DELIVERED') await this.docs.updateDelivery(ctx, user, id, { status: 'DELIVERED', notes: dto.notes }, tx);
      await tx
        .update(documents)
        .set({
          receivedBy: dto.receivedBy.trim().slice(0, 120),
          deliverySignature: dto.signature ?? d.deliverySignature,
          ...(dto.notes != null ? { deliveryNotes: dto.notes } : {}),
        })
        .where(eq(documents.id, id));
      await this.audit.log(
        {
          companyId: ctx.companyId,
          userId: user.id,
          action: 'DELIVERY',
          entity: 'document',
          entityId: id,
          data: { fullNumber: d.fullNumber, proof: true, receivedBy: dto.receivedBy },
        },
        tx,
      );
      return { ok: true };
    });
  }

  // ═════════════ devoluções e reclamações ═════════════

  async issues(companyId: string, kind?: string, status?: string) {
    const r = await this.rows(sql`select i.*, c.name customer_name, p.code product_code, p.description product_name, d.full_number doc_number, n.full_number credit_number
      from sales_issues i join customers c on c.id = i.customer_id left join products p on p.id = i.product_id
      left join documents d on d.id = i.document_id left join documents n on n.id = i.credit_document_id
      where i.company_id = ${companyId} ${kind ? sql`and i.kind = ${kind}` : sql``} ${
        status
          ? sql`and i.status in (${sql.join(
              status.split(',').map((s) => sql`${s}`),
              sql`, `,
            )})`
          : sql``
      }
      order by i.date desc, i.number desc limit 1000`);
    const today = todayIso();
    return r.map((i) => ({
      id: i.id,
      kind: i.kind,
      ref: `${i.kind} ${i.year}/${i.number}`,
      date: iso(i.date),
      customerId: i.customer_id,
      customerName: i.customer_name,
      documentId: i.document_id,
      docNumber: i.doc_number,
      productId: i.product_id,
      product: i.product_code ? `${i.product_code} · ${i.product_name}` : '',
      reason: i.reason,
      description: i.description,
      quantity: num(i.quantity),
      value: num(i.value),
      status: i.status,
      resolutionType: i.resolution_type,
      resolution: i.resolution,
      creditDocumentId: i.credit_document_id,
      creditNumber: i.credit_number,
      resolvedAt: i.resolved_at,
      ageDays: daysBetween(iso(i.date), today),
    }));
  }

  async createIssue(ctx: CompanyContext, user: AuthUser, dto: Row) {
    if (!ISSUE_KINDS[dto.kind]) throw bad('Tipo inválido');
    const date = dto.date || todayIso();
    const year = Number(date.slice(0, 4));
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'sales_issue:' + ctx.companyId + dto.kind}))`);
      const [{ m }] = await tx
        .select({ m: sql<number>`coalesce(max(${salesIssues.number}), 0)` })
        .from(salesIssues)
        .where(and(eq(salesIssues.companyId, ctx.companyId), eq(salesIssues.kind, dto.kind), eq(salesIssues.year, year)));
      const [i] = await tx
        .insert(salesIssues)
        .values({
          companyId: ctx.companyId,
          kind: dto.kind,
          year,
          number: Number(m) + 1,
          date,
          customerId: dto.customerId,
          documentId: dto.documentId || null,
          productId: dto.productId || null,
          reason: dto.reason ?? '',
          description: dto.description ?? '',
          quantity: dto.quantity ?? '0',
          value: dto.value ?? '0',
          createdBy: user.id,
        })
        .returning();
      await this.audit.log(
        { companyId: ctx.companyId, userId: user.id, action: 'CREATE', entity: 'sales_issue', entityId: i.id, data: { ref: `${i.kind} ${year}/${i.number}` } },
        tx,
      );
      return i;
    });
  }

  async updateIssue(ctx: CompanyContext, user: AuthUser, id: string, dto: Row) {
    const [cur] = await this.db
      .select()
      .from(salesIssues)
      .where(and(eq(salesIssues.companyId, ctx.companyId), eq(salesIssues.id, id)));
    if (!cur) throw notFound('Ocorrência');
    const status = dto.status ?? cur.status;
    if (!['OPEN', 'PROGRESS', 'RESOLVED', 'REJECTED'].includes(status)) throw bad('Estado inválido');
    if (dto.creditDocumentId) {
      const [nc] = await this.db
        .select({ t: documents.documentType })
        .from(documents)
        .where(and(eq(documents.companyId, ctx.companyId), eq(documents.id, dto.creditDocumentId)));
      if (nc?.t !== 'NC') throw bad('O documento de crédito tem de ser uma nota de crédito');
    }
    const [i] = await this.db
      .update(salesIssues)
      .set({
        status,
        reason: dto.reason ?? cur.reason,
        description: dto.description ?? cur.description,
        value: dto.value ?? cur.value,
        quantity: dto.quantity ?? cur.quantity,
        resolutionType: dto.resolutionType ?? cur.resolutionType,
        resolution: dto.resolution ?? cur.resolution,
        creditDocumentId: dto.creditDocumentId !== undefined ? dto.creditDocumentId || null : cur.creditDocumentId,
        resolvedAt: ['RESOLVED', 'REJECTED'].includes(status) ? (cur.resolvedAt ?? new Date()) : null,
        updatedAt: new Date(),
      })
      .where(eq(salesIssues.id, id))
      .returning();
    await this.log(ctx, user, 'UPDATE', 'sales_issue', id, { status });
    return i;
  }

  /** Créditos pendentes: ocorrências a creditar sem nota de crédito e notas de crédito por regularizar */
  async credits(companyId: string) {
    const issues = (await this.issues(companyId)).filter(
      (i) =>
        !i.creditDocumentId &&
        i.status !== 'REJECTED' &&
        (i.resolutionType === 'CREDIT' || (i.kind === 'RET' && ['OPEN', 'PROGRESS'].includes(i.status) && i.resolutionType !== 'REPLACE')),
    );
    const ncs = await this.rows(sql`select d.id, d.full_number "fullNumber", d.date, d.customer_name "customerName", d.gross_total "grossTotal", d.open_amount "openAmount"
      from documents d where d.company_id = ${companyId} and d.document_type = 'NC' and d.status = 'N' and d.open_amount <> 0 order by d.date`);
    const gds = await this.rows(sql`select d.id, d.full_number "fullNumber", d.date, d.customer_name "customerName", d.gross_total "grossTotal"
      from documents d where d.company_id = ${companyId} and d.document_type = 'GD' and d.status <> 'A'
        and not exists (select 1 from documents n where (n.origin_document_id = d.id or n.source_guide_id = d.id) and n.document_type = 'NC' and n.status <> 'A') order by d.date`);
    return {
      issues,
      creditNotes: ncs.map((r) => ({ ...r, date: iso(r.date), grossTotal: num(r.grossTotal), openAmount: num(r.openAmount) })),
      returnGuides: gds.map((r) => ({ ...r, date: iso(r.date), grossTotal: num(r.grossTotal) })),
    };
  }

  // ═════════════ equipa comercial ═════════════

  async salespeoplePerformance(companyId: string, from: string, to: string) {
    const pf = this.prevYear(from);
    const pt = this.prevYear(to);
    const today = todayIso();
    const r = await this.rows(sql`select sp.id, sp.code, sp.name, sp.email, sp.phone, sp.active,
        (select count(*) from customers c where c.active and (c.salesperson_id = sp.id or exists (select 1 from customer_sites cs where cs.customer_id = c.id and cs.active and cs.salesperson_id = sp.id))) portfolio,
        (select count(*) from customer_sites cs join customers c on c.id = cs.customer_id where cs.active and c.active and coalesce(cs.salesperson_id, c.salesperson_id) = sp.id) sites,
        (select coalesce(sum(${SG} * d.net_total), 0) from documents d where d.salesperson_id = sp.id and ${SALE} and d.date between ${from} and ${to}) net,
        (select coalesce(sum(${SG} * d.net_total), 0) from documents d where d.salesperson_id = sp.id and ${SALE} and d.date between ${pf} and ${pt}) prev,
        (select coalesce(sum(${SG} * l.quantity * coalesce(l.unit_cost, 0)), 0) from documents d join document_lines l on l.document_id = d.id where d.salesperson_id = sp.id and ${SALE} and d.date between ${from} and ${to}) cost,
        (select count(*) from documents d where d.salesperson_id = sp.id and ${SALE} and d.document_type <> 'NC' and d.date between ${from} and ${to}) docs,
        (select count(distinct d.customer_id) from documents d where d.salesperson_id = sp.id and ${SALE} and d.date between ${from} and ${to}) customers,
        (select count(*) from visits v where v.salesperson_id = sp.id and v.date between ${from} and ${to}) visits,
        (select count(*) from visits v where v.salesperson_id = sp.id and v.date between ${from} and ${to} and v.ordered) visits_ok,
        (select count(*) from opportunities o where o.salesperson_id = sp.id and o.stage not in ('WON','LOST')) opps,
        (select coalesce(sum(o.value * o.probability / 100.0), 0) from opportunities o where o.salesperson_id = sp.id and o.stage not in ('WON','LOST')) pipeline,
        (select coalesce(sum(d.open_amount), 0) from documents d join customers c on c.id = d.customer_id where ${documentSalesperson()} = sp.id and d.status = 'N' and d.open_amount > 0 and d.due_date < ${today}) overdue,
        (select count(*) from leads l where l.salesperson_id = sp.id and l.status not in ('Convertido','Perdido')) leads
      from salespeople sp where sp.company_id = ${companyId} order by sp.active desc, sp.name`);
    return r.map((x) => {
      const net = num(x.net);
      return {
        id: x.id,
        code: x.code,
        name: x.name,
        email: x.email,
        phone: x.phone,
        active: x.active,
        portfolio: num(x.portfolio),
        sites: num(x.sites),
        net: r2(net),
        prev: r2(num(x.prev)),
        growth: change(net, num(x.prev)),
        margin: r2(net - num(x.cost)),
        marginPct: pctOf(net - num(x.cost), net),
        docs: num(x.docs),
        avgTicket: num(x.docs) ? r2(net / num(x.docs)) : 0,
        customers: num(x.customers),
        coveragePct: pctOf(num(x.customers), num(x.portfolio)),
        visits: num(x.visits),
        visitConversion: pctOf(num(x.visits_ok), num(x.visits)),
        opportunities: num(x.opps),
        pipeline: r2(num(x.pipeline)),
        overdue: r2(num(x.overdue)),
        leads: num(x.leads),
      };
    });
  }

  /**
   * Carteiras: uma linha por estabelecimento (cada um pode ter vendedor próprio) e uma linha por cliente sem estabelecimentos.
   * As vendas e o valor em aberto contam para o estabelecimento do documento (documentos sem estabelecimento contam para o principal).
   */
  async portfolios(companyId: string) {
    const today = todayIso();
    const units = await this.rows(sql`with u as (
        select c.id customer_id, s.id site_id, c.code, c.name, s.name site_name, coalesce(nullif(s.city, ''), c.city) city, c.channel,
          coalesce(s.salesperson_id, c.salesperson_id) sp, s.salesperson_id site_sp, c.salesperson_id customer_sp,
          (s.is_default or not exists (select 1 from customer_sites s2 where s2.customer_id = c.id and s2.active and s2.is_default)
            and s.id = (select s3.id from customer_sites s3 where s3.customer_id = c.id and s3.active order by s3.code limit 1)) main
        from customers c join customer_sites s on s.customer_id = c.id and s.active
        where c.company_id = ${companyId} and c.active
        union all
        select c.id, null, c.code, c.name, null, c.city, c.channel, c.salesperson_id, null, c.salesperson_id, true
        from customers c where c.company_id = ${companyId} and c.active and not exists (select 1 from customer_sites s where s.customer_id = c.id and s.active)
      ), d12 as (
        select d.customer_id, d.site_id, sum(${SG} * d.net_total) net, max(d.date) last
        from documents d where d.company_id = ${companyId} and ${SALE} and d.date > ${today}::date - 365 group by 1, 2
      ), op as (
        select d.customer_id, d.site_id, sum(d.open_amount) open
        from documents d where d.company_id = ${companyId} and d.status = 'N' and d.open_amount <> 0 and d.document_type in ('FT','ND','NC') group by 1, 2
      )
      select u.*,
        coalesce((select sum(x.net) from d12 x where x.customer_id = u.customer_id and (x.site_id is not distinct from u.site_id or (u.main and (x.site_id is null or u.site_id is null)))), 0) net,
        (select max(x.last) from d12 x where x.customer_id = u.customer_id and (x.site_id is not distinct from u.site_id or (u.main and (x.site_id is null or u.site_id is null)))) last,
        coalesce((select sum(x.open) from op x where x.customer_id = u.customer_id and (x.site_id is not distinct from u.site_id or (u.main and (x.site_id is null or u.site_id is null)))), 0) open
      from u`);
    const rows = units
      .map((u) => ({
        key: u.site_id ? `s:${u.site_id}` : `c:${u.customer_id}`,
        id: u.customer_id,
        siteId: u.site_id ?? null,
        code: u.code,
        name: u.name,
        siteName: u.site_name ?? null,
        city: u.city,
        channel: u.channel,
        salespersonId: u.sp ?? null,
        /** O vendedor vem do estabelecimento (true) ou do cliente (false) */
        ownSalesperson: !!u.site_sp,
        sales12: r2(num(u.net)),
        last: u.last ? iso(u.last) : null,
        open: r2(num(u.open)),
      }))
      .sort((a, b) => b.sales12 - a.sales12);
    const sps = await this.rows(sql`select id, name from salespeople where company_id = ${companyId} and active order by name`);
    const summary = [...sps, { id: null, name: 'Sem vendedor' }].map((s) => {
      const cs = rows.filter((c) => c.salespersonId === s.id);
      return {
        id: s.id,
        name: s.name,
        customers: new Set(cs.map((c) => c.id)).size,
        sites: cs.length,
        active: cs.filter((c) => c.last && daysBetween(c.last, today) <= 90).length,
        sales12: r2(cs.reduce((a, c) => a + c.sales12, 0)),
        open: r2(cs.reduce((a, c) => a + c.open, 0)),
      };
    });
    return { summary, customers: rows };
  }

  async territoriesList(companyId: string) {
    const list = await this.db.select().from(territories).where(eq(territories.companyId, companyId)).orderBy(territories.name);
    const stats = await this.customerStats(companyId);
    const sps = new Map((await this.rows(sql`select id, name from salespeople where company_id = ${companyId}`)).map((s) => [s.id, s.name]));
    const pcs = new Map((await this.rows(sql`select id, postal_code from customers where company_id = ${companyId}`)).map((c) => [c.id, String(c.postal_code ?? '')]));
    return list.map((t) => {
      const match = stats.filter((c) => this.inTerritory(t, c, pcs.get(c.id) ?? ''));
      return {
        ...t,
        salesperson: t.salespersonId ? (sps.get(t.salespersonId) ?? '') : '',
        customers: match.length,
        assigned: match.filter((c) => c.territoryId === t.id).length,
        sales12: r2(match.reduce((a, c) => a + num(c.net), 0)),
      };
    });
  }

  private inTerritory(t: { id: string; cities: string[]; postalPrefixes: string[] }, c: Row, postal: string) {
    const city = String(c.city ?? '')
      .trim()
      .toLowerCase();
    return c.territoryId === t.id || t.cities.some((x) => x.trim().toLowerCase() === city && city) || t.postalPrefixes.some((p) => p && postal.startsWith(p));
  }

  async saveTerritory(ctx: CompanyContext, user: AuthUser, id: string | null, dto: Row) {
    const clean = (a: unknown) => [...new Set(((a as string[]) ?? []).map((s) => String(s).trim()).filter(Boolean))];
    const v = {
      code: String(dto.code).trim(),
      name: String(dto.name).trim(),
      salespersonId: dto.salespersonId || null,
      cities: clean(dto.cities),
      postalPrefixes: clean(dto.postalPrefixes),
      notes: dto.notes ?? '',
      active: dto.active ?? true,
    };
    const [t] = id
      ? await this.db
          .update(territories)
          .set({ ...v, updatedAt: new Date() })
          .where(and(eq(territories.companyId, ctx.companyId), eq(territories.id, id)))
          .returning()
      : await this.db
          .insert(territories)
          .values({ ...v, companyId: ctx.companyId })
          .returning();
    if (!t) throw notFound('Território');
    await this.log(ctx, user, id ? 'UPDATE' : 'CREATE', 'territory', t.id, { name: t.name });
    return t;
  }

  async removeTerritory(ctx: CompanyContext, user: AuthUser, id: string) {
    await this.db
      .update(customers)
      .set({ territoryId: null })
      .where(and(eq(customers.companyId, ctx.companyId), eq(customers.territoryId, id)));
    await this.db.delete(territories).where(and(eq(territories.companyId, ctx.companyId), eq(territories.id, id)));
    await this.log(ctx, user, 'DELETE', 'territory', id);
    return { ok: true };
  }

  /** Atribui ao território os clientes das suas localidades / códigos postais (e, opcionalmente, o vendedor) */
  async applyTerritory(ctx: CompanyContext, user: AuthUser, id: string, withSalesperson: boolean) {
    const [t] = await this.db
      .select()
      .from(territories)
      .where(and(eq(territories.companyId, ctx.companyId), eq(territories.id, id)));
    if (!t) throw notFound('Território');
    const cs = await this.rows(sql`select id, city, postal_code, territory_id "territoryId" from customers where company_id = ${ctx.companyId} and active`);
    const ids = cs.filter((c) => this.inTerritory(t, c, String(c.postal_code ?? ''))).map((c) => c.id);
    if (!ids.length) return { updated: 0 };
    await this.db
      .update(customers)
      .set({ territoryId: id, ...(withSalesperson && t.salespersonId ? { salespersonId: t.salespersonId } : {}), updatedAt: new Date() })
      .where(and(eq(customers.companyId, ctx.companyId), inArray(customers.id, ids)));
    await this.log(ctx, user, 'UPDATE', 'territory', id, { applied: ids.length, withSalesperson });
    return { updated: ids.length };
  }

  // ═════════════ sales intelligence ═════════════

  async profitability(companyId: string, from: string, to: string, dim: string) {
    const D: Record<string, { key: SQL; label: SQL; join: SQL }> = {
      customer: { key: sql`d.customer_id::text`, label: sql`max(d.customer_name)`, join: sql`` },
      product: { key: sql`l.product_id::text`, label: sql`max(coalesce(p.code || ' · ', '') || l.description)`, join: sql`` },
      family: { key: sql`coalesce(p.family_id::text, '-')`, label: sql`coalesce(max(f.name), 'Sem família')`, join: sql`left join product_families f on f.id = p.family_id` },
      brand: { key: sql`coalesce(p.brand_id::text, '-')`, label: sql`coalesce(max(b.name), 'Sem marca')`, join: sql`left join brands b on b.id = p.brand_id` },
      salesperson: {
        key: sql`coalesce(d.salesperson_id::text, '-')`,
        label: sql`coalesce(max(sp.name), 'Sem vendedor')`,
        join: sql`left join salespeople sp on sp.id = d.salesperson_id`,
      },
      channel: { key: sql`coalesce(nullif(c.channel, ''), '-')`, label: sql`coalesce(nullif(max(c.channel), ''), 'Sem canal')`, join: sql`` },
    };
    const x = D[dim] ?? D.customer;
    const r = await this.rows(sql`select ${x.key} id, ${x.label} label, sum(${SG} * l.net_amount) net, sum(${SG} * l.quantity * coalesce(l.unit_cost, 0)) cost,
        sum(${SG} * l.quantity * l.unit_factor) qty, sum(${SG} * l.quantity * l.unit_price) gross, sum(${SG} * l.quantity * coalesce(l.unit_cost, 0)) filter (where l.is_offer) offers
      from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id left join customers c on c.id = d.customer_id ${x.join}
      where d.company_id = ${companyId} and ${SALE} and d.date between ${from} and ${to} group by 1 order by 3 desc limit 500`);
    const rows = r.map((y) => {
      const net = num(y.net);
      const cost = num(y.cost);
      return {
        id: y.id,
        label: y.label,
        net: r2(net),
        cost: r2(cost),
        margin: r2(net - cost),
        marginPct: pctOf(net - cost, net),
        qty: num(y.qty),
        discount: r2(num(y.gross) - net),
        offersCost: r2(num(y.offers)),
      };
    });
    const t = rows.reduce((a, y) => ({ net: a.net + y.net, cost: a.cost + y.cost, discount: a.discount + y.discount, offersCost: a.offersCost + y.offersCost }), {
      net: 0,
      cost: 0,
      discount: 0,
      offersCost: 0,
    });
    return {
      rows,
      totals: { net: r2(t.net), cost: r2(t.cost), margin: r2(t.net - t.cost), marginPct: pctOf(t.net - t.cost, t.net), discount: r2(t.discount), offersCost: r2(t.offersCost) },
    };
  }

  async markets(companyId: string, from: string, to: string) {
    const pf = this.prevYear(from);
    const pt = this.prevYear(to);
    const dim = async (key: SQL) => {
      const r = await this.rows(sql`select ${key} label,
          sum(${SG} * d.net_total) filter (where d.date between ${from} and ${to}) net,
          sum(${SG} * d.net_total) filter (where d.date between ${pf} and ${pt}) prev,
          count(distinct d.customer_id) filter (where d.date between ${from} and ${to}) customers
        from documents d left join customers c on c.id = d.customer_id left join customer_groups g on g.id = c.group_id left join territories t on t.id = c.territory_id
        where d.company_id = ${companyId} and ${SALE} and (d.date between ${from} and ${to} or d.date between ${pf} and ${pt}) group by 1 order by 2 desc nulls last limit 30`);
      return r.map((y) => ({ label: y.label, net: r2(num(y.net)), prev: r2(num(y.prev)), growth: change(num(y.net), num(y.prev)), customers: num(y.customers) }));
    };
    const [channel, segment, city, group, territory, country] = await Promise.all([
      dim(sql`coalesce(nullif(c.channel, ''), 'Sem canal')`),
      dim(sql`coalesce(nullif(c.segment, ''), 'Sem segmento')`),
      dim(sql`coalesce(nullif(c.city, ''), 'Sem localidade')`),
      dim(sql`coalesce(g.name, 'Sem grupo')`),
      dim(sql`coalesce(t.name, 'Sem território')`),
      dim(sql`coalesce(c.country, 'PT')`),
    ]);
    // Concelho e distrito pelo código postal do estabelecimento do documento; sem estabelecimento, o da sede do cliente
    const geo = await this.rows(sql`select coalesce(nullif(s.postal_code, ''), c.postal_code, '') cp,
        coalesce(case when nullif(s.postal_code, '') is not null then nullif(s.country, '') end, c.country, 'PT') country,
        sum(${SG} * d.net_total) filter (where d.date between ${from} and ${to}) net,
        sum(${SG} * d.net_total) filter (where d.date between ${pf} and ${pt}) prev,
        array_agg(distinct d.customer_id) filter (where d.date between ${from} and ${to}) custs
      from documents d left join customers c on c.id = d.customer_id left join customer_sites s on s.id = d.site_id
      where d.company_id = ${companyId} and ${SALE} and (d.date between ${from} and ${to} or d.date between ${pf} and ${pt}) group by 1, 2`);
    const muni = await municipalityLookup();
    const agg = (key: 'concelho' | 'distrito') => {
      const m = new Map<string, { net: number; prev: number; custs: Set<string>; distrito: string; code: string }>();
      for (const g of geo) {
        const mu = g.country === 'PT' || !g.country ? muni(g.cp) : null;
        const label = mu ? mu[key] : g.country && g.country !== 'PT' ? 'Estrangeiro' : 'Sem código postal válido';
        const e = m.get(label) ?? { net: 0, prev: 0, custs: new Set<string>(), distrito: mu?.distrito ?? '', code: mu ? (key === 'concelho' ? mu.code : mu.code.slice(0, 2)) : '' };
        e.net += num(g.net);
        e.prev += num(g.prev);
        for (const c of (g.custs as string[] | null) ?? []) if (c) e.custs.add(c);
        m.set(label, e);
      }
      return [...m.entries()]
        .map(([label, e]) => ({
          label,
          net: r2(e.net),
          prev: r2(e.prev),
          growth: change(e.net, e.prev),
          customers: e.custs.size,
          code: e.code,
          ...(key === 'concelho' ? { distrito: e.distrito } : {}),
        }))
        .sort((a, b) => b.net - a.net);
    };
    return { channel, segment, city, group, territory, country, concelho: agg('concelho'), distrito: agg('distrito') };
  }

  // ═════════════ planeamento ═════════════

  /** Base dos últimos 12 meses para a simulação de cenários */
  async baseline(companyId: string) {
    const today = todayIso();
    const from = addDays(today, -365);
    const t = await this.totals(companyId, from, today);
    const monthly = await this.rows(sql`select to_char(d.date, 'YYYY-MM') m, sum(${SG} * d.net_total) v from documents d
      where d.company_id = ${companyId} and ${SALE} and d.date > ${from} group by 1 order by 1`);
    const [q] = await this.rows(sql`select coalesce(sum(${SG} * l.quantity * l.unit_factor), 0) qty from documents d join document_lines l on l.document_id = d.id
      where d.company_id = ${companyId} and ${SALE} and d.date > ${from}`);
    return { ...t, qty: num(q.qty), avgPrice: num(q.qty) ? r2(t.net / num(q.qty)) : 0, monthly: monthly.map((m) => ({ month: m.m, net: r2(num(m.v)) })) };
  }

  /** Contexto do plano de crescimento: comparação do ano corrente com o anterior */
  async growthContext(companyId: string) {
    const today = todayIso();
    const y = today.slice(0, 4);
    const ytd = await this.totals(companyId, `${y}-01-01`, today);
    const prev = await this.totals(companyId, `${Number(y) - 1}-01-01`, this.prevYear(today));
    const [n] = await this.rows(
      sql`select count(*) n from (select d.customer_id, min(d.date) f from documents d where d.company_id = ${companyId} and ${SALE} group by 1) x where x.f >= ${`${y}-01-01`}`,
    );
    const { growthPlan } = await loadSalesSettings(this.db, companyId);
    return { ytd, prev, growth: change(ytd.net, prev.net), newCustomers: num(n.n), plan: growthPlan };
  }

  // ═════════════ inteligência artificial (regras estatísticas sobre o histórico) ═════════════

  /** Intervalos de compra por cliente (faturas dos últimos 2 anos) */
  private async purchaseRhythm(companyId: string) {
    const today = todayIso();
    const r = await this
      .rows(sql`select d.customer_id id, max(d.customer_name) name, json_agg(to_char(d.date, 'YYYY-MM-DD') order by d.date) dates, json_agg(d.net_total order by d.date) vals
      from documents d where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('FT','FS','FR') and d.date > (${today}::date - 730) group by 1`);
    return r.map((x) => {
      const dates = (x.dates as unknown[]).map(iso);
      const uniq = [...new Set(dates)];
      const gaps = uniq.slice(1).map((d, i) => daysBetween(uniq[i], d));
      const sorted = [...gaps].sort((a, b) => a - b);
      const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
      const vals = (x.vals as unknown[]).map(num);
      return { id: x.id as string, name: x.name as string, dates: uniq, median, last: uniq[uniq.length - 1], vals };
    });
  }

  async risk(companyId: string) {
    const today = todayIso();
    const [rh, stats] = await Promise.all([this.purchaseRhythm(companyId), this.customerStats(companyId)]);
    const st = new Map(stats.map((s) => [s.id, s]));
    const r3 = await this.rows(sql`select d.customer_id id, sum(${SG} * d.net_total) filter (where d.date > ${today}::date - 90) a,
        sum(${SG} * d.net_total) filter (where d.date <= ${today}::date - 90 and d.date > ${today}::date - 180) b
      from documents d where d.company_id = ${companyId} and ${SALE} and d.date > ${today}::date - 180 group by 1`);
    const trend = new Map(r3.map((x) => [x.id, { a: num(x.a), b: num(x.b) }]));
    const issues = new Map(
      (await this.rows(sql`select customer_id id, count(*) n from sales_issues where company_id = ${companyId} and status in ('OPEN','PROGRESS') group by 1`)).map((x) => [
        x.id,
        num(x.n),
      ]),
    );
    const overdue = new Map(
      (
        await this.rows(
          sql`select customer_id id, sum(open_amount) v from documents where company_id = ${companyId} and status = 'N' and open_amount > 0 and due_date < ${today} group by 1`,
        )
      ).map((x) => [x.id, num(x.v)]),
    );
    const out = [];
    for (const c of rh) {
      if (c.dates.length < 3 || !c.median) continue;
      const s = st.get(c.id);
      if (!s?.active) continue;
      const since = daysBetween(c.last, today);
      const ratio = since / Math.max(1, c.median);
      const t = trend.get(c.id) ?? { a: 0, b: 0 };
      const drop = t.b > 0 ? r2(((t.a - t.b) / t.b) * 100) : null;
      const reasons: string[] = [];
      let score = 0;
      if (ratio >= 1.5) {
        score += Math.min(50, Math.round((ratio - 1) * 25));
        reasons.push(`${since} dias sem comprar (habitual: ${c.median})`);
      }
      if (drop != null && drop <= -30) {
        score += Math.min(30, Math.round(-drop / 2));
        reasons.push(`Compras dos últimos 90 dias ${drop}% face aos 90 anteriores`);
      }
      if (overdue.get(c.id)) {
        score += 10;
        reasons.push(`Dívida vencida de ${eurTxt(overdue.get(c.id)!)}`);
      }
      if (issues.get(c.id)) {
        score += 10;
        reasons.push(`${issues.get(c.id)} reclamação(ões) em aberto`);
      }
      if (score < 15) continue;
      out.push({
        id: c.id,
        name: c.name,
        salespersonId: s.salespersonId,
        score: Math.min(100, score),
        level: score >= 50 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW',
        daysSince: since,
        usualDays: c.median,
        trendPct: drop,
        sales12: r2(num(s.net)),
        reasons,
      });
    }
    return out.sort((a, b) => b.score - a.score || b.sales12 - a.sales12);
  }

  async nextOrders(companyId: string) {
    const today = todayIso();
    const rh = await this.purchaseRhythm(companyId);
    const top = await this.rows(sql`select x.id, array_agg(x.description order by x.n desc) products from (
        select d.customer_id id, l.description, count(*) n, row_number() over (partition by d.customer_id order by count(*) desc) rk
        from documents d join document_lines l on l.document_id = d.id where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('FT','FS','FR')
          and d.date > (${today}::date - 180) group by 1, 2) x where x.rk <= 3 group by 1`);
    const prods = new Map(top.map((t) => [t.id, t.products as string[]]));
    return rh
      .filter((c) => c.dates.length >= 3 && c.median && c.median <= 120)
      .map((c) => {
        const next = addDays(c.last, c.median!);
        const lastVals = c.vals.slice(-5);
        return {
          id: c.id,
          name: c.name,
          lastOrder: c.last,
          usualDays: c.median!,
          nextDate: next,
          daysToNext: daysBetween(today, next),
          expectedValue: r2(lastVals.reduce((a, b) => a + b, 0) / lastVals.length),
          confidence: c.dates.length >= 10 ? 'Alta' : c.dates.length >= 5 ? 'Média' : 'Baixa',
          products: prods.get(c.id) ?? [],
        };
      })
      .filter((c) => c.daysToNext <= 30)
      .sort((a, b) => a.daysToNext - b.daysToNext);
  }

  /** Artigos que clientes com compras parecidas levam e este cliente não (ou que deixou de levar) */
  async suggestions(companyId: string, customerId?: string) {
    const today = todayIso();
    if (!customerId) {
      const r = await this.rows(sql`with b as (select distinct d.customer_id c, l.product_id p from documents d join document_lines l on l.document_id = d.id
          where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('FT','FS','FR') and d.date > (${today}::date - 365) and l.product_id is not null)
        select a.p pa, b2.p pb, count(*) n, max(pa.description) a_name, max(pb.description) b_name from b a join b b2 on b2.c = a.c and b2.p > a.p
          join products pa on pa.id = a.p join products pb on pb.id = b2.p group by 1, 2 having count(*) >= 3 order by 3 desc limit 30`);
      return r.map((x) => ({ productId: x.pb, product: `${x.a_name} + ${x.b_name}`, score: num(x.n), reason: `${x.n} clientes compram os dois artigos juntos`, kind: 'PAIR' }));
    }
    const mine = await this.rows(sql`select l.product_id p, max(d.date) last, count(distinct d.id) n from documents d join document_lines l on l.document_id = d.id
      where d.company_id = ${companyId} and d.customer_id = ${customerId} and d.status <> 'A' and d.document_type in ('FT','FS','FR') and l.product_id is not null group by 1`);
    const mineSet = new Set(mine.map((m) => m.p));
    const out: Array<{ productId: string; product: string; score: number; reason: string; kind: string }> = [];
    if (mine.length) {
      const sim = await this.rows(sql`with mine as (select distinct l.product_id p from documents d join document_lines l on l.document_id = d.id
            where d.company_id = ${companyId} and d.customer_id = ${customerId} and d.status <> 'A' and d.document_type in ('FT','FS','FR') and d.date > (${today}::date - 365)),
          peers as (select d.customer_id c, count(distinct l.product_id) common from documents d join document_lines l on l.document_id = d.id
            where d.company_id = ${companyId} and d.customer_id <> ${customerId} and d.status <> 'A' and d.document_type in ('FT','FS','FR') and d.date > (${today}::date - 365)
              and l.product_id in (select p from mine) group by 1 order by 2 desc limit 25)
        select l.product_id p, max(pr.code || ' · ' || pr.description) name, count(distinct d.customer_id) peers, sum(l.net_amount) v
        from documents d join document_lines l on l.document_id = d.id join peers on peers.c = d.customer_id join products pr on pr.id = l.product_id
        where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('FT','FS','FR') and d.date > (${today}::date - 365) and pr.active
        group by 1 order by 3 desc, 4 desc limit 40`);
      sim
        .filter((s) => !mineSet.has(s.p) && num(s.peers) >= 2)
        .slice(0, 12)
        .forEach((s) => out.push({ productId: s.p, product: s.name, score: num(s.peers), reason: `Comprado por ${s.peers} clientes com compras parecidas`, kind: 'CROSS' }));
    }
    // compras habituais em falta (≥ 3 vezes e não compra há mais de 60 dias)
    const names = new Map((await this.rows(sql`select id, code || ' · ' || description n from products where company_id = ${companyId}`)).map((p) => [p.id, p.n]));
    mine
      .filter((m) => num(m.n) >= 3 && daysBetween(iso(m.last), today) > 60)
      .sort((a, b) => num(b.n) - num(a.n))
      .slice(0, 8)
      .forEach((m) =>
        out.push({
          productId: m.p,
          product: names.get(m.p) ?? '',
          score: num(m.n),
          reason: `Comprou ${m.n} vezes; a última há ${daysBetween(iso(m.last), today)} dias`,
          kind: 'REGULAR',
        }),
      );
    return out;
  }

  /** Oportunidades de crescimento: famílias que os pares do mesmo canal/segmento compram e o cliente não */
  async growth(companyId: string) {
    const today = todayIso();
    const r = await this
      .rows(sql`select d.customer_id c, max(d.customer_name) name, coalesce(nullif(max(cu.channel), ''), nullif(max(cu.segment), ''), '-') peer, p.family_id f, max(f.name) fname,
        sum(l.net_amount) v
      from documents d join document_lines l on l.document_id = d.id join products p on p.id = l.product_id join customers cu on cu.id = d.customer_id
      left join product_families f on f.id = p.family_id
      where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('FT','FS','FR') and d.date > (${today}::date - 365) and p.family_id is not null
      group by 1, 4`);
    const byCust = new Map<string, { name: string; peer: string; fam: Map<string, number> }>();
    const famName = new Map<string, string>();
    r.forEach((x) => {
      famName.set(x.f, x.fname);
      const c = byCust.get(x.c) ?? { name: x.name, peer: x.peer, fam: new Map() };
      c.fam.set(x.f, num(x.v));
      byCust.set(x.c, c);
    });
    const peers = new Map<string, string[]>();
    byCust.forEach((c, id) => peers.set(c.peer, [...(peers.get(c.peer) ?? []), id]));
    const out: Array<{ customerId: string; customer: string; family: string; peerShare: number; potential: number; group: string }> = [];
    byCust.forEach((c, id) => {
      const group = peers.get(c.peer)!.filter((x) => x !== id);
      if (group.length < 3) return;
      const famCount = new Map<string, number[]>();
      group.forEach((g) => byCust.get(g)!.fam.forEach((v, f) => famCount.set(f, [...(famCount.get(f) ?? []), v])));
      famCount.forEach((vals, f) => {
        if (c.fam.has(f)) return;
        const share = vals.length / group.length;
        if (share < 0.4) return;
        const s = [...vals].sort((a, b) => a - b);
        out.push({ customerId: id, customer: c.name, family: famName.get(f) ?? '', peerShare: r2(share * 100), potential: r2(s[Math.floor(s.length / 2)]), group: c.peer });
      });
    });
    return out.sort((a, b) => b.potential - a.potential).slice(0, 200);
  }

  async recommendations(companyId: string) {
    const today = todayIso();
    const { policies } = await loadSalesSettings(this.db, companyId);
    const out: Array<{ priority: number; kind: string; title: string; detail: string; value: number; link: string }> = [];
    (await this.risk(companyId))
      .slice(0, 6)
      .forEach((r) =>
        out.push({ priority: r.score, kind: 'Reter cliente', title: `Contactar ${r.name}`, detail: r.reasons.join(' · '), value: r.sales12, link: `/clientes/${r.id}` }),
      );
    (await this.growth(companyId)).slice(0, 6).forEach((g) =>
      out.push({
        priority: 45,
        kind: 'Venda cruzada',
        title: `Propor ${g.family} a ${g.customer}`,
        detail: `${g.peerShare}% dos clientes ${g.group} compram esta família`,
        value: g.potential,
        link: `/clientes/${g.customerId}`,
      }),
    );
    (await this.rappel(companyId))
      .filter((k) => k.nextTier && k.nextTier.missing <= k.sales * 0.15 && k.state !== 'Expirado')
      .forEach((k) =>
        out.push({
          priority: 55,
          kind: 'Rappel',
          title: `${k.customerName}: faltam ${eurTxt(k.nextTier!.missing)} para o escalão de ${k.nextTier!.pct}%`,
          detail: 'Bom argumento para antecipar uma encomenda',
          value: k.nextTier!.missing,
          link: '/vendas/precos/rappel',
        }),
      );
    const low = await this.rows(sql`select l.product_id id, max(p.code || ' · ' || p.description) name, sum(l.net_amount) net, sum(l.quantity * coalesce(l.unit_cost, 0)) cost
      from documents d join document_lines l on l.document_id = d.id join products p on p.id = l.product_id
      where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('FT','FS','FR') and d.date > (${today}::date - 90) and not l.is_offer
      group by 1 having sum(l.net_amount) > 0 and (sum(l.net_amount) - sum(l.quantity * coalesce(l.unit_cost, 0))) / sum(l.net_amount) * 100 < ${num(policies.minMarginPct)}
      order by 3 desc limit 5`);
    low.forEach((p) =>
      out.push({
        priority: 50,
        kind: 'Rever preço',
        title: `Margem de ${pctOf(num(p.net) - num(p.cost), num(p.net))}% em ${p.name}`,
        detail: `Abaixo do mínimo de ${policies.minMarginPct}% nos últimos 90 dias`,
        value: r2(num(p.net)),
        link: '/vendas/inteligencia/rentabilidade',
      }),
    );
    const quotes = await this
      .rows(sql`select d.id, d.full_number, d.customer_name, d.net_total, d.date from documents d where d.company_id = ${companyId} and d.document_type = 'OR' and d.status = 'N'
      and d.date > (${today}::date - 30) and not exists (select 1 from documents c where c.origin_document_id = d.id and c.status <> 'A') order by d.net_total desc limit 5`);
    quotes.forEach((q) =>
      out.push({
        priority: 40,
        kind: 'Seguimento',
        title: `Orçamento ${q.full_number} para ${q.customer_name}`,
        detail: `Enviado a ${iso(q.date)} e ainda sem resposta`,
        value: num(q.net_total),
        link: `/vendas/documentos/${q.id}`,
      }),
    );
    (await this.nextOrders(companyId))
      .filter((n) => n.daysToNext <= 3)
      .slice(0, 6)
      .forEach((n) =>
        out.push({
          priority: 35,
          kind: 'Encomenda prevista',
          title: `${n.name} deve encomendar ${n.daysToNext < 0 ? `(atrasado ${-n.daysToNext} dias)` : n.daysToNext === 0 ? 'hoje' : `em ${n.daysToNext} dias`}`,
          detail: n.products.length ? `Costuma levar: ${n.products.join(', ')}` : '',
          value: n.expectedValue,
          link: `/clientes/${n.id}`,
        }),
      );
    return out.sort((a, b) => b.priority - a.priority || b.value - a.value);
  }

  // ═════════════ aprovações e controlo ═════════════

  private async creditRows(companyId: string) {
    const today = todayIso();
    const { policies } = await loadSalesSettings(this.db, companyId);
    const r = await this.rows(sql`select c.id, c.code, c.name, c.credit_limit lim, c.credit_blocked blocked, ${customerSalespeopleNames()} salesperson,
        coalesce(sum(d.open_amount), 0) open, coalesce(sum(d.open_amount) filter (where d.due_date < ${today} and d.open_amount > 0), 0) overdue,
        min(d.due_date) filter (where d.due_date < ${today} and d.open_amount > 0) oldest
      from customers c left join documents d on d.customer_id = c.id and d.status = 'N' and d.open_amount <> 0 left join salespeople sp on sp.id = c.salesperson_id
      where c.company_id = ${companyId} and c.active group by c.id
      having c.credit_blocked or (c.credit_limit > 0 and coalesce(sum(d.open_amount), 0) >= c.credit_limit * ${num(policies.creditAlertPct) / 100})
        or (coalesce(sum(d.open_amount) filter (where d.due_date < ${today}::date - ${Number(policies.overdueBlockDays) || 9999}::int and d.open_amount > 0), 0) > 0)`);
    return r
      .map((c) => {
        const lim = num(c.lim);
        const open = num(c.open);
        const days = c.oldest ? daysBetween(iso(c.oldest), today) : 0;
        return {
          id: c.id,
          code: c.code,
          name: c.name,
          salesperson: c.salesperson ?? '',
          creditLimit: lim,
          open: r2(open),
          overdue: r2(num(c.overdue)),
          overdueDays: days,
          usePct: lim ? pctOf(open, lim) : null,
          blocked: !!c.blocked,
          state: c.blocked ? 'BLOCKED' : lim && open > lim ? 'OVER' : lim && open >= (lim * num(policies.creditAlertPct)) / 100 ? 'NEAR' : 'OVERDUE',
        };
      })
      .sort((a, b) => (b.usePct ?? 0) - (a.usePct ?? 0));
  }

  async approvals(companyId: string, kind: string) {
    const { policies } = await loadSalesSettings(this.db, companyId);
    const decided = await this
      .rows(sql`select a.*, c.name customer_name, d.full_number doc_number, p.code || ' · ' || p.description product, u.name decided_by_name, r.name requested_by_name
      from sales_approvals a left join customers c on c.id = a.customer_id left join documents d on d.id = a.document_id left join products p on p.id = a.product_id
      left join users u on u.id = a.decided_by left join users r on r.id = a.requested_by
      where a.company_id = ${companyId} and a.kind = ${kind} order by a.created_at desc limit 300`);
    const map = (a: Row) => ({
      id: a.id,
      kind: a.kind,
      customerId: a.customer_id,
      customer: a.customer_name ?? '',
      documentId: a.document_id,
      docNumber: a.doc_number ?? '',
      productId: a.product_id,
      product: a.product ?? '',
      requested: num(a.requested),
      reference: num(a.reference),
      reason: a.reason,
      status: a.status,
      requestedBy: a.requested_by_name ?? '',
      decidedBy: a.decided_by_name ?? '',
      decidedAt: a.decided_at,
      decisionNote: a.decision_note,
      createdAt: a.created_at,
    });
    const requests = decided.filter((a) => a.status === 'P').map(map);
    const history = decided.filter((a) => a.status !== 'P').map(map);
    if (kind === 'CREDIT') return { pending: requests, history, customers: await this.creditRows(companyId), policies };
    const seen = new Set(decided.map((a) => `${a.document_id}:${a.product_id}`));
    const eff = sql`(100 - (100 - l.discount_pct) * (100 - l.discount2_pct) / 100)`;
    const cond =
      kind === 'DISCOUNT'
        ? sql`not l.is_offer and ${eff} > ${num(policies.maxDiscountPct)}`
        : sql`not l.is_offer and l.net_amount > 0 and (l.net_amount - l.quantity * coalesce(l.unit_cost, 0)) / l.net_amount * 100 < ${num(policies.minMarginPct)}`;
    const det = await this
      .rows(sql`select d.id doc_id, d.full_number, d.document_type, d.date, d.customer_id, d.customer_name, sp.name salesperson, l.product_id, l.product_code, l.description,
        l.quantity, l.unit_price, ${eff} eff, l.net_amount, l.quantity * coalesce(l.unit_cost, 0) cost
      from documents d join document_lines l on l.document_id = d.id left join salespeople sp on sp.id = d.salesperson_id
      where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('FT','FS','FR','NE','OR') and d.date > (current_date - 90) and ${cond}
      order by d.date desc limit 500`);
    const detected = det
      .filter((x) => !seen.has(`${x.doc_id}:${x.product_id}`))
      .map((x) => ({
        id: null,
        kind,
        documentId: x.doc_id,
        docNumber: x.full_number,
        documentType: x.document_type,
        date: iso(x.date),
        customerId: x.customer_id,
        customer: x.customer_name,
        salesperson: x.salesperson ?? '',
        productId: x.product_id,
        product: `${x.product_code} · ${x.description}`,
        quantity: num(x.quantity),
        unitPrice: num(x.unit_price),
        net: r2(num(x.net_amount)),
        requested: kind === 'DISCOUNT' ? r2(num(x.eff)) : (pctOf(num(x.net_amount) - num(x.cost), num(x.net_amount)) ?? 0),
        reference: kind === 'DISCOUNT' ? num(policies.maxDiscountPct) : num(policies.minMarginPct),
        status: 'P',
      }));
    return { pending: [...requests, ...detected], history, policies };
  }

  async requestApproval(ctx: CompanyContext, user: AuthUser, dto: Row) {
    if (!['DISCOUNT', 'MARGIN', 'CREDIT'].includes(dto.kind)) throw bad('Tipo de aprovação inválido');
    if (dto.kind === 'CREDIT' && !dto.customerId) throw bad('Indique o cliente');
    const [a] = await this.db
      .insert(salesApprovals)
      .values({
        companyId: ctx.companyId,
        kind: dto.kind,
        customerId: dto.customerId || null,
        documentId: dto.documentId || null,
        productId: dto.productId || null,
        requested: String(dto.requested ?? 0),
        reference: String(dto.reference ?? 0),
        reason: dto.reason ?? '',
        requestedBy: user.id,
      })
      .returning();
    await this.log(ctx, user, 'CREATE', 'sales_approval', a.id, { kind: dto.kind });
    return a;
  }

  async decide(ctx: CompanyContext, user: AuthUser, dto: Row) {
    if (!['A', 'R'].includes(dto.decision)) throw bad('Decisão inválida');
    const set = { status: dto.decision, decidedBy: user.id, decidedAt: new Date(), decisionNote: dto.note ?? '' };
    let a;
    if (dto.id) {
      [a] = await this.db
        .update(salesApprovals)
        .set(set)
        .where(and(eq(salesApprovals.companyId, ctx.companyId), eq(salesApprovals.id, dto.id), eq(salesApprovals.status, 'P')))
        .returning();
      if (!a) throw notFound('Pedido de aprovação');
    } else {
      [a] = await this.db
        .insert(salesApprovals)
        .values({
          companyId: ctx.companyId,
          kind: dto.kind,
          customerId: dto.customerId || null,
          documentId: dto.documentId || null,
          productId: dto.productId || null,
          requested: String(dto.requested ?? 0),
          reference: String(dto.reference ?? 0),
          reason: dto.reason ?? '',
          requestedBy: user.id,
          ...set,
        })
        .returning();
    }
    if (a.kind === 'CREDIT' && a.status === 'A' && a.customerId) {
      await this.db
        .update(customers)
        .set({ creditLimit: a.requested, creditBlocked: false, updatedAt: new Date() })
        .where(and(eq(customers.companyId, ctx.companyId), eq(customers.id, a.customerId)));
    }
    await this.log(ctx, user, dto.decision === 'A' ? 'APPROVE' : 'REJECT', 'sales_approval', a.id, { kind: a.kind, requested: a.requested });
    return a;
  }

  async setCreditBlock(ctx: CompanyContext, user: AuthUser, customerId: string, blocked: boolean) {
    const [c] = await this.db
      .update(customers)
      .set({ creditBlocked: blocked, updatedAt: new Date() })
      .where(and(eq(customers.companyId, ctx.companyId), eq(customers.id, customerId)))
      .returning({ id: customers.id, name: customers.name });
    if (!c) throw notFound('Cliente');
    await this.log(ctx, user, 'UPDATE', 'customer', customerId, { creditBlocked: blocked });
    return { ok: true };
  }

  auditLog(companyId: string, f: { from: string; to: string; q?: string; action?: string }) {
    const q = f.q ? `%${f.q.replace(/[%_\\]/g, (m) => '\\' + m)}%` : null;
    return this.rows(sql`select a.id, a.created_at "createdAt", a.action, a.entity, a.entity_id "entityId", a.data, u.name "userName",
        coalesce(d.full_number, a.data->>'fullNumber', a.data->>'ref', a.data->>'name', a.data->>'title', c.name) ref, coalesce(d.customer_name, c.name) customer
      from audit_logs a left join users u on u.id = a.user_id
      left join documents d on a.entity = 'document' and d.id::text = a.entity_id
      left join customers c on c.id::text = (case when a.entity = 'customer' then a.entity_id else a.data->>'customerId' end)
      where a.company_id = ${companyId} and a.created_at >= ${f.from}::date and a.created_at < (${f.to}::date + 1)
        and a.entity in ('document','receipt','customer','customer_group','price_list','sales_promotion','customer_contract','sales_issue','opportunity','territory',
          'sales_settings','sales_approval','lead','visit','proposal','target','commission')
        ${f.action ? sql`and a.action = ${f.action}` : sql``}
        ${q ? sql`and (coalesce(d.full_number, '') ilike ${q} or coalesce(d.customer_name, c.name, '') ilike ${q} or coalesce(u.name, '') ilike ${q} or a.data::text ilike ${q})` : sql``}
      order by a.created_at desc limit 1000`);
  }
}
