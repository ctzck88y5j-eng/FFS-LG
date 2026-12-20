import { Injectable } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import { addDays } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { brands, customers, partners, productFamilies, products, salespeople } from '../../database/schema';
import { buildTree, subtreeIds, type FamilyNode } from '../master-data/families';
import { Agg, bucketOf, buckets, daysBetween, growth, inList, n, parsePeriod, pct, round2, rows } from './common';

export interface SalesFilter {
  from?: string;
  to?: string;
  compare?: string;
  customerId?: string;
  salespersonId?: string;
  productId?: string;
  familyId?: string;
  brandId?: string;
  partnerId?: string;
  segment?: string;
  city?: string;
  siteId?: string;
  siteType?: string;
}

const SIGN = sql.raw(`(case when d.document_type = 'NC' then -1 else 1 end)`);
const SALES = sql.raw(`d.status = 'N' and d.document_type in ('FT','FS','FR','ND','NC')`);
const CITY = sql.raw(`coalesce(nullif(s.city, ''), nullif(c.city, ''), nullif(d.customer_city, ''), '(sem localidade)')`);
/** Tipo de estabelecimento: o do estabelecimento; sem estabelecimento, o segmento do cliente */
const SITE_TYPE = sql.raw(`coalesce(nullif(s.type, ''), nullif(c.segment, ''), '(sem tipo)')`);
const SEGMENT = sql.raw(`coalesce(nullif(c.segment, ''), '(sem segmento)')`);
const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

type Vals = { net: number; cost: number; qty: number; gross: number; lines: number };
const zero = (): Vals => ({ net: 0, cost: 0, qty: 0, gross: 0, lines: 0 });

@Injectable()
export class SalesAnalyticsService {
  constructor(@InjectDb() private readonly db: Database) {}

  /** Condições de dimensão (sem datas) sobre documents d, document_lines l, products p, customers c */
  private async dims(companyId: string, f: SalesFilter, tree: FamilyNode[]) {
    const c: SQL[] = [sql`d.company_id = ${companyId}`, SALES];
    if (f.customerId) c.push(sql`d.customer_id = ${f.customerId}`);
    if (f.salespersonId) c.push(f.salespersonId === 'none' ? sql`d.salesperson_id is null` : sql`d.salesperson_id = ${f.salespersonId}`);
    if (f.productId) c.push(sql`l.product_id = ${f.productId}`);
    if (f.familyId) c.push(f.familyId === 'none' ? sql`p.family_id is null` : sql`p.family_id in (${inList(subtreeIds(tree, f.familyId))})`);
    if (f.brandId) c.push(f.brandId === 'none' ? sql`p.brand_id is null` : sql`p.brand_id = ${f.brandId}`);
    if (f.partnerId) c.push(f.partnerId === 'none' ? sql`p.partner_id is null` : sql`p.partner_id = ${f.partnerId}`);
    if (f.segment) c.push(sql`${SEGMENT} = ${f.segment}`);
    if (f.city) c.push(sql`${CITY} = ${f.city}`);
    if (f.siteId) c.push(f.siteId === 'none' ? sql`d.site_id is null` : sql`d.site_id = ${f.siteId}`);
    if (f.siteType) c.push(sql`${SITE_TYPE} = ${f.siteType}`);
    return sql.join(c, sql` and `);
  }

  async analyse(companyId: string, f: SalesFilter) {
    const P = parsePeriod(f);
    const fams = await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId));
    const tree = buildTree(fams);
    const W = await this.dims(companyId, f, tree);
    const FROM = sql`from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id left join customers c on c.id = d.customer_id left join customer_sites s on s.id = d.site_id`;
    const inPeriods = sql`((d.date between ${P.from} and ${P.to}) or (d.date between ${P.pfrom} and ${P.pto}))`;
    const per = sql`case when d.date between ${P.from} and ${P.to} then 'c' else 'p' end`;

    // cubo: período × dia × cliente × vendedor × artigo × localidade × segmento
    const cube = await rows<any>(
      this.db,
      sql`select ${per} as per, d.date::text as date, d.customer_id, max(d.customer_name) as customer_name, d.salesperson_id, l.product_id,
            max(l.product_code) as product_code, max(l.description) as product_desc, ${CITY} as city, ${SEGMENT} as segment,
            d.site_id, max(d.site_name) as site_name, ${SITE_TYPE} as site_type,
            sum(${SIGN} * l.net_amount) as net, sum(${SIGN} * l.quantity * l.unit_cost) as cost, sum(${SIGN} * l.quantity) as qty,
            sum(${SIGN} * l.gross_amount) as gross, count(*) as lines
          ${FROM} where ${W} and ${inPeriods}
          group by 1, 2, 3, 5, 6, 9, 10, 11, 13`,
    );
    // documentos (para nº de documentos, ticket médio, devoluções e mapa dia × hora)
    const docRows = await rows<any>(
      this.db,
      sql`select ${per} as per, d.id, d.date::text as date, d.document_type, d.customer_id, d.salesperson_id, d.site_id,
            extract(dow from d.date)::int as dow, extract(hour from d.system_entry_date at time zone 'Europe/Lisbon')::int as hour,
            sum(${SIGN} * l.net_amount) as net
          ${FROM} where ${W} and ${inPeriods} group by d.id`,
    );

    const [prodList, brandList, partnerList, spList] = await Promise.all([
      this.db
        .select({ id: products.id, code: products.code, description: products.description, familyId: products.familyId, brandId: products.brandId, partnerId: products.partnerId })
        .from(products)
        .where(eq(products.companyId, companyId)),
      this.db.select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.companyId, companyId)),
      this.db.select({ id: partners.id, name: partners.name }).from(partners).where(eq(partners.companyId, companyId)),
      this.db.select({ id: salespeople.id, name: salespeople.name }).from(salespeople).where(eq(salespeople.companyId, companyId)),
    ]);
    const prod = new Map(prodList.map((p) => [p.id, p]));
    const famById = new Map(tree.map((t) => [t.id, t]));
    const nameOf = (list: Array<{ id: string; name: string }>) => new Map(list.map((x) => [x.id, x.name]));
    const brandName = nameOf(brandList);
    const partnerName = nameOf(partnerList);
    const spName = nameOf(spList);
    // família ao nível seguinte ao filtro (drill-down)
    const level = f.familyId && famById.has(f.familyId) ? famById.get(f.familyId)!.level + 1 : 0;
    const famAt = (id: string | null | undefined) => {
      let node = id ? famById.get(id) : undefined;
      if (!node) return { id: 'none', label: '(sem família)' };
      while (node.level > level && node.parentId && famById.has(node.parentId)) node = famById.get(node.parentId)!;
      return { id: node.id, label: node.name, path: node.path };
    };

    // ── agregações ──
    const tot = new Agg(zero);
    const trend = new Agg(zero);
    const dims = {
      customer: new Agg(zero),
      product: new Agg(zero),
      family: new Agg(zero),
      brand: new Agg(zero),
      partner: new Agg(zero),
      salesperson: new Agg(zero),
      city: new Agg(zero),
      segment: new Agg(zero),
      site: new Agg(zero),
      siteType: new Agg(zero),
    };
    const labels = { site: new Map<string, string>(), customer: new Map<string, string>(), product: new Map<string, string>(), family: new Map<string, string>() };
    const prodQ = new Agg(() => ({ qty: 0, net: 0 }));
    for (const r of cube) {
      const v: Vals = { net: n(r.net), cost: n(r.cost), qty: n(r.qty), gross: n(r.gross), lines: n(r.lines) };
      const k = r.per as 'c' | 'p';
      tot.add(k, v);
      trend.add(`${k}|${bucketOf(P, r.date)}`, v);
      const cust = r.customer_id ?? 'none';
      labels.customer.set(cust, r.customer_name ?? '(sem cliente)');
      dims.customer.add(`${k}|${cust}`, v);
      const pid = r.product_id ?? 'none';
      labels.product.set(pid, `${r.product_code} · ${r.product_desc}`);
      dims.product.add(`${k}|${pid}`, v);
      prodQ.add(`${k}|${pid}`, { qty: v.qty, net: v.net });
      const p = prod.get(r.product_id);
      const fam = famAt(p?.familyId);
      labels.family.set(fam.id, fam.label);
      dims.family.add(`${k}|${fam.id}`, v);
      dims.brand.add(`${k}|${p?.brandId ?? 'none'}`, v);
      dims.partner.add(`${k}|${p?.partnerId ?? 'none'}`, v);
      dims.salesperson.add(`${k}|${r.salesperson_id ?? 'none'}`, v);
      dims.city.add(`${k}|${r.city}`, v);
      dims.segment.add(`${k}|${r.segment}`, v);
      const site = r.site_id ?? 'none';
      if (r.site_id) labels.site.set(site, `${r.site_name} — ${r.customer_name}`);
      dims.site.add(`${k}|${site}`, v);
      dims.siteType.add(`${k}|${r.site_type}`, v);
    }
    const docsBy = (key: (d: any) => string) => {
      const m = new Map<string, Set<string>>();
      for (const d of docRows) {
        if (d.document_type === 'NC') continue;
        const k = `${d.per}|${key(d)}`;
        if (!m.has(k)) m.set(k, new Set());
        m.get(k)!.add(d.id);
      }
      return (k: string) => m.get(k)?.size ?? 0;
    };
    const docsCustomer = docsBy((d) => d.customer_id ?? 'none');
    const docsSp = docsBy((d) => d.salesperson_id ?? 'none');

    const ranking = (agg: Agg<Vals>, label: (id: string) => string, docs?: (k: string) => number) => {
      const ids = new Set(agg.entries().map(([k]) => k.slice(2)));
      const curTotal = tot.get('c').net;
      return [...ids]
        .map((id) => {
          const c = agg.get(`c|${id}`);
          const p = agg.get(`p|${id}`);
          return {
            id,
            label: label(id),
            net: round2(c.net),
            prev: round2(p.net),
            growth: growth(c.net, p.net),
            margin: round2(c.net - c.cost),
            marginPct: pct(c.net - c.cost, c.net),
            qty: round2(c.qty),
            share: pct(c.net, curTotal),
            docs: docs ? docs(`c|${id}`) : c.lines,
            discountPct: pct(c.gross - c.net, c.gross),
          };
        })
        .filter((r) => r.net !== 0 || r.prev !== 0)
        .sort((a, b) => b.net - a.net);
    };
    const rankings = {
      customer: ranking(dims.customer, (id) => labels.customer.get(id) ?? '(sem cliente)', docsCustomer),
      product: ranking(dims.product, (id) => labels.product.get(id) ?? id),
      family: ranking(dims.family, (id) => labels.family.get(id) ?? '(sem família)'),
      brand: ranking(dims.brand, (id) => brandName.get(id) ?? '(sem marca)'),
      partner: ranking(dims.partner, (id) => partnerName.get(id) ?? '(sem parceiro)'),
      salesperson: ranking(dims.salesperson, (id) => spName.get(id) ?? '(sem vendedor)', docsSp),
      city: ranking(dims.city, (id) => id),
      segment: ranking(dims.segment, (id) => id),
      site: ranking(
        dims.site,
        (id) => labels.site.get(id) ?? '(sem estabelecimento)',
        docsBy((d) => d.site_id ?? 'none'),
      ).filter((r) => r.id !== 'none'),
      siteType: ranking(dims.siteType, (id) => id),
    };

    // ── KPIs ──
    const kpi = (k: 'c' | 'p') => {
      const t = tot.get(k);
      const ds = docRows.filter((d) => d.per === k);
      const invoices = ds.filter((d) => d.document_type !== 'NC');
      const returns = ds.filter((d) => d.document_type === 'NC').reduce((s, d) => s - n(d.net), 0);
      const custSet = new Set(invoices.map((d) => d.customer_id));
      const days = daysBetween(k === 'c' ? P.from : P.pfrom, k === 'c' ? P.to : P.pto) + 1;
      return {
        net: round2(t.net),
        margin: round2(t.net - t.cost),
        marginPct: pct(t.net - t.cost, t.net),
        qty: round2(t.qty),
        docs: invoices.length,
        avgTicket: invoices.length ? round2(t.net / invoices.length) : 0,
        customers: custSet.size,
        perCustomer: custSet.size ? round2(t.net / custSet.size) : 0,
        discountPct: pct(t.gross - t.net, t.gross),
        discount: round2(t.gross - t.net),
        returns: round2(returns),
        returnsPct: pct(returns, t.net + returns),
        perDay: round2(t.net / days),
        linesPerDoc: invoices.length ? round2(t.lines / invoices.length) : 0,
      };
    };
    // clientes novos (1.ª compra no período) e perdidos (compraram no período de comparação e não no atual)
    const firstBuy = await rows<{ customer_id: string; first: string }>(
      this.db,
      sql`select d.customer_id, min(d.date)::text as first ${FROM} where ${W} and d.document_type <> 'NC' and d.customer_id is not null group by d.customer_id`,
    );
    const firstMap = new Map(firstBuy.map((r) => [r.customer_id, r.first]));
    const newCount = (from: string, to: string) => [...firstMap.values()].filter((d) => d >= from && d <= to).length;
    const cur = kpi('c');
    const prev = kpi('p');
    const custCur = new Set(docRows.filter((d) => d.per === 'c').map((d) => d.customer_id));
    const custPrev = new Set(docRows.filter((d) => d.per === 'p').map((d) => d.customer_id));
    const lost = [...custPrev].filter((c) => !custCur.has(c)).length;
    const kpis = { cur: { ...cur, newCustomers: newCount(P.from, P.to), lostCustomers: lost }, prev: { ...prev, newCustomers: newCount(P.pfrom, P.pto) } };

    // ── tendência ──
    const bs = buckets(P);
    const trendOut = bs.map((b) => {
      const c = trend.get(`c|${b.key}`);
      const p = trend.get(`p|${b.prevKey}`);
      return {
        key: b.key,
        label: b.label,
        net: round2(c.net),
        prev: round2(p.net),
        margin: round2(c.net - c.cost),
        prevMargin: round2(p.net - p.cost),
        qty: round2(c.qty),
        prevQty: round2(p.qty),
        future: b.key > (P.grain === 'day' ? addDays(P.to, 0) : P.to.slice(0, 7)),
      };
    });
    // acumulado
    let acc = 0;
    let accP = 0;
    const cumulative = trendOut.map((t) => ((acc += t.net), (accP += t.prev), { label: t.label, net: round2(acc), prev: round2(accP) }));

    // ── dia da semana × hora ──
    const heat = new Agg(() => ({ net: 0, docs: 0 }));
    for (const d of docRows) if (d.per === 'c' && d.document_type !== 'NC') heat.add(`${d.dow}|${d.hour}`, { net: n(d.net), docs: 1 });
    const hours = Array.from({ length: 24 }, (_, h) => h).filter((h) => [0, 1, 2, 3, 4, 5, 6].some((w) => heat.get(`${w}|${h}`).docs));
    const heatmap = {
      rows: [1, 2, 3, 4, 5, 6, 0].map((w) => WEEKDAYS[w]),
      cols: hours.map((h) => `${h}h`),
      values: [1, 2, 3, 4, 5, 6, 0].map((w) => hours.map((h) => round2(heat.get(`${w}|${h}`).net))),
      docs: [1, 2, 3, 4, 5, 6, 0].map((w) => hours.map((h) => heat.get(`${w}|${h}`).docs)),
    };
    const weekday = [1, 2, 3, 4, 5, 6, 0].map((w) => ({
      label: WEEKDAYS[w],
      net: round2(hours.reduce((s, h) => s + heat.get(`${w}|${h}`).net, 0)),
      docs: hours.reduce((s, h) => s + heat.get(`${w}|${h}`).docs, 0),
    }));

    // ── ABC (artigos e clientes) ──
    const abc = (list: Array<{ id: string; label: string; net: number; margin: number }>) => {
      const items = list.filter((x) => x.net > 0);
      const total = items.reduce((s, x) => s + x.net, 0);
      let cum = 0;
      const out = items.map((x, i) => {
        cum += x.net;
        const c = total ? (cum / total) * 100 : 0;
        return {
          id: x.id,
          label: x.label,
          net: x.net,
          margin: x.margin,
          cumPct: round2(c),
          rank: i + 1,
          cls: c - (x.net / total) * 100 < 80 ? 'A' : c - (x.net / total) * 100 < 95 ? 'B' : 'C',
        };
      });
      const summary = (['A', 'B', 'C'] as const).map((cls) => {
        const g = out.filter((x) => x.cls === cls);
        return {
          cls,
          count: g.length,
          countPct: pct(g.length, out.length),
          net: round2(g.reduce((s, x) => s + x.net, 0)),
          netPct: pct(
            g.reduce((s, x) => s + x.net, 0),
            total,
          ),
        };
      });
      const curve = out.map((x, i) => ({ x: round2(((i + 1) / out.length) * 100), y: x.cumPct }));
      return { items: out, summary, curve };
    };

    // ── variação preço / volume / mix (artigos) ──
    let volume = 0;
    let price = 0;
    let newItems = 0;
    let lostItems = 0;
    const pids = new Set(prodQ.entries().map(([k]) => k.slice(2)));
    for (const id of pids) {
      const c = prodQ.get(`c|${id}`);
      const p = prodQ.get(`p|${id}`);
      if (p.net && !c.net) lostItems -= p.net;
      else if (c.net && !p.net) newItems += c.net;
      else if (p.qty && c.qty) {
        const p0 = p.net / p.qty;
        const p1 = c.net / c.qty;
        volume += (c.qty - p.qty) * p0;
        price += (p1 - p0) * c.qty;
      } else volume += c.net - p.net;
    }
    const variance = { prev: round2(prev.net), volume: round2(volume), price: round2(price), newItems: round2(newItems), lostItems: round2(lostItems), cur: round2(cur.net) };

    // ── movimentação de clientes ──
    const movers = rankings.customer.map((r) => ({ id: r.id, label: r.label, net: r.net, prev: r.prev, delta: round2(r.net - r.prev) }));
    const customerMoves = {
      gained: movers
        .filter((m) => m.prev <= 0 && m.net > 0)
        .sort((a, b) => b.net - a.net)
        .slice(0, 10),
      lost: movers
        .filter((m) => m.prev > 0 && m.net <= 0)
        .sort((a, b) => b.prev - a.prev)
        .slice(0, 10),
      up: movers
        .filter((m) => m.prev > 0 && m.net > 0 && m.delta > 0)
        .sort((a, b) => b.delta - a.delta)
        .slice(0, 10),
      down: movers
        .filter((m) => m.prev > 0 && m.net > 0 && m.delta < 0)
        .sort((a, b) => a.delta - b.delta)
        .slice(0, 10),
    };

    return {
      period: P,
      kpis,
      trend: trendOut,
      cumulative,
      rankings: Object.fromEntries(Object.entries(rankings).map(([k, v]) => [k, v.slice(0, 100)])),
      counts: Object.fromEntries(Object.entries(rankings).map(([k, v]) => [k, v.length])),
      heatmap,
      weekday,
      abcProducts: abc(rankings.product),
      abcCustomers: abc(rankings.customer),
      variance,
      customerMoves,
      sparks: this.sparks(trendOut),
      familyLevel: level,
    };
  }

  private sparks(t: Array<{ net: number; margin: number; qty: number }>) {
    return { net: t.map((x) => x.net), margin: t.map((x) => x.margin), qty: t.map((x) => x.qty) };
  }

  /**
   * Evolução mensal por dimensão (cliente, parceiro, marca, família, vendedor, estabelecimento, artigo, localidade):
   * os últimos N meses até à data final, com o mesmo período do ano anterior, tendência e variação.
   */
  async evolution(companyId: string, f: SalesFilter & { dim?: string; months?: string; metric?: string }) {
    const P = parsePeriod(f);
    const nMonths = Math.min(Math.max(Number(f.months) || 12, 3), 36);
    const end = P.to.slice(0, 7);
    const [ey, em] = end.split('-').map(Number);
    const months: string[] = [];
    for (let i = nMonths - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(ey, em - 1 - i, 1));
      months.push(d.toISOString().slice(0, 7));
    }
    const from = `${months[0]}-01`;
    const to = P.to;
    const pfrom = `${Number(months[0].slice(0, 4)) - 1}${months[0].slice(4)}-01`;
    const [ty, tm, td] = to.split('-').map(Number);
    const pto = new Date(Date.UTC(ty - 1, tm - 1, Math.min(td, new Date(Date.UTC(ty - 1, tm, 0)).getUTCDate()))).toISOString().slice(0, 10);
    const fams = await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId));
    const tree = buildTree(fams);
    const W = await this.dims(companyId, f, tree);
    const dim = f.dim ?? 'customer';
    const KEY: Record<string, string> = {
      customer: `coalesce(d.customer_id::text, 'none')`,
      partner: `coalesce(p.partner_id::text, 'none')`,
      brand: `coalesce(p.brand_id::text, 'none')`,
      family: `coalesce(p.family_id::text, 'none')`,
      salesperson: `coalesce(d.salesperson_id::text, 'none')`,
      site: `coalesce(d.site_id::text, 'none')`,
      product: `coalesce(l.product_id::text, 'none')`,
      city: `coalesce(nullif(s.city, ''), nullif(c.city, ''), nullif(d.customer_city, ''), '(sem localidade)')`,
      siteType: `coalesce(nullif(s.type, ''), nullif(c.segment, ''), '(sem tipo)')`,
    };
    if (!KEY[dim]) throw new Error('Dimensão inválida');
    const metric = f.metric === 'margin' ? 'margin' : f.metric === 'qty' ? 'qty' : 'net';
    const data = await rows<{ k: string; label: string | null; m: string; net: string; cost: string; qty: string }>(
      this.db,
      sql`select ${sql.raw(KEY[dim])} as k, max(case ${sql.raw(`'${dim}'`)} when 'customer' then d.customer_name when 'site' then d.site_name || ' — ' || d.customer_name when 'product' then l.product_code || ' · ' || l.description else null end) as label,
            to_char(d.date, 'YYYY-MM') as m, sum(${SIGN} * l.net_amount) as net, sum(${SIGN} * l.quantity * l.unit_cost) as cost, sum(${SIGN} * l.quantity) as qty
          from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id left join customers c on c.id = d.customer_id left join customer_sites s on s.id = d.site_id
          where ${W} and ((d.date between ${from} and ${to}) or (d.date between ${pfrom} and ${pto}))
          group by 1, 3`,
    );
    // nomes
    const [brandList, partnerList, spList] = await Promise.all([
      this.db.select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.companyId, companyId)),
      this.db.select({ id: partners.id, name: partners.name }).from(partners).where(eq(partners.companyId, companyId)),
      this.db.select({ id: salespeople.id, name: salespeople.name }).from(salespeople).where(eq(salespeople.companyId, companyId)),
    ]);
    const famById = new Map(tree.map((t) => [t.id, t]));
    const level = f.familyId && famById.has(f.familyId) ? famById.get(f.familyId)!.level + 1 : 0;
    const famRoot = (id: string) => {
      let node = famById.get(id);
      if (!node) return { id: 'none', label: '(sem família)' };
      while (node.level > level && node.parentId && famById.has(node.parentId)) node = famById.get(node.parentId)!;
      return { id: node.id, label: node.name };
    };
    const names = new Map<string, string>([...brandList, ...partnerList, ...spList].map((x) => [x.id, x.name]));
    const NONE: Record<string, string> = {
      customer: '(sem cliente)',
      partner: '(sem parceiro)',
      brand: '(sem marca)',
      family: '(sem família)',
      salesperson: '(sem vendedor)',
      site: '(sem estabelecimento)',
      product: '(sem artigo)',
    };
    const val = (r: { net: string; cost: string; qty: string }) => (metric === 'margin' ? n(r.net) - n(r.cost) : metric === 'qty' ? n(r.qty) : n(r.net));
    const byKey = new Map<string, { id: string; label: string; cur: Map<string, number>; prev: Map<string, number> }>();
    for (const r of data) {
      let id = r.k;
      let label = r.label ?? '';
      if (dim === 'family') ({ id, label } = famRoot(r.k));
      else if (['partner', 'brand', 'salesperson'].includes(dim)) label = names.get(r.k) ?? '';
      else if (['city', 'siteType'].includes(dim)) label = r.k;
      if (id === 'none') label = NONE[dim] ?? id;
      const e = byKey.get(id) ?? { id, label, cur: new Map(), prev: new Map() };
      if (!e.label && label) e.label = label;
      const isCur = r.m >= months[0];
      const mm = isCur ? r.m : `${Number(r.m.slice(0, 4)) + 1}${r.m.slice(4)}`;
      const target = isCur ? e.cur : e.prev;
      target.set(mm, (target.get(mm) ?? 0) + val(r));
      byKey.set(id, e);
    }
    const half = Math.floor(nMonths / 2);
    const out = [...byKey.values()].map((e) => {
      const values = months.map((m) => round2(e.cur.get(m) ?? 0));
      const prevValues = months.map((m) => round2(e.prev.get(m) ?? 0));
      const total = values.reduce((a, b) => a + b, 0);
      const prevTotal = prevValues.reduce((a, b) => a + b, 0);
      // tendência: declive da reta (mínimos quadrados) em % da média mensal
      const mean = total / nMonths;
      const xm = (nMonths - 1) / 2;
      let num = 0;
      let den = 0;
      values.forEach((y, x) => {
        num += (x - xm) * (y - mean);
        den += (x - xm) ** 2;
      });
      const slope = den ? num / den : 0;
      const recent = values.slice(-3).reduce((a, b) => a + b, 0);
      const before = values.slice(-6, -3).reduce((a, b) => a + b, 0);
      const firstHalf = values.slice(0, half).reduce((a, b) => a + b, 0);
      const secondHalf = values.slice(half).reduce((a, b) => a + b, 0);
      const activeMonths = values.filter((v) => v !== 0).length;
      const lastActive =
        months[
          values
            .map((v, i) => (v !== 0 ? i : -1))
            .filter((i) => i >= 0)
            .pop() ?? -1
        ] ?? null;
      return {
        id: e.id,
        label: e.label || e.id,
        values,
        prevValues,
        total: round2(total),
        prevTotal: round2(prevTotal),
        growth: growth(total, prevTotal),
        trendPct: mean ? round2((slope / mean) * 100) : null,
        last3vsPrev3: growth(recent, before),
        halfGrowth: growth(secondHalf, firstHalf),
        activeMonths,
        lastActive,
      };
    });
    out.sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
    const grand = months.map((_, i) => round2(out.reduce((s2, r) => s2 + r.values[i], 0)));
    const grandPrev = months.map((_, i) => round2(out.reduce((s2, r) => s2 + r.prevValues[i], 0)));
    const total = grand.reduce((a, b) => a + b, 0);
    const prevTotal = grandPrev.reduce((a, b) => a + b, 0);
    // em destaque: os que mais crescem e os que mais caem (em valor), com base relevante
    const movers = out.filter((r) => r.prevTotal !== 0 || r.total !== 0).map((r) => ({ id: r.id, label: r.label, delta: round2(r.total - r.prevTotal), growth: r.growth }));
    return {
      dim,
      metric,
      months,
      rows: out.slice(0, 200),
      count: out.length,
      total: { values: grand, prevValues: grandPrev, total: round2(total), prevTotal: round2(prevTotal), growth: growth(total, prevTotal) },
      risers: [...movers]
        .sort((a, b) => b.delta - a.delta)
        .slice(0, 8)
        .filter((r) => r.delta > 0),
      fallers: [...movers]
        .sort((a, b) => a.delta - b.delta)
        .slice(0, 8)
        .filter((r) => r.delta < 0),
    };
  }

  /** Segmentação RFM (recência, frequência, valor) dos clientes nos 12 meses até à data final. */
  async rfm(companyId: string, f: SalesFilter) {
    const P = parsePeriod(f);
    const fams = await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId));
    const W = await this.dims(companyId, { ...f, customerId: undefined }, buildTree(fams));
    const since = addDays(P.to, -365);
    const data = await rows<any>(
      this.db,
      sql`select d.customer_id as id, max(d.customer_name) as name, max(${CITY}) as city, max(d.date)::text as last, count(distinct d.id) filter (where d.document_type <> 'NC') as freq,
            sum(${SIGN} * l.net_amount) as net, sum(${SIGN} * (l.net_amount - l.quantity * l.unit_cost)) as margin
          from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id left join customers c on c.id = d.customer_id left join customer_sites s on s.id = d.site_id
          where ${W} and d.customer_id is not null and d.date between ${since} and ${P.to}
          group by d.customer_id having sum(${SIGN} * l.net_amount) > 0`,
    );
    // limiares absolutos: recência em dias e n.º de compras em 12 meses
    const rScore = (days: number) => (days <= 15 ? 5 : days <= 30 ? 4 : days <= 60 ? 3 : days <= 120 ? 2 : 1);
    const fScore = (k: number) => (k >= 36 ? 5 : k >= 18 ? 4 : k >= 8 ? 3 : k >= 3 ? 2 : 1);
    const rec = data.map((d) => daysBetween(d.last, P.to));
    const mo = data.map((d) => n(d.net));
    const sortedM = [...mo].sort((a, b) => a - b);
    const mScore = (v: number) => Math.min(5, Math.max(1, Math.ceil((sortedM.filter((x) => x <= v).length / sortedM.length) * 5)));
    const SEGMENTS = [
      { key: 'Campeões', hint: 'Compram muito, com frequência e recentemente', test: (r: number, f: number) => r >= 4 && f >= 4 },
      { key: 'Leais', hint: 'Compram com regularidade', test: (r: number, f: number) => r >= 3 && f >= 4 },
      { key: 'Potenciais leais', hint: 'Recentes, a ganhar frequência', test: (r: number, f: number) => r >= 4 && f >= 2 },
      { key: 'Novos', hint: 'Primeiras compras recentes', test: (r: number, f: number) => r >= 4 && f === 1 },
      { key: 'Em risco', hint: 'Bons clientes que deixaram de comprar há algum tempo', test: (r: number, f: number) => r <= 2 && f >= 3 },
      { key: 'A precisar de atenção', hint: 'Abaixo da média em recência e frequência', test: (r: number) => r === 3 },
      { key: 'Hibernados', hint: 'Compras antigas e pouco frequentes', test: (r: number) => r === 2 },
      { key: 'Perdidos', hint: 'Muito tempo sem comprar', test: () => true },
    ];
    const customersOut = data.map((d, i) => {
      const R = rScore(rec[i]);
      const F = fScore(n(d.freq));
      const M = mScore(mo[i]);
      const seg = SEGMENTS.find((s) => s.test(R, F))!.key;
      return {
        id: d.id,
        name: d.name,
        city: d.city,
        last: d.last,
        recency: rec[i],
        freq: n(d.freq),
        net: round2(n(d.net)),
        margin: round2(n(d.margin)),
        r: R,
        f: F,
        m: M,
        segment: seg,
      };
    });
    const total = customersOut.reduce((s, c) => s + c.net, 0);
    const segments = SEGMENTS.map((s) => {
      const g = customersOut.filter((c) => c.segment === s.key);
      const v = g.reduce((a, c) => a + c.net, 0);
      return {
        key: s.key,
        hint: s.hint,
        count: g.length,
        net: round2(v),
        share: pct(v, total),
        avgRecency: g.length ? Math.round(g.reduce((a, c) => a + c.recency, 0) / g.length) : 0,
      };
    });
    return { since, to: P.to, segments, customers: customersOut.sort((a, b) => b.net - a.net) };
  }

  /** Retenção por coorte: clientes agrupados pelo mês da 1.ª compra e % que voltou a comprar em cada mês seguinte. */
  async cohorts(companyId: string, f: SalesFilter) {
    const P = parsePeriod(f);
    const fams = await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId));
    const W = await this.dims(companyId, { ...f, customerId: undefined }, buildTree(fams));
    const data = await rows<{ customer_id: string; month: string; net: string }>(
      this.db,
      sql`select d.customer_id, to_char(d.date, 'YYYY-MM') as month, sum(${SIGN} * l.net_amount) as net
          from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id left join customers c on c.id = d.customer_id left join customer_sites s on s.id = d.site_id
          where ${W} and d.customer_id is not null and d.document_type <> 'NC' and d.date <= ${P.to}
          group by 1, 2`,
    );
    const first = new Map<string, string>();
    const active = new Map<string, Map<string, number>>();
    for (const r of data) {
      if (!first.has(r.customer_id) || r.month < first.get(r.customer_id)!) first.set(r.customer_id, r.month);
      if (!active.has(r.customer_id)) active.set(r.customer_id, new Map());
      active.get(r.customer_id)!.set(r.month, n(r.net));
    }
    const addM = (m: string, k: number) => {
      const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + k, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    };
    const endM = P.to.slice(0, 7);
    const cohortMonths = Array.from({ length: 12 }, (_, i) => addM(endM, i - 11));
    const out = cohortMonths.map((cm) => {
      const members = [...first.entries()].filter(([, m]) => m === cm).map(([c]) => c);
      const cells = Array.from({ length: 12 }, (_, k) => {
        const m = addM(cm, k);
        if (m > endM) return null;
        const act = members.filter((c) => active.get(c)?.has(m));
        return { pct: pct(act.length, members.length), count: act.length, net: round2(act.reduce((s, c) => s + (active.get(c)!.get(m) ?? 0), 0)) };
      });
      return { cohort: cm, size: members.length, cells };
    });
    return { cohorts: out };
  }

  /** Previsão do ano: real até ao mês atual e projeção dos meses seguintes pela sazonalidade do ano anterior × crescimento. */
  async forecast(companyId: string, f: SalesFilter) {
    const P = parsePeriod(f);
    const fams = await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId));
    const W = await this.dims(companyId, f, buildTree(fams));
    const y = Number(P.to.slice(0, 4));
    const data = await rows<{ y: number; m: number; net: string }>(
      this.db,
      sql`select extract(year from d.date)::int as y, extract(month from d.date)::int as m, sum(${SIGN} * l.net_amount) as net
          from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id left join customers c on c.id = d.customer_id left join customer_sites s on s.id = d.site_id
          where ${W} and d.date between ${`${y - 1}-01-01`} and ${P.to} group by 1, 2`,
    );
    const get = (yy: number, m: number) => n(data.find((r) => r.y === yy && r.m === m)?.net);
    const curM = Number(P.to.slice(5, 7));
    // meses completos até ao anterior ao atual (o atual entra pela proporção de dias)
    const dim = new Date(Date.UTC(y, curM, 0)).getUTCDate();
    const dayFrac = Number(P.to.slice(8, 10)) / dim;
    let ytd = 0;
    let ytdPrev = 0;
    for (let m = 1; m < curM; m++) ((ytd += get(y, m)), (ytdPrev += get(y - 1, m)));
    ytd += get(y, curM);
    ytdPrev += get(y - 1, curM) * dayFrac;
    const ratio = ytdPrev > 0 ? ytd / ytdPrev : 1;
    const months = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      const last = get(y - 1, m);
      const actual = m <= curM ? get(y, m) : null;
      const projected = m < curM ? null : m === curM ? round2(Math.max(get(y, m), last * ratio)) : round2(last * ratio);
      return { month: m, actual: actual == null ? null : round2(actual), projected, lastYear: round2(last) };
    });
    const total = months.reduce((s, x) => s + (x.month < curM ? (x.actual ?? 0) : (x.projected ?? 0)), 0);
    return { year: y, ratio: round2((ratio - 1) * 100), ytd: round2(ytd), lastYearTotal: round2(months.reduce((s, x) => s + x.lastYear, 0)), forecast: round2(total), months };
  }

  /** Listas para os filtros (vendedores, famílias, marcas, parceiros, segmentos, localidades). */
  async options(companyId: string) {
    const [sps, fams, brs, pts, segs, siteTypes] = await Promise.all([
      this.db.select({ id: salespeople.id, name: salespeople.name }).from(salespeople).where(eq(salespeople.companyId, companyId)),
      this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId)),
      this.db.select({ id: brands.id, name: brands.name }).from(brands).where(eq(brands.companyId, companyId)),
      this.db.select({ id: partners.id, name: partners.name }).from(partners).where(eq(partners.companyId, companyId)),
      rows<{ segment: string; city: string }>(this.db, sql`select distinct segment, city from ${customers} where company_id = ${companyId}`),
      rows<{ type: string }>(this.db, sql`select distinct type from customer_sites where company_id = ${companyId} and type <> ''`),
    ]);
    return {
      salespeople: sps,
      families: buildTree(fams).map((f) => ({ id: f.id, name: f.path, level: f.level })),
      brands: brs,
      partners: pts,
      segments: [...new Set(segs.map((s) => s.segment).filter(Boolean))].sort(),
      siteTypes: [...new Set([...siteTypes.map((s) => s.type), ...segs.map((s) => s.segment)].filter(Boolean))].sort(),
      cities: [...new Set(segs.map((s) => s.city).filter(Boolean))].sort(),
    };
  }
}
