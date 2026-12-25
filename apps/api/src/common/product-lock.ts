/**
 * Artigos já usados em documentos (vendas, compras ou movimentos de stock): o que os identifica
 * (código, descrição, tipo, unidade base e as embalagens existentes com o seu fator) fica fixo,
 * para que os documentos emitidos e o SAF-T continuem a corresponder ao artigo.
 */
import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.module';
import { documentLines, purchaseLines, stockMovements } from '../database/schema';

export async function productUsed(db: Database, id: string) {
  const r = await db.execute(sql`
    select exists(select 1 from ${documentLines} where ${documentLines.productId} = ${id})
        or exists(select 1 from ${purchaseLines} where ${purchaseLines.productId} = ${id})
        or exists(select 1 from ${stockMovements} where ${stockMovements.productId} = ${id}) as used`);
  return !!(r.rows[0] as { used: boolean } | undefined)?.used;
}

/** Unidades do artigo que já aparecem em linhas de documentos (essas ficam fixas) */
export async function usedUnits(db: Database, id: string) {
  const r = await db.execute(sql`
    select distinct upper(${documentLines.unit}) u from ${documentLines} where ${documentLines.productId} = ${id}
    union select distinct upper(${purchaseLines.unit}) from ${purchaseLines} where ${purchaseLines.productId} = ${id}`);
  return new Set((r.rows as Array<{ u: string }>).map((x) => x.u));
}

/** Embalagens já usadas em documentos que foram retiradas ou mudaram de fator */
export function changedUnits(before: Array<{ unit: string; factor: string | number }>, after: Array<{ unit: string; factor: string | number }>, used: Set<string>) {
  const out: string[] = [];
  for (const u of (before ?? []).filter((x) => used.has(x.unit.toUpperCase()))) {
    const n = after.find((x) => x.unit.trim().toUpperCase() === u.unit);
    if (!n || Number(n.factor) !== Number(u.factor)) out.push(`unidade ${u.unit}`);
  }
  return out;
}

export const LOCK_HINT = 'Se precisar de outro artigo, crie um novo e inative este.';
