import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../database/database.module';
import { partners, products, purchaseDocuments, purchaseLines, supplierProducts, suppliers } from '../../database/schema';

type Supplier = typeof suppliers.$inferSelect;

/**
 * Fornecedor marcado como parceiro: cria/atualiza o parceiro ligado e atribui-lhe os artigos do fornecedor
 * (comprados a este fornecedor, da marca associada ou com o prefixo de código) que ainda não tenham parceiro.
 * Desmarcado: o parceiro fica inativo (os artigos e o histórico mantêm-no).
 */
export async function syncSupplierPartner(tx: Tx, s: Supplier, prefix?: string) {
  let [p] = await tx.select().from(partners).where(eq(partners.supplierId, s.id));
  if (!p && s.isPartner) {
    // parceiro já criado à mão com o mesmo NIF ou nome: liga-o em vez de duplicar
    const conds: SQL[] = [sql`lower(${partners.name}) = ${s.name.toLowerCase()}`];
    if (s.taxId) conds.push(eq(partners.taxId, s.taxId));
    [p] = await tx
      .select()
      .from(partners)
      .where(and(eq(partners.companyId, s.companyId), isNull(partners.supplierId), or(...conds)))
      .limit(1);
  }
  if (!s.isPartner) {
    if (p?.active) await tx.update(partners).set({ active: false }).where(eq(partners.id, p.id));
    return { partnerId: p?.id ?? null, assigned: 0 };
  }
  const values = {
    name: s.name,
    taxId: s.taxId,
    supplierId: s.id,
    active: s.active,
    ...(prefix !== undefined ? { productCodePrefix: prefix.trim().toUpperCase().slice(0, 20) } : {}),
  };
  if (p) {
    [p] = await tx.update(partners).set(values).where(eq(partners.id, p.id)).returning();
  } else {
    const taken = await tx.select({ code: partners.code }).from(partners).where(eq(partners.companyId, s.companyId));
    let code = s.code.slice(0, 20);
    for (let i = 2; taken.some((t) => t.code === code); i++) code = `${s.code.slice(0, 16)}-${i}`;
    [p] = await tx
      .insert(partners)
      .values({ companyId: s.companyId, code, ...values })
      .returning();
  }
  const assigned = await assignSupplierProducts(tx, s, p.id, p.productCodePrefix);
  return { partnerId: p.id, assigned };
}

/** Artigos do fornecedor sem parceiro passam a ter o parceiro do fornecedor. */
export async function assignSupplierProducts(tx: Tx, s: Pick<Supplier, 'id' | 'companyId' | 'brandId'>, partnerId: string, prefix = '', productIds?: string[]) {
  const of: SQL[] = [
    inArray(products.id, tx.select({ id: supplierProducts.productId }).from(supplierProducts).where(eq(supplierProducts.supplierId, s.id))),
    // artigos que constam das compras a este fornecedor
    inArray(
      products.id,
      tx
        .select({ id: sql<string>`${purchaseLines.productId}` })
        .from(purchaseLines)
        .innerJoin(purchaseDocuments, eq(purchaseDocuments.id, purchaseLines.documentId))
        .where(eq(purchaseDocuments.supplierId, s.id)),
    ),
  ];
  if (s.brandId) of.push(eq(products.brandId, s.brandId));
  if (prefix) of.push(sql`upper(${products.code}) like ${prefix.toUpperCase() + '%'}`);
  const conds: SQL[] = [eq(products.companyId, s.companyId), isNull(products.partnerId), or(...of)!];
  if (productIds) conds.push(inArray(products.id, productIds.length ? productIds : ['00000000-0000-0000-0000-000000000000']));
  const rows = await tx
    .update(products)
    .set({ partnerId })
    .where(and(...conds))
    .returning({ id: products.id });
  return rows.length;
}

/** Depois de uma compra: os artigos novos de um fornecedor-parceiro ficam com o parceiro. */
export async function assignAfterPurchase(tx: Tx, supplierId: string, productIds: string[]) {
  if (!productIds.length) return;
  const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, supplierId));
  if (!s?.isPartner) return;
  const [p] = await tx.select().from(partners).where(eq(partners.supplierId, s.id));
  if (p?.active) await assignSupplierProducts(tx, s, p.id, p.productCodePrefix, productIds);
}
