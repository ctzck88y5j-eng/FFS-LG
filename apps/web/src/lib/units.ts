import { useQuery } from '@tanstack/react-query';
import { get } from './api';

/** Lista única de unidades: um só código por tipo (igual à do servidor, common/units.ts) */
export const UNIT_PRESETS: Array<[string, string]> = [
  ['UN', 'Unidade'],
  ['GRF', 'Garrafa'],
  ['CX', 'Caixa'],
  ['PACK', 'Pack'],
  ['TAB', 'Tabuleiro'],
  ['EMB', 'Embalagem'],
  ['FD', 'Fardo'],
  ['PAL', 'Palete'],
  ['BAR', 'Barril'],
  ['LT', 'Lata'],
  ['KG', 'Quilograma'],
  ['G', 'Grama'],
  ['L', 'Litro'],
  ['ML', 'Mililitro'],
  ['M', 'Metro'],
  ['M2', 'Metro quadrado'],
  ['M3', 'Metro cúbico'],
  ['DZ', 'Dúzia'],
  ['PAR', 'Par'],
  ['ROL', 'Rolo'],
  ['H', 'Hora'],
  ['DIA', 'Dia'],
  ['SRV', 'Serviço'],
];
export const unitName = (code: string) => UNIT_PRESETS.find(([c]) => c === code.toUpperCase())?.[1] ?? '';

export interface UnitType {
  id: string;
  code: string;
  name: string;
  kind: 'unidade' | 'embalagem';
  lengthCm: string | null;
  widthCm: string | null;
  heightCm: string | null;
  tareKg: string | null;
  products: number;
}

/** Unidades habituais mais as criadas pela empresa (Logística › Unidades e embalagens) */
export function useUnitPresets(): Array<[string, string]> {
  const { data = [] } = useQuery({ queryKey: ['unit-types'], queryFn: () => get<UnitType[]>('/unit-types'), staleTime: 60_000 });
  const custom = data.filter((u) => !UNIT_PRESETS.some(([c]) => c === u.code)).map((u) => [u.code, u.name] as [string, string]);
  return [...UNIT_PRESETS, ...custom];
}

/** Código oficial de uma unidade escrita com um código antigo (ex.: GFA → GRF, PK → PACK) */
const OLD: Record<string, string> = { GFA: 'GRF', GA: 'GRF', GR: 'GRF', GAR: 'GRF', PK: 'PACK', PAC: 'PACK', TB: 'TAB', PLT: 'PAL', CXA: 'CX' };
export const unitCode = (c: string) => OLD[(c ?? '').toUpperCase()] ?? c;
