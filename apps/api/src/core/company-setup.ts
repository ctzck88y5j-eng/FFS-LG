import { eq } from 'drizzle-orm';
import { type Tx } from '../database/database.module';
import { companies, customers, documentSeries, taxRates, warehouses } from '../database/schema';
import { type SeriesType, SERIES_TYPES } from '../modules/sales/fiscal/document-types';

/** Taxas de IVA em vigor (art. 18.º CIVA) por espaço fiscal. Editáveis por empresa. */
export const DEFAULT_TAX_RATES: Array<{ code: string; region: string; percentage: string; description: string }> = [
  { code: 'NOR', region: 'PT', percentage: '23.00', description: 'Taxa normal' },
  { code: 'INT', region: 'PT', percentage: '13.00', description: 'Taxa intermédia' },
  { code: 'RED', region: 'PT', percentage: '6.00', description: 'Taxa reduzida' },
  { code: 'NOR', region: 'PT-AC', percentage: '16.00', description: 'Taxa normal (Açores)' },
  { code: 'INT', region: 'PT-AC', percentage: '9.00', description: 'Taxa intermédia (Açores)' },
  { code: 'RED', region: 'PT-AC', percentage: '4.00', description: 'Taxa reduzida (Açores)' },
  { code: 'NOR', region: 'PT-MA', percentage: '22.00', description: 'Taxa normal (Madeira)' },
  { code: 'INT', region: 'PT-MA', percentage: '12.00', description: 'Taxa intermédia (Madeira)' },
  { code: 'RED', region: 'PT-MA', percentage: '4.00', description: 'Taxa reduzida (Madeira)' },
  { code: 'ISE', region: 'PT', percentage: '0.00', description: 'Isento' },
  { code: 'OUT', region: 'PT', percentage: '0.00', description: 'Não sujeito / outros' },
];

/** Cria a configuração base de uma empresa nova. */
export async function setupCompany(tx: Tx, companyId: string, year = new Date().getFullYear()) {
  await tx.insert(taxRates).values(DEFAULT_TAX_RATES.map((t) => ({ ...t, companyId })));
  await tx.insert(customers).values({ companyId, code: 'CF', name: 'Consumidor final', taxId: '999999990' });
  await tx.insert(warehouses).values({ companyId, code: 'A1', name: 'Armazém principal', isDefault: true });
  // empresa de testes: séries de formação (tipo F na comunicação à AT)
  const [co] = await tx.select({ isSandbox: companies.isSandbox }).from(companies).where(eq(companies.id, companyId));
  await tx.insert(documentSeries).values(
    (Object.keys(SERIES_TYPES) as SeriesType[]).map((t) => ({
      seriesKind: co?.isSandbox ? 'F' : 'N',
      companyId,
      documentType: t,
      code: `${year}A`,
      description: `${SERIES_TYPES[t]} ${year}`,
      isDefault: true,
      startDate: `${year}-01-01`,
    })),
  );
}
