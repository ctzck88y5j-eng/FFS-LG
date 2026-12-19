import Decimal from 'decimal.js';

Decimal.set({ precision: 30, rounding: Decimal.ROUND_HALF_UP });

export interface LineInput {
  quantity: Decimal.Value;
  unitPrice: Decimal.Value;
  discountPct?: Decimal.Value;
  /** 2.º desconto em cascata: líquido = bruto × (1 − d1) × (1 − d2) */
  discount2Pct?: Decimal.Value;
  taxPercentage: Decimal.Value;
  taxCode: string;
  taxRegion: string;
}

export interface LineTotals {
  grossAmount: Decimal;
  discountAmount: Decimal;
  netAmount: Decimal;
  taxAmount: Decimal;
}

export interface TaxSummary {
  taxCode: string;
  taxRegion: string;
  taxPercentage: Decimal;
  base: Decimal;
  tax: Decimal;
}

export interface DocumentTotals {
  lines: LineTotals[];
  taxes: TaxSummary[];
  grossTotal: Decimal; // total com IVA
  netTotal: Decimal; // total sem IVA
  taxTotal: Decimal;
  discountTotal: Decimal;
}

export const round2 = (v: Decimal.Value) => new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/**
 * Calcula totais do documento.
 * - Valor líquido de cada linha arredondado a 2 casas.
 * - IVA calculado por taxa sobre a soma das bases (evita diferenças de arredondamento).
 * - IVA da linha é informativo (proporcional), não entra no total.
 */
export function computeTotals(lines: LineInput[]): DocumentTotals {
  const out: LineTotals[] = [];
  const groups = new Map<string, TaxSummary>();
  let discountTotal = new Decimal(0);

  for (const l of lines) {
    const gross = round2(new Decimal(l.quantity).mul(l.unitPrice));
    const keep = new Decimal(100).minus(l.discountPct ?? 0).mul(new Decimal(100).minus(l.discount2Pct ?? 0)).div(10000);
    const disc = round2(gross.minus(gross.mul(keep)));
    const net = gross.minus(disc);
    const pct = new Decimal(l.taxPercentage);
    const lineTax = round2(net.mul(pct).div(100));
    out.push({ grossAmount: gross, discountAmount: disc, netAmount: net, taxAmount: lineTax });
    discountTotal = discountTotal.plus(disc);

    const key = `${l.taxCode}|${l.taxRegion}|${pct.toFixed(2)}`;
    const g = groups.get(key) ?? { taxCode: l.taxCode, taxRegion: l.taxRegion, taxPercentage: pct, base: new Decimal(0), tax: new Decimal(0) };
    g.base = g.base.plus(net);
    groups.set(key, g);
  }

  let netTotal = new Decimal(0);
  let taxTotal = new Decimal(0);
  for (const g of groups.values()) {
    g.tax = round2(g.base.mul(g.taxPercentage).div(100));
    netTotal = netTotal.plus(g.base);
    taxTotal = taxTotal.plus(g.tax);
  }
  return {
    lines: out,
    taxes: [...groups.values()].sort((a, b) => a.taxPercentage.comparedTo(b.taxPercentage)),
    netTotal,
    taxTotal,
    grossTotal: netTotal.plus(taxTotal),
    discountTotal,
  };
}
