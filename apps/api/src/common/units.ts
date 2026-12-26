import Decimal from 'decimal.js';
import type { ProductUnit } from '../database/schema';
import { bad } from './errors';

/**
 * Lista única de unidades: um só código por tipo de unidade (Garrafa = GRF, nunca GFA, GA ou GR).
 * Os outros códigos habituais para a mesma unidade são convertidos para o código oficial.
 */
export const UNIT_CATALOG: Array<{ code: string; name: string; aliases: string[] }> = [
  { code: 'UN', name: 'Unidade', aliases: ['U', 'UNI', 'UND', 'UNID', 'UNIDADE', 'PC', 'PCS', 'PEC', 'PECA'] },
  { code: 'GRF', name: 'Garrafa', aliases: ['GR', 'GFA', 'GA', 'GAR', 'GARR', 'GARRAFA', 'GRR', 'GF', 'BOT'] },
  { code: 'CX', name: 'Caixa', aliases: ['CXA', 'CAIXA', 'CXS', 'BOX'] },
  { code: 'PACK', name: 'Pack', aliases: ['PK', 'PCK', 'PAC', 'PAK'] },
  { code: 'TAB', name: 'Tabuleiro', aliases: ['TB', 'TABUL', 'TABULEIRO', 'BANDEJA', 'BDJ'] },
  { code: 'EMB', name: 'Embalagem', aliases: ['EMBALAGEM'] },
  { code: 'FD', name: 'Fardo', aliases: ['FAR', 'FARDO'] },
  { code: 'PAL', name: 'Palete', aliases: ['PLT', 'PALETE', 'PALETTE'] },
  { code: 'BAR', name: 'Barril', aliases: ['BARRIL', 'BRL'] },
  { code: 'LT', name: 'Lata', aliases: ['LATA', 'LAT'] },
  { code: 'KG', name: 'Quilograma', aliases: ['KGS', 'KILO', 'QUILO', 'QUILOGRAMA'] },
  { code: 'G', name: 'Grama', aliases: ['GRS', 'GRAMA', 'GRAMAS'] },
  { code: 'L', name: 'Litro', aliases: ['LTR', 'LITRO', 'LITROS', 'LTS'] },
  { code: 'ML', name: 'Mililitro', aliases: ['MILILITRO'] },
  { code: 'M', name: 'Metro', aliases: ['MT', 'MTS', 'METRO'] },
  { code: 'M2', name: 'Metro quadrado', aliases: ['MQ'] },
  { code: 'M3', name: 'Metro cúbico', aliases: ['MC'] },
  { code: 'DZ', name: 'Dúzia', aliases: ['DUZ', 'DUZIA'] },
  { code: 'PAR', name: 'Par', aliases: ['PARES'] },
  { code: 'ROL', name: 'Rolo', aliases: ['RL', 'ROLO'] },
  { code: 'H', name: 'Hora', aliases: ['HR', 'HRS', 'HORA', 'HORAS'] },
  { code: 'DIA', name: 'Dia', aliases: ['DIAS', 'D'] },
  { code: 'SRV', name: 'Serviço', aliases: ['SERV', 'SERVICO', 'SV'] },
];
const ALIAS = new Map<string, string>(UNIT_CATALOG.flatMap((u) => [[u.code, u.code] as [string, string], ...u.aliases.map((a) => [a, u.code] as [string, string])]));
/** Nome sem acentos nem maiúsculas, para comparar (ex.: «Garrafa» = «garrafa») */
export const unitKey = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
const NAMES = new Map(UNIT_CATALOG.map((u) => [unitKey(u.name), u.code]));

/** Código oficial de uma unidade (GFA → GRF); códigos desconhecidos ficam como estão, em maiúsculas */
export function canonicalUnit(code: string | null | undefined): string {
  const c = String(code ?? '')
    .trim()
    .toUpperCase()
    .slice(0, 10);
  return ALIAS.get(c) ?? c;
}
/** A unidade da lista que tem este código (ou outro código para a mesma unidade) ou este nome */
export function catalogUnit(code: string, name?: string) {
  const c = ALIAS.get(String(code).trim().toUpperCase()) ?? (name ? NAMES.get(unitKey(name)) : undefined);
  return c ? UNIT_CATALOG.find((u) => u.code === c)! : null;
}

type WithUnits = { code?: string; unit: string; units?: ProductUnit[] | null; saleUnit?: string | null; purchaseUnit?: string | null };

/** Fator de conversão de uma unidade do artigo para a unidade base (de stock). A unidade base vale 1. */
export function unitFactor(p: WithUnits, unit?: string | null): Decimal {
  // códigos antigos (ex.: GFA em documentos anteriores à lista única) valem como o código oficial
  unit = unit ? canonicalUnit(unit) : unit;
  if (!unit || unit === canonicalUnit(p.unit)) return new Decimal(1);
  const u = (p.units ?? []).find((x) => canonicalUnit(x.unit) === unit);
  if (!u) throw bad(`O artigo ${p.code ?? ''} não tem a unidade ${unit}`);
  const f = new Decimal(u.factor || 0);
  if (f.lte(0)) throw bad(`Unidade ${unit} do artigo ${p.code ?? ''} sem correspondência válida`);
  return f;
}

/** Unidade a usar numa linha: a indicada, ou a predefinida de venda/compra, ou a base */
export function lineUnit(p: WithUnits, unit: string | undefined | null, kind: 'sale' | 'purchase') {
  const u = canonicalUnit(unit || (kind === 'sale' ? p.saleUnit : p.purchaseUnit) || p.unit);
  return { unit: u, factor: unitFactor(p, u) };
}

/** Valida e normaliza a lista de unidades alternativas de um artigo */
export function normalizeUnits(base: string, units: ProductUnit[] | undefined | null): ProductUnit[] {
  base = canonicalUnit(base);
  const seen = new Set<string>([base]);
  return (units ?? [])
    .filter((u) => u && String(u.unit ?? '').trim())
    .map((u) => {
      const unit = canonicalUnit(u.unit);
      if (seen.has(unit)) throw bad(unit === base ? `A embalagem ${unit} é a própria unidade base` : `Unidade ${unit} repetida`);
      seen.add(unit);
      const f = new Decimal(String(u.factor ?? '0').replace(',', '.') || 0);
      if (f.lte(0)) throw bad(`Indique quantas ${base} tem 1 ${unit}`);
      return {
        unit,
        name: (catalogUnit(unit)?.name ?? String(u.name ?? '')).slice(0, 40),
        factor: f.toString(),
        barcode: String(u.barcode ?? '')
          .trim()
          .slice(0, 60),
      };
    });
}
