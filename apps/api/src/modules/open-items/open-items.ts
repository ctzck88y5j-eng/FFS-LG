import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { Company, type CompanyContext } from '../../common/auth.decorators';
import { todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { customerSites, customers, documents, purchaseDocuments, salespeople, suppliers } from '../../database/schema';

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86400000);

/** Documentos pendentes (por receber de clientes / por pagar a fornecedores). Filtragem no servidor; ordenação e agrupamento no ecrã. */
@Injectable()
export class OpenItemsService {
  constructor(@InjectDb() private readonly db: Database) {}

  async customers(companyId: string, f: { customerId?: string; salespersonId?: string; visitDay?: string }) {
    const conds: SQL[] = [eq(documents.companyId, companyId), eq(documents.status, 'N'), inArray(documents.documentType, ['FT', 'ND', 'NC']), ne(documents.openAmount, '0')];
    if (f.customerId) conds.push(eq(documents.customerId, f.customerId));
    // vendedor e dia de visita por documento: o do documento, senão o do estabelecimento, senão o do cliente
    const sp = sql`coalesce(${documents.salespersonId}, ${customerSites.salespersonId}, ${customers.salespersonId})`;
    if (f.salespersonId === 'none') conds.push(sql`${sp} is null`);
    else if (f.salespersonId) conds.push(sql`${sp} = ${f.salespersonId}`);
    if (f.visitDay) conds.push(sql`coalesce(nullif(${customerSites.visitDay}, ''), ${customers.visitDay}) = ${f.visitDay}`);
    const rows = await this.db
      .select({
        id: documents.id,
        fullNumber: documents.fullNumber,
        documentType: documents.documentType,
        date: documents.date,
        dueDate: documents.dueDate,
        grossTotal: documents.grossTotal,
        openAmount: documents.openAmount,
        partnerId: documents.customerId,
        partnerName: customers.name,
        partnerCode: customers.code,
        phone: customers.phone,
        city: customers.city,
        visitDay: sql<string>`coalesce(nullif(${customerSites.visitDay}, ''), ${customers.visitDay})`,
        visitOrder: sql<number | null>`coalesce(${customerSites.visitOrder}, ${customers.visitOrder})`,
        siteId: documents.siteId,
        siteName: documents.siteName,
        salespersonId: sql<string | null>`${sp}`,
        salesperson: salespeople.name,
      })
      .from(documents)
      .innerJoin(customers, eq(customers.id, documents.customerId))
      .leftJoin(customerSites, eq(customerSites.id, documents.siteId))
      .leftJoin(salespeople, sql`${salespeople.id} = ${sp}`)
      .where(and(...conds));
    return this.finish(rows);
  }

  async suppliers(companyId: string, f: { supplierId?: string }) {
    const conds: SQL[] = [
      eq(purchaseDocuments.companyId, companyId),
      eq(purchaseDocuments.status, 'N'),
      inArray(purchaseDocuments.documentType, ['VFT', 'VNC']),
      ne(purchaseDocuments.openAmount, '0'),
    ];
    if (f.supplierId) conds.push(eq(purchaseDocuments.supplierId, f.supplierId));
    const rows = await this.db
      .select({
        id: purchaseDocuments.id,
        fullNumber: purchaseDocuments.fullNumber,
        supplierReference: purchaseDocuments.supplierReference,
        documentType: purchaseDocuments.documentType,
        date: purchaseDocuments.date,
        dueDate: purchaseDocuments.dueDate,
        grossTotal: purchaseDocuments.grossTotal,
        openAmount: purchaseDocuments.openAmount,
        partnerId: purchaseDocuments.supplierId,
        partnerName: suppliers.name,
        partnerCode: suppliers.code,
        phone: suppliers.phone,
        city: suppliers.city,
      })
      .from(purchaseDocuments)
      .innerJoin(suppliers, eq(suppliers.id, purchaseDocuments.supplierId))
      .where(and(...conds));
    return this.finish(rows);
  }

  /** Acrescenta dias de atraso e o resumo por entidade (dívida total, vencido, n.º de documentos). */
  private finish<T extends { partnerId: string | null; dueDate: string | null; date: string; openAmount: string | null; documentType: string }>(rows: T[]) {
    const today = todayIso();
    const items = rows.map((r) => {
      const due = r.dueDate ?? r.date;
      const open = Number(r.openAmount);
      return { ...r, daysOverdue: open > 0 && due < today ? daysBetween(due, today) : 0 };
    });
    const map = new Map<string, { partnerId: string; total: number; overdue: number; count: number; oldestDue: string | null; maxDays: number }>();
    for (const i of items) {
      const k = i.partnerId ?? '';
      const p = map.get(k) ?? { partnerId: k, total: 0, overdue: 0, count: 0, oldestDue: null, maxDays: 0 };
      const open = Number(i.openAmount);
      p.total += open;
      if (i.daysOverdue > 0) p.overdue += open;
      p.count++;
      const due = i.dueDate ?? i.date;
      if (open > 0 && (!p.oldestDue || due < p.oldestDue)) p.oldestDue = due;
      p.maxDays = Math.max(p.maxDays, i.daysOverdue);
      map.set(k, p);
    }
    const r2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
    const partners = [...map.values()].map((p) => ({ ...p, total: r2(p.total), overdue: r2(p.overdue) }));
    const total = items.reduce((s, i) => s + Number(i.openAmount), 0);
    const overdue = items.filter((i) => i.daysOverdue > 0).reduce((s, i) => s + Number(i.openAmount), 0);
    return { items, partners, total: r2(total), overdue: r2(overdue) };
  }
}

@Controller('open-items')
export class OpenItemsController {
  constructor(private readonly svc: OpenItemsService) {}

  @Get('customers') customers(
    @Company() c: CompanyContext,
    @Query('customerId') customerId?: string,
    @Query('salespersonId') salespersonId?: string,
    @Query('visitDay') visitDay?: string,
  ) {
    return this.svc.customers(c.companyId, { customerId: customerId || undefined, salespersonId: salespersonId || undefined, visitDay: visitDay || undefined });
  }

  @Get('suppliers') suppliers(@Company() c: CompanyContext, @Query('supplierId') supplierId?: string) {
    return this.svc.suppliers(c.companyId, { supplierId: supplierId || undefined });
  }
}

@Module({ controllers: [OpenItemsController], providers: [OpenItemsService] })
export class OpenItemsModule {}
