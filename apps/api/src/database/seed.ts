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
import { brands, companies, companyUsers, customers, exemptionReasons, products, salespeople, taxRates, users } from './schema';

async function main() {
  const { db, pool } = createDb();
  for (const e of EXEMPTION_REASONS) {
    await db.insert(exemptionReasons).values(e).onConflictDoUpdate({ target: exemptionReasons.code, set: { description: e.description, legalReference: e.legalReference } });
  }
  console.log(`Motivos de isenção: ${EXEMPTION_REASONS.length}`);

  if (process.argv.includes('--demo')) {
    const [exists] = await db.select().from(users).where(eq(users.email, 'demo@ffs.pt'));
    if (exists) {
      console.log('Dados de demonstração já existem.');
    } else {
      await db.transaction(async (tx) => {
        const [u] = await tx.insert(users).values({ email: 'demo@ffs.pt', name: 'Utilizador Demo', passwordHash: await bcrypt.hash('demo1234', 10) }).returning();
        const [c] = await tx
          .insert(companies)
          .values({ name: 'Empresa Demonstração, Lda', taxId: '599900016', address: 'Rua da Demonstração, 1', postalCode: '1000-001', city: 'Lisboa', email: 'geral@demo.pt', phone: '210000000', iban: 'PT50 0000 0000 0000 0000 0000 0', shareCapital: '5.000,00 €' })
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
        const [b1, b2] = await tx
          .insert(brands)
          .values([
            { companyId: c.id, code: 'MA', name: 'Marca A', productCodePrefix: 'MA' },
            { companyId: c.id, code: 'MB', name: 'Marca B', productCodePrefix: 'MB' },
          ])
          .returning();
        const rates = await tx.select().from(taxRates).where(eq(taxRates.companyId, c.id));
        const nor = rates.find((r) => r.code === 'NOR' && r.region === 'PT')!;
        const int = rates.find((r) => r.code === 'INT' && r.region === 'PT')!;
        const ise = rates.find((r) => r.code === 'ISE')!;
        await tx.insert(products).values([
          { companyId: c.id, code: 'MA001', description: 'Vinho Tinto Reserva 75cl', unit: 'GFA', price: '6.50', taxRateId: int.id, brandId: b1.id, averageCost: '3.90', minStock: '24' },
          { companyId: c.id, code: 'MA002', description: 'Vinho Branco Colheita 75cl', unit: 'GFA', price: '4.20', taxRateId: int.id, brandId: b1.id, averageCost: '2.40', minStock: '24' },
          { companyId: c.id, code: 'MB001', description: 'Gin Premium 70cl', unit: 'GFA', price: '18.90', taxRateId: nor.id, brandId: b2.id, averageCost: '11.20', minStock: '6' },
          { companyId: c.id, code: 'MB002', description: 'Água Tónica 20cl (pack 24)', unit: 'PK', price: '9.60', taxRateId: nor.id, brandId: b2.id, averageCost: '5.10', minStock: '10' },
          { companyId: c.id, code: 'SRV-FORM', description: 'Formação de equipa de sala', type: 'S', unit: 'H', price: '45.00', taxRateId: nor.id, trackStock: false },
          { companyId: c.id, code: 'TRANSP', description: 'Portes de transporte', type: 'S', unit: 'UN', price: '10.00', taxRateId: nor.id, trackStock: false },
          { companyId: c.id, code: 'FORM-ISE', description: 'Formação profissional certificada', type: 'S', unit: 'H', price: '30.00', taxRateId: ise.id, exemptionCode: 'M07', trackStock: false },
        ]);
        await tx.insert(customers).values([
          { companyId: c.id, code: '1', name: 'Restaurante O Exemplo, Lda', taxId: '599900024', address: 'Av. da Liberdade, 100', postalCode: '1250-001', city: 'Lisboa', paymentTermsDays: 30, salespersonId: sp1.id, segment: 'Restaurante', visitDay: 'Terça', visitOrder: 1 },
          { companyId: c.id, code: '2', name: 'Garrafeira Central', taxId: '599900032', address: 'Rua Augusta, 50', postalCode: '1100-053', city: 'Lisboa', paymentTermsDays: 60, salespersonId: sp1.id, segment: 'Garrafeira', visitDay: 'Terça', visitOrder: 2 },
          { companyId: c.id, code: '3', name: 'Bar da Praia', taxId: '599900040', address: 'Marginal, 5', postalCode: '2750-001', city: 'Cascais', paymentTermsDays: 30, salespersonId: sp2.id, segment: 'Bar', visitDay: 'Quinta', visitOrder: 1 },
        ]);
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
