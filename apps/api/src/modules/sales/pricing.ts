import Decimal from 'decimal.js';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database, Tx } from '../../database/database.module';
import { customerContracts, customerGroups, customerPrices, customers, priceListItems, priceLists, products, salesPromotions } from '../../database/schema';

export type PriceSource = 'CUSTOMER' | 'PROMO' | 'LIST' | 'BASE';
export interface ResolvedPrice {
  /** Preço unitário (unidade base, sem IVA) */
  price: string;
  /** Desconto sugerido / autorizado pelas condições comerciais (%) */
  discountPct: string;
  source: PriceSource;
  /** Descrição da origem (tabela, campanha, preço do cliente…) */
  label: string;
  /** Oferta de campanha: leve X, ofereça Y */
  offer?: { buyQty: string; freeQty: string; name: string } | null;
  /** Compatibilidade: preço especial do cliente */
  special: boolean;
}

const D = (v: unknown) => new Decimal((v as string) ?? 0);
const inRange = (d: string, from?: string | null, to?: string | null) => (!from || from <= d) && (!to || d <= to);

/**
 * Preço de venda de cada artigo para um cliente numa data, pela ordem:
 * 1. preço personalizado do cliente;
 * 2. campanha/promoção em vigor (artigo, família ou marca; grupo e canal do cliente);
 * 3. tabela de preços do cliente ou, se não tiver, do seu grupo;
 * 4. PVP do artigo.
 * O desconto é o maior entre o desconto do cliente, do grupo, do contrato comercial em vigor e o da origem do preço.
 */
export async function resolvePrices(
  db: Database | Tx,
  companyId: string,
  customerId: string | null | undefined,
  productIds: string[],
  date: string,
): Promise<Map<string, ResolvedPrice>> {
  const out = new Map<string, ResolvedPrice>();
  if (!productIds.length) return out;
  const prods = await db
    .select({ id: products.id, price: products.price, familyId: products.familyId, brandId: products.brandId })
    .from(products)
    .where(and(eq(products.companyId, companyId), inArray(products.id, productIds)));

  const [cust] = customerId
    ? await db
        .select({ id: customers.id, groupId: customers.groupId, priceListId: customers.priceListId, channel: customers.channel, discount: customers.defaultDiscountPct })
        .from(customers)
        .where(and(eq(customers.companyId, companyId), eq(customers.id, customerId)))
    : [];
  const [group] = cust?.groupId
    ? await db
        .select()
        .from(customerGroups)
        .where(and(eq(customerGroups.companyId, companyId), eq(customerGroups.id, cust.groupId)))
    : [];

  // Tabela de preços aplicável (cliente > grupo), se ativa e em vigor
  const listId = cust?.priceListId || group?.priceListId || null;
  const [list] = listId
    ? await db
        .select()
        .from(priceLists)
        .where(and(eq(priceLists.companyId, companyId), eq(priceLists.id, listId)))
    : [];
  const listOk = list && list.active && inRange(date, list.validFrom, list.validTo);
  const listItems = listOk
    ? await db
        .select()
        .from(priceListItems)
        .where(and(eq(priceListItems.priceListId, list.id), inArray(priceListItems.productId, productIds)))
    : [];

  // preços especiais em vigor na data (fora da validade deixam de se aplicar)
  const cps = (
    cust
      ? await db
          .select()
          .from(customerPrices)
          .where(and(eq(customerPrices.customerId, cust.id), inArray(customerPrices.productId, productIds)))
      : []
  ).filter((c) => inRange(date, c.startDate, c.endDate));

  const promos = (
    await db
      .select()
      .from(salesPromotions)
      .where(
        and(eq(salesPromotions.companyId, companyId), eq(salesPromotions.active, true), sql`${salesPromotions.startDate} <= ${date} and ${salesPromotions.endDate} >= ${date}`),
      )
  ).filter((p) => (!p.groupIds.length || (cust?.groupId && p.groupIds.includes(cust.groupId))) && (!p.channels.length || (cust?.channel && p.channels.includes(cust.channel))));

  const contracts = cust
    ? (
        await db
          .select()
          .from(customerContracts)
          .where(and(eq(customerContracts.companyId, companyId), eq(customerContracts.customerId, cust.id), eq(customerContracts.active, true)))
      ).filter((c) => c.kind !== 'RAPPEL' && inRange(date, c.startDate, c.endDate))
    : [];

  for (const p of prods) {
    const cp = cps.find((c) => c.productId === p.id);
    // Desc. 1 especial do cliente: aplica-se sobre o preço normal (campanha, tabela ou PVP)
    const special = cp && cp.mode === 'DISCOUNT' ? D(cp.discountPct) : D(0);
    // Desc. 1 acordado ao artigo num contrato/acordo em vigor
    const itemDeal = contracts.flatMap((c) => (c.items ?? []).filter((i) => i.productId === p.id).map((i) => ({ c, d: D(i.discountPct) }))).sort((a, b) => b.d.cmp(a.d))[0];
    const base = Decimal.max(
      D(cust?.discount),
      D(group?.discountPct),
      ...contracts.filter((c) => (!c.familyId || c.familyId === p.familyId) && (!c.brandId || c.brandId === p.brandId)).map((c) => D(c.discountPct)),
      special,
      itemDeal?.d ?? 0,
      0,
    );
    if (cp && cp.mode !== 'DISCOUNT') {
      out.set(p.id, {
        price: cp.price,
        discountPct: (cp.discountPct != null ? D(cp.discountPct) : base).toFixed(2),
        source: 'CUSTOMER',
        label: 'Preço personalizado do cliente',
        special: true,
      });
      continue;
    }
    const matching = promos.filter((x) => x.productIds.includes(p.id) || (p.familyId && x.familyIds.includes(p.familyId)) || (p.brandId && x.brandIds.includes(p.brandId)));
    // de várias campanhas em vigor, fica a mais vantajosa para o cliente (menor preço líquido)
    const best = matching
      .filter((x) => x.kind !== 'OFFER')
      .map((x) => {
        const price = x.kind === 'PRICE' && x.price != null ? x.price : p.price;
        const disc = x.kind === 'PERCENT' ? Decimal.max(D(x.discountPct), base) : base;
        return { x, price, disc, net: D(price).times(D(100).minus(disc)) };
      })
      .sort((a, b) => a.net.cmp(b.net))[0];
    if (best) {
      out.set(p.id, { price: best.price, discountPct: best.disc.toFixed(2), source: 'PROMO', label: `Campanha: ${best.x.name}`, special: false, offer: null });
      continue;
    }
    const promo = matching.find((x) => x.kind === 'OFFER');
    const offer = promo ? { buyQty: promo.buyQty, freeQty: promo.freeQty, name: promo.name } : null;
    const item = listItems.filter((i) => i.productId === p.id).sort((a, b) => D(a.minQty).cmp(D(b.minQty)))[0];
    if (item) {
      out.set(p.id, { price: item.price, discountPct: Decimal.max(D(item.discountPct), base).toFixed(2), source: 'LIST', label: `Tabela: ${list!.name}`, special: false, offer });
      continue;
    }
    if (listOk && !D(list!.adjustPct).isZero()) {
      const price = D(p.price)
        .times(D(100).plus(D(list!.adjustPct)))
        .div(100)
        .toDecimalPlaces(6);
      out.set(p.id, { price: price.toString(), discountPct: base.toFixed(2), source: 'LIST', label: `Tabela: ${list!.name} (${list!.adjustPct}%)`, special: false, offer });
      continue;
    }
    out.set(p.id, {
      price: p.price,
      discountPct: base.toFixed(2),
      source: special.gt(0) && special.gte(base) ? 'CUSTOMER' : 'BASE',
      label:
        itemDeal && itemDeal.d.gte(base)
          ? `PVP · ${itemDeal.c.reference ? `Acordo ${itemDeal.c.reference}` : itemDeal.c.title} (Desc. 1 ${itemDeal.d.toFixed(2)}%)`
          : special.gt(0) && special.gte(base)
            ? `PVP · Desc. 1 especial do cliente (${special.toFixed(2)}%)`
            : offer
              ? `PVP · ${offer.name}`
              : 'PVP do artigo',
      special: special.gt(0),
      offer,
    });
  }
  return out;
}
