/**
 * Seed: tabela de motivos de isenção (sempre) e, com --demo, uma empresa de demonstração.
 *   pnpm db:seed           → só tabelas de referência
 *   pnpm db:seed --demo    → + utilizador demo@ffs.pt / demo1234 e dados de exemplo
 */
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { setupCompany } from '../core/company-setup';
import { createDb } from './database.module';
import { EXEMPTION_REASONS } from './exemption-reasons';
import { type SeriesType, SERIES_TYPES } from '../modules/sales/fiscal/document-types';
import { type Tx } from './database.module';
import { ensureSalesEmployees } from '../modules/hr/sales-staff';
import {
  brands,
  companies,
  partners,
  productFamilies,
  companyUsers,
  customers,
  documentSeries,
  employees,
  exemptionReasons,
  products,
  salespeople,
  suppliers,
  taxRates,
  users,
} from './schema';

/** Garante uma série por omissão para cada tipo de documento (ex.: guias de transporte em empresas criadas antes). */
async function ensureSeries(tx: Tx) {
  const year = new Date().getFullYear();
  for (const c of await tx.select({ id: companies.id }).from(companies)) {
    const existing = new Set((await tx.select({ t: documentSeries.documentType }).from(documentSeries).where(eq(documentSeries.companyId, c.id))).map((r) => r.t));
    const missing = (Object.keys(SERIES_TYPES) as SeriesType[]).filter((t) => !existing.has(t));
    if (missing.length) {
      await tx
        .insert(documentSeries)
        .values(missing.map((t) => ({ companyId: c.id, documentType: t, code: `${year}A`, description: `${SERIES_TYPES[t]} ${year}`, isDefault: true })));
      console.log(`Séries criadas (${missing.join(', ')}) para a empresa ${c.id}`);
    }
  }
}

/** Fornecedores e colaboradores de demonstração (NIF fictícios; colaboradores sem dados pessoais). */
async function demoExtras(tx: Tx, companyId: string) {
  const [has] = await tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.companyId, companyId)).limit(1);
  if (has) return;
  const brandRows = await tx.select().from(brands).where(eq(brands.companyId, companyId));
  const brand = (code: string) => brandRows.find((b) => b.code === code)?.id ?? null;
  await tx.insert(suppliers).values([
    {
      companyId,
      code: 'F0001',
      name: 'Distribuidora Marca A, S.A.',
      taxId: '599900059',
      address: 'Zona Industrial, Lote 3',
      postalCode: '4470-001',
      city: 'Maia',
      paymentTermsDays: 30,
      leadTimeDays: 5,
      brandId: brand('MA'),
    },
    {
      companyId,
      code: 'F0002',
      name: 'Importadora Marca B, Lda',
      taxId: '599900067',
      address: 'Rua do Porto, 20',
      postalCode: '4000-001',
      city: 'Porto',
      paymentTermsDays: 60,
      leadTimeDays: 10,
      brandId: brand('MB'),
    },
  ]);
  await tx.insert(employees).values([
    {
      companyId,
      number: '1',
      name: 'Colaborador Exemplo A',
      jobTitle: 'Vendedor',
      department: 'Comercial',
      hireDate: '2022-03-01',
      baseSalary: '1100.00',
      mealAllowanceDaily: '9.60',
      mealAllowanceType: 'CARD',
    },
    {
      companyId,
      number: '2',
      name: 'Colaborador Exemplo B',
      jobTitle: 'Fiel de armazém',
      department: 'Logística',
      hireDate: '2024-09-16',
      baseSalary: '920.00',
      mealAllowanceDaily: '6.00',
      mealAllowanceType: 'CASH',
      subsidyMode: 'TWELFTHS',
    },
  ]);
}

async function main() {
  const { db, pool } = createDb();
  for (const e of EXEMPTION_REASONS) {
    await db
      .insert(exemptionReasons)
      .values(e)
      .onConflictDoUpdate({ target: exemptionReasons.code, set: { description: e.description, legalReference: e.legalReference } });
  }
  console.log(`Motivos de isenção: ${EXEMPTION_REASONS.length}`);

  await db.transaction((tx) => ensureSeries(tx));
  if (process.argv.includes('--demo')) {
    const [exists] = await db.select().from(users).where(eq(users.email, 'demo@ffs.pt'));
    if (exists) {
      const [link] = await db.select().from(companyUsers).where(eq(companyUsers.userId, exists.id)).limit(1);
      if (link) await db.transaction((tx) => demoExtras(tx, link.companyId));
    }
    if (exists) {
      console.log('Dados de demonstração já existem.');
    } else {
      await db.transaction(async (tx) => {
        const [u] = await tx
          .insert(users)
          .values({ email: 'demo@ffs.pt', name: 'Utilizador Demo', passwordHash: await bcrypt.hash('demo1234', 10) })
          .returning();
        const [c] = await tx
          .insert(companies)
          .values({
            name: 'Empresa Demonstração, Lda',
            taxId: '599900016',
            address: 'Rua da Demonstração, 1',
            postalCode: '1000-001',
            city: 'Lisboa',
            email: 'geral@demo.pt',
            phone: '210000000',
            iban: 'PT50 0000 0000 0000 0000 0000 0',
            shareCapital: '5.000,00 €',
          })
          .returning();
        await tx.insert(companyUsers).values({ companyId: c.id, userId: u.id, role: 'ADMIN' });
        await setupCompany(tx, c.id);
        const [sp1, sp2] = await tx
          .insert(salespeople)
          .values([
            { companyId: c.id, code: 'V1', name: 'Ana Vendas' },
            { companyId: c.id, code: 'V2', name: 'Rui Comercial' },
          ])
          .returning();
        await ensureSalesEmployees(tx as any, c.id);
        const [b1, b2] = await tx
          .insert(brands)
          .values([
            { companyId: c.id, code: 'MA', name: 'Marca A', productCodePrefix: 'MA' },
            { companyId: c.id, code: 'MB', name: 'Marca B', productCodePrefix: 'MB' },
          ])
          .returning();
        const [pa1] = await tx
          .insert(partners)
          .values([{ companyId: c.id, code: 'P1', name: 'Casa Representada Exemplo', productCodePrefix: '' }])
          .returning();
        const fam = async (name: string, parentId: string | null = null) => (await tx.insert(productFamilies).values({ companyId: c.id, name, parentId }).returning())[0].id;
        const fBeb = await fam('Bebidas');
        const fVin = await fam('Vinhos', fBeb);
        const fTin = await fam('Tintos', fVin);
        const fBra = await fam('Brancos', fVin);
        const fEsp = await fam('Espirituosas', fBeb);
        const fRef = await fam('Refrigerantes', fBeb);
        const fSrv = await fam('Serviços');
        const rates = await tx.select().from(taxRates).where(eq(taxRates.companyId, c.id));
        const nor = rates.find((r) => r.code === 'NOR' && r.region === 'PT')!;
        const int = rates.find((r) => r.code === 'INT' && r.region === 'PT')!;
        const ise = rates.find((r) => r.code === 'ISE')!;
        await tx.insert(products).values([
          {
            companyId: c.id,
            code: 'MA001',
            description: 'Vinho Tinto Reserva 75cl',
            unit: 'GFA',
            price: '6.50',
            taxRateId: int.id,
            brandId: b1.id,
            partnerId: pa1.id,
            familyId: fTin,
            family: 'Bebidas > Vinhos > Tintos',
            averageCost: '3.90',
            minStock: '24',
          },
          {
            companyId: c.id,
            code: 'MA002',
            description: 'Vinho Branco Colheita 75cl',
            unit: 'GFA',
            price: '4.20',
            taxRateId: int.id,
            brandId: b1.id,
            partnerId: pa1.id,
            familyId: fBra,
            family: 'Bebidas > Vinhos > Brancos',
            averageCost: '2.40',
            minStock: '24',
          },
          {
            companyId: c.id,
            code: 'MB001',
            description: 'Gin Premium 70cl',
            unit: 'GFA',
            price: '18.90',
            taxRateId: nor.id,
            brandId: b2.id,
            familyId: fEsp,
            family: 'Bebidas > Espirituosas',
            averageCost: '11.20',
            minStock: '6',
          },
          {
            companyId: c.id,
            code: 'MB002',
            description: 'Água Tónica 20cl (pack 24)',
            unit: 'PK',
            price: '9.60',
            taxRateId: nor.id,
            brandId: b2.id,
            familyId: fRef,
            family: 'Bebidas > Refrigerantes',
            averageCost: '5.10',
            minStock: '10',
          },
          {
            companyId: c.id,
            code: 'SRV-FORM',
            description: 'Formação de equipa de sala',
            type: 'S',
            unit: 'H',
            price: '45.00',
            taxRateId: nor.id,
            familyId: fSrv,
            family: 'Serviços',
            trackStock: false,
          },
          { companyId: c.id, code: 'TRANSP', description: 'Portes de transporte', type: 'S', unit: 'UN', price: '10.00', taxRateId: nor.id, trackStock: false },
          {
            companyId: c.id,
            code: 'FORM-ISE',
            description: 'Formação profissional certificada',
            type: 'S',
            unit: 'H',
            price: '30.00',
            taxRateId: ise.id,
            exemptionCode: 'M07',
            trackStock: false,
          },
        ]);
        await tx.insert(customers).values([
          {
            companyId: c.id,
            code: '1',
            name: 'Restaurante O Exemplo, Lda',
            taxId: '599900024',
            address: 'Av. da Liberdade, 100',
            postalCode: '1250-001',
            city: 'Lisboa',
            paymentTermsDays: 30,
            salespersonId: sp1.id,
            segment: 'Restaurante',
            visitDay: 'Terça',
            visitOrder: 1,
          },
          {
            companyId: c.id,
            code: '2',
            name: 'Garrafeira Central',
            taxId: '599900032',
            address: 'Rua Augusta, 50',
            postalCode: '1100-053',
            city: 'Lisboa',
            paymentTermsDays: 60,
            salespersonId: sp1.id,
            segment: 'Garrafeira',
            visitDay: 'Terça',
            visitOrder: 2,
          },
          {
            companyId: c.id,
            code: '3',
            name: 'Bar da Praia',
            taxId: '599900040',
            address: 'Marginal, 5',
            postalCode: '2750-001',
            city: 'Cascais',
            paymentTermsDays: 30,
            salespersonId: sp2.id,
            segment: 'Bar',
            visitDay: 'Quinta',
            visitOrder: 1,
          },
        ]);
        await demoExtras(tx, c.id);
      });
      console.log('Dados de demonstração criados: demo@ffs.pt / demo1234');
    }
  }
  await pool.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
