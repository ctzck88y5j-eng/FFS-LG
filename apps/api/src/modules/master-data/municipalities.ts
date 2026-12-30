/**
 * Concelho e distrito de cada código postal (CTT, via centraldedados/codigos_postais, licença PDDL).
 * Formato compacto: `d` = distritos; `k` = [índice do distrito, concelho, código DICO da DGT]; `c[CP4]` = índice do concelho mais comum
 * ou [índice, { extensão: índice }] quando há extensões noutro concelho.
 */
type Table = { d: string[]; k: Array<[number, string, string]>; c: Record<string, number | [number, Record<string, number>]> };
let table: Promise<Table> | null = null;
const load = () => (table ??= import('./municipalities.json').then((m: any) => (m.default ?? m) as Table));

export type Municipality = { concelho: string; distrito: string; code: string };

/** Devolve uma função síncrona que dá o concelho e o distrito de um código postal português (ou null). */
export async function municipalityLookup(): Promise<(postalCode: string | null | undefined) => Municipality | null> {
  const t = await load();
  return (raw) => {
    const d = String(raw ?? '').replace(/\D/g, '');
    if (d.length < 4) return null;
    const e = t.c[d.slice(0, 4)];
    if (e == null) return null;
    const i = typeof e === 'number' ? e : d.length >= 7 ? (e[1][d.slice(4, 7)] ?? e[0]) : e[0];
    const k = t.k[i];
    return k ? { concelho: k[1], distrito: t.d[k[0]], code: k[2] } : null;
  };
}
