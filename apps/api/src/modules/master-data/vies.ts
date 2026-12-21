import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { Company, type CompanyContext } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { type Database, InjectDb } from '../../database/database.module';
import { customers, suppliers } from '../../database/schema';
import { isValidPortugueseNif } from '../sales/fiscal/nif';

/** Estados-membros cobertos pelo VIES (a Grécia usa o prefixo EL e a Irlanda do Norte XI). */
const EU = new Set([
  'AT',
  'BE',
  'BG',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'EL',
  'ES',
  'FI',
  'FR',
  'HR',
  'HU',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
  'XI',
]);
const VIES_URL = 'https://ec.europa.eu/taxation_customs/vies/rest-api/ms';
const SMALL = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'em', 'na', 'no']);

export interface ViesResult {
  valid: boolean;
  country: string;
  vatNumber: string;
  name: string;
  address: string;
  postalCode: string;
  city: string;
  /** Morada como o VIES a devolve, sem tratamento. */
  rawAddress: string;
  /** Já existe na empresa um cliente ou fornecedor com este NIF. */
  existingCustomer: { id: string; code: string; name: string } | null;
  existingSupplier: { id: string; code: string; name: string } | null;
}

/** "RUA DA PRATA, LDA" → "Rua da Prata, Lda"; siglas com pontos (S.A.) ficam como estão. */
export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/(\s+)/)
    .map((w, i) => {
      if (/^\s+$/.test(w) || !w) return w;
      if (/\.\w/.test(w)) return w.toUpperCase(); // siglas como S.A.
      if (i > 0 && SMALL.has(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join('');
}

/** Separa a morada do VIES (linhas em maiúsculas) em morada, código postal e localidade. */
export function parseViesAddress(raw: string): { address: string; postalCode: string; city: string } {
  const lines = (raw ?? '')
    .split(/\r?\n|,(?=\s*\d{4}-\d{3})/)
    .map((l) => l.trim())
    .filter((l) => l && l !== '---');
  const i = lines.findIndex((l) => /\b\d{4}-\d{3}\b/.test(l));
  if (i < 0) return { address: titleCase(lines.join(', ')), postalCode: '', city: '' };
  const m = lines[i].match(/^(.*?)\s*(\d{4}-\d{3})\s*(.*)$/)!;
  const city = titleCase(m[3] || lines[i + 1] || '');
  const before = [...lines.slice(0, i), ...(m[1] ? [m[1]] : [])].filter((l) => l.toLowerCase() !== city.toLowerCase());
  return { address: titleCase(before.join(', ')), postalCode: m[2], city };
}

@Injectable()
export class ViesService {
  constructor(@InjectDb() private readonly db: Database) {}

  async lookup(companyId: string, taxIdIn: string, countryIn = 'PT'): Promise<ViesResult> {
    let clean = (taxIdIn ?? '').toUpperCase().replace(/[\s.\-]/g, '');
    let country = (countryIn || 'PT').toUpperCase();
    const prefix = clean.match(/^([A-Z]{2})(.+)$/);
    if (prefix) [country, clean] = [prefix[1], prefix[2]];
    if (country === 'GR') country = 'EL';
    if (!EU.has(country)) throw bad('O VIES só consulta números de IVA de países da União Europeia');
    if (!clean) throw bad('Indique o NIF');
    if (country === 'PT' && !isValidPortugueseNif(clean)) throw bad('NIF inválido (o dígito de controlo não confere)');

    const [existingCustomer, existingSupplier] = await Promise.all([
      this.db
        .select({ id: customers.id, code: customers.code, name: customers.name })
        .from(customers)
        .where(and(eq(customers.companyId, companyId), eq(customers.taxId, clean)))
        .limit(1),
      this.db
        .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
        .from(suppliers)
        .where(and(eq(suppliers.companyId, companyId), eq(suppliers.taxId, clean)))
        .limit(1),
    ]);

    let data: any;
    try {
      const res = await fetch(`${VIES_URL}/${country}/vat/${encodeURIComponent(clean)}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      data = await res.json();
    } catch {
      throw bad('Não foi possível contactar o VIES. Tente novamente dentro de momentos ou preencha os dados à mão.');
    }
    if (data?.userError && !['VALID', 'INVALID'].includes(data.userError)) {
      const busy = ['MS_UNAVAILABLE', 'TIMEOUT', 'SERVICE_UNAVAILABLE', 'MS_MAX_CONCURRENT_REQ', 'GLOBAL_MAX_CONCURRENT_REQ'].includes(data.userError);
      throw bad(busy ? 'O serviço VIES deste país está indisponível de momento. Tente mais tarde ou preencha à mão.' : `O VIES não aceitou o pedido (${data.userError})`);
    }
    const valid = !!data?.isValid;
    const name = data?.name && data.name !== '---' ? titleCase(String(data.name).trim()) : '';
    const rawAddress = data?.address && data.address !== '---' ? String(data.address).trim() : '';
    return {
      valid,
      country: country === 'EL' ? 'GR' : country,
      vatNumber: clean,
      name,
      rawAddress,
      ...parseViesAddress(rawAddress),
      existingCustomer: existingCustomer[0] ?? null,
      existingSupplier: existingSupplier[0] ?? null,
    };
  }
}

@Controller('vies')
export class ViesController {
  constructor(private readonly svc: ViesService) {}
  @Get() lookup(@Company() c: CompanyContext, @Query('taxId') taxId: string, @Query('country') country?: string) {
    return this.svc.lookup(c.companyId, taxId, country);
  }
}
