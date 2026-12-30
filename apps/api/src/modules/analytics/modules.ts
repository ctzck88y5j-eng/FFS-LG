import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { InventoryService } from '../inventory/inventory.service';
import { ABSENCE_TYPES } from '../hr/payroll-calc';
import { daysBetween, growth, n, parsePeriod, pct, round2, rows, buckets, type Period } from './common';

type Q = { from?: string; to?: string; compare?: string };

/** Série por período (atual e comparação) a partir de linhas {d: data, v: valor} */
function series(P: Period, cur: Array<{ d: string; v: unknown }>, prev: Array<{ d: string; v: unknown }>) {
  const key = (d: string) => (P.grain === 'day' ? d.slice(0, 10) : d.slice(0, 7));
  const c = new Map<string, number>();
  const p = new Map<string, number>();
  cur.forEach((r) => c.set(key(String(r.d)), (c.get(key(String(r.d))) ?? 0) + n(r.v)));
  prev.forEach((r) => p.set(key(String(r.d)), (p.get(key(String(r.d))) ?? 0) + n(r.v)));
  return buckets(P).map((b) => ({ label: b.label, cur: round2(c.get(b.key) ?? 0), prev: round2(p.get(b.prevKey) ?? 0) }));
}

const sum = (arr: Array<Record<string, any>>, k: string) => round2(arr.reduce((s, r) => s + n(r[k]), 0));

/** Análises dos restantes módulos: stocks, tesouraria, CRM, logística, RH e painel executivo */
@Injectable()
export class ModulesAnalyticsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly inventory: InventoryService,
  ) {}

  // ───────────────────────── Stocks ─────────────────────────
  async stock(companyId: string, q: Q) {
    const P = parsePeriod(q);
    const days = daysBetween(P.from, P.to) + 1;
    const items = await this.inventory.analysis(companyId);
    const value = round2(items.reduce((s, r) => s + n(r.value), 0));
    const flow = (from: string, to: string) =>
      rows<{ d: string; inv: string; outv: string; cogs: string; adj: string }>(
        this.db,
        sql`select date::text as d,
          sum(case when quantity > 0 then quantity * unit_cost else 0 end) as inv,
          sum(case when quantity < 0 then -quantity * unit_cost else 0 end) as outv,
          sum(case when quantity < 0 and type in ('SALE','SHIP') then -quantity * unit_cost when quantity > 0 and type in ('RETURN') then -quantity * unit_cost else 0 end) as cogs,
          sum(case when type in ('ADJUST','INV','OUT') and quantity < 0 then -quantity * unit_cost else 0 end) as adj
        from stock_movements where company_id = ${companyId} and date between ${from} and ${to} and type <> 'TRANSFER'
        group by date`,
      );
    const [cur, prev] = await Promise.all([flow(P.from, P.to), flow(P.pfrom, P.pto)]);
    const cogs = sum(cur, 'cogs');
    const pCogs = sum(prev, 'cogs');
    const turnover = value ? round2((cogs / value) * (365 / days)) : null;
    const dio = cogs ? Math.round(value / (cogs / days)) : null;
    const count = (s: string) => items.filter((r) => r.status === s).length;
    const valueOf = (pred: (r: (typeof items)[number]) => boolean) => round2(items.filter(pred).reduce((s, r) => s + n(r.value), 0));
    const deadValue = valueOf((r) => r.idleDays != null && r.idleDays >= 90);
    const byPartner = new Map<string, { label: string; value: number; dead: number; items: number }>();
    for (const r of items) {
      const k = r.partner ?? '(sem parceiro)';
      const e = byPartner.get(k) ?? { label: k, value: 0, dead: 0, items: 0 };
      e.value += n(r.value);
      if (r.idleDays != null && r.idleDays >= 90) e.dead += n(r.value);
      e.items++;
      byPartner.set(k, e);
    }
    // ABC pelo custo das saídas dos últimos 90 dias
    const ranked = items.map((r) => ({ ...r, cons: n(r.sold) * n(r.averageCost) })).sort((a, b) => b.cons - a.cons);
    const totCons = ranked.reduce((s, r) => s + r.cons, 0);
    let acc = 0;
    const abc = { A: { items: 0, value: 0 }, B: { items: 0, value: 0 }, C: { items: 0, value: 0 } };
    for (const r of ranked) {
      acc += r.cons;
      const cls = !totCons || acc / totCons <= 0.8 ? 'A' : acc / totCons <= 0.95 ? 'B' : 'C';
      abc[r.cons ? cls : 'C'].items++;
      abc[r.cons ? cls : 'C'].value += n(r.value);
    }
    const statusList = ['Rutura', 'Falta próxima', 'Abaixo do mínimo', 'Excesso', 'Parado', 'OK'];
    return {
      kpis: {
        value,
        items: items.length,
        cogs,
        prevCogs: pCogs,
        turnover,
        dio,
        stockouts: count('Rutura'),
        lowSoon: count('Falta próxima'),
        deadValue,
        deadPct: pct(deadValue, value),
        inflow: sum(cur, 'inv'),
        prevInflow: sum(prev, 'inv'),
        losses: sum(cur, 'adj'),
        prevLosses: sum(prev, 'adj'),
      },
      flows: buckets(P).map((b) => {
        const pick = (arr: typeof cur, key: string, k: 'inv' | 'outv' | 'cogs') =>
          arr.filter((r) => (P.grain === 'day' ? r.d : r.d.slice(0, 7)) === key).reduce((s, r) => s + n(r[k]), 0);
        return {
          label: b.label,
          in: round2(pick(cur, b.key, 'inv')),
          out: round2(pick(cur, b.key, 'outv')),
          cogs: round2(pick(cur, b.key, 'cogs')),
          prevCogs: round2(pick(prev, b.prevKey, 'cogs')),
        };
      }),
      status: statusList.map((s) => ({ label: s, items: count(s), value: valueOf((r) => r.status === s) })),
      partners: [...byPartner.values()].map((p) => ({ ...p, value: round2(p.value), dead: round2(p.dead), deadPct: pct(p.dead, p.value) })).sort((a, b) => b.value - a.value),
      abc: Object.entries(abc).map(([k, v]) => ({ label: k, items: v.items, value: round2(v.value) })),
      top: [...items].sort((a, b) => n(b.value) - n(a.value)).slice(0, 15),
    };
  }

  // ───────────────────────── Tesouraria ─────────────────────────
  async treasury(companyId: string, q: Q) {
    const P = parsePeriod(q);
    const today = todayIso();
    const accounts = await rows<{ id: string; name: string; type: string; balance: string }>(
      this.db,
      sql`select a.id, a.name, a.type, a.opening_balance + coalesce((select sum(amount) from treasury_movements m where m.account_id = a.id and m.date >= a.opening_date and m.date <= ${P.to}), 0) as balance
        from treasury_accounts a where a.company_id = ${companyId} and a.active order by a.name`,
    );
    const mv = (from: string, to: string) =>
      rows<{ d: string; inflow: string; outflow: string; category: string }>(
        this.db,
        sql`select date::text as d, category, sum(case when amount > 0 then amount else 0 end) as inflow, sum(case when amount < 0 then -amount else 0 end) as outflow
          from treasury_movements where company_id = ${companyId} and date between ${from} and ${to} and transfer_id is null group by date, category`,
      );
    const [cur, prev] = await Promise.all([mv(P.from, P.to), mv(P.pfrom, P.pto)]);
    const balance = sum(accounts, 'balance');
    const [ar] = await rows<{ open: string; overdue: string; sales90: string }>(
      this.db,
      sql`select coalesce(sum(open_amount) filter (where open_amount > 0), 0) as open,
          coalesce(sum(open_amount) filter (where open_amount > 0 and due_date < ${today}), 0) as overdue,
          (select coalesce(sum(case when document_type = 'NC' then -gross_total else gross_total end), 0) from documents where company_id = ${companyId} and status = 'N' and document_type in ('FT','FS','FR','ND','NC') and date > ${today}::date - 90) as sales90
        from documents where company_id = ${companyId} and status = 'N'`,
    );
    const [ap] = await rows<{ open: string; overdue: string; buys90: string }>(
      this.db,
      sql`select coalesce(sum(open_amount) filter (where open_amount > 0), 0) as open,
          coalesce(sum(open_amount) filter (where open_amount > 0 and due_date < ${today}), 0) as overdue,
          (select coalesce(sum(gross_total), 0) from purchase_documents where company_id = ${companyId} and status = 'N' and date > ${today}::date - 90) as buys90
        from purchase_documents where company_id = ${companyId} and status = 'N'`,
    );
    const inflow = sum(cur, 'inflow');
    const outflow = sum(cur, 'outflow');
    const cats = new Map<string, number>();
    cur.forEach((r) => n(r.outflow) && cats.set(r.category || 'Sem categoria', (cats.get(r.category || 'Sem categoria') ?? 0) + n(r.outflow)));
    const inS = series(
      P,
      cur.map((r) => ({ d: r.d, v: r.inflow })),
      prev.map((r) => ({ d: r.d, v: r.inflow })),
    );
    const outS = series(
      P,
      cur.map((r) => ({ d: r.d, v: r.outflow })),
      prev.map((r) => ({ d: r.d, v: r.outflow })),
    );
    // saldo no fim de cada período (recuando a partir do saldo final)
    let running = balance;
    const ends: number[] = [];
    for (let i = inS.length - 1; i >= 0; i--) {
      ends[i] = round2(running);
      running -= inS[i].cur - outS[i].cur;
    }
    const dso = n(ar.sales90) ? Math.round(n(ar.open) / (n(ar.sales90) / 90)) : null;
    const dpo = n(ap.buys90) ? Math.round(n(ap.open) / (n(ap.buys90) / 90)) : null;
    return {
      kpis: {
        balance,
        inflow,
        outflow,
        net: round2(inflow - outflow),
        prevInflow: sum(prev, 'inflow'),
        prevOutflow: sum(prev, 'outflow'),
        prevNet: round2(sum(prev, 'inflow') - sum(prev, 'outflow')),
        receivables: round2(n(ar.open)),
        receivablesOverdue: round2(n(ar.overdue)),
        payables: round2(n(ap.open)),
        payablesOverdue: round2(n(ap.overdue)),
        dso,
        dpo,
        workingCapital: round2(balance + n(ar.open) - n(ap.open)),
      },
      trend: inS.map((s, i) => ({
        label: s.label,
        inflow: s.cur,
        outflow: outS[i].cur,
        net: round2(s.cur - outS[i].cur),
        prevNet: round2(s.prev - outS[i].prev),
        balance: ends[i],
      })),
      categories: [...cats.entries()].map(([label, value]) => ({ label, value: round2(value) })).sort((a, b) => b.value - a.value),
      accounts: accounts.map((a) => ({ ...a, balance: round2(n(a.balance)) })),
    };
  }

  // ───────────────────────── CRM ─────────────────────────
  async crm(companyId: string, q: Q) {
    const P = parsePeriod(q);
    const today = todayIso();
    const vis = (from: string, to: string) =>
      rows<{ d: string; sp: string | null; total: string; ordered: string; prospects: string }>(
        this.db,
        sql`select date::text as d, salesperson_id as sp, count(*) as total, count(*) filter (where ordered) as ordered, count(*) filter (where lead_id is not null) as prospects
          from visits where company_id = ${companyId} and date between ${from} and ${to} group by date, salesperson_id`,
      );
    const [cur, prev] = await Promise.all([vis(P.from, P.to), vis(P.pfrom, P.pto)]);
    const leadStatus = await rows<{ status: string; c: string; potential: string }>(
      this.db,
      sql`select status, count(*) as c, coalesce(sum(potential), 0) as potential from leads where company_id = ${companyId} group by status`,
    );
    const [lp] = await rows<{ created: string; converted: string; pcreated: string; pconverted: string }>(
      this.db,
      sql`select count(*) filter (where created_at::date between ${P.from} and ${P.to}) as created,
          count(*) filter (where status = 'Convertido' and updated_at::date between ${P.from} and ${P.to}) as converted,
          count(*) filter (where created_at::date between ${P.pfrom} and ${P.pto}) as pcreated,
          count(*) filter (where status = 'Convertido' and updated_at::date between ${P.pfrom} and ${P.pto}) as pconverted
        from leads where company_id = ${companyId}`,
    );
    const props = await rows<{ status: string; c: string; v: string }>(
      this.db,
      sql`select status, count(*) as c, coalesce(sum(net_total), 0) as v from proposals where company_id = ${companyId} and date between ${P.from} and ${P.to} group by status`,
    );
    const [tk] = await rows<{ open: string; overdue: string }>(
      this.db,
      sql`select count(*) filter (where not done) as open, count(*) filter (where not done and due_date < ${today}) as overdue from tasks where company_id = ${companyId}`,
    );
    const SALE_DOC = sql.raw(`d.status = 'N' and d.document_type in ('FT','FS','FR','ND','NC')`);
    const SGN = sql.raw(`(case when d.document_type = 'NC' then -1 else 1 end)`);
    const [reasonRows, dowSales, dowVisits, dayRows] = await Promise.all([
      rows<{ reason: string; cur: string; prev: string }>(
        this.db,
        sql`select coalesce(nullif(trim(reason), ''), '(sem motivo)') as reason,
            count(*) filter (where date between ${P.from} and ${P.to}) as cur, count(*) filter (where date between ${P.pfrom} and ${P.pto}) as prev
          from visits where company_id = ${companyId} and not ordered and (date between ${P.from} and ${P.to} or date between ${P.pfrom} and ${P.pto}) group by 1`,
      ),
      rows<{ dow: string; net: string; prev: string; docs: string; customers: string }>(
        this.db,
        sql`select extract(isodow from d.date)::int as dow,
            sum(${SGN} * d.net_total) filter (where d.date between ${P.from} and ${P.to}) as net,
            sum(${SGN} * d.net_total) filter (where d.date between ${P.pfrom} and ${P.pto}) as prev,
            count(*) filter (where d.date between ${P.from} and ${P.to} and d.document_type <> 'NC') as docs,
            count(distinct d.customer_id) filter (where d.date between ${P.from} and ${P.to}) as customers
          from documents d where d.company_id = ${companyId} and ${SALE_DOC} and (d.date between ${P.from} and ${P.to} or d.date between ${P.pfrom} and ${P.pto}) group by 1`,
      ),
      rows<{ dow: string; total: string; ordered: string }>(
        this.db,
        sql`select extract(isodow from date)::int as dow, count(*) as total, count(*) filter (where ordered) as ordered
          from visits where company_id = ${companyId} and date between ${P.from} and ${P.to} group by 1`,
      ),
      rows<{ day: string; customers: string; buying: string; net: string }>(
        this.db,
        sql`select coalesce(nullif(c.visit_day, ''), '(sem dia)') as day, count(*) as customers,
            count(*) filter (where s.net is not null) as buying, coalesce(sum(s.net), 0) as net
          from customers c left join (select d.customer_id, sum(${SGN} * d.net_total) net from documents d
              where d.company_id = ${companyId} and ${SALE_DOC} and d.date between ${P.from} and ${P.to} group by 1) s on s.customer_id = c.id
          where c.company_id = ${companyId} and c.active group by 1`,
      ),
    ]);
    const DOW = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
    const DAY_ORDER = [...DOW, '(sem dia)'];
    const sps = await rows<{ id: string; name: string }>(this.db, sql`select id, name from salespeople where company_id = ${companyId}`);
    const spName = new Map(sps.map((s) => [s.id, s.name]));
    const bySp = new Map<string, { label: string; visits: number; ordered: number; prospects: number; prev: number }>();
    for (const r of cur) {
      const k = r.sp ?? 'none';
      const e = bySp.get(k) ?? { label: r.sp ? (spName.get(r.sp) ?? '—') : '(sem vendedor)', visits: 0, ordered: 0, prospects: 0, prev: 0 };
      e.visits += n(r.total);
      e.ordered += n(r.ordered);
      e.prospects += n(r.prospects);
      bySp.set(k, e);
    }
    for (const r of prev) {
      const e = bySp.get(r.sp ?? 'none');
      if (e) e.prev += n(r.total);
    }
    const visits = sum(cur, 'total');
    const ordered = sum(cur, 'ordered');
    const pv = (s?: string) => props.filter((p) => !s || p.status === s);
    const accepted = sum(pv('Aceite'), 'c');
    const decided = accepted + sum(pv('Recusada'), 'c');
    const vS = series(
      P,
      cur.map((r) => ({ d: r.d, v: r.total })),
      prev.map((r) => ({ d: r.d, v: r.total })),
    );
    const oS = series(
      P,
      cur.map((r) => ({ d: r.d, v: r.ordered })),
      prev.map((r) => ({ d: r.d, v: r.ordered })),
    );
    const LEAD_ORDER = ['Novo', 'Contactado', 'Em negociação', 'Convertido', 'Perdido'];
    return {
      kpis: {
        visits,
        prevVisits: sum(prev, 'total'),
        hitRate: pct(ordered, visits),
        prevHitRate: pct(sum(prev, 'ordered'), sum(prev, 'total')),
        newLeads: n(lp.created),
        prevNewLeads: n(lp.pcreated),
        converted: n(lp.converted),
        prevConverted: n(lp.pconverted),
        pipeline: round2(leadStatus.filter((l) => !['Convertido', 'Perdido'].includes(l.status)).reduce((s, l) => s + n(l.potential), 0)),
        proposals: sum(pv(), 'c'),
        proposalsValue: sum(pv(), 'v'),
        winRate: decided ? pct(accepted, decided) : null,
        acceptedValue: sum(pv('Aceite'), 'v'),
        tasksOpen: n(tk.open),
        tasksOverdue: n(tk.overdue),
      },
      trend: vS.map((s, i) => ({ label: s.label, visits: s.cur, prevVisits: s.prev, ordered: oS[i].cur })),
      funnel: LEAD_ORDER.map((s) => ({ label: s, value: n(leadStatus.find((l) => l.status === s)?.c), potential: round2(n(leadStatus.find((l) => l.status === s)?.potential)) })),
      proposals: ['Rascunho', 'Enviada', 'Aceite', 'Recusada'].map((s) => ({
        label: s,
        count: n(props.find((p) => p.status === s)?.c),
        value: round2(n(props.find((p) => p.status === s)?.v)),
      })),
      salespeople: [...bySp.values()].map((e) => ({ ...e, hitRate: pct(e.ordered, e.visits) })).sort((a, b) => b.visits - a.visits),
      noOrderReasons: reasonRows
        .map((r) => ({ label: r.reason, value: n(r.cur), prev: n(r.prev) }))
        .filter((r) => r.value || r.prev)
        .sort((a, b) => b.value - a.value),
      weekdays: DOW.map((label, i) => {
        const s = dowSales.find((r) => n(r.dow) === i + 1);
        const v = dowVisits.find((r) => n(r.dow) === i + 1);
        return {
          label,
          net: round2(n(s?.net)),
          prev: round2(n(s?.prev)),
          docs: n(s?.docs),
          customers: n(s?.customers),
          avgTicket: n(s?.docs) ? round2(n(s?.net) / n(s?.docs)) : 0,
          visits: n(v?.total),
          hitRate: pct(n(v?.ordered), n(v?.total)),
        };
      }).filter((d, i) => i < 5 || d.net || d.visits),
      visitDays: dayRows
        .map((r) => ({ label: r.day, customers: n(r.customers), buying: n(r.buying), net: round2(n(r.net)), share: pct(n(r.buying), n(r.customers)) }))
        .sort((a, b) => DAY_ORDER.indexOf(a.label) - DAY_ORDER.indexOf(b.label)),
    };
  }

  // ───────────────────────── Logística ─────────────────────────
  async logistics(companyId: string, q: Q) {
    const P = parsePeriod(q);
    const ship = (from: string, to: string) =>
      rows<{ d: string; docs: string; kg: string; delivered: string; failed: string; carrier: string | null; plate: string }>(
        this.db,
        sql`select date::text as d, count(*) as docs, coalesce(sum(weight_kg), 0) as kg,
            count(*) filter (where delivery_status = 'DELIVERED') as delivered, count(*) filter (where delivery_status = 'FAILED') as failed,
            nullif(carrier_name, '') as carrier, vehicle_plate as plate
          from documents where company_id = ${companyId} and status = 'N' and document_type in ('GT','GR','GD','GA')
            and date between ${from} and ${to} group by date, carrier_name, vehicle_plate`,
      );
    const [cur, prev] = await Promise.all([ship(P.from, P.to), ship(P.pfrom, P.pto)]);
    // tempo de serviço: da encomenda (NE) à fatura ou guia que a satisfez
    const lead = (from: string, to: string) =>
      rows<{ avg: string; p90: string; n: string; sameday: string }>(
        this.db,
        sql`select avg(d.date - o.date) as avg, percentile_cont(0.9) within group (order by d.date - o.date) as p90, count(*) as n,
            count(*) filter (where d.date - o.date <= 1) as sameday
          from documents d join documents o on o.id = d.origin_document_id
          where d.company_id = ${companyId} and d.status = 'N' and o.document_type = 'NE' and d.document_type in ('FT','FS','FR','GT','GR') and d.date between ${from} and ${to}`,
      );
    const [[lc], [lpv]] = await Promise.all([lead(P.from, P.to), lead(P.pfrom, P.pto)]);
    const [pk] = await rows<{ lists: string; done: string; open: string }>(
      this.db,
      sql`select count(*) filter (where created_at::date between ${P.from} and ${P.to}) as lists,
          count(*) filter (where completed_at::date between ${P.from} and ${P.to}) as done,
          count(*) filter (where completed_at is null) as open
        from picking_lists where company_id = ${companyId}`,
    );
    const [bo] = await rows<{ c: string; v: string }>(
      this.db,
      sql`select count(*) as c, coalesce(sum(net_total), 0) as v from documents o where o.company_id = ${companyId} and o.status = 'N' and o.document_type = 'NE'
        and not exists (select 1 from documents c where c.origin_document_id = o.id and c.status <> 'A')`,
    );
    const docs = sum(cur, 'docs');
    const delivered = sum(cur, 'delivered');
    const failed = sum(cur, 'failed');
    const by = (k: 'carrier' | 'plate', none: string) => {
      const m = new Map<string, { label: string; docs: number; kg: number }>();
      for (const r of cur) {
        const key = r[k] || none;
        const e = m.get(key) ?? { label: key, docs: 0, kg: 0 };
        e.docs += n(r.docs);
        e.kg += n(r.kg);
        m.set(key, e);
      }
      return [...m.values()].map((e) => ({ ...e, kg: round2(e.kg) })).sort((a, b) => b.kg - a.kg);
    };
    const dS = series(
      P,
      cur.map((r) => ({ d: r.d, v: r.docs })),
      prev.map((r) => ({ d: r.d, v: r.docs })),
    );
    const kS = series(
      P,
      cur.map((r) => ({ d: r.d, v: r.kg })),
      prev.map((r) => ({ d: r.d, v: r.kg })),
    );
    return {
      kpis: {
        shipments: docs,
        prevShipments: sum(prev, 'docs'),
        kg: sum(cur, 'kg'),
        prevKg: sum(prev, 'kg'),
        deliveredPct: pct(delivered, docs),
        failed,
        leadDays: lc?.avg != null ? round2(n(lc.avg)) : null,
        prevLeadDays: lpv?.avg != null ? round2(n(lpv.avg)) : null,
        leadP90: lc?.p90 != null ? round2(n(lc.p90)) : null,
        sameDayPct: pct(n(lc?.sameday), n(lc?.n)),
        pickingLists: n(pk.lists),
        pickingDone: n(pk.done),
        pickingOpen: n(pk.open),
        backorders: n(bo?.c),
        backorderValue: round2(n(bo?.v)),
      },
      trend: dS.map((s, i) => ({ label: s.label, docs: s.cur, prevDocs: s.prev, kg: kS[i].cur })),
      carriers: by('carrier', 'Frota própria'),
      vehicles: by('plate', '(sem matrícula)'),
      status: [
        { label: 'Entregue', value: delivered },
        { label: 'Não entregue', value: failed },
        { label: 'Por expedir / em trânsito', value: docs - delivered - failed },
      ],
    };
  }

  // ───────────────────────── Recursos humanos ─────────────────────────
  async hr(companyId: string, q: Q) {
    const P = parsePeriod(q);
    const emps = await rows<Record<string, any>>(
      this.db,
      sql`select id, name, department, job_title, contract_type, hire_date::text, termination_date::text, base_salary, active, birth_date::text from employees where company_id = ${companyId}`,
    );
    const activeAt = (d: string) => emps.filter((e) => e.hire_date <= d && (!e.termination_date || e.termination_date > d));
    const head = activeAt(P.to);
    const headStart = activeAt(P.from);
    const hires = emps.filter((e) => e.hire_date >= P.from && e.hire_date <= P.to).length;
    const exits = emps.filter((e) => e.termination_date && e.termination_date >= P.from && e.termination_date <= P.to).length;
    const avgHead = (head.length + headStart.length) / 2;
    const runs = await rows<{ y: number; m: number; gross: string; employer: string; net: string }>(
      this.db,
      sql`select year as y, month as m, gross_total as gross, employer_ss_total as employer, net_total as net from payroll_runs
        where company_id = ${companyId} and status <> 'DRAFT' order by year, month`,
    ).catch(() => []);
    const ym = (r: { y: number; m: number }) => `${r.y}-${String(r.m).padStart(2, '0')}`;
    const inP = (from: string, to: string) => runs.filter((r) => ym(r) >= from.slice(0, 7) && ym(r) <= to.slice(0, 7));
    const cost = (arr: typeof runs) => round2(arr.reduce((s, r) => s + n(r.gross) + n(r.employer), 0));
    const abs = await rows<{ type: string; days: string; emp: string }>(
      this.db,
      sql`select type, sum(least(end_date, ${P.to}::date) - greatest(start_date, ${P.from}::date) + 1) as days, count(distinct employee_id) as emp
        from absences where company_id = ${companyId} and end_date >= ${P.from} and start_date <= ${P.to} group by type`,
    );
    const workdays = Math.round(((daysBetween(P.from, P.to) + 1) * 5) / 7);
    const absNoVac = abs.filter((a) => a.type !== 'FERIAS').reduce((s, a) => s + n(a.days), 0);
    const depts = new Map<string, { label: string; head: number; salary: number }>();
    for (const e of head) {
      const k = e.department || '(sem departamento)';
      const d = depts.get(k) ?? { label: k, head: 0, salary: 0 };
      d.head++;
      d.salary += n(e.base_salary);
      depts.set(k, d);
    }
    const contracts = new Map<string, number>();
    const CONTRACT: Record<string, string> = { SEM_TERMO: 'Sem termo', TERMO_CERTO: 'Termo certo', TERMO_INCERTO: 'Termo incerto', ESTAGIO: 'Estágio', OUTRO: 'Outro' };
    head.forEach((e) => {
      const k = CONTRACT[e.contract_type] ?? e.contract_type ?? '—';
      contracts.set(k, (contracts.get(k) ?? 0) + 1);
    });
    const tenure = head.length ? round2(head.reduce((s, e) => s + daysBetween(e.hire_date, P.to) / 365, 0) / head.length) : null;
    const curRuns = inP(P.from, P.to);
    return {
      kpis: {
        headcount: head.length,
        headStart: headStart.length,
        hires,
        exits,
        turnover: avgHead ? round2((exits / avgHead) * 100) : null,
        payrollCost: cost(curRuns),
        prevPayrollCost: cost(inP(P.pfrom, P.pto)),
        payrollNet: round2(curRuns.reduce((s, r) => s + n(r.net), 0)),
        avgSalary: head.length ? round2(head.reduce((s, e) => s + n(e.base_salary), 0) / head.length) : null,
        monthlyBase: round2(head.reduce((s, e) => s + n(e.base_salary), 0)),
        absenceDays: abs.reduce((s, a) => s + n(a.days), 0),
        absenteeism: head.length && workdays ? round2((absNoVac / (head.length * workdays)) * 100) : null,
        tenure,
      },
      payroll: curRuns.map((r) => ({ label: `${String(r.m).padStart(2, '0')}/${r.y}`, gross: round2(n(r.gross)), employer: round2(n(r.employer)), net: round2(n(r.net)) })),
      departments: [...depts.values()].map((d) => ({ ...d, salary: round2(d.salary) })).sort((a, b) => b.head - a.head),
      absences: abs.map((a) => ({ label: ABSENCE_TYPES[a.type as keyof typeof ABSENCE_TYPES] ?? a.type, days: n(a.days), employees: n(a.emp) })).sort((a, b) => b.days - a.days),
      contracts: [...contracts.entries()].map(([label, value]) => ({ label, value })),
    };
  }

  // ───────────────────────── Painel executivo ─────────────────────────
  async executive(companyId: string, q: Q) {
    const P = parsePeriod(q);
    const salesQ = (from: string, to: string) =>
      rows<{ d: string; net: string; cost: string }>(
        this.db,
        sql`select d.date::text as d,
            sum(case when d.document_type = 'NC' then -l.net_amount else l.net_amount end) as net,
            sum(case when d.document_type = 'NC' then -1 else 1 end * l.quantity * coalesce(l.unit_cost, 0)) as cost
          from document_lines l join documents d on d.id = l.document_id
          where d.company_id = ${companyId} and d.status = 'N' and d.document_type in ('FT','FS','FR','ND','NC') and d.date between ${from} and ${to}
          group by d.date`,
      );
    const buysQ = (from: string, to: string) =>
      rows<{ d: string; v: string }>(
        this.db,
        sql`select date::text as d, sum(net_total) as v from purchase_documents where company_id = ${companyId} and status = 'N' and date between ${from} and ${to} group by date`,
      );
    const [sc, sp, bc, bp, treasury, stock, crm, hr, logistics] = await Promise.all([
      salesQ(P.from, P.to),
      salesQ(P.pfrom, P.pto),
      buysQ(P.from, P.to),
      buysQ(P.pfrom, P.pto),
      this.treasury(companyId, q),
      this.stock(companyId, q),
      this.crm(companyId, q),
      this.hr(companyId, q),
      this.logistics(companyId, q),
    ]);
    const sales = sum(sc, 'net');
    const margin = round2(sales - sum(sc, 'cost'));
    const prevSales = sum(sp, 'net');
    const prevMargin = round2(prevSales - sum(sp, 'cost'));
    const sS = series(
      P,
      sc.map((r) => ({ d: r.d, v: r.net })),
      sp.map((r) => ({ d: r.d, v: r.net })),
    );
    const bS = series(
      P,
      bc.map((r) => ({ d: r.d, v: r.v })),
      bp.map((r) => ({ d: r.d, v: r.v })),
    );
    const alerts: Array<{ icon: string; text: string; tone: 'bad' | 'warn' | 'good' }> = [];
    const eur0 = (v: number) => `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 }).format(v)} €`;
    const g = growth(sales, prevSales);
    if (g != null)
      alerts.push({
        icon: g >= 0 ? '📈' : '📉',
        text: `Vendas ${g >= 0 ? 'crescem' : 'caem'} ${Math.abs(g).toFixed(1).replace('.', ',')}% face ao período de comparação.`,
        tone: g >= 0 ? 'good' : 'bad',
      });
    if (treasury.kpis.receivablesOverdue > 0) alerts.push({ icon: '⏰', text: `${eur0(treasury.kpis.receivablesOverdue)} de clientes em atraso.`, tone: 'warn' });
    if (treasury.kpis.balance < 0) alerts.push({ icon: '🏦', text: `Saldo de tesouraria negativo: ${eur0(treasury.kpis.balance)}.`, tone: 'bad' });
    if (stock.kpis.stockouts > 0) alerts.push({ icon: '📦', text: `${stock.kpis.stockouts} artigos em rutura com vendas recentes.`, tone: 'bad' });
    if ((stock.kpis.deadPct ?? 0) > 10)
      alerts.push({ icon: '🧊', text: `${(stock.kpis.deadPct ?? 0).toFixed(0)}% do valor em stock está parado há 90 dias ou mais.`, tone: 'warn' });
    if (crm.kpis.tasksOverdue > 0) alerts.push({ icon: '📝', text: `${crm.kpis.tasksOverdue} tarefas de CRM em atraso.`, tone: 'warn' });
    if (logistics.kpis.failed > 0) alerts.push({ icon: '🚚', text: `${logistics.kpis.failed} entregas não concretizadas no período.`, tone: 'warn' });
    return {
      kpis: {
        sales,
        prevSales,
        margin,
        prevMargin,
        marginPct: pct(margin, sales),
        prevMarginPct: pct(prevMargin, prevSales),
        purchases: sum(bc, 'v'),
        prevPurchases: sum(bp, 'v'),
        cash: treasury.kpis.balance,
        receivables: treasury.kpis.receivables,
        payables: treasury.kpis.payables,
        workingCapital: treasury.kpis.workingCapital,
        dso: treasury.kpis.dso,
        stockValue: stock.kpis.value,
        dio: stock.kpis.dio,
        payrollCost: hr.kpis.payrollCost,
        prevPayrollCost: hr.kpis.prevPayrollCost,
        headcount: hr.kpis.headcount,
        salesPerHead: hr.kpis.headcount ? round2(sales / hr.kpis.headcount) : null,
        visits: crm.kpis.visits,
        hitRate: crm.kpis.hitRate,
        shipments: logistics.kpis.shipments,
        deliveredPct: logistics.kpis.deliveredPct,
      },
      trend: sS.map((s, i) => ({ label: s.label, sales: s.cur, prevSales: s.prev, purchases: bS[i].cur })),
      cash: treasury.trend.map((t) => ({ label: t.label, balance: t.balance, net: t.net })),
      alerts,
    };
  }
}
