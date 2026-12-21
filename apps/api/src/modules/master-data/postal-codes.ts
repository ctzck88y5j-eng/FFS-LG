import { Controller, Get, Injectable, Param } from '@nestjs/common';
import { titleCase } from './vies';

/**
 * Códigos postais de Portugal (CTT, via centraldedados/codigos_postais, licença PDDL).
 * Formato compacto: `n` = designações postais; `c[CP4]` = índice da designação mais comum
 * ou [índice, { extensão: índice }] quando há extensões com outra designação.
 */
type Table = { n: string[]; c: Record<string, number | [number, Record<string, number>]> };
let table: Promise<Table> | null = null;
const load = () => (table ??= import('./postal-codes.json').then((m: any) => (m.default ?? m) as Table));

/** "1100420" ou "1100-420" → "1100-420"; null se não for um código postal português. */
export function normalizePostalCode(v: string): string | null {
  const d = (v ?? '').replace(/\D/g, '');
  return d.length === 7 ? `${d.slice(0, 4)}-${d.slice(4)}` : null;
}

@Injectable()
export class PostalCodesService {
  async lookup(raw: string): Promise<{ postalCode: string; city: string } | null> {
    const cp = normalizePostalCode(raw);
    if (!cp) return null;
    const t = await load();
    const e = t.c[cp.slice(0, 4)];
    if (e == null) return null;
    const i = typeof e === 'number' ? e : (e[1][cp.slice(5)] ?? e[0]);
    return { postalCode: cp, city: titleCase(t.n[i]) };
  }
}

@Controller('postal-codes')
export class PostalCodesController {
  constructor(private readonly svc: PostalCodesService) {}
  @Get(':cp') async get(@Param('cp') cp: string) {
    return (await this.svc.lookup(cp)) ?? { postalCode: normalizePostalCode(cp) ?? cp, city: '' };
  }
}
