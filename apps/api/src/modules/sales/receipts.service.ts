import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, desc, eq, gte, inArray, lte, type SQL } from 'drizzle-orm';
import { AuditService } from '../../common/audit.service';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { dec, s2, todayIso } from '../../common/util';
import { config } from '../../config';
import { type Database, InjectDb, type Tx, withTx } from '../../database/database.module';
import { customerCreditMoves, customerCredits, customers, documents, documentSeries, receiptLines, receipts, cheques, treasuryAccounts } from '../../database/schema';
import { buildAtcud, buildFullNumber } from './fiscal/atcud';
import { type ChequeInput, TreasuryService } from '../treasury/treasury.service';
import { FINAL_CONSUMER_TAX_ID, PAYMENT_METHODS } from './fiscal/document-types';

export interface IssueReceiptInput {
  customerId: string;
  seriesId?: string;
  date?: string;
  paymentMethod: string;
  /** Conta de tesouraria onde entra o valor (por omissão: caixa para numerário, banco para os restantes) */
  accountId?: string | null;
  /** Cheque: banco, número e data (se for posterior, fica em carteira como pré-datado) */
  cheque?: ChequeInput | null;
  notes?: string;
  lines: Array<{ documentId: string; amount: string }>;
  /**
   * Valor recebido a mais do que o liquidado (ex.: fatura de 64 € paga com transferência de 80 € → 16 €).
   * Não é imputado a nenhuma fatura: fica como crédito do cliente em conta corrente (saldo credor, sem IVA),
   * para compensar em faturas futuras ou devolver.
   */
  excessAmount?: string;
  /** Créditos anteriores do cliente usados para pagar este recibo (compensação de saldos) */
  credits?: Array<{ creditId: string; amount: string }>;
}

export interface RefundInput {
  amount: string;
  date?: string;
  paymentMethod: string;
  accountId?: string | null;
  notes?: string;
}

@Injectable()
export class ReceiptsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
    private readonly treasury: TreasuryService,
  ) {}

  list(companyId: string, f: { customerId?: string; from?: string; to?: string }) {
    const conds: SQL[] = [eq(receipts.companyId, companyId)];
    if (f.customerId) conds.push(eq(receipts.customerId, f.customerId));
    if (f.from) conds.push(gte(receipts.date, f.from));
    if (f.to) conds.push(lte(receipts.date, f.to));
    return this.db
      .select()
      .from(receipts)
      .where(and(...conds))
      .orderBy(desc(receipts.date), desc(receipts.systemEntryDate))
      .limit(1000);
  }

  async get(companyId: string, id: string, tx: Tx = this.db) {
    const [r] = await tx
      .select()
      .from(receipts)
      .where(and(eq(receipts.companyId, companyId), eq(receipts.id, id)));
    if (!r) throw notFound('Recibo');
    const lines = await tx
      .select({
        id: receiptLines.id,
        documentId: receiptLines.documentId,
        amount: receiptLines.amount,
        fullNumber: documents.fullNumber,
        date: documents.date,
        grossTotal: documents.grossTotal,
        documentType: documents.documentType,
      })
      .from(receiptLines)
      .innerJoin(documents, eq(documents.id, receiptLines.documentId))
      .where(eq(receiptLines.receiptId, id));
    const [credit] = await tx.select().from(customerCredits).where(eq(customerCredits.receiptId, id));
    const creditsUsed = await tx
      .select({ id: customerCreditMoves.id, creditId: customerCreditMoves.creditId, amount: customerCreditMoves.amount, status: customerCreditMoves.status })
      .from(customerCreditMoves)
      .where(and(eq(customerCreditMoves.receiptId, id), eq(customerCreditMoves.kind, 'USE')));
    /** Dinheiro efetivamente recebido: liquidado − compensado + excesso */
    const received = dec(r.amount).minus(r.creditUsed).plus(r.excessAmount);
    const [cheque] = await tx.select().from(cheques).where(eq(cheques.originId, id));
    const [account] = r.accountId
      ? await tx.select({ code: treasuryAccounts.code, name: treasuryAccounts.name }).from(treasuryAccounts).where(eq(treasuryAccounts.id, r.accountId))
      : [];
    return { ...r, lines, received: s2(received), credit: credit ?? null, creditsUsed, cheque: cheque ?? null, account: account ?? null };
  }

  // ───── créditos do cliente (valores recebidos a mais) ─────

  /** Créditos do cliente, com o que já foi compensado ou devolvido */
  async credits(companyId: string, customerId?: string, onlyOpen = false) {
    const conds: SQL[] = [eq(customerCredits.companyId, companyId), eq(customerCredits.status, 'N')];
    if (customerId) conds.push(eq(customerCredits.customerId, customerId));
    const rows = await this.db
      .select({ credit: customerCredits, receiptNumber: receipts.fullNumber, customerName: customers.name })
      .from(customerCredits)
      .leftJoin(receipts, eq(receipts.id, customerCredits.receiptId))
      .innerJoin(customers, eq(customers.id, customerCredits.customerId))
      .where(and(...conds))
      .orderBy(customerCredits.date);
    const ids = rows.map((r) => r.credit.id);
    const moves = ids.length
      ? await this.db
          .select({ move: customerCreditMoves, receiptNumber: receipts.fullNumber })
          .from(customerCreditMoves)
          .leftJoin(receipts, eq(receipts.id, customerCreditMoves.receiptId))
          .where(and(inArray(customerCreditMoves.creditId, ids), eq(customerCreditMoves.status, 'N')))
          .orderBy(customerCreditMoves.date)
      : [];
    return rows
      .map((r) => ({
        ...r.credit,
        receiptNumber: r.receiptNumber,
        customerName: r.customerName,
        moves: moves.filter((m) => m.move.creditId === r.credit.id).map((m) => ({ ...m.move, receiptNumber: m.receiptNumber })),
      }))
      .filter((c) => !onlyOpen || dec(c.openAmount).gt(0));
  }

  /** Devolve ao cliente (total ou parcialmente) um crédito: saída de tesouraria e débito na conta corrente */
  async refund(ctx: CompanyContext, user: AuthUser, creditId: string, input: RefundInput) {
    if (!PAYMENT_METHODS[input.paymentMethod] || input.paymentMethod === 'CS') throw bad('Meio de pagamento inválido para a devolução');
    return withTx(this.db, undefined, async (tx) => {
      const [c] = await tx
        .select()
        .from(customerCredits)
        .where(and(eq(customerCredits.companyId, ctx.companyId), eq(customerCredits.id, creditId)))
        .for('update');
      if (!c || c.status !== 'N') throw notFound('Crédito do cliente');
      const amount = dec(input.amount);
      if (amount.lte(0)) throw bad('Valor inválido');
      if (amount.gt(c.openAmount)) throw bad(`O crédito disponível é ${dec(c.openAmount).toFixed(2)} €`);
      const date = input.date || todayIso();
      if (date > todayIso()) throw bad('A data não pode ser futura');
      if (date < c.date) throw bad('A devolução não pode ser anterior ao crédito');
      const [cust] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, c.customerId));
      const [m] = await tx
        .insert(customerCreditMoves)
        .values({
          companyId: ctx.companyId,
          creditId: c.id,
          customerId: c.customerId,
          kind: 'REFUND',
          date,
          amount: s2(amount),
          paymentMethod: input.paymentMethod,
          accountId: input.accountId ?? null,
          notes: input.notes ?? '',
          createdBy: user.id,
        })
        .returning();
      await tx
        .update(customerCredits)
        .set({ openAmount: s2(dec(c.openAmount).minus(amount)) })
        .where(eq(customerCredits.id, c.id));
      await this.treasury.record(tx, {
        companyId: ctx.companyId,
        date,
        amount: amount.neg(),
        description: `Devolução de valor recebido a mais · ${cust?.name ?? ''}`,
        paymentMethod: input.paymentMethod,
        accountId: input.accountId,
        originType: 'CUSTOMER_CREDIT',
        originId: m.id,
        reference: 'Devolução',
        category: 'Devolução a clientes',
        userId: user.id,
      });
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'REFUND', entity: 'customer_credit', entityId: c.id, data: { amount: s2(amount) } }, tx);
      return m;
    });
  }

  /** Anula uma devolução (repõe o crédito e estorna a tesouraria) */
  async cancelRefund(ctx: CompanyContext, user: AuthUser, moveId: string) {
    return withTx(this.db, undefined, async (tx) => {
      const [m] = await tx
        .select()
        .from(customerCreditMoves)
        .where(and(eq(customerCreditMoves.companyId, ctx.companyId), eq(customerCreditMoves.id, moveId)))
        .for('update');
      if (!m || m.kind !== 'REFUND' || m.status !== 'N') throw notFound('Devolução');
      const [c] = await tx.select().from(customerCredits).where(eq(customerCredits.id, m.creditId)).for('update');
      await tx
        .update(customerCredits)
        .set({ openAmount: s2(dec(c.openAmount).plus(m.amount)) })
        .where(eq(customerCredits.id, c.id));
      await tx.update(customerCreditMoves).set({ status: 'A' }).where(eq(customerCreditMoves.id, m.id));
      await this.treasury.reverse(tx, ctx.companyId, 'CUSTOMER_CREDIT', m.id, user.id);
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CANCEL', entity: 'customer_credit_refund', entityId: m.id, data: {} }, tx);
      return { ok: true };
    });
  }

  /** Documentos em aberto do cliente (faturas/ND por pagar e créditos de NC por utilizar). */
  openDocuments(companyId: string, customerId: string) {
    return this.db
      .select({
        id: documents.id,
        fullNumber: documents.fullNumber,
        documentType: documents.documentType,
        date: documents.date,
        dueDate: documents.dueDate,
        grossTotal: documents.grossTotal,
        openAmount: documents.openAmount,
      })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.customerId, customerId), eq(documents.status, 'N'), inArray(documents.documentType, ['FT', 'ND', 'NC'])))
      .orderBy(documents.date)
      .then((rows) => rows.filter((r) => !dec(r.openAmount).isZero()));
  }

  async issue(ctx: CompanyContext, user: AuthUser, input: IssueReceiptInput, outer?: Tx) {
    if (!input.lines?.length) throw bad('Selecione os documentos a liquidar');
    if (!PAYMENT_METHODS[input.paymentMethod]) throw bad('Meio de pagamento inválido');
    return withTx(this.db, outer, async (tx) => {
      const seriesCond = input.seriesId
        ? and(eq(documentSeries.id, input.seriesId), eq(documentSeries.companyId, ctx.companyId))
        : and(eq(documentSeries.companyId, ctx.companyId), eq(documentSeries.documentType, 'RC'), eq(documentSeries.active, true));
      const [series] = await tx.select().from(documentSeries).where(seriesCond).orderBy(desc(documentSeries.isDefault)).limit(1).for('update');
      if (!series || series.documentType !== 'RC') throw bad('Não existe série de recibos ativa');
      if (!series.active) throw bad(`A série ${series.code} está inativa ou finalizada`);
      if (!series.validationCode && config.fiscalStrict) throw bad(`A série ${series.code} não tem código de validação AT`);

      const today = todayIso();
      const date = input.date || today;
      if (date > today) throw bad('A data do recibo não pode ser futura');
      if (series.lastDate && date < series.lastDate) throw bad(`A data não pode ser anterior à do último recibo da série (${series.lastDate})`);

      const [customer] = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.companyId, ctx.companyId), eq(customers.id, input.customerId)));
      if (!customer) throw notFound('Cliente');

      const ids = input.lines.map((l) => l.documentId);
      if (new Set(ids).size !== ids.length) throw bad('Documento repetido no recibo');
      const docs = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.companyId, ctx.companyId), inArray(documents.id, ids)))
        .for('update');
      const docMap = new Map(docs.map((d) => [d.id, d]));
      let total = new Decimal(0);
      const prepared = input.lines.map((l) => {
        const d = docMap.get(l.documentId);
        if (!d) throw notFound('Documento');
        if (d.customerId !== customer.id) throw bad(`${d.fullNumber} é de outro cliente`);
        if (d.status !== 'N') throw bad(`${d.fullNumber} está anulado`);
        const open = dec(d.openAmount);
        let amount = dec(l.amount);
        if (d.documentType === 'NC') {
          // crédito: valor negativo, limitado ao crédito disponível
          amount = amount.abs().neg();
          if (amount.lt(open)) throw bad(`${d.fullNumber}: crédito disponível ${open.abs().toFixed(2)} €`);
        } else {
          if (amount.lte(0)) throw bad(`${d.fullNumber}: valor inválido`);
          if (amount.gt(open)) throw bad(`${d.fullNumber}: valor superior ao pendente (${open.toFixed(2)} €)`);
        }
        total = total.plus(amount);
        return { d, amount };
      });
      if (total.lte(0)) throw bad('O total do recibo tem de ser positivo');

      // créditos anteriores do cliente usados por compensação
      const creditReq = (input.credits ?? []).filter((c) => !dec(c.amount).isZero());
      if (new Set(creditReq.map((c) => c.creditId)).size !== creditReq.length) throw bad('Crédito repetido no recibo');
      const creditRows = creditReq.length
        ? await tx
            .select()
            .from(customerCredits)
            .where(
              and(
                eq(customerCredits.companyId, ctx.companyId),
                inArray(
                  customerCredits.id,
                  creditReq.map((c) => c.creditId),
                ),
              ),
            )
            .for('update')
        : [];
      let creditUsed = new Decimal(0);
      const creditsPrepared = creditReq.map((c) => {
        const row = creditRows.find((x) => x.id === c.creditId);
        if (!row || row.status !== 'N') throw notFound('Crédito do cliente');
        if (row.customerId !== customer.id) throw bad('O crédito é de outro cliente');
        const amount = dec(c.amount);
        if (amount.lt(0)) throw bad('Valor de crédito inválido');
        if (amount.gt(row.openAmount)) throw bad(`Crédito disponível: ${dec(row.openAmount).toFixed(2)} €`);
        creditUsed = creditUsed.plus(amount);
        return { row, amount };
      });
      if (creditUsed.gt(total)) throw bad('O crédito usado não pode ser superior ao valor liquidado');
      const excess = dec(input.excessAmount || 0);
      if (excess.lt(0)) throw bad('Valor em excesso inválido');
      if (excess.gt(0) && (!customer.taxId || customer.taxId === FINAL_CONSUMER_TAX_ID))
        throw bad('O consumidor final não identificado não pode ficar com valor a crédito: devolva o troco ou identifique o cliente');
      // dinheiro que entra: liquidado − compensado + excesso
      const cash = total.minus(creditUsed).plus(excess);
      if (cash.isZero() && input.paymentMethod !== 'CS') input.paymentMethod = 'CS';
      if (cash.gt(0) && input.paymentMethod === 'CS') throw bad('Indique o meio de pagamento do valor recebido');
      if (excess.gt(0) && creditUsed.gt(0)) throw bad('Não pode usar créditos anteriores e deixar novo crédito no mesmo recibo');
      // cartões passam a Multibanco; transferência e Multibanco com o banco; numerário e cheques na caixa
      const pay = cash.gt(0) ? await this.treasury.paymentAccount(tx, ctx.companyId, input.paymentMethod, input.accountId) : { method: input.paymentMethod, accountId: null };
      input.paymentMethod = pay.method;
      if (pay.method === 'CH' && (!input.cheque?.bank?.trim() || !input.cheque?.number?.trim() || !input.cheque?.date)) throw bad('Indique o banco, o número e a data do cheque');

      const number = series.nextNumber;
      const fullNumber = buildFullNumber('RC', series.code, number);
      let systemEntryDate = new Date(Math.floor(Date.now() / 1000) * 1000);
      if (series.lastSystemEntry && systemEntryDate < series.lastSystemEntry) systemEntryDate = new Date(series.lastSystemEntry.getTime() + 1000);

      const [r] = await tx
        .insert(receipts)
        .values({
          companyId: ctx.companyId,
          seriesId: series.id,
          number,
          fullNumber,
          atcud: buildAtcud(series.validationCode ?? '0', number),
          date,
          systemEntryDate,
          customerId: customer.id,
          customerName: customer.name,
          customerTaxId: customer.taxId || FINAL_CONSUMER_TAX_ID,
          paymentMethod: input.paymentMethod,
          accountId: pay.accountId,
          amount: s2(total),
          excessAmount: s2(excess),
          creditUsed: s2(creditUsed),
          notes: input.notes ?? '',
          createdBy: user.id,
        })
        .returning();
      for (const c of creditsPrepared) {
        await tx.insert(customerCreditMoves).values({
          companyId: ctx.companyId,
          creditId: c.row.id,
          customerId: customer.id,
          kind: 'USE',
          receiptId: r.id,
          date,
          amount: s2(c.amount),
          paymentMethod: 'CS',
          createdBy: user.id,
        });
        await tx
          .update(customerCredits)
          .set({ openAmount: s2(dec(c.row.openAmount).minus(c.amount)) })
          .where(eq(customerCredits.id, c.row.id));
      }
      if (excess.gt(0))
        await tx.insert(customerCredits).values({
          companyId: ctx.companyId,
          customerId: customer.id,
          receiptId: r.id,
          date,
          amount: s2(excess),
          openAmount: s2(excess),
          notes: `Valor recebido a mais no ${fullNumber}`,
          createdBy: user.id,
        });
      await tx.insert(receiptLines).values(prepared.map((p) => ({ receiptId: r.id, documentId: p.d.id, amount: s2(p.amount) })));
      for (const p of prepared) {
        await tx
          .update(documents)
          .set({ openAmount: s2(dec(p.d.openAmount).minus(p.amount)) })
          .where(eq(documents.id, p.d.id));
      }
      await tx
        .update(documentSeries)
        .set({ nextNumber: number + 1, lastDate: date, lastSystemEntry: systemEntryDate })
        .where(eq(documentSeries.id, series.id));
      const mv = await this.treasury.record(tx, {
        companyId: ctx.companyId,
        date,
        amount: cash,
        description: `${fullNumber} · ${customer.name}${input.paymentMethod === 'CH' ? ` · cheque ${input.cheque!.number.trim()}` : ''}${excess.gt(0) ? ` (inclui ${excess.toFixed(2)} € a crédito)` : ''}`,
        paymentMethod: input.paymentMethod,
        accountId: pay.accountId,
        originType: 'RECEIPT',
        originId: r.id,
        reference: fullNumber,
        category: 'Recebimento de clientes',
        userId: user.id,
      });
      if (input.paymentMethod === 'CH' && cash.gt(0))
        await this.treasury.registerCheque(tx, {
          companyId: ctx.companyId,
          originType: 'RECEIPT',
          originId: r.id,
          originNumber: fullNumber,
          movementId: mv?.id,
          customerId: customer.id,
          customerName: customer.name,
          amount: cash,
          receivedDate: date,
          cheque: input.cheque,
        });
      await this.audit.log(
        {
          companyId: ctx.companyId,
          userId: user.id,
          action: 'ISSUE',
          entity: 'receipt',
          entityId: r.id,
          data: { fullNumber, amount: s2(total), excess: s2(excess), creditUsed: s2(creditUsed) },
        },
        tx,
      );
      return this.get(ctx.companyId, r.id, tx);
    });
  }

  async cancel(ctx: CompanyContext, user: AuthUser, id: string, reason: string, outer?: Tx) {
    if (!reason?.trim()) throw bad('Indique o motivo da anulação');
    return withTx(this.db, outer, async (tx) => {
      const [r] = await tx
        .select()
        .from(receipts)
        .where(and(eq(receipts.companyId, ctx.companyId), eq(receipts.id, id)))
        .for('update');
      if (!r) throw notFound('Recibo');
      if (r.status === 'A') throw bad('O recibo já está anulado');
      // crédito criado por este recibo: só se anula se ainda não foi usado nem devolvido
      const [created] = await tx
        .select()
        .from(customerCredits)
        .where(and(eq(customerCredits.receiptId, id), eq(customerCredits.status, 'N')))
        .for('update');
      if (created) {
        if (!dec(created.openAmount).eq(created.amount))
          throw bad('O valor recebido a mais neste recibo já foi compensado ou devolvido: anule primeiro esse recibo ou essa devolução');
        await tx.update(customerCredits).set({ status: 'A', openAmount: '0' }).where(eq(customerCredits.id, created.id));
      }
      // créditos usados por este recibo: são repostos
      const used = await tx
        .select()
        .from(customerCreditMoves)
        .where(and(eq(customerCreditMoves.receiptId, id), eq(customerCreditMoves.kind, 'USE'), eq(customerCreditMoves.status, 'N')));
      for (const u of used) {
        const [c] = await tx.select().from(customerCredits).where(eq(customerCredits.id, u.creditId)).for('update');
        await tx
          .update(customerCredits)
          .set({ openAmount: s2(dec(c.openAmount).plus(u.amount)) })
          .where(eq(customerCredits.id, c.id));
        await tx.update(customerCreditMoves).set({ status: 'A' }).where(eq(customerCreditMoves.id, u.id));
      }
      const lines = await tx.select().from(receiptLines).where(eq(receiptLines.receiptId, id));
      for (const l of lines) {
        const [d] = await tx.select().from(documents).where(eq(documents.id, l.documentId)).for('update');
        await tx
          .update(documents)
          .set({ openAmount: s2(dec(d.openAmount).plus(l.amount)) })
          .where(eq(documents.id, d.id));
      }
      await this.treasury.reverse(tx, ctx.companyId, 'RECEIPT', id, user.id);
      await tx
        .update(receipts)
        .set({ status: 'A', cancelReason: reason.trim().slice(0, 200), cancelledAt: new Date() })
        .where(eq(receipts.id, id));
      await this.audit.log({ companyId: ctx.companyId, userId: user.id, action: 'CANCEL', entity: 'receipt', entityId: id, data: { reason } }, tx);
      return this.get(ctx.companyId, id, tx);
    });
  }
}
