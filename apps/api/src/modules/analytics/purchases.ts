import { Injectable } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import { addDays, todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { brands, partners, productFamilies, suppliers } from '../../database/schema';
import { buildTree, subtreeIds, type FamilyNode } from '../master-data/families';
import { Agg, bucketOf, buckets, daysBetween, evoBuild, evoWindow, type EvoItem, growth, inList, n, parsePeriod, pct, round2, rows } from './common';

export interface PurchaseFilter {
  from?: string;
  to?: string;
  compare?: string;
  supplierId?: string;
  productId?: string;
  familyId?: string;
  brandId?: string;
  partnerId?: string;
}

/** Compras = faturas de fornecedor (VFT) menos notas de crédito (VNC), não anuladas */
const SIGN = sql.raw(`(case when d.document_type = 'VNC' then -1 else 1 end)`);
const PURCH = sql.raw(`d.status <> 'A' and d.document_type in ('VFT','VNC')`);
/** Linhas de receção: guias de receção (VGR) e faturas que não vêm de uma VGR (a fatura serviu de receção) */
const RECV = sql.raw(
  `d.status <> 'A' and (d.document_type = 'VGR' or (d.document_type = 'VFT' and not exists (select 1 from purchase_documents g where g.id = d.origin_id and g.document_type = 'VGR')))`,
);
const FROM = sql.raw(`from purchase_documents d join purchase_lines l on l.document_id = d.id left join products p on p.id = l.product_id`);

type Vals = { net: number; qty: number; gross: number; lines: number; disc: number };
const zero = (): Vals => ({ net: 0, qty: 0, gross: 0, lines: 0, disc: 0 });

@Injectable()
export class PurchasesAnalyticsService {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Filtros de dimensão (sem tipo de documento nem datas) */
  private dimConds(f: PurchaseFilter, tree: FamilyNode[], withLines = true) {
    const c: SQL[] = [];
    if (f.supplierId) c.push(sql`d.supplier_id = ${f.supplierId}`);
    if (withLines) {
      if (f.productId) c.push(sql`l.product_id = ${f.productId}`);
      if (f.familyId) c.push(f.familyId === 'none' ? sql`p.family_id is null` : sql`p.family_id in (${inList(subtreeIds(tree, f.familyId))})`);
      if (f.brandId) c.push(f.brandId === 'none' ? sql`p.brand_id is null` : sql`p.brand_id = ${f.brandId}`);
      if (f.partnerId) c.push(f.partnerId === 'none' ? sql`p.partner_id is null` : sql`p.partner_id = ${f.partnerId}`);
    }
    return c;
  }
  private hasLineFilter(f: PurchaseFilter) {
    return !!(f.productId || f.familyId || f.brandId || f.partnerId);
  }

  private async ctx(companyId: string) {
    const [fams, brandList, partnerList, supList] = await Promise.all([
      this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId)),
      this.db.select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.companyId, companyId)),
      this.db.select({ id: partners.id, name: partners.name }).from(partners).where(eq(partners.companyId, companyId)),
      this.db
        .select({ id: suppliers.id, name: suppliers.name, terms: suppliers.paymentTermsDays, lead: suppliers.leadTimeDays })
        .from(suppliers)
        .where(eq(suppliers.companyId, companyId)),
    ]);
    const tree = buildTree(fams);
    const famById = new Map(tree.map((t) => [t.id, t]));
    const names = new Map<string, string>([...brandList, ...partnerList, ...supList].map((x) => [x.id, x.name]));
    return { tree, famById, names, supList, brandList, partnerList };
  }

  private famRoot(famById: Map<string, FamilyNode>, level: number, id: string | null) {
    let node = id ? famById.get(id) : undefined;
    if (!node) return { id: 'none', label: '(sem família)' };
    while (node.level > level && node.parentId && famById.has(node.parentId)) node = famById.get(node.parentId)!;
    return { id: node.id, label: node.name };
  }

  async options(companyId: string) {
    const c = await this.ctx(companyId);
    return {
      suppliers: c.supList.map((s) => ({ id: s.id, name: s.name })).sort((a, b) => a.name.localeCompare(b.name)),
      brands: c.brandList,
      partners: c.partnerList,
      families: c.tree.map((t) => ({ id: t.id, name: t.path ?? t.name, level: t.level })),
    };
  }

  async analyse(companyId: string, f: PurchaseFilter) {
    const P = parsePeriod(f);
    const today = todayIso();
    const C = await this.ctx(companyId);
    const dc = this.dimConds(f, C.tree);
    const W = sql.join([sql`d.company_id = ${companyId}`, PURCH, ...dc], sql` and `);
    const inPeriods = sql`((d.date between ${P.from} and ${P.to}) or (d.date between ${P.pfrom} and ${P.pto}))`;
    const per = sql`case when d.date between ${P.from} and ${P.to} then 'c' else 'p' end`;
    const level = f.familyId && C.famById.has(f.familyId) ? C.famById.get(f.familyId)!.level + 1 : 0;

    // cubo: período × dia × fornecedor × artigo
    const cube = await rows<any>(
      this.db,
      sql`select ${per} as per, d.date::text as date, d.supplier_id, max(d.supplier_name) as supplier_name, l.product_id,
            max(l.product_code) as code, max(l.description) as descr, max(p.family_id::text) as family_id, max(p.brand_id::text) as brand_id, max(p.partner_id::text) as partner_id,
            sum(${SIGN} * l.net_amount) as net, sum(${SIGN} * l.quantity * l.unit_factor) as qty, sum(${SIGN} * (l.net_amount + l.tax_amount)) as gross, count(*) as lines,
            sum(case when d.document_type = 'VFT' then l.quantity * l.unit_cost * l.discount_pct / 100 else 0 end) as disc,
            count(distinct d.id) as docs, sum(case when d.document_type = 'VNC' then l.net_amount else 0 end) as credit
          ${FROM} where ${W} and ${inPeriods}
          group by 1, 2, 3, 5`,
    );
    const docs = await rows<any>(
      this.db,
      sql`select ${per} as per, d.id, d.document_type, d.supplier_id from purchase_documents d
          where d.company_id = ${companyId} and ${PURCH} and ${inPeriods}
          ${this.hasLineFilter(f) ? sql`and exists (select 1 from purchase_lines l left join products p on p.id = l.product_id where l.document_id = d.id and ${sql.join(this.dimConds({ ...f, supplierId: undefined }, C.tree), sql` and `)})` : sql``}
          ${f.supplierId ? sql`and d.supplier_id = ${f.supplierId}` : sql``}`,
    );

    const tot = { c: zero(), p: zero() };
    const credit = { c: 0, p: 0 };
    const trend = new Agg<{ c: number; p: number }>(() => ({ c: 0, p: 0 }));
    const B = buckets(P);
    const prevKeyToKey = new Map(B.map((b) => [b.prevKey, b.key]));
    type R = { id: string; label: string; c: Vals; p: Vals; docs: Set<string> };
    const dims: Record<string, Map<string, R>> = { supplier: new Map(), product: new Map(), family: new Map(), brand: new Map(), partner: new Map() };
    const add = (dim: string, id: string, label: string, per: 'c' | 'p', v: Vals, docKey: string) => {
      const m = dims[dim];
      const e = m.get(id) ?? { id, label, c: zero(), p: zero(), docs: new Set<string>() };
      for (const k of Object.keys(v) as Array<keyof Vals>) e[per][k] += v[k];
      if (per === 'c') e.docs.add(docKey);
      m.set(id, e);
    };
    for (const r of cube) {
      const per = r.per as 'c' | 'p';
      const v: Vals = { net: n(r.net), qty: n(r.qty), gross: n(r.gross), lines: n(r.lines), disc: n(r.disc) };
      for (const k of Object.keys(v) as Array<keyof Vals>) tot[per][k] += v[k];
      credit[per] += n(r.credit);
      const b = bucketOf(P, r.date);
      if (per === 'c') trend.add(b, { c: v.net });
      else {
        const key = prevKeyToKey.get(b);
        if (key) trend.add(key, { p: v.net });
      }
      const dk = `${r.date}|${r.supplier_id}`;
      add('supplier', r.supplier_id, r.supplier_name, per, v, dk);
      add('product', r.product_id ?? 'none', r.product_id ? `${r.code} · ${r.descr}` : '(sem artigo)', per, v, dk);
      const fr = this.famRoot(C.famById, level, r.family_id);
      add('family', fr.id, fr.label, per, v, dk);
      add('brand', r.brand_id ?? 'none', r.brand_id ? (C.names.get(r.brand_id) ?? '') : '(sem marca)', per, v, dk);
      add('partner', r.partner_id ?? 'none', r.partner_id ? (C.names.get(r.partner_id) ?? '') : '(sem parceiro)', per, v, dk);
    }
    const rankings: Record<string, any[]> = {};
    for (const [dim, m] of Object.entries(dims)) {
      rankings[dim] = [...m.values()]
        .filter((e) => e.c.net !== 0 || e.p.net !== 0)
        .map((e) => ({
          id: e.id,
          label: e.label || e.id,
          net: round2(e.c.net),
          prev: round2(e.p.net),
          growth: growth(e.c.net, e.p.net),
          share: pct(e.c.net, tot.c.net),
          qty: round2(e.c.qty),
          lines: e.c.lines,
          docs: e.docs.size,
          avgPrice: e.c.qty ? round2(e.c.net / e.c.qty) : null,
          discPct: pct(e.c.disc, e.c.net + e.c.disc),
        }))
        .sort((a, b) => b.net - a.net);
    }
    const nDocs = { c: docs.filter((d) => d.per === 'c' && d.document_type === 'VFT').length, p: docs.filter((d) => d.per === 'p' && d.document_type === 'VFT').length };
    const nSup = { c: new Set(docs.filter((d) => d.per === 'c').map((d) => d.supplier_id)).size, p: new Set(docs.filter((d) => d.per === 'p').map((d) => d.supplier_id)).size };

    // ── evolução de preços: preço médio por artigo no período vs comparação, e índice mensal ──
    const priceRows = await rows<any>(
      this.db,
      sql`select ${per} as per, l.product_id, max(l.product_code) as code, max(l.description) as descr, to_char(d.date, 'YYYY-MM') as m,
            sum(l.net_amount) as net, sum(l.quantity * l.unit_factor) as qty, min(l.net_amount / nullif(l.quantity * l.unit_factor, 0)) as minp, max(l.net_amount / nullif(l.quantity * l.unit_factor, 0)) as maxp,
            count(distinct d.supplier_id) as sups
          ${FROM} where ${W} and d.document_type = 'VFT' and l.product_id is not null and l.quantity > 0 and ${inPeriods}
          group by 1, 2, 5`,
    );
    const lastPrice = await rows<any>(
      this.db,
      sql`select distinct on (l.product_id) l.product_id, (l.net_amount / nullif(l.quantity * l.unit_factor, 0)) as price, d.date::text as date, d.supplier_name
          ${FROM} where ${W} and d.document_type = 'VFT' and l.product_id is not null and l.quantity > 0 and d.date <= ${P.to}
          order by l.product_id, d.date desc`,
    );
    const lastBy = new Map(lastPrice.map((r) => [r.product_id, r]));
    const pp = new Map<
      string,
      {
        id: string;
        label: string;
        c: { net: number; qty: number };
        p: { net: number; qty: number };
        min: number;
        max: number;
        sups: number;
        months: Map<string, { net: number; qty: number }>;
      }
    >();
    for (const r of priceRows) {
      const e = pp.get(r.product_id) ?? {
        id: r.product_id,
        label: `${r.code} · ${r.descr}`,
        c: { net: 0, qty: 0 },
        p: { net: 0, qty: 0 },
        min: Infinity,
        max: 0,
        sups: 0,
        months: new Map(),
      };
      const per = r.per as 'c' | 'p';
      e[per].net += n(r.net);
      e[per].qty += n(r.qty);
      if (per === 'c') {
        e.min = Math.min(e.min, n(r.minp));
        e.max = Math.max(e.max, n(r.maxp));
        e.sups = Math.max(e.sups, n(r.sups));
        const mm = e.months.get(r.m) ?? { net: 0, qty: 0 };
        mm.net += n(r.net);
        mm.qty += n(r.qty);
        e.months.set(r.m, mm);
      }
      pp.set(r.product_id, e);
    }
    const prices = [...pp.values()]
      .filter((e) => e.c.qty > 0)
      .map((e) => {
        const cur = e.c.net / e.c.qty;
        const prev = e.p.qty ? e.p.net / e.p.qty : null;
        const last = lastBy.get(e.id);
        return {
          id: e.id,
          label: e.label,
          avg: round2(cur),
          prevAvg: prev == null ? null : round2(prev),
          change: prev ? round2(((cur - prev) / prev) * 100) : null,
          min: round2(e.min),
          max: round2(e.max),
          spread: cur ? round2(((e.max - e.min) / cur) * 100) : 0,
          last: last ? round2(n(last.price)) : null,
          lastDate: last?.date ?? null,
          lastSupplier: last?.supplier_name ?? null,
          suppliers: e.sups,
          qty: round2(e.c.qty),
          net: round2(e.c.net),
          /** impacto do preço: (preço atual − anterior) × quantidade atual */
          impact: prev ? round2((cur - prev) * e.c.qty) : null,
        };
      })
      .sort((a, b) => b.net - a.net);
    // índice de preços mensal (base = preço médio do artigo no período de comparação; sem ele, no 1.º mês comprado)
    const months = P.grain === 'month' ? B.map((b) => b.key) : [...new Set(B.map((b) => b.key.slice(0, 7)))];
    const priceIndex = months.map((m) => {
      let num = 0;
      let den = 0;
      for (const e of pp.values()) {
        const mm = e.months.get(m);
        if (!mm || !mm.qty) continue;
        const firstM = [...e.months.keys()].sort()[0];
        const base = e.p.qty ? e.p.net / e.p.qty : e.months.get(firstM)!.net / e.months.get(firstM)!.qty;
        if (!base) continue;
        num += mm.net;
        den += mm.qty * base;
      }
      return den ? round2((num / den) * 100) : null;
    });
    const withPrev = prices.filter((x) => x.change != null);
    const wBase = withPrev.reduce((s, x) => s + (x.prevAvg ?? 0) * x.qty, 0);
    const inflation = wBase ? round2((withPrev.reduce((s, x) => s + x.avg * x.qty, 0) / wBase - 1) * 100) : null;
    const priceImpact = round2(withPrev.reduce((s, x) => s + (x.impact ?? 0), 0));

    // ── custo das vendas no mesmo período (para comparar compras com o que saiu) ──
    const salesConds: SQL[] = [sql`d.company_id = ${companyId}`, sql`d.status = 'N'`, sql`d.document_type in ('FT','FS','FR','ND','NC')`];
    if (f.productId) salesConds.push(sql`l.product_id = ${f.productId}`);
    if (f.familyId) salesConds.push(f.familyId === 'none' ? sql`p.family_id is null` : sql`p.family_id in (${inList(subtreeIds(C.tree, f.familyId))})`);
    if (f.brandId) salesConds.push(f.brandId === 'none' ? sql`p.brand_id is null` : sql`p.brand_id = ${f.brandId}`);
    if (f.partnerId) salesConds.push(f.partnerId === 'none' ? sql`p.partner_id is null` : sql`p.partner_id = ${f.partnerId}`);
    if (f.supplierId) salesConds.push(sql`exists (select 1 from supplier_products sp where sp.product_id = l.product_id and sp.supplier_id = ${f.supplierId})`);
    const cogs = await rows<any>(
      this.db,
      sql`select ${per} as per, d.date::text as date, sum((case when d.document_type = 'NC' then -1 else 1 end) * l.quantity * l.unit_cost) as cost
          from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id
          where ${sql.join(salesConds, sql` and `)} and ${inPeriods} group by 1, 2`,
    );
    const cogsTrend = new Agg<{ c: number }>(() => ({ c: 0 }));
    const cogsTot = { c: 0, p: 0 };
    for (const r of cogs) {
      cogsTot[r.per as 'c' | 'p'] += n(r.cost);
      if (r.per === 'c') cogsTrend.add(bucketOf(P, r.date), { c: n(r.cost) });
    }

    // ── dívida a fornecedores (hoje): antiguidade e próximos pagamentos ──
    const open = await rows<any>(
      this.db,
      sql`select d.supplier_id, max(d.supplier_name) as name, coalesce(d.due_date, d.date)::text as due, sum(d.open_amount) as amount, count(*) as docs
          from purchase_documents d where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('VFT','VNC') and d.open_amount <> 0
          ${f.supplierId ? sql`and d.supplier_id = ${f.supplierId}` : sql``}
          group by 1, 3`,
    );
    const AGING = [
      { k: 'future', label: 'Por vencer' },
      { k: 'd30', label: '1–30 dias' },
      { k: 'd60', label: '31–60 dias' },
      { k: 'd90', label: '61–90 dias' },
      { k: 'd90p', label: '+90 dias' },
    ];
    const aging = new Map(AGING.map((a) => [a.k, 0]));
    const bySup = new Map<string, { id: string; label: string; open: number; overdue: number; buckets: Record<string, number> }>();
    const weeks = [0, 1, 2, 3].map((i) => ({ from: addDays(today, i * 7), to: addDays(today, i * 7 + 6), amount: 0 }));
    let overdueSum = 0;
    for (const r of open) {
      const late = daysBetween(r.due, today);
      const k = late <= 0 ? 'future' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'd90p';
      const amt = n(r.amount);
      aging.set(k, aging.get(k)! + amt);
      if (late > 0) overdueSum += amt;
      const s = bySup.get(r.supplier_id) ?? { id: r.supplier_id, label: r.name, open: 0, overdue: 0, buckets: Object.fromEntries(AGING.map((a) => [a.k, 0])) };
      s.open += amt;
      if (late > 0) s.overdue += amt;
      s.buckets[k] += amt;
      bySup.set(r.supplier_id, s);
      for (const w of weeks) if (r.due >= w.from && r.due <= w.to) w.amount += amt;
    }
    const openTotal = [...aging.values()].reduce((a, b) => a + b, 0);
    // prazo médio de pagamento (DPO) = dívida / compras com IVA dos últimos 90 dias × 90
    const [g90] = await rows<any>(
      this.db,
      sql`select coalesce(sum((case when document_type = 'VNC' then -1 else 1 end) * gross_total), 0) as g from purchase_documents d
          where d.company_id = ${companyId} and d.status <> 'A' and d.document_type in ('VFT','VNC') and d.date between ${addDays(today, -89)} and ${today}
          ${f.supplierId ? sql`and d.supplier_id = ${f.supplierId}` : sql``}`,
    );
    const dpo = n(g90.g) > 0 ? Math.round((openTotal / n(g90.g)) * 90) : null;
    // prazo médio contratado (ponderado pelas compras do período)
    const terms = new Map(C.supList.map((s) => [s.id, s.terms]));
    const supRank = rankings.supplier;
    const wTerms = supRank.reduce((s, x) => s + (terms.get(x.id) ?? 0) * Math.max(0, x.net), 0);
    const avgTerms = tot.c.net > 0 ? Math.round(wTerms / supRank.reduce((s, x) => s + Math.max(0, x.net), 0)) : null;

    // ── receções: diferenças (quebras, faltas) e prazos de entrega ──
    const diffRows = await rows<any>(
      this.db,
      sql`select d.supplier_id, max(d.supplier_name) as name, l.difference_reason as reason, count(*) as lines,
            sum(abs(coalesce(l.document_quantity, l.quantity) - l.quantity)) as qty, sum(abs(coalesce(l.document_quantity, l.quantity) - l.quantity) * l.unit_cost) as value
          ${FROM} where d.company_id = ${companyId} and ${RECV} and d.date between ${P.from} and ${P.to}
          ${dc.length ? sql`and ${sql.join(dc, sql` and `)}` : sql``}
          group by 1, 3`,
    );
    const [recv] = await rows<any>(
      this.db,
      sql`select count(*) as all_lines ${FROM} where d.company_id = ${companyId} and ${RECV} and d.date between ${P.from} and ${P.to}
          ${dc.length ? sql`and ${sql.join(dc, sql` and `)}` : sql``}`,
    );
    const diffs = diffRows.filter((r) => r.reason);
    const reasons = new Agg<{ lines: number; value: number }>(() => ({ lines: 0, value: 0 }));
    const diffBySup = new Map<string, { id: string; label: string; lines: number; value: number }>();
    for (const r of diffs) {
      reasons.add(r.reason, { lines: n(r.lines), value: n(r.value) });
      const s = diffBySup.get(r.supplier_id) ?? { id: r.supplier_id, label: r.name, lines: 0, value: 0 };
      s.lines += n(r.lines);
      s.value += n(r.value);
      diffBySup.set(r.supplier_id, s);
    }
    const diffLines = diffs.reduce((s, r) => s + n(r.lines), 0);
    const recvLines = n(recv?.all_lines);
    const lead = await rows<any>(
      this.db,
      sql`select g.supplier_id, max(g.supplier_name) as name, avg(g.date - o.date)::float as days, count(*) as n,
            count(*) filter (where o.expected_date is not null) as with_exp, count(*) filter (where o.expected_date is not null and g.date <= o.expected_date) as on_time
          from purchase_documents g join purchase_documents o on o.id = g.origin_id and o.document_type = 'ECF'
          where g.company_id = ${companyId} and g.document_type = 'VGR' and g.status <> 'A' and g.date between ${P.from} and ${P.to}
          ${f.supplierId ? sql`and g.supplier_id = ${f.supplierId}` : sql``}
          group by 1`,
    );
    const leadN = lead.reduce((s, r) => s + n(r.n), 0);
    const withExp = lead.reduce((s, r) => s + n(r.with_exp), 0);
    // encomendas em aberto (por receber)
    const [pend] = await rows<any>(
      this.db,
      sql`select coalesce(sum(greatest(l.quantity - l.received_qty, 0) * l.unit_cost * (1 - l.discount_pct / 100)), 0) as value, count(distinct d.id) as docs,
            count(distinct d.id) filter (where d.expected_date < ${today}) as late
          ${FROM} where d.company_id = ${companyId} and d.document_type = 'ECF' and d.status = 'N' and l.quantity > l.received_qty
          ${dc.length ? sql`and ${sql.join(dc, sql` and `)}` : sql``}`,
    );

    // concentração
    const pos = supRank.filter((x) => x.net > 0);
    const posTot = pos.reduce((s, x) => s + x.net, 0);
    const topShare = (k: number) => (posTot ? round2((pos.slice(0, k).reduce((s, x) => s + x.net, 0) / posTot) * 100) : null);
    const hhi = posTot ? Math.round(pos.reduce((s, x) => s + (x.net / posTot) ** 2, 0) * 10000) : null;
    // produtos comprados a um único fornecedor (risco)
    const singleSource = prices.filter((x) => x.suppliers === 1).length;

    const insights: Array<{ icon: string; text: string }> = [];
    const g = growth(tot.c.net, tot.p.net);
    if (g != null) insights.push({ icon: g >= 0 ? '📈' : '📉', text: `Compras ${g >= 0 ? 'subiram' : 'desceram'} ${pt1(Math.abs(g))}% face ao período de comparação.` });
    if (inflation != null && Math.abs(inflation) >= 0.5)
      insights.push({
        icon: inflation > 0 ? '🔺' : '🔻',
        text: `Preços de compra ${inflation > 0 ? 'mais caros' : 'mais baratos'} ${pt1(Math.abs(inflation))}% (mesmo cabaz de artigos): ${priceImpact > 0 ? 'custou mais' : 'poupou'} ${Math.abs(priceImpact).toLocaleString('pt-PT', { maximumFractionDigits: 0 })} €.`,
      });
    const top1 = topShare(1);
    if (top1 != null && top1 >= 35 && pos[0]) insights.push({ icon: '⚠️', text: `Dependência: ${pos[0].label} pesa ${top1.toFixed(0)}% das compras.` });
    if (overdueSum > 0) insights.push({ icon: '⏰', text: `${overdueSum.toLocaleString('pt-PT', { maximumFractionDigits: 0 })} € em dívida já vencida a fornecedores.` });
    if (diffLines && recvLines) insights.push({ icon: '📦', text: `${diffLines} linhas recebidas com diferenças (${pt1((diffLines / recvLines) * 100)}% das receções).` });
    const ratio = cogsTot.c ? tot.c.net / cogsTot.c : null;
    if (ratio != null && Math.abs(ratio - 1) > 0.08)
      insights.push({
        icon: ratio > 1 ? '📥' : '📤',
        text:
          ratio > 1
            ? `Comprou ${((ratio - 1) * 100).toFixed(0)}% acima do custo do que vendeu: o stock está a aumentar.`
            : `Comprou ${((1 - ratio) * 100).toFixed(0)}% abaixo do custo do que vendeu: o stock está a baixar.`,
      });

    return {
      period: P,
      kpis: {
        net: round2(tot.c.net),
        prevNet: round2(tot.p.net),
        gross: round2(tot.c.gross),
        prevGross: round2(tot.p.gross),
        docs: nDocs.c,
        prevDocs: nDocs.p,
        suppliers: nSup.c,
        prevSuppliers: nSup.p,
        avgDoc: nDocs.c ? round2(tot.c.net / nDocs.c) : 0,
        prevAvgDoc: nDocs.p ? round2(tot.p.net / nDocs.p) : 0,
        lines: tot.c.lines,
        credit: round2(credit.c),
        prevCredit: round2(credit.p),
        discPct: pct(tot.c.disc, tot.c.net + tot.c.disc),
        prevDiscPct: pct(tot.p.disc, tot.p.net + tot.p.disc),
        discount: round2(tot.c.disc),
        inflation,
        priceImpact,
        cogs: round2(cogsTot.c),
        prevCogs: round2(cogsTot.p),
        coverageRatio: ratio == null ? null : round2(ratio * 100),
        open: round2(openTotal),
        overdue: round2(overdueSum),
        dpo,
        avgTerms,
        pendingOrders: round2(n(pend?.value)),
        pendingDocs: n(pend?.docs),
        lateOrders: n(pend?.late),
        diffLines,
        recvLines,
        diffRate: recvLines ? round2((diffLines / recvLines) * 100) : null,
        diffValue: round2(diffs.reduce((s, r) => s + n(r.value), 0)),
        leadDays: leadN ? round2(lead.reduce((s, r) => s + n(r.days) * n(r.n), 0) / leadN) : null,
        onTimePct: withExp ? round2((lead.reduce((s, r) => s + n(r.on_time), 0) / withExp) * 100) : null,
        top1,
        top3: topShare(3),
        hhi,
        singleSource,
        products: prices.length,
      },
      trend: B.map((b) => ({ key: b.key, label: b.label, cur: round2(trend.get(b.key).c), prev: round2(trend.get(b.key).p), cogs: round2(cogsTrend.get(b.key).c) })),
      priceIndex: months.map((m, i) => ({ key: m, value: priceIndex[i] })),
      prices: prices.slice(0, 300),
      rankings,
      familyLevel: level,
      payables: {
        aging: AGING.map((a) => ({ ...a, amount: round2(aging.get(a.k)!) })),
        suppliers: [...bySup.values()].map((s) => ({ ...s, open: round2(s.open), overdue: round2(s.overdue) })).sort((a, b) => b.open - a.open),
        weeks: weeks.map((w) => ({ ...w, amount: round2(w.amount) })),
      },
      receptions: {
        reasons: reasons
          .entries()
          .map(([k, v]) => ({ reason: k, lines: v.lines, value: round2(v.value) }))
          .sort((a, b) => b.lines - a.lines),
        suppliers: [...diffBySup.values()].map((s) => ({ ...s, value: round2(s.value) })).sort((a, b) => b.lines - a.lines),
        lead: lead.map((r) => ({
          id: r.supplier_id,
          label: r.name,
          days: round2(n(r.days)),
          n: n(r.n),
          onTimePct: n(r.with_exp) ? round2((n(r.on_time) / n(r.with_exp)) * 100) : null,
        })),
      },
      insights,
    };
  }

  async evolution(companyId: string, f: PurchaseFilter & { dim?: string; months?: string; metric?: string }) {
    const { months, from, to, pfrom, pto } = evoWindow(parseRange(f.to), f.months);
    const C = await this.ctx(companyId);
    const dc = this.dimConds(f, C.tree);
    const W = sql.join([sql`d.company_id = ${companyId}`, PURCH, ...dc], sql` and `);
    const dim = f.dim ?? 'supplier';
    const KEY: Record<string, string> = {
      supplier: `d.supplier_id::text`,
      product: `coalesce(l.product_id::text, 'none')`,
      family: `coalesce(p.family_id::text, 'none')`,
      brand: `coalesce(p.brand_id::text, 'none')`,
      partner: `coalesce(p.partner_id::text, 'none')`,
    };
    if (!KEY[dim]) throw new Error('Dimensão inválida');
    const metric = f.metric === 'qty' ? 'qty' : 'net';
    const data = await rows<any>(
      this.db,
      sql`select ${sql.raw(KEY[dim])} as k, max(case ${sql.raw(`'${dim}'`)} when 'supplier' then d.supplier_name when 'product' then l.product_code || ' · ' || l.description else null end) as label,
            to_char(d.date, 'YYYY-MM') as m, sum(${SIGN} * l.net_amount) as net, sum(${SIGN} * l.quantity * l.unit_factor) as qty
          ${FROM} where ${W} and ((d.date between ${from} and ${to}) or (d.date between ${pfrom} and ${pto}))
          group by 1, 3`,
    );
    const level = f.familyId && C.famById.has(f.familyId) ? C.famById.get(f.familyId)!.level + 1 : 0;
    const NONE: Record<string, string> = { product: '(sem artigo)', family: '(sem família)', brand: '(sem marca)', partner: '(sem parceiro)' };
    const items: EvoItem[] = data.map((r) => {
      let id = r.k as string;
      let label = (r.label as string) ?? '';
      if (dim === 'family') ({ id, label } = this.famRoot(C.famById, level, r.k === 'none' ? null : r.k));
      else if (dim === 'brand' || dim === 'partner') label = C.names.get(r.k) ?? '';
      if (id === 'none') label = NONE[dim] ?? id;
      return { id, label, m: r.m, v: metric === 'qty' ? n(r.qty) : n(r.net) };
    });
    return { dim, metric, ...evoBuild(months, items) };
  }
}

const pt1 = (v: number) => v.toLocaleString('pt-PT', { maximumFractionDigits: 1 });
const parseRange = (to?: string) => (to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : todayIso());
