import { Body, Controller, Get, Injectable, Post, Query } from '@nestjs/common';
import { IsDateString, IsNumberString, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import { Company, CurrentUser, type AuthUser, type CompanyContext } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { dec, s2, todayIso } from '../../common/util';
import { type Database, InjectDb } from '../../database/database.module';
import { ReceiptsService } from '../sales/receipts.service';
import { PurchasesService } from './purchases.service';

/** Meio de pagamento SAF-T para a compensação de saldos em conta corrente */
export const NETTING_METHOD = 'CS';

type OpenDoc = { id: string; fullNumber: string; documentType: string; date: string; dueDate: string | null; grossTotal: string; openAmount: string; reference?: string };

/**
 * Encontro de contas: uma entidade que é cliente e fornecedor (mesmo NIF) pode ver as duas contas
 * juntas e compensar o que nos deve com o que lhe devemos. A compensação emite um recibo ao cliente
 * e um pagamento ao fornecedor, ambos com o meio «Compensação de saldos», sem movimento de tesouraria.
 */
@Injectable()
export class NettingService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly receipts: ReceiptsService,
    private readonly purchases: PurchasesService,
  ) {}

  /** Entidades que existem como cliente e como fornecedor (mesmo NIF), com os valores em aberto de cada lado */
  async list(companyId: string) {
    const r = await this.db.execute<Record<string, string>>(sql`
      select c.id as "customerId", s.id as "supplierId", c.name as "customerName", s.name as "supplierName", c.tax_id as "taxId",
        coalesce((select sum(open_amount) from documents d where d.customer_id = c.id and d.status = 'N' and d.document_type in ('FT','ND','NC')), 0) as receivable,
        coalesce((select sum(open_amount) from purchase_documents p where p.supplier_id = s.id and p.status = 'N' and p.document_type in ('VFT','VNC')), 0) as payable
      from customers c join suppliers s on s.company_id = c.company_id and s.tax_id = c.tax_id
      where c.company_id = ${companyId} and c.tax_id <> '' and c.tax_id <> '999999990'
      order by c.name`);
    return r.rows.map((x) => ({ ...x, compensable: s2(Decimal.max(0, Decimal.min(dec(x.receivable), dec(x.payable)))), net: s2(dec(x.receivable).minus(x.payable)) }));
  }

  /** A outra face de um cliente ou fornecedor (o mesmo NIF), com os documentos em aberto dos dois lados */
  async counterpart(companyId: string, q: { customerId?: string; supplierId?: string }) {
    if (!q.customerId && !q.supplierId) throw bad('Indique o cliente ou o fornecedor');
    const [pair] = (
      await this.db.execute<{ customerId: string; supplierId: string; customerName: string; supplierName: string; taxId: string }>(sql`
      select c.id as "customerId", s.id as "supplierId", c.name as "customerName", s.name as "supplierName", c.tax_id as "taxId"
      from customers c join suppliers s on s.company_id = c.company_id and s.tax_id = c.tax_id
      where c.company_id = ${companyId} and c.tax_id <> '' and c.tax_id <> '999999990'
        and ${q.customerId ? sql`c.id = ${q.customerId}` : sql`s.id = ${q.supplierId}`}
      limit 1`)
    ).rows;
    if (!pair) return null;
    const [customerOpen, supplierOpen] = await Promise.all([this.receipts.openDocuments(companyId, pair.customerId), this.purchases.openDocuments(companyId, pair.supplierId)]);
    const receivable = customerOpen.reduce((s, d) => s.plus(d.openAmount), new Decimal(0));
    const payable = (supplierOpen as OpenDoc[]).reduce((s, d) => s.plus(d.openAmount), new Decimal(0));
    return {
      ...pair,
      customerOpen,
      supplierOpen,
      receivable: s2(receivable),
      payable: s2(payable),
      net: s2(receivable.minus(payable)),
      compensable: s2(Decimal.max(0, Decimal.min(receivable, payable))),
    };
  }

  /**
   * Compensa os saldos: liquida os documentos mais antigos de cada lado até ao valor indicado
   * (por omissão, o máximo compensável) com um recibo e um pagamento do mesmo valor.
   */
  async compensate(ctx: CompanyContext, user: AuthUser, input: { customerId: string; supplierId?: string; amount?: string; date?: string; notes?: string }) {
    const pair = await this.counterpart(ctx.companyId, { customerId: input.customerId });
    if (!pair || (input.supplierId && pair.supplierId !== input.supplierId)) throw bad('O cliente e o fornecedor têm de ter o mesmo NIF');
    const max = dec(pair.compensable);
    if (max.lte(0)) throw bad('Não há saldos a compensar: é preciso haver valores a receber e a pagar');
    const amount = input.amount ? dec(input.amount) : max;
    if (amount.lte(0)) throw bad('Valor inválido');
    if (amount.gt(max)) throw bad(`O valor máximo a compensar é ${max.toFixed(2)} €`);
    const allocate = (docs: OpenDoc[], positiveTypes: string[]) => {
      // primeiro usa os créditos (notas de crédito), depois as faturas mais antigas
      const credits = docs.filter((d) => !positiveTypes.includes(d.documentType) && dec(d.openAmount).lt(0));
      const debts = docs.filter((d) => positiveTypes.includes(d.documentType) && dec(d.openAmount).gt(0)).sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
      const lines: Array<{ documentId: string; amount: string }> = credits.map((d) => ({ documentId: d.id, amount: s2(dec(d.openAmount).abs()) }));
      let left = amount.plus(credits.reduce((s, d) => s.plus(dec(d.openAmount).abs()), new Decimal(0)));
      for (const d of debts) {
        if (left.lte(0)) break;
        const v = Decimal.min(left, d.openAmount);
        lines.push({ documentId: d.id, amount: s2(v) });
        left = left.minus(v);
      }
      if (left.gt(0.004)) throw bad('Os documentos em aberto não chegam para o valor indicado');
      return lines;
    };
    const customerLines = allocate(pair.customerOpen as OpenDoc[], ['FT', 'ND']);
    const supplierLines = allocate(pair.supplierOpen as OpenDoc[], ['VFT']);
    const date = input.date || todayIso();
    const notes = `Encontro de contas com ${pair.supplierName} (NIF ${pair.taxId})${input.notes ? ' · ' + input.notes : ''}`;
    return this.db.transaction(async (tx) => {
      const receipt = await this.receipts.issue(ctx, user, { customerId: pair.customerId, date, paymentMethod: NETTING_METHOD, notes, lines: customerLines }, tx);
      const payment = await this.purchases.pay(ctx, user, { supplierId: pair.supplierId, date, paymentMethod: NETTING_METHOD, notes, lines: supplierLines }, tx);
      return { amount: s2(amount), receipt: { id: receipt.id, fullNumber: receipt.fullNumber }, payment: { id: payment.id, fullNumber: payment.fullNumber } };
    });
  }
}

class CompensateDto {
  @IsUUID() customerId: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsNumberString() amount?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(200) notes?: string;
}

@Controller('netting')
export class NettingController {
  constructor(private readonly svc: NettingService) {}

  @Get() list(@Company() c: CompanyContext) {
    return this.svc.list(c.companyId);
  }
  @Get('counterpart') counterpart(@Company() c: CompanyContext, @Query('customerId') customerId?: string, @Query('supplierId') supplierId?: string) {
    return this.svc.counterpart(c.companyId, { customerId, supplierId }).then((r) => r ?? {});
  }
  @Post() compensate(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Body() dto: CompensateDto) {
    return this.svc.compensate(c, u, dto);
  }
}
