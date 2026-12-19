/** Localização no armazém: corredor, rack/estante e nível/prateleira. */
export interface Location {
  aisle: string;
  rack: string;
  level: string;
}
type Loc = { aisle?: string | null; rack?: string | null; level?: string | null } | null | undefined;

const cmp = (a: string | null = '', b: string | null = '') => {
  a ??= '';
  b ??= '';
  if (!a && b) return 1; // sem localização vai para o fim
  if (a && !b) return -1;
  return a.localeCompare(b, 'pt', { numeric: true, sensitivity: 'base' });
};

/** Ordem do percurso no armazém: corredor, depois rack, depois nível (números por ordem natural: 2 antes de 10). */
export function compareLocation(a?: Loc, b?: Loc) {
  return cmp(a?.aisle, b?.aisle) || cmp(a?.rack, b?.rack) || cmp(a?.level, b?.level);
}

export const hasLocation = (l?: Loc) => !!(l && (l.aisle || l.rack || l.level));

/** "Corredor 1 · Rack 3 · Nível 2" */
export function locationLabel(l?: Loc) {
  if (!hasLocation(l)) return '';
  return [l!.aisle && `Corredor ${l!.aisle}`, l!.rack && `Rack ${l!.rack}`, l!.level && `Nível ${l!.level}`].filter(Boolean).join(' · ');
}
