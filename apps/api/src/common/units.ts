import Decimal from 'decimal.js';
import type { ProductUnit } from '../database/schema';
import { bad } from './errors';

type WithUnits = { code?: string; unit: string; units?: ProductUnit[] | null; saleUnit?: string | null; purchaseUnit?: string | null };

/** Fator de conversão de uma unidade do artigo para a unidade base (de stock). A unidade base vale 1. */
export function unitFactor(p: WithUnits, unit?: string | null): Decimal {
  if (!unit || unit === p.unit) return new Decimal(1);
  const u = (p.units ?? []).find((x) => x.unit === unit);
  if (!u) throw bad(`O artigo ${p.code ?? ''} não tem a unidade ${unit}`);
  const f = new Decimal(u.factor || 0);
  if (f.lte(0)) throw bad(`Unidade ${unit} do artigo ${p.code ?? ''} sem correspondência válida`);
  return f;
}

/** Unidade a usar numa linha: a indicada, ou a predefinida de venda/compra, ou a base */
export function lineUnit(p: WithUnits, unit: string | undefined | null, kind: 'sale' | 'purchase') {
  const u = unit || (kind === 'sale' ? p.saleUnit : p.purchaseUnit) || p.unit;
  return { unit: u, factor: unitFactor(p, u) };
}

/** Valida e normaliza a lista de unidades alternativas de um artigo */
export function normalizeUnits(base: string, units: ProductUnit[] | undefined | null): ProductUnit[] {
  const seen = new Set<string>([base]);
  return (units ?? [])
    .filter((u) => u && String(u.unit ?? '').trim())
    .map((u) => {
      const unit = String(u.unit).trim().toUpperCase().slice(0, 10);
      if (seen.has(unit)) throw bad(`Unidade ${unit} repetida`);
      seen.add(unit);
      const f = new Decimal(String(u.factor ?? '0').replace(',', '.') || 0);
      if (f.lte(0)) throw bad(`Indique quantas ${base} tem 1 ${unit}`);
      return {
        unit,
        name: String(u.name ?? '').slice(0, 40),
        factor: f.toString(),
        barcode: String(u.barcode ?? '')
          .trim()
          .slice(0, 60),
      };
    });
}
