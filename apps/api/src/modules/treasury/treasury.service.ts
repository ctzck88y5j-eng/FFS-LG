import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { bad, notFound } from '../../common/errors';
import { addDays, dec, likePattern, s2, todayIso } from '../../common/util';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { bankStatementLines, cashDeposits, cheques, documents, payrollRuns, purchaseDocuments, treasuryAccounts, treasuryMovements } from '../../database/schema';
import { parseCsv, parseNumber } from '../master-data/import';

export type TreasuryOrigin = 'RECEIPT' | 'CUSTOMER_CREDIT' | 'SALE' | 'SUPPLIER_PAYMENT' | 'PAYROLL' | 'TRANSFER' | 'MANUAL' | 'STATEMENT' | 'LOAN';

export interface RecordInput {
  companyId: string;
  date: string;
  /** Com sinal: + recebimento, − pagamento */
  amount: Decimal.Value;
  description: string;
  paymentMethod?: string | null;
  accountId?: string | null;
  originType: TreasuryOrigin;
  originId?: string | null;
  reference?: string;
  category?: string;
  userId?: string | null;
}

/** Dados de um cheque recebido */
export interface ChequeInput {
  bank: string;
  number: string;
  date: string;
}

export interface DepositInput {
  date?: string;
  /** Banco onde se deposita */
  accountId: string;
  movementIds?: string[];
  chequeIds?: string[];
  bankReference?: string;
  notes?: string;
}

export interface AccountDto {
  code: string;
  name: string;
  type?: 'BANK' | 'CASH';
  iban?: string;
  swift?: string;
  openingBalance?: string;
  openingDate?: string | null;
  isDefault?: boolean;
  active?: boolean;
}

/** Tolerância (dias) na conciliação automática entre extrato e movimentos */
const MATCH_DAYS = 5;

const dayDiff = (a: string, b: string) => Math.abs(new Date(a + 'T00:00:00Z').getTime() - new Date(b + 'T00:00:00Z').getTime()) / 86_400_000;

/** Converte datas DD-MM-AAAA, DD/MM/AAAA ou AAAA-MM-DD para ISO */
export function parseDate(v: string): string | null {
  const s = (v ?? '').trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

@Injectable()
export class TreasuryService {
  constructor(@InjectDb() private readonly db: Database) {}

  // ───────────── contas ─────────────

  /** Garante que a empresa tem uma conta de caixa e uma bancária. */
  async ensureAccounts(tx: Tx, companyId: string) {
    const rows = await tx.select().from(treasuryAccounts).where(eq(treasuryAccounts.companyId, companyId));
    if (rows.length) return rows;
    return tx
      .insert(treasuryAccounts)
      .values([
        { companyId, code: 'CX', name: 'Caixa', type: 'CASH' },
        { companyId, code: 'BCO', name: 'Banco (conta à ordem)', type: 'BANK', isDefault: true },
      ])
      .returning();
  }

  async accounts(companyId: string) {
    await this.ensureAccounts(this.db, companyId);
    const rows = await this.db
      .select({
        account: treasuryAccounts,
        movements: sql<string>`coalesce((select sum(amount) from treasury_movements m where m.account_id = "treasury_accounts"."id"), 0)`,
        unreconciled: sql<number>`(select count(*)::int from treasury_movements m where m.account_id = "treasury_accounts"."id" and not m.reconciled)`,
        pendingLines: sql<number>`(select count(*)::int from bank_statement_lines b where b.account_id = "treasury_accounts"."id" and b.matched_movement_id is null)`,
      })
      .from(treasuryAccounts)
      .where(eq(treasuryAccounts.companyId, companyId))
      .orderBy(desc(treasuryAccounts.isDefault), treasuryAccounts.code);
    return rows.map((r) => ({ ...r.account, balance: s2(dec(r.account.openingBalance).plus(dec(r.movements))), unreconciled: r.unreconciled, pendingLines: r.pendingLines }));
  }

  async getAccount(companyId: string, id: string, tx: Tx = this.db) {
    const [a] = await tx
      .select()
      .from(treasuryAccounts)
      .where(and(eq(treasuryAccounts.companyId, companyId), eq(treasuryAccounts.id, id)));
    if (!a) throw notFound('Conta');
    return a;
  }

  async saveAccount(companyId: string, id: string | null, dto: AccountDto) {
    return this.db.transaction(async (tx) => {
      if (dto.isDefault) await tx.update(treasuryAccounts).set({ isDefault: false }).where(eq(treasuryAccounts.companyId, companyId));
      const values = { ...dto, iban: (dto.iban ?? '').replace(/\s+/g, '').toUpperCase(), openingDate: dto.openingDate || null };
      if (id) {
        await this.getAccount(companyId, id, tx);
        const [a] = await tx.update(treasuryAccounts).set(values).where(eq(treasuryAccounts.id, id)).returning();
        return a;
      }
      const [a] = await tx
        .insert(treasuryAccounts)
        .values({ ...values, companyId })
        .returning();
      return a;
    });
  }

  /**
   * Meio e conta de um recebimento: cartões passam a Multibanco (MB); numerário e cheques entram na caixa
   * (os cheques ficam em carteira até ao depósito); transferência e Multibanco entram no banco indicado.
   */
  async paymentAccount(tx: Tx, companyId: string, method: string, accountId?: string | null) {
    const m = method === 'CC' || method === 'CD' ? 'MB' : method;
    if (m === 'NU' || m === 'CH') return { method: m, accountId: (await this.accountFor(tx, companyId, 'NU')).id };
    if ((m === 'TB' || m === 'MB') && accountId) {
      const a = await this.getAccount(companyId, accountId, tx);
      if (a.type !== 'BANK' || !a.active) throw bad(`Escolha um banco ativo para ${m === 'TB' ? 'a transferência' : 'o Multibanco'}`);
    }
    return { method: m, accountId: accountId ?? null };
  }

  /** Regista um cheque recebido (fica em carteira até entrar numa folha de depósito) */
  async registerCheque(
    tx: Tx,
    c: {
      companyId: string;
      originType: 'RECEIPT' | 'SALE';
      originId: string;
      originNumber: string;
      movementId?: string | null;
      customerId?: string | null;
      customerName: string;
      amount: Decimal.Value;
      receivedDate: string;
      cheque?: ChequeInput | null;
    },
  ) {
    const q = c.cheque;
    if (!q?.bank?.trim() || !q.number?.trim() || !q.date) throw bad('Indique o banco, o número e a data do cheque');
    if (q.date < addDays(c.receivedDate, -180)) throw bad('A data do cheque tem mais de 6 meses: o cheque já não pode ser apresentado');
    await tx.insert(cheques).values({
      companyId: c.companyId,
      originType: c.originType,
      originId: c.originId,
      originNumber: c.originNumber,
      movementId: c.movementId ?? null,
      customerId: c.customerId ?? null,
      customerName: c.customerName.slice(0, 200),
      bank: q.bank.trim().slice(0, 100),
      number: q.number.trim().slice(0, 40),
      chequeDate: q.date,
      receivedDate: c.receivedDate,
      amount: s2(dec(c.amount)),
    });
  }

  /** Conta a usar por omissão: numerário → caixa; restantes → banco predefinido. */
  async accountFor(tx: Tx, companyId: string, paymentMethod?: string | null) {
    const rows = (await this.ensureAccounts(tx, companyId)).filter((a) => a.active);
    if (!rows.length) throw bad('Não existe nenhuma conta de tesouraria ativa');
    const wantCash = paymentMethod === 'NU';
    return (
      rows.find((a) => (wantCash ? a.type === 'CASH' : a.type === 'BANK' && a.isDefault)) ??
      rows.find((a) => a.type === (wantCash ? 'CASH' : 'BANK')) ??
      rows.find((a) => a.isDefault) ??
      rows[0]
    );
  }

  // ───────────── movimentos ─────────────

  /** Regista um movimento de tesouraria (dentro da transação do documento que o origina). */
  async record(tx: Tx, m: RecordInput) {
    const amount = dec(m.amount);
    if (amount.isZero()) return null;
    // compensação de saldos (encontro de contas): não movimenta dinheiro
    if (m.paymentMethod === 'CS') return null;
    // cheques recebidos ficam na caixa (em carteira) até serem depositados
    const method = m.paymentMethod === 'CH' && amount.gt(0) ? 'NU' : m.paymentMethod;
    const account = m.accountId ? await this.getAccount(m.companyId, m.accountId, tx) : await this.accountFor(tx, m.companyId, method);
    const [row] = await tx
      .insert(treasuryMovements)
      .values({
        companyId: m.companyId,
        accountId: account.id,
        date: m.date,
        description: m.description.slice(0, 200),
        amount: s2(amount),
        category: m.category ?? '',
        paymentMethod: m.paymentMethod ?? null,
        originType: m.originType,
        originId: m.originId ?? null,
        reference: (m.reference ?? '').slice(0, 100),
        createdBy: m.userId ?? null,
      })
      .returning();
    return row;
  }

  /**
   * Anula os movimentos de uma origem: apaga os que ainda não foram conciliados
   * e estorna (movimento simétrico) os já conciliados com o extrato.
   */
  async reverse(tx: Tx, companyId: string, originType: TreasuryOrigin, originId: string, userId?: string | null) {
    const rows = await tx
      .select()
      .from(treasuryMovements)
      .where(and(eq(treasuryMovements.companyId, companyId), eq(treasuryMovements.originType, originType), eq(treasuryMovements.originId, originId)));
    const dep = rows.find((r) => r.depositId);
    if (dep) {
      const [d] = await tx.select({ n: cashDeposits.fullNumber }).from(cashDeposits).where(eq(cashDeposits.id, dep.depositId!));
      throw bad(`Este valor já foi depositado (folha de depósito ${d?.n ?? ''}): anule primeiro o depósito`);
    }
    // cheque em carteira deste documento fica anulado
    await tx
      .update(cheques)
      .set({ status: 'A' })
      .where(and(eq(cheques.companyId, companyId), eq(cheques.originId, originId), eq(cheques.status, 'C')));
    for (const r of rows) {
      if (!r.reconciled) {
        await tx.update(bankStatementLines).set({ matchedMovementId: null }).where(eq(bankStatementLines.matchedMovementId, r.id));
        await tx.delete(treasuryMovements).where(eq(treasuryMovements.id, r.id));
      } else {
        await tx.insert(treasuryMovements).values({
          companyId,
          accountId: r.accountId,
          date: todayIso(),
          description: `Estorno: ${r.description}`.slice(0, 200),
          amount: s2(dec(r.amount).neg()),
          category: r.category,
          paymentMethod: r.paymentMethod,
          originType: 'MANUAL',
          originId: null,
          reference: r.reference,
          createdBy: userId ?? null,
        });
      }
    }
  }

  async movements(companyId: string, f: { accountId?: string; from?: string; to?: string; q?: string; reconciled?: string }) {
    const conds: SQL[] = [eq(treasuryMovements.companyId, companyId)];
    if (f.accountId) conds.push(eq(treasuryMovements.accountId, f.accountId));
    if (f.to) conds.push(lte(treasuryMovements.date, f.to));
    if (f.q) conds.push(ilike(treasuryMovements.description, likePattern(f.q)));
    if (f.reconciled === '0') conds.push(eq(treasuryMovements.reconciled, false));
    if (f.reconciled === '1') conds.push(eq(treasuryMovements.reconciled, true));
    const rows = await this.db
      .select({ m: treasuryMovements, accountCode: treasuryAccounts.code, opening: treasuryAccounts.openingBalance })
      .from(treasuryMovements)
      .innerJoin(treasuryAccounts, eq(treasuryAccounts.id, treasuryMovements.accountId))
      .where(and(...conds))
      .orderBy(asc(treasuryMovements.date), asc(treasuryMovements.createdAt))
      .limit(5000);
    // saldo acumulado (apenas quando é pedida uma conta e não há pesquisa)
    let bal = f.accountId && rows[0] ? dec(rows[0].opening) : null;
    const out = rows.map((r) => {
      if (bal && !f.q && !f.reconciled) bal = bal.plus(r.m.amount);
      return { ...r.m, accountCode: r.accountCode, balance: bal && !f.q && !f.reconciled ? s2(bal) : null };
    });
    return (f.from ? out.filter((r) => r.date >= f.from!) : out).reverse();
  }

  async createManual(companyId: string, userId: string, dto: { accountId: string; date?: string; description: string; amount: string; category?: string; reference?: string }) {
    return this.db.transaction(async (tx) => {
      await this.getAccount(companyId, dto.accountId, tx);
      if (dec(dto.amount).isZero()) throw bad('Valor não pode ser zero');
      return this.record(tx, { ...dto, companyId, date: dto.date || todayIso(), originType: 'MANUAL', userId });
    });
  }

  async deleteManual(companyId: string, id: string) {
    return this.db.transaction(async (tx) => {
      const [m] = await tx
        .select()
        .from(treasuryMovements)
        .where(and(eq(treasuryMovements.companyId, companyId), eq(treasuryMovements.id, id)));
      if (!m) throw notFound('Movimento');
      if (!['MANUAL', 'STATEMENT', 'TRANSFER'].includes(m.originType)) throw bad('Este movimento resulta de um documento: anule o documento de origem');
      if (m.reconciled) throw bad('Movimento conciliado: desfaça primeiro a conciliação');
      if (m.originType === 'TRANSFER' && m.originId) throw bad('Movimento de uma folha de depósito: anule o depósito em Tesouraria › Folha de caixa e depósitos');
      const ids = m.transferId
        ? (await tx.select({ id: treasuryMovements.id }).from(treasuryMovements).where(eq(treasuryMovements.transferId, m.transferId))).map((r) => r.id)
        : [m.id];
      if (m.transferId) {
        const [{ n }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(treasuryMovements)
          .where(and(inArray(treasuryMovements.id, ids), eq(treasuryMovements.reconciled, true)));
        if (n > 0) throw bad('A outra parte da transferência está conciliada');
      }
      await tx.update(bankStatementLines).set({ matchedMovementId: null }).where(inArray(bankStatementLines.matchedMovementId, ids));
      await tx.delete(treasuryMovements).where(inArray(treasuryMovements.id, ids));
      return { ok: true };
    });
  }

  async transfer(companyId: string, userId: string, dto: { fromAccountId: string; toAccountId: string; amount: string; date?: string; description?: string }) {
    if (dto.fromAccountId === dto.toAccountId) throw bad('Escolha contas diferentes');
    const amount = dec(dto.amount);
    if (amount.lte(0)) throw bad('Valor tem de ser positivo');
    return this.db.transaction(async (tx) => {
      const from = await this.getAccount(companyId, dto.fromAccountId, tx);
      const to = await this.getAccount(companyId, dto.toAccountId, tx);
      const transferId = randomUUID();
      const date = dto.date || todayIso();
      const desc = dto.description || `Transferência ${from.code} → ${to.code}`;
      const base = { companyId, date, originType: 'TRANSFER' as const, userId, category: 'Transferência' };
      const a = await this.record(tx, { ...base, accountId: from.id, amount: amount.neg(), description: desc });
      const b = await this.record(tx, { ...base, accountId: to.id, amount, description: desc });
      await tx
        .update(treasuryMovements)
        .set({ transferId })
        .where(inArray(treasuryMovements.id, [a!.id, b!.id]));
      return { transferId };
    });
  }

  // ───────────── extratos e conciliação ─────────────

  /**
   * Importa um extrato em CSV. Colunas reconhecidas:
   * data (ou data valor/data movimento), descrição, valor (ou débito + crédito), saldo.
   */
  async importStatement(companyId: string, accountId: string, csv: string) {
    await this.getAccount(companyId, accountId);
    const rows = parseCsv(csv);
    if (!rows.length) throw bad('O ficheiro não tem linhas');
    const pick = (r: Record<string, string>, ...keys: string[]) => keys.map((k) => r[k]).find((v) => v != null && v !== '') ?? '';
    const batch = randomUUID();
    const errors: string[] = [];
    const values: Array<typeof bankStatementLines.$inferInsert> = [];
    rows.forEach((r, i) => {
      const date = parseDate(pick(r, 'data', 'datamovimento', 'datalancamento', 'datavalor', 'date'));
      let amount: Decimal | null = null;
      const val = pick(r, 'valor', 'montante', 'amount', 'importancia');
      if (val) amount = dec(parseNumber(val));
      else {
        const debit = pick(r, 'debito', 'debit', 'saida', 'saidas');
        const credit = pick(r, 'credito', 'credit', 'entrada', 'entradas');
        if (debit || credit) amount = dec(parseNumber(credit || '0')).minus(dec(parseNumber(debit || '0')).abs());
      }
      if (!date || !amount || amount.isNaN()) {
        errors.push(`Linha ${i + 2}: data ou valor inválidos`);
        return;
      }
      const balance = pick(r, 'saldo', 'saldocontabilistico', 'saldodisponivel', 'balance');
      values.push({
        companyId,
        accountId,
        date,
        description: (pick(r, 'descricao', 'descritivo', 'movimento', 'description', 'designacao') || '—').slice(0, 300),
        amount: s2(amount),
        balance: balance ? s2(parseNumber(balance)) : null,
        importBatch: batch,
      });
    });
    if (values.length) await this.db.insert(bankStatementLines).values(values);
    const matched = await this.autoMatch(companyId, accountId);
    return { imported: values.length, matched, errors };
  }

  /** Concilia automaticamente: mesmo valor e data até ±5 dias (a mais próxima). */
  async autoMatch(companyId: string, accountId: string) {
    return this.db.transaction(async (tx) => {
      const lines = await tx
        .select()
        .from(bankStatementLines)
        .where(and(eq(bankStatementLines.companyId, companyId), eq(bankStatementLines.accountId, accountId), isNull(bankStatementLines.matchedMovementId)))
        .orderBy(bankStatementLines.date);
      const moves = await tx
        .select()
        .from(treasuryMovements)
        .where(and(eq(treasuryMovements.accountId, accountId), eq(treasuryMovements.reconciled, false)));
      const used = new Set<string>();
      let matched = 0;
      for (const l of lines) {
        const candidates = moves
          .filter((m) => !used.has(m.id) && dec(m.amount).eq(dec(l.amount)) && dayDiff(m.date, l.date) <= MATCH_DAYS)
          .sort((a, b) => dayDiff(a.date, l.date) - dayDiff(b.date, l.date));
        const m = candidates[0];
        if (!m) continue;
        used.add(m.id);
        await tx.update(bankStatementLines).set({ matchedMovementId: m.id }).where(eq(bankStatementLines.id, l.id));
        await tx.update(treasuryMovements).set({ reconciled: true }).where(eq(treasuryMovements.id, m.id));
        matched++;
      }
      return matched;
    });
  }

  async statementLines(companyId: string, accountId: string, pendingOnly: boolean) {
    const conds: SQL[] = [eq(bankStatementLines.companyId, companyId), eq(bankStatementLines.accountId, accountId)];
    if (pendingOnly) conds.push(isNull(bankStatementLines.matchedMovementId));
    return this.db
      .select({ line: bankStatementLines, movementDescription: treasuryMovements.description, movementDate: treasuryMovements.date })
      .from(bankStatementLines)
      .leftJoin(treasuryMovements, eq(treasuryMovements.id, bankStatementLines.matchedMovementId))
      .where(and(...conds))
      .orderBy(desc(bankStatementLines.date))
      .limit(2000)
      .then((rows) => rows.map((r) => ({ ...r.line, movementDescription: r.movementDescription, movementDate: r.movementDate })));
  }

  /** Sugestões de movimentos para uma linha de extrato (mesmo valor primeiro, depois por proximidade de data). */
  async suggestions(companyId: string, lineId: string) {
    const [l] = await this.db
      .select()
      .from(bankStatementLines)
      .where(and(eq(bankStatementLines.companyId, companyId), eq(bankStatementLines.id, lineId)));
    if (!l) throw notFound('Linha de extrato');
    const moves = await this.db
      .select()
      .from(treasuryMovements)
      .where(
        and(
          eq(treasuryMovements.accountId, l.accountId),
          eq(treasuryMovements.reconciled, false),
          gte(treasuryMovements.date, addDays(l.date, -60)),
          lte(treasuryMovements.date, addDays(l.date, 60)),
        ),
      );
    return moves
      .map((m) => ({ ...m, sameAmount: dec(m.amount).eq(dec(l.amount)), days: dayDiff(m.date, l.date) }))
      .sort((a, b) => Number(b.sameAmount) - Number(a.sameAmount) || a.days - b.days)
      .slice(0, 20);
  }

  async match(companyId: string, lineId: string, movementId: string) {
    return this.db.transaction(async (tx) => {
      const [l] = await tx
        .select()
        .from(bankStatementLines)
        .where(and(eq(bankStatementLines.companyId, companyId), eq(bankStatementLines.id, lineId)))
        .for('update');
      if (!l) throw notFound('Linha de extrato');
      if (l.matchedMovementId) throw bad('Linha já conciliada');
      const [m] = await tx
        .select()
        .from(treasuryMovements)
        .where(and(eq(treasuryMovements.companyId, companyId), eq(treasuryMovements.id, movementId)))
        .for('update');
      if (!m) throw notFound('Movimento');
      if (m.accountId !== l.accountId) throw bad('O movimento é de outra conta');
      if (m.reconciled) throw bad('Movimento já conciliado');
      if (!dec(m.amount).eq(dec(l.amount))) throw bad(`Valores diferentes (${s2(m.amount)} vs ${s2(l.amount)}). Registe a diferença com um movimento manual.`);
      await tx.update(bankStatementLines).set({ matchedMovementId: m.id }).where(eq(bankStatementLines.id, l.id));
      await tx.update(treasuryMovements).set({ reconciled: true }).where(eq(treasuryMovements.id, m.id));
      return { ok: true };
    });
  }

  async unmatch(companyId: string, lineId: string) {
    return this.db.transaction(async (tx) => {
      const [l] = await tx
        .select()
        .from(bankStatementLines)
        .where(and(eq(bankStatementLines.companyId, companyId), eq(bankStatementLines.id, lineId)));
      if (!l) throw notFound('Linha de extrato');
      if (l.matchedMovementId) await tx.update(treasuryMovements).set({ reconciled: false }).where(eq(treasuryMovements.id, l.matchedMovementId));
      await tx.update(bankStatementLines).set({ matchedMovementId: null }).where(eq(bankStatementLines.id, l.id));
      return { ok: true };
    });
  }

  /** Cria um movimento a partir de uma linha do extrato (comissões, juros, débitos diretos...) e concilia. */
  async createFromLine(companyId: string, userId: string, lineId: string, category: string) {
    return this.db.transaction(async (tx) => {
      const [l] = await tx
        .select()
        .from(bankStatementLines)
        .where(and(eq(bankStatementLines.companyId, companyId), eq(bankStatementLines.id, lineId)))
        .for('update');
      if (!l) throw notFound('Linha de extrato');
      if (l.matchedMovementId) throw bad('Linha já conciliada');
      const m = await this.record(tx, {
        companyId,
        accountId: l.accountId,
        date: l.date,
        amount: l.amount,
        description: l.description,
        category,
        originType: 'STATEMENT',
        originId: l.id,
        userId,
      });
      await tx.update(treasuryMovements).set({ reconciled: true }).where(eq(treasuryMovements.id, m!.id));
      await tx.update(bankStatementLines).set({ matchedMovementId: m!.id }).where(eq(bankStatementLines.id, l.id));
      return m;
    });
  }

  async deleteStatementLine(companyId: string, lineId: string) {
    await this.unmatch(companyId, lineId);
    await this.db.delete(bankStatementLines).where(and(eq(bankStatementLines.companyId, companyId), eq(bankStatementLines.id, lineId)));
    return { ok: true };
  }

  // ───────────── previsão ─────────────

  /**
   * Previsão de tesouraria por semana: saldo atual + recebimentos de clientes (por vencimento)
   * − pagamentos a fornecedores (por vencimento) − salários (último processamento, no fim de cada mês).
   * Valores vencidos entram na semana corrente.
   */
  // ───────────── cheques em carteira e folhas de depósito ─────────────

  /** Cheques recebidos: em carteira (C), depositados (D), anulados (A) ou todos */
  async cheques(companyId: string, status = 'C') {
    const conds: SQL[] = [eq(cheques.companyId, companyId)];
    if (status !== 'ALL') conds.push(eq(cheques.status, status));
    return this.db
      .select({ c: cheques, depositNumber: cashDeposits.fullNumber })
      .from(cheques)
      .leftJoin(cashDeposits, eq(cashDeposits.id, cheques.depositId))
      .where(and(...conds))
      .orderBy(asc(cheques.chequeDate), asc(cheques.createdAt))
      .limit(2000)
      .then((rows) => rows.map((r) => ({ ...r.c, depositNumber: r.depositNumber })));
  }

  /**
   * Folha de caixa de um dia: numerário recebido e ainda não depositado, cheques do dia e cheques em carteira
   * com data até esse dia (os pré-datados aparecem à parte, só para informação).
   */
  async depositSheet(companyId: string, date = todayIso(), cashAccountId?: string) {
    const accs = (await this.ensureAccounts(this.db, companyId)).filter((a) => a.active);
    const cash = accs.find((a) => a.id === cashAccountId) ?? accs.find((a) => a.type === 'CASH');
    if (!cash) throw bad('Não existe nenhuma conta de caixa');
    const money = await this.db
      .select()
      .from(treasuryMovements)
      .where(
        and(
          eq(treasuryMovements.companyId, companyId),
          eq(treasuryMovements.accountId, cash.id),
          eq(treasuryMovements.paymentMethod, 'NU'),
          isNull(treasuryMovements.depositId),
          sql`${treasuryMovements.amount} > 0`,
          lte(treasuryMovements.date, date),
          inArray(treasuryMovements.originType, ['RECEIPT', 'SALE']),
        ),
      )
      .orderBy(asc(treasuryMovements.date), asc(treasuryMovements.createdAt));
    const all = await this.cheques(companyId, 'C');
    return {
      date,
      cashAccount: { id: cash.id, code: cash.code, name: cash.name },
      cash: money,
      cheques: all.filter((c) => c.chequeDate <= date),
      predated: all.filter((c) => c.chequeDate > date),
    };
  }

  async deposits(companyId: string, f: { from?: string; to?: string } = {}) {
    const conds: SQL[] = [eq(cashDeposits.companyId, companyId)];
    if (f.from) conds.push(gte(cashDeposits.date, f.from));
    if (f.to) conds.push(lte(cashDeposits.date, f.to));
    return this.db
      .select({ d: cashDeposits, bank: treasuryAccounts.name })
      .from(cashDeposits)
      .innerJoin(treasuryAccounts, eq(treasuryAccounts.id, cashDeposits.accountId))
      .where(and(...conds))
      .orderBy(desc(cashDeposits.date), desc(cashDeposits.number))
      .limit(1000)
      .then((rows) => rows.map((r) => ({ ...r.d, bank: r.bank })));
  }

  async deposit(companyId: string, id: string, tx: Tx = this.db) {
    const [r] = await tx
      .select({ d: cashDeposits, bank: treasuryAccounts.name, iban: treasuryAccounts.iban })
      .from(cashDeposits)
      .innerJoin(treasuryAccounts, eq(treasuryAccounts.id, cashDeposits.accountId))
      .where(and(eq(cashDeposits.companyId, companyId), eq(cashDeposits.id, id)));
    if (!r) throw notFound('Depósito');
    const cash = await tx
      .select()
      .from(treasuryMovements)
      .where(and(eq(treasuryMovements.depositId, id), eq(treasuryMovements.paymentMethod, 'NU')))
      .orderBy(asc(treasuryMovements.date));
    const chq = await tx.select().from(cheques).where(eq(cheques.depositId, id)).orderBy(asc(cheques.chequeDate));
    return { ...r.d, bank: r.bank, iban: r.iban, cash, cheques: chq };
  }

  /** Regista a folha de depósito: o numerário e os cheques escolhidos passam da caixa para o banco */
  async createDeposit(companyId: string, userId: string, dto: DepositInput) {
    return this.db.transaction(async (tx) => {
      const date = dto.date || todayIso();
      if (date > todayIso()) throw bad('A data do depósito não pode ser futura');
      const bank = await this.getAccount(companyId, dto.accountId, tx);
      if (bank.type !== 'BANK' || !bank.active) throw bad('Escolha o banco onde vai depositar');
      const mIds = [...new Set(dto.movementIds ?? [])];
      const cIds = [...new Set(dto.chequeIds ?? [])];
      if (!mIds.length && !cIds.length) throw bad('Escolha o numerário e/ou os cheques a depositar');
      const moves = mIds.length
        ? await tx
            .select()
            .from(treasuryMovements)
            .where(and(eq(treasuryMovements.companyId, companyId), inArray(treasuryMovements.id, mIds)))
            .for('update')
        : [];
      const chqs = cIds.length
        ? await tx
            .select()
            .from(cheques)
            .where(and(eq(cheques.companyId, companyId), inArray(cheques.id, cIds)))
            .for('update')
        : [];
      if (moves.length !== mIds.length || chqs.length !== cIds.length) throw notFound('Valor a depositar');
      let cashAccountId: string | null = null;
      for (const m of moves) {
        if (m.depositId) throw bad(`${m.reference || m.description} já foi depositado`);
        if (m.paymentMethod !== 'NU' || dec(m.amount).lte(0)) throw bad(`${m.reference || m.description} não é numerário recebido`);
        if (m.date > date) throw bad(`${m.reference || m.description} é posterior à data do depósito`);
        if (cashAccountId && cashAccountId !== m.accountId) throw bad('O numerário tem de ser todo da mesma caixa');
        cashAccountId = m.accountId;
      }
      const chqMoves = new Map<string, (typeof moves)[number]>();
      for (const c of chqs) {
        if (c.status !== 'C') throw bad(`O cheque ${c.number} não está em carteira`);
        if (c.chequeDate > date) throw bad(`O cheque ${c.number} é pré-datado para ${c.chequeDate}: só pode ser depositado a partir dessa data`);
        if (c.movementId) {
          const [m] = await tx.select().from(treasuryMovements).where(eq(treasuryMovements.id, c.movementId)).for('update');
          if (m) {
            if (cashAccountId && cashAccountId !== m.accountId) throw bad('Os valores têm de estar todos na mesma caixa');
            cashAccountId = m.accountId;
            chqMoves.set(c.id, m);
          }
        }
      }
      if (!cashAccountId) cashAccountId = (await this.accountFor(tx, companyId, 'NU')).id;
      const cashAmount = moves.reduce((a, m) => a.plus(m.amount), new Decimal(0));
      const chequesAmount = chqs.reduce((a, c) => a.plus(c.amount), new Decimal(0));
      const total = cashAmount.plus(chequesAmount);
      const year = date.slice(0, 4);
      const [{ n }] = (await tx.execute(sql`select coalesce(max(number), 0) + 1 n from cash_deposits where company_id = ${companyId} and full_number like ${`DEP ${year}/%`}`))
        .rows as Array<{ n: number }>;
      const fullNumber = `DEP ${year}/${n}`;
      const [d] = await tx
        .insert(cashDeposits)
        .values({
          companyId,
          number: Number(n),
          fullNumber,
          date,
          accountId: bank.id,
          cashAccountId,
          cashAmount: s2(cashAmount),
          chequesAmount: s2(chequesAmount),
          total: s2(total),
          bankReference: (dto.bankReference ?? '').trim().slice(0, 100),
          notes: dto.notes ?? '',
          createdBy: userId,
        })
        .returning();
      if (mIds.length) await tx.update(treasuryMovements).set({ depositId: d.id }).where(inArray(treasuryMovements.id, mIds));
      const cm = [...chqMoves.values()].map((m) => m.id);
      if (cm.length) await tx.update(treasuryMovements).set({ depositId: d.id }).where(inArray(treasuryMovements.id, cm));
      if (cIds.length) await tx.update(cheques).set({ status: 'D', depositId: d.id }).where(inArray(cheques.id, cIds));
      // transferência caixa → banco
      const desc = `Depósito ${fullNumber}: ${cashAmount.gt(0) ? `numerário ${cashAmount.toFixed(2)} €` : ''}${cashAmount.gt(0) && chqs.length ? ' + ' : ''}${chqs.length ? `${chqs.length} cheque(s) ${chequesAmount.toFixed(2)} €` : ''}`;
      for (const [acc, amt] of [
        [cashAccountId, total.neg()],
        [bank.id, total],
      ] as const) {
        await tx.insert(treasuryMovements).values({
          companyId,
          accountId: acc,
          date,
          description: desc.slice(0, 200),
          amount: s2(amt),
          category: 'Depósitos',
          originType: 'TRANSFER',
          originId: d.id,
          transferId: d.id,
          reference: fullNumber,
          createdBy: userId,
        });
      }
      return this.deposit(companyId, d.id, tx);
    });
  }

  /** Anula a folha de depósito: o numerário e os cheques voltam à caixa / à carteira */
  async cancelDeposit(companyId: string, id: string) {
    return this.db.transaction(async (tx) => {
      const [d] = await tx
        .select()
        .from(cashDeposits)
        .where(and(eq(cashDeposits.companyId, companyId), eq(cashDeposits.id, id)))
        .for('update');
      if (!d) throw notFound('Depósito');
      if (d.status === 'A') throw bad('O depósito já está anulado');
      const tm = await tx
        .select()
        .from(treasuryMovements)
        .where(and(eq(treasuryMovements.originType, 'TRANSFER'), eq(treasuryMovements.originId, id)));
      if (tm.some((m) => m.reconciled)) throw bad('O depósito já está conciliado com o extrato: desfaça primeiro a conciliação');
      await tx.delete(treasuryMovements).where(inArray(treasuryMovements.id, tm.map((m) => m.id).concat('00000000-0000-0000-0000-000000000000')));
      await tx.update(treasuryMovements).set({ depositId: null }).where(eq(treasuryMovements.depositId, id));
      await tx.update(cheques).set({ status: 'C', depositId: null }).where(eq(cheques.depositId, id));
      await tx.update(cashDeposits).set({ status: 'A', cancelledAt: new Date() }).where(eq(cashDeposits.id, id));
      return this.deposit(companyId, id, tx);
    });
  }

  async forecast(companyId: string, weeks = 12) {
    const accounts = await this.accounts(companyId);
    const balance = accounts.filter((a) => a.active).reduce((s, a) => s.plus(a.balance), new Decimal(0));
    const today = todayIso();
    const dow = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7; // segunda = 0
    const start = addDays(today, -dow);
    const end = addDays(start, weeks * 7 - 1);

    const receivables = await this.db
      .select({ id: documents.id, fullNumber: documents.fullNumber, name: documents.customerName, dueDate: documents.dueDate, date: documents.date, open: documents.openAmount })
      .from(documents)
      .where(
        and(
          eq(documents.companyId, companyId),
          eq(documents.status, 'N'),
          inArray(documents.documentType, ['FT', 'ND']),
          ne(documents.openAmount, '0'),
          lte(sql`coalesce(${documents.dueDate}, ${documents.date})`, end),
        ),
      );
    const payables = await this.db
      .select({
        id: purchaseDocuments.id,
        fullNumber: purchaseDocuments.fullNumber,
        name: purchaseDocuments.supplierName,
        dueDate: purchaseDocuments.dueDate,
        date: purchaseDocuments.date,
        open: purchaseDocuments.openAmount,
      })
      .from(purchaseDocuments)
      .where(
        and(
          eq(purchaseDocuments.companyId, companyId),
          eq(purchaseDocuments.status, 'N'),
          eq(purchaseDocuments.documentType, 'VFT'),
          ne(purchaseDocuments.openAmount, '0'),
          lte(sql`coalesce(${purchaseDocuments.dueDate}, ${purchaseDocuments.date})`, end),
        ),
      );
    const [lastRun] = await this.db
      .select()
      .from(payrollRuns)
      .where(and(eq(payrollRuns.companyId, companyId), ne(payrollRuns.status, 'DRAFT')))
      .orderBy(desc(payrollRuns.year), desc(payrollRuns.month))
      .limit(1);

    const buckets = Array.from({ length: weeks }, (_, i) => ({
      week: i + 1,
      from: addDays(start, i * 7),
      to: addDays(start, i * 7 + 6),
      inflow: new Decimal(0),
      outflow: new Decimal(0),
      items: [] as Array<{ kind: string; label: string; date: string; amount: string }>,
    }));
    const bucketOf = (d: string) => buckets[Math.max(0, Math.min(weeks - 1, Math.floor(dayDiff(d < start ? start : d, start) / 7)))];
    for (const r of receivables) {
      const d = r.dueDate ?? r.date;
      const b = bucketOf(d);
      b.inflow = b.inflow.plus(r.open);
      b.items.push({ kind: 'Cliente', label: `${r.fullNumber} · ${r.name}`, date: d, amount: s2(r.open) });
    }
    for (const p of payables) {
      const d = p.dueDate ?? p.date;
      const b = bucketOf(d);
      b.outflow = b.outflow.plus(p.open);
      b.items.push({ kind: 'Fornecedor', label: `${p.fullNumber} · ${p.name}`, date: d, amount: s2(dec(p.open).neg()) });
    }
    if (lastRun) {
      // salários estimados: último processamento (líquido + TSU + IRS) no último dia de cada mês do horizonte
      const monthly = dec(lastRun.netTotal).plus(lastRun.irsTotal).plus(lastRun.ssTotal).plus(lastRun.employerSsTotal);
      for (let d = start; d <= end; d = addDays(d, 1)) {
        if (addDays(d, 1).slice(8) === '01' && d >= today) {
          const b = bucketOf(d);
          b.outflow = b.outflow.plus(monthly);
          b.items.push({ kind: 'Salários', label: `Salários + TSU + IRS (estimativa ${lastRun.month}/${lastRun.year})`, date: d, amount: s2(monthly.neg()) });
        }
      }
    }
    let running = balance;
    return {
      openingBalance: s2(balance),
      weeks: buckets.map((b) => {
        running = running.plus(b.inflow).minus(b.outflow);
        return { ...b, inflow: s2(b.inflow), outflow: s2(b.outflow), closing: s2(running), items: b.items.sort((x, y) => x.date.localeCompare(y.date)) };
      }),
    };
  }
}
