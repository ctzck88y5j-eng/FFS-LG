import { Injectable } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import { type Database, InjectDb } from '../../database/database.module';
import { partners, productFamilies } from '../../database/schema';
import { buildTree, subtreeIds } from '../master-data/families';
import { Agg, bucketOf, buckets, growth, inList, n, parsePeriod, round2, rows } from './common';

export interface RebateFilter {
  from?: string;
  to?: string;
  compare?: string;
  partnerId?: string;
  customerId?: string;
  productId?: string;
  brandId?: string;
  familyId?: string;
  salespersonId?: string;
}

/**
 * Reposições de parceiros: os parceiros repõem o desconto da coluna «Desc. 1» e as ofertas (linhas a 100%)
 * dos seus artigos. Valor do Desc. 1 = valor bruto da linha × Desc. 1; valor da oferta = quantidade × preço de venda.
 * As notas de crédito abatem.
 */
@Injectable()
export class RebatesService {
  constructor(@InjectDb() private readonly db: Database) {}

  async analyse(companyId: string, f: RebateFilter) {
    const P = parsePeriod(f);
    const fams = await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId));
    const tree = buildTree(fams);
    const c: SQL[] = [sql`d.company_id = ${companyId}`, sql`d.status = 'N'`, sql`d.document_type in ('FT','FS','FR','ND','NC')`, sql`(l.is_offer or l.discount_pct > 0)`];
    if (f.partnerId) c.push(f.partnerId === 'none' ? sql`p.partner_id is null` : sql`p.partner_id = ${f.partnerId}`);
    if (f.customerId) c.push(sql`d.customer_id = ${f.customerId}`);
    if (f.productId) c.push(sql`l.product_id = ${f.productId}`);
    if (f.brandId) c.push(f.brandId === 'none' ? sql`p.brand_id is null` : sql`p.brand_id = ${f.brandId}`);
    if (f.familyId) c.push(f.familyId === 'none' ? sql`p.family_id is null` : sql`p.family_id in (${inList(subtreeIds(tree, f.familyId))})`);
    if (f.salespersonId) c.push(f.salespersonId === 'none' ? sql`d.salesperson_id is null` : sql`d.salesperson_id = ${f.salespersonId}`);
    const W = sql.join(c, sql` and `);
    const per = sql`case when d.date between ${P.from} and ${P.to} then 'c' else 'p' end`;
    const S = sql.raw(`(case when d.document_type = 'NC' then -1 else 1 end)`);
    const data = await rows<any>(
      this.db,
      sql`select ${per} as per, d.id as doc_id, d.full_number, d.date::text as date, d.document_type, d.customer_id, d.customer_name, d.site_name,
            l.id as line_id, l.product_id, l.product_code, l.description, l.unit, l.is_offer,
            ${S} * l.quantity * l.unit_factor as qty, l.unit_price, l.discount_pct, ${S} * l.gross_amount as gross,
            ${S} * (case when l.is_offer then 0 else round(l.gross_amount * l.discount_pct / 100, 2) end) as d1,
            ${S} * (case when l.is_offer then round(l.quantity * l.unit_price, 2) else 0 end) as offer_value,
            ${S} * (case when l.is_offer then round(l.quantity * l.unit_cost, 2) else 0 end) as offer_cost,
            ${S} * (case when l.is_offer then l.quantity * l.unit_factor else 0 end) as offer_qty,
            p.partner_id, pt.name as partner_name
          from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id left join partners pt on pt.id = p.partner_id
          where ${W} and ((d.date between ${P.from} and ${P.to}) or (d.date between ${P.pfrom} and ${P.pto}))
          order by d.date, d.full_number, l.line_number`,
    );
    const match = await this.actionMatcher(companyId, P.from, P.to);
    const deal = await this.agreementMatcher(companyId, P.from, P.to);
    type V = { d1: number; offerValue: number; offerCost: number; offerQty: number; lines: number };
    const z = (): V => ({ d1: 0, offerValue: 0, offerCost: 0, offerQty: 0, lines: 0 });
    const tot = { c: z(), p: z() };
    const fromActions = { total: 0, lines: 0, actions: new Map<string, { id: string; title: string; partner: string; month: string; total: number; lines: number }>() };
    const byPartner = new Map<string, { id: string; label: string; c: V; p: V; docs: Set<string>; customers: Set<string> }>();
    const byProduct = new Map<string, { id: string; label: string; partner: string; v: V }>();
    const byCustomer = new Map<string, { id: string; label: string; v: V }>();
    const trend = new Agg<{ d1: number; offer: number }>(() => ({ d1: 0, offer: 0 }));
    const detail: any[] = [];
    const addV = (t: V, r: any) => {
      t.d1 += n(r.d1);
      t.offerValue += n(r.offer_value);
      t.offerCost += n(r.offer_cost);
      t.offerQty += n(r.offer_qty);
      t.lines += 1;
    };
    for (const r of data) {
      const per = r.per as 'c' | 'p';
      addV(tot[per], r);
      const pid = r.partner_id ?? 'none';
      const pe = byPartner.get(pid) ?? { id: pid, label: r.partner_name ?? '(sem parceiro)', c: z(), p: z(), docs: new Set<string>(), customers: new Set<string>() };
      addV(pe[per], r);
      if (per === 'c') {
        pe.docs.add(r.doc_id);
        if (r.customer_id) pe.customers.add(r.customer_id);
        const pr = byProduct.get(r.product_id) ?? { id: r.product_id, label: `${r.product_code} · ${r.description}`, partner: pe.label, v: z() };
        addV(pr.v, r);
        byProduct.set(r.product_id, pr);
        const ck = r.customer_id ?? 'none';
        const cu = byCustomer.get(ck) ?? { id: ck, label: r.customer_name, v: z() };
        addV(cu.v, r);
        byCustomer.set(ck, cu);
        trend.add(bucketOf(P, r.date), { d1: n(r.d1), offer: n(r.offer_value) });
        const act = match(r);
        if (act) {
          const v = n(r.d1) + n(r.offer_value);
          fromActions.total += v;
          fromActions.lines += 1;
          const e = fromActions.actions.get(act.id) ?? { id: act.id, title: act.title, partner: pe.label, month: act.month, total: 0, lines: 0 };
          e.total += v;
          e.lines += 1;
          fromActions.actions.set(act.id, e);
        }
        if (detail.length < 5000)
          detail.push({
            id: r.line_id,
            docId: r.doc_id,
            doc: r.full_number,
            date: r.date,
            customer: r.customer_name,
            site: r.site_name,
            partner: pe.label,
            partnerId: pid,
            product: `${r.product_code} · ${r.description}`,
            unit: r.unit,
            qty: round2(n(r.qty)),
            price: n(r.unit_price),
            gross: round2(n(r.gross)),
            d1Pct: r.is_offer ? null : n(r.discount_pct),
            d1: round2(n(r.d1)),
            offer: r.is_offer,
            offerValue: round2(n(r.offer_value)),
            total: round2(n(r.d1) + n(r.offer_value)),
            action: act ? act.title : null,
            actionId: act?.id ?? null,
            agreement: !r.is_offer && n(r.d1) !== 0 ? deal(r) : null,
          });
      }
      byPartner.set(pid, pe);
    }
    const out = (v: V) => ({
      d1: round2(v.d1),
      offerValue: round2(v.offerValue),
      offerCost: round2(v.offerCost),
      offerQty: round2(v.offerQty),
      total: round2(v.d1 + v.offerValue),
      lines: v.lines,
    });
    const total = (v: V) => v.d1 + v.offerValue;
    const names = await this.db.select({ id: partners.id, name: partners.name }).from(partners).where(eq(partners.companyId, companyId));
    return {
      period: P,
      kpis: { ...out(tot.c), prev: out(tot.p), growth: growth(total(tot.c), total(tot.p)) },
      trend: buckets(P).map((b) => ({ key: b.key, label: b.label, d1: round2(trend.get(b.key).d1), offer: round2(trend.get(b.key).offer) })),
      partners: [...byPartner.values()]
        .map((e) => ({
          id: e.id,
          label: e.label,
          ...out(e.c),
          prevTotal: round2(total(e.p)),
          growth: growth(total(e.c), total(e.p)),
          docs: e.docs.size,
          customers: e.customers.size,
        }))
        .filter((e) => e.total !== 0 || e.prevTotal !== 0)
        .sort((a, b) => b.total - a.total),
      products: [...byProduct.values()].map((e) => ({ id: e.id, label: e.label, partner: e.partner, ...out(e.v) })).sort((a, b) => b.total - a.total),
      customers: [...byCustomer.values()].map((e) => ({ id: e.id, label: e.label, ...out(e.v) })).sort((a, b) => b.total - a.total),
      detail,
      fromActions: {
        total: round2(fromActions.total),
        lines: fromActions.lines,
        actions: [...fromActions.actions.values()].map((e) => ({ ...e, total: round2(e.total) })).sort((a, b) => b.total - a.total),
      },
      truncated: detail.length >= 5000,
      options: { partners: names },
    };
  }

  /**
   * Contrato/acordo comercial de onde vem o Desc. 1 de uma linha: acordo do cliente em vigor na data da venda, com o
   * artigo nas condições ao artigo ou, sem artigos, com desconto geral para o parceiro do artigo.
   */
  private async agreementMatcher(companyId: string, from: string, to: string) {
    const ks = await rows<any>(
      this.db,
      sql`select id, customer_id, reference, title, partner_id, discount_pct, items, start_date::text f, coalesce(end_date::text, '9999-12-31') t
          from customer_contracts where company_id = ${companyId} and kind <> 'RAPPEL' and active
            and start_date <= ${to} and coalesce(end_date, '9999-12-31') >= ${from}`,
    );
    if (!ks.length) return () => null;
    const label = (k: any) => (k.reference ? `Acordo n.º ${k.reference}` : k.title);
    return (r: { customer_id: string | null; date: string; product_id: string | null; partner_id: string | null }) => {
      const mine = ks.filter((k) => k.customer_id === r.customer_id && r.date >= k.f && r.date <= k.t);
      const byItem = mine.find((k) => (k.items ?? []).some((i: { productId: string }) => i.productId === r.product_id));
      if (byItem) return label(byItem);
      const byPartner = mine.find((k) => k.partner_id && k.partner_id === r.partner_id && n(k.discount_pct) > 0);
      return byPartner ? label(byPartner) : null;
    };
  }

  /**
   * Ações mensais dos parceiros que cobrem o período: uma linha vem de uma ação quando o artigo é do parceiro da ação,
   * a data está dentro do período da ação e o artigo é um dos da ação (pelos códigos do catálogo associados à ação ou,
   * sem códigos, pelo nome do artigo no texto dos artigos da ação).
   */
  private async actionMatcher(companyId: string, from: string, to: string) {
    const acts = await rows<any>(
      this.db,
      sql`select id, partner_id, month, title, products, presentation->'productCodes' codes,
            coalesce(start_date, (month || '-01')::date)::text f,
            coalesce(end_date, ((month || '-01')::date + interval '1 month' - interval '1 day')::date)::text t
          from partner_actions where company_id = ${companyId}
            and coalesce(start_date, (month || '-01')::date) <= ${to}
            and coalesce(end_date, ((month || '-01')::date + interval '1 month' - interval '1 day')::date) >= ${from}
          order by created_at`,
    );
    if (!acts.length) return () => null;
    const N = (x: string) =>
      ` ${String(x ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, ' ')} `;
    const GENERIC = new Set(['VINHO', 'TINTO', 'BRANCO', 'ROSE', 'GARRAFA', 'CAIXA', 'LITRO', 'LITROS', 'COLHEITA']);
    const list = acts.map((a) => ({ ...a, codes: new Set<string>(Array.isArray(a.codes) ? a.codes : []), text: N(a.products) }));
    return (r: { partner_id: string | null; date: string; product_code: string; description: string }) => {
      if (!r.partner_id) return null;
      const words = N(r.description)
        .split(' ')
        .filter((w) => w.length >= 4 && !GENERIC.has(w) && !/^\d/.test(w));
      for (const a of list) {
        if (a.partner_id !== r.partner_id || r.date < a.f || r.date > a.t) continue;
        if (a.codes.size ? a.codes.has(r.product_code) : words.length > 0 && words.filter((w) => a.text.includes(` ${w} `)).length >= Math.min(2, words.length))
          return a as { id: string; title: string; month: string };
      }
      return null;
    };
  }
}
