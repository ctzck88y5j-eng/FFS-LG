import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, eq, sql } from 'drizzle-orm';
import type { AuthUser, CompanyContext } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { addDays, dec, s2, todayIso } from '../../common/util';
import { type Database, InjectDb, type Tx } from '../../database/database.module';
import { documents, receipts, stockMovements, supplierPayments } from '../../database/schema';
import { InventoryService } from '../inventory/inventory.service';
import { PurchasesService } from '../purchases/purchases.service';
import { DocumentsService, type IssueDocumentInput, type ShipAddress } from '../sales/documents.service';
import { isMovement, type DocumentType } from '../sales/fiscal/document-types';
import { ReceiptsService } from '../sales/receipts.service';
import { SimulationService } from '../simulation/simulation.service';

/**
 * Correções guiadas. Cada assistente compõe operações normais (anular, emitir, acertar) numa só
 * transação, que é sempre simulada primeiro (commit = false) para mostrar o que vai mudar.
 * Nada aqui contorna as regras fiscais: um documento errado é anulado ou creditado, nunca alterado.
 */

export interface LineInput {
  productId: string;
  description?: string;
  quantity: string;
  unitPrice?: string;
  discountPct?: string;
  discount2Pct?: string;
}

export interface InvoiceFix {
  documentId: string;
  /** cancel: anula o documento · credit: emite nota de crédito total */
  mode: 'cancel' | 'credit';
  reason: string;
  /** Documento de substituição (opcional) */
  replacement?: { customerId?: string; date?: string; paymentMethod?: string; notes?: string; lines: LineInput[] } | null;
}

export interface ReceiptFix {
  receiptId: string;
  reason: string;
  /** Novo recibo: para outro cliente ou o mesmo com outro valor/data. Sem isto, só anula. */
  reissue?: { customerId: string; amount?: string; date?: string; paymentMethod?: string; accountId?: string | null; documentIds?: string[] } | null;
}

export interface StockFix {
  warehouseId: string;
  reason: string;
  lines: Array<{ productId: string; counted: string }>;
}

export interface DuplicateFix {
  kind: 'receipt' | 'supplier_payment';
  id: string;
  reason: string;
}

export interface GuideFix {
  documentId: string;
  reason: string;
  /** Sem substituição: anula a guia e a mercadoria volta ao armazém */
  replacement?: { customerId?: string; shipTo?: ShipAddress | null; vehiclePlate?: string; movementStartTime?: string | null; lines?: LineInput[] } | null;
}

export interface DeliveryFix {
  documentId: string;
  status: 'PENDING' | 'IN_TRANSIT' | 'DELIVERED' | 'FAILED';
  notes?: string;
}

export interface CheckItem {
  id: string;
  label: string;
  detail: string;
  amount?: string;
  link?: string;
  fix?: { wizard: string; params: Record<string, unknown> };
}
export interface Check {
  code: string;
  area: 'Vendas' | 'Compras' | 'Logística' | 'Stocks' | 'Tesouraria' | 'RH';
  severity: 'high' | 'medium' | 'low';
  title: string;
  hint: string;
  items: CheckItem[];
}

type Row = Record<string, any>;

@Injectable()
export class CorrectionsService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly sim: SimulationService,
    private readonly docs: DocumentsService,
    private readonly receipts: ReceiptsService,
    private readonly purchases: PurchasesService,
    private readonly inventory: InventoryService,
  ) {}

  // ───────────────────────── verificação ─────────────────────────

  async checks(companyId: string): Promise<Check[]> {
    const q = async (query: ReturnType<typeof sql>): Promise<Row[]> => {
      const r: any = await this.db.execute(query);
      return r.rows ?? r;
    };
    const today = todayIso();
    const out: Check[] = [];
    const push = (c: Check) => c.items.length && out.push(c);

    // Stock negativo
    const neg = await q(sql`
      select l.product_id, l.warehouse_id, l.quantity, p.code, p.description, p.unit, w.code as wh
      from stock_levels l join products p on p.id = l.product_id join warehouses w on w.id = l.warehouse_id
      where l.company_id = ${companyId} and l.quantity < 0 order by p.code`);
    push({
      code: 'NEG_STOCK',
      area: 'Stocks',
      severity: 'high',
      title: 'Artigos com stock negativo',
      hint: 'Normalmente falta registar uma entrada (compra, devolução) ou a contagem está errada. Faça uma contagem e acerte o saldo.',
      items: neg.map((r) => ({
        id: `${r.product_id}|${r.warehouse_id}`,
        label: `${r.code} · ${r.description}`,
        detail: `${r.wh}: ${dec(r.quantity).toString()} ${r.unit}`,
        fix: { wizard: 'stock', params: { warehouseId: r.warehouse_id, productId: r.product_id } },
      })),
    });

    // Recibos possivelmente duplicados
    const dupRc = await q(sql`
      select distinct on (b.id) b.id, b.full_number, b.date::text as date, b.amount, b.customer_name, a.full_number as twin
      from receipts a join receipts b on b.company_id = a.company_id and b.customer_id = a.customer_id and b.amount = a.amount
        and b.id <> a.id and b.status = 'N' and a.status = 'N' and abs(b.date - a.date) <= 3 and (b.created_at, b.id) > (a.created_at, a.id)
      where a.company_id = ${companyId} order by b.id, a.created_at`);
    push({
      code: 'DUP_RECEIPT',
      area: 'Vendas',
      severity: 'high',
      title: 'Recibos possivelmente duplicados',
      hint: 'Mesmo cliente, mesmo valor, com até 3 dias de diferença. Se o recebimento foi um só, anule o recibo a mais.',
      items: dupRc.map((r) => ({
        id: r.id,
        label: `${r.full_number} · ${r.customer_name}`,
        detail: `Igual a ${r.twin} · ${r.date}`,
        amount: s2(r.amount),
        link: `/vendas/recibos?id=${r.id}`,
        fix: { wizard: 'duplicate', params: { kind: 'receipt', id: r.id } },
      })),
    });

    // Pagamentos a fornecedores possivelmente duplicados
    const dupPay = await q(sql`
      select distinct on (b.id) b.id, b.full_number, b.date::text as date, b.amount, b.supplier_name, a.full_number as twin
      from supplier_payments a join supplier_payments b on b.company_id = a.company_id and b.supplier_id = a.supplier_id and b.amount = a.amount
        and b.id <> a.id and b.status = 'N' and a.status = 'N' and abs(b.date - a.date) <= 3 and (b.created_at, b.id) > (a.created_at, a.id)
      where a.company_id = ${companyId} order by b.id, a.created_at`);
    push({
      code: 'DUP_PAYMENT',
      area: 'Compras',
      severity: 'high',
      title: 'Pagamentos a fornecedores possivelmente duplicados',
      hint: 'Mesmo fornecedor e valor em poucos dias. Confirme no extrato bancário antes de anular.',
      items: dupPay.map((r) => ({
        id: r.id,
        label: `${r.full_number} · ${r.supplier_name}`,
        detail: `Igual a ${r.twin} · ${r.date}`,
        amount: s2(r.amount),
        link: `/compras/pagamentos?id=${r.id}`,
        fix: { wizard: 'duplicate', params: { kind: 'supplier_payment', id: r.id } },
      })),
    });

    // Guias entregues (ou com mais de 5 dias) por faturar
    const guides = await q(sql`
      select d.id, d.full_number, d.date::text as date, d.customer_name, d.gross_total, d.delivery_status
      from documents d where d.company_id = ${companyId} and d.document_type in ('GT','GR') and d.status = 'N' and d.customer_id is not null
        and (d.delivery_status = 'DELIVERED' or d.date <= ${addDays(today, -5)}::date) order by d.date`);
    push({
      code: 'GUIDE_NOT_INVOICED',
      area: 'Logística',
      severity: 'medium',
      title: 'Guias por faturar',
      hint: 'Mercadoria entregue (ou guia com mais de 5 dias) sem fatura. A fatura feita a partir da guia não volta a mexer no stock.',
      items: guides.map((r) => ({
        id: r.id,
        label: `${r.full_number} · ${r.customer_name}`,
        detail: `${r.date} · ${r.delivery_status === 'DELIVERED' ? 'entregue' : 'por entregar'}`,
        amount: s2(r.gross_total),
        link: `/vendas/documentos/${r.id}`,
        fix: { wizard: 'invoice-guides', params: { documentIds: [r.id] } },
      })),
    });

    // Guias sem código AT
    const noAt = await q(sql`
      select d.id, d.full_number, d.date::text as date, d.customer_name, d.movement_start_time
      from documents d where d.company_id = ${companyId} and d.document_type in ('GT','GR','GA','GD') and d.status <> 'A' and d.at_doc_code_id is null
      order by d.date`);
    push({
      code: 'GUIDE_NO_AT',
      area: 'Logística',
      severity: 'high',
      title: 'Guias sem código de comunicação à AT',
      hint: 'A guia tem de ser comunicada à AT antes do início do transporte. Comunique-a no Portal das Finanças e registe o código na guia.',
      items: noAt.map((r) => ({
        id: r.id,
        label: `${r.full_number} · ${r.customer_name}`,
        detail: `Início do transporte: ${r.movement_start_time ? new Date(r.movement_start_time).toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon' }) : r.date}`,
        link: `/vendas/documentos/${r.id}`,
      })),
    });

    // Entregas paradas ou falhadas
    const stuck = await q(sql`
      select d.id, d.full_number, d.customer_name, d.delivery_status, d.movement_start_time
      from documents d where d.company_id = ${companyId} and d.document_type in ('GT','GR','GA','GD') and d.status <> 'A'
        and (d.delivery_status = 'FAILED'
          or (d.delivery_status = 'IN_TRANSIT' and d.movement_start_time < now() - interval '2 days')
          or (d.delivery_status = 'PENDING' and d.movement_start_time < now() - interval '1 day'))
      order by d.movement_start_time`);
    push({
      code: 'DELIVERY_STUCK',
      area: 'Logística',
      severity: 'medium',
      title: 'Entregas paradas ou falhadas',
      hint: 'Atualize o estado. Numa entrega falhada pode anular a guia (a mercadoria volta ao armazém) ou emitir uma nova guia corrigida.',
      items: stuck.map((r) => ({
        id: r.id,
        label: `${r.full_number} · ${r.customer_name}`,
        detail:
          r.delivery_status === 'FAILED' ? 'Entrega falhada' : r.delivery_status === 'IN_TRANSIT' ? 'Em trânsito há mais de 2 dias' : 'Por expedir, com início já ultrapassado',
        link: `/vendas/documentos/${r.id}`,
        fix: { wizard: r.delivery_status === 'FAILED' ? 'guide' : 'delivery', params: { documentId: r.id } },
      })),
    });

    // Créditos de notas de crédito por utilizar
    const credits = await q(sql`
      select d.id, d.full_number, d.customer_name, d.open_amount, d.customer_id from documents d
      where d.company_id = ${companyId} and d.document_type = 'NC' and d.status = 'N' and d.open_amount < 0 order by d.date`);
    push({
      code: 'UNUSED_CREDIT',
      area: 'Vendas',
      severity: 'low',
      title: 'Notas de crédito com crédito por utilizar',
      hint: 'Use o crédito num recibo do cliente (abate faturas em aberto) ou devolva o valor.',
      items: credits.map((r) => ({
        id: r.id,
        label: `${r.full_number} · ${r.customer_name}`,
        detail: 'Crédito disponível',
        amount: s2(dec(r.open_amount).abs()),
        link: `/vendas/recibos/novo?customerId=${r.customer_id}`,
      })),
    });

    // Faturas vencidas há mais de 60 dias
    const overdue = await q(sql`
      select d.id, d.full_number, d.customer_name, d.open_amount, d.due_date::text as due from documents d
      where d.company_id = ${companyId} and d.document_type in ('FT','ND') and d.status = 'N' and d.open_amount > 0 and d.due_date < ${addDays(today, -60)}::date
      order by d.due_date`);
    push({
      code: 'OVERDUE',
      area: 'Vendas',
      severity: 'low',
      title: 'Faturas vencidas há mais de 60 dias',
      hint: 'Confirme se já foram pagas (recibo por emitir) ou contacte o cliente.',
      items: overdue.map((r) => ({
        id: r.id,
        label: `${r.full_number} · ${r.customer_name}`,
        detail: `Venceu a ${r.due}`,
        amount: s2(r.open_amount),
        link: `/vendas/documentos/${r.id}`,
      })),
    });

    // Movimentos bancários antigos por conciliar
    const unrec = await q(sql`
      select m.id, m.date::text as date, m.description, m.amount, a.code from treasury_movements m join treasury_accounts a on a.id = m.account_id
      where m.company_id = ${companyId} and a.type = 'BANK' and not m.reconciled and m.date < ${addDays(today, -30)}::date order by m.date limit 100`);
    push({
      code: 'UNRECONCILED',
      area: 'Tesouraria',
      severity: 'low',
      title: 'Movimentos bancários por conciliar há mais de 30 dias',
      hint: 'Importe o extrato e concilie. Se o movimento não existe no banco, o documento que o originou pode estar errado.',
      items: unrec.map((r) => ({ id: r.id, label: `${r.code} · ${r.description}`, detail: r.date, amount: s2(r.amount), link: '/tesouraria' })),
    });

    // Colaboradores ativos sem IBAN
    const noIban = await q(sql`select e.id, e.number, e.name from employees e where e.company_id = ${companyId} and e.active and coalesce(e.iban, '') = '' order by e.number`);
    push({
      code: 'EMP_NO_IBAN',
      area: 'RH',
      severity: 'low',
      title: 'Colaboradores sem IBAN',
      hint: 'Sem IBAN o colaborador fica fora do ficheiro de transferências.',
      items: noIban.map((r) => ({ id: r.id, label: `${r.number} · ${r.name}`, detail: 'IBAN em falta', link: '/rh' })),
    });

    const order = { high: 0, medium: 1, low: 2 };
    return out.sort((a, b) => order[a.severity] - order[b.severity]);
  }

  // ───────────────────────── assistentes ─────────────────────────

  /** Fatura errada: anula ou credita e, opcionalmente, emite a fatura correta. */
  invoice(ctx: CompanyContext, user: AuthUser, dto: InvoiceFix, commit: boolean) {
    return this.sim.run(
      ctx.companyId,
      async (tx) => {
        const original = await this.docs.get(ctx.companyId, dto.documentId, tx);
        if (!['FT', 'FS', 'FR', 'ND'].includes(original.documentType)) throw bad('Este assistente corrige faturas e notas de débito');
        if (original.status !== 'N') throw bad(`${original.fullNumber} não está em estado normal`);
        const steps: string[] = [];
        const hadStock = await this.hasStock(tx, original.id);
        const fromGuide = !!original.origin && /^G[TR] /.test(original.origin.fullNumber);
        let reuseOrigin: string | null = null;

        if (dto.mode === 'cancel') {
          if (original.payments.some((p) => p.status === 'N')) throw bad('O documento tem recibos: anule primeiro os recibos ou use uma nota de crédito');
          await this.docs.cancel(ctx, user, original.id, dto.reason, tx);
          steps.push(`Anular ${original.fullNumber}`);
          reuseOrigin = original.originDocumentId;
        } else {
          const tpl = await this.docs.template(ctx.companyId, original.id, 'NC');
          if (!tpl.lines.length) throw bad('O documento já está totalmente creditado');
          const nc = await this.docs.issue(
            ctx,
            user,
            {
              documentType: 'NC',
              customerId: original.customerId,
              originDocumentId: original.id,
              reason: dto.reason,
              returnToStock: hadStock,
              warehouseId: original.warehouseId,
              lines: tpl.lines.map(line),
            },
            tx,
          );
          steps.push(`Emitir ${nc.fullNumber} (crédito total de ${original.fullNumber}${hadStock ? ', devolve o stock' : ''})`);
        }

        let replacement = null;
        if (dto.replacement?.lines?.length) {
          const input: IssueDocumentInput = {
            documentType: original.documentType as DocumentType,
            customerId: dto.replacement.customerId || original.customerId,
            date: dto.replacement.date,
            paymentMethod: dto.replacement.paymentMethod ?? original.paymentMethod ?? undefined,
            salespersonId: original.salespersonId,
            warehouseId: original.warehouseId,
            originDocumentId: reuseOrigin,
            notes: dto.replacement.notes ?? original.notes,
            // a substituição de uma fatura feita a partir de guia não volta a tirar stock
            noStock: !reuseOrigin && fromGuide,
            lines: dto.replacement.lines.map(line),
          };
          replacement = await this.docs.issue(ctx, user, input, tx);
          steps.push(`Emitir ${replacement.fullNumber} com os dados corretos`);
        }
        return { steps, replacementId: replacement?.id ?? null };
      },
      commit,
    );
  }

  /** Recibo errado: anula e, opcionalmente, emite o recibo correto (outro cliente, valor ou data). */
  receipt(ctx: CompanyContext, user: AuthUser, dto: ReceiptFix, commit: boolean) {
    return this.sim.run(
      ctx.companyId,
      async (tx) => {
        const old = await this.receipts.get(ctx.companyId, dto.receiptId, tx);
        await this.receipts.cancel(ctx, user, old.id, dto.reason, tx);
        const steps = [`Anular ${old.fullNumber} (as faturas voltam a ficar em aberto)`];
        let newId: string | null = null;
        if (dto.reissue) {
          const amount = dec(dto.reissue.amount ?? old.amount);
          if (amount.lte(0)) throw bad('Valor inválido');
          const open = await tx
            .select({ id: documents.id, fullNumber: documents.fullNumber, openAmount: documents.openAmount })
            .from(documents)
            .where(
              and(
                eq(documents.companyId, ctx.companyId),
                eq(documents.customerId, dto.reissue.customerId),
                eq(documents.status, 'N'),
                sql`${documents.documentType} in ('FT','ND')`,
                sql`${documents.openAmount} > 0`,
              ),
            )
            .orderBy(documents.dueDate, documents.date);
          // documentos escolhidos primeiro (pela ordem indicada); depois os mais antigos
          const chosen = dto.reissue.documentIds ?? [];
          for (const id of chosen) if (!open.some((d) => d.id === id)) throw bad('Um dos documentos escolhidos não está em aberto ou é de outro cliente');
          if (chosen.length) open.sort((a, b) => (chosen.includes(a.id) ? chosen.indexOf(a.id) : 1e6) - (chosen.includes(b.id) ? chosen.indexOf(b.id) : 1e6));
          let left = amount;
          const lines: Array<{ documentId: string; amount: string }> = [];
          for (const d of open) {
            if (left.lte(0)) break;
            const v = Decimal.min(left, dec(d.openAmount));
            lines.push({ documentId: d.id, amount: s2(v) });
            left = left.minus(v);
          }
          if (left.gt(0)) throw bad(`O cliente só tem ${s2(amount.minus(left))} € em aberto; o recibo não pode ser de ${s2(amount)} €`);
          const r = await this.receipts.issue(
            ctx,
            user,
            {
              customerId: dto.reissue.customerId,
              date: dto.reissue.date,
              paymentMethod: dto.reissue.paymentMethod ?? old.paymentMethod,
              accountId: dto.reissue.accountId,
              notes: `Substitui ${old.fullNumber}`,
              lines,
            },
            tx,
          );
          newId = r.id;
          steps.push(`Emitir ${r.fullNumber} de ${s2(amount)} € (liquida ${lines.length} documento(s))`);
        }
        return { steps, receiptId: newId };
      },
      commit,
    );
  }

  /** Acerto de stock por contagem (gera movimentos de inventário). */
  stock(ctx: CompanyContext, user: AuthUser, dto: StockFix, commit: boolean) {
    if (!dto.lines?.length) throw bad('Indique os artigos contados');
    return this.sim.run(
      ctx.companyId,
      async (tx) => {
        const steps: string[] = [];
        for (const l of dto.lines) {
          if (dec(l.counted).lt(0)) throw bad('A quantidade contada não pode ser negativa');
          const r = await this.inventory.manualMovement(
            ctx.companyId,
            user.id,
            {
              productId: l.productId,
              warehouseId: dto.warehouseId,
              type: 'ADJUST',
              quantity: l.counted,
              reference: 'Correção de stock',
              reason: 'Correção de registo',
              notes: dto.reason,
            },
            tx,
          );
          if (r.quantity !== '0') steps.push(`Acerto de ${dec(r.quantity).gt(0) ? '+' : ''}${dec(r.quantity).toString()}`);
        }
        if (!steps.length) throw bad('As quantidades contadas são iguais às do sistema: não há nada a acertar');
        return { steps };
      },
      commit,
    );
  }

  /** Recibo ou pagamento a fornecedor lançado em duplicado. */
  duplicate(ctx: CompanyContext, user: AuthUser, dto: DuplicateFix, commit: boolean) {
    return this.sim.run(
      ctx.companyId,
      async (tx) => {
        if (dto.kind === 'receipt') {
          const r = await this.receipts.cancel(ctx, user, dto.id, dto.reason, tx);
          return { steps: [`Anular ${r.fullNumber}`] };
        }
        const p = await this.purchases.cancelPayment(ctx, user, dto.id, dto.reason, tx);
        return { steps: [`Anular ${p.fullNumber}`] };
      },
      commit,
    );
  }

  /** Guia errada ou entrega falhada: anula e, opcionalmente, emite a guia correta. */
  guide(ctx: CompanyContext, user: AuthUser, dto: GuideFix, commit: boolean) {
    return this.sim.run(
      ctx.companyId,
      async (tx) => {
        const g = await this.docs.get(ctx.companyId, dto.documentId, tx);
        if (!isMovement(g.documentType)) throw bad('Este assistente corrige documentos de transporte');
        if (g.status === 'F') throw bad(`${g.fullNumber} já foi faturada: corrija primeiro a fatura`);
        if (g.deliveryStatus === 'DELIVERED') throw bad(`${g.fullNumber} foi entregue: a mercadoria já está no cliente. Corrija com a fatura ou uma nota de crédito.`);
        await this.docs.cancel(ctx, user, g.id, dto.reason, tx);
        const steps = [`Anular ${g.fullNumber} (a mercadoria volta ao armazém${g.toWarehouseId ? ' de origem' : ''})`];
        let newId: string | null = null;
        if (dto.replacement) {
          const r = dto.replacement;
          const lines = r.lines?.length
            ? r.lines.map(line)
            : g.lines.map((l) => line({ productId: l.productId!, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct }));
          const doc = await this.docs.issue(
            ctx,
            user,
            {
              documentType: g.documentType as DocumentType,
              customerId: r.customerId || g.customerId,
              supplierId: g.supplierId,
              originDocumentId: g.originDocumentId,
              warehouseId: g.warehouseId,
              toWarehouseId: g.toWarehouseId,
              salespersonId: g.salespersonId,
              shipFrom: (g.shipFrom as ShipAddress) ?? null,
              shipTo: r.shipTo ?? (r.customerId && r.customerId !== g.customerId ? null : ((g.shipTo as ShipAddress) ?? null)),
              vehiclePlate: r.vehiclePlate ?? g.vehiclePlate,
              movementStartTime: r.movementStartTime ?? null,
              notes: g.notes,
              lines,
            },
            tx,
          );
          newId = doc.id;
          steps.push(`Emitir ${doc.fullNumber} com os dados corretos (comunique-a à AT antes de sair)`);
        }
        return { steps, documentId: newId };
      },
      commit,
    );
  }

  /** Estado de entrega marcado por engano (ex.: "entregue" numa guia que não chegou). */
  delivery(ctx: CompanyContext, user: AuthUser, dto: DeliveryFix, commit: boolean) {
    return this.sim.run(
      ctx.companyId,
      async (tx) => {
        const d = await this.docs.updateDelivery(ctx, user, dto.documentId, { status: dto.status, notes: dto.notes }, tx);
        return { steps: [`Mudar o estado de ${d.fullNumber} para ${dto.status}`] };
      },
      commit,
    );
  }

  /** Fatura as guias indicadas (uma fatura por guia, com as quantidades da guia). */
  invoiceGuides(ctx: CompanyContext, user: AuthUser, dto: { documentIds: string[]; date?: string }, commit: boolean) {
    if (!dto.documentIds?.length) throw bad('Selecione as guias');
    return this.sim.run(
      ctx.companyId,
      async (tx) => {
        const steps: string[] = [];
        for (const id of dto.documentIds) {
          const g = await this.docs.get(ctx.companyId, id, tx);
          if (!['GT', 'GR'].includes(g.documentType)) throw bad(`${g.fullNumber} não é uma guia de transporte ou remessa`);
          const tpl = await this.docs.template(ctx.companyId, id, 'FT');
          const ft = await this.docs.issue(
            ctx,
            user,
            {
              documentType: 'FT',
              customerId: tpl.customerId,
              originDocumentId: id,
              salespersonId: tpl.salespersonId,
              warehouseId: tpl.warehouseId,
              date: dto.date,
              lines: tpl.lines.map(line),
            },
            tx,
          );
          steps.push(`Emitir ${ft.fullNumber} a partir de ${g.fullNumber} (${s2(ft.grossTotal)} €, sem movimento de stock)`);
        }
        return { steps };
      },
      commit,
    );
  }

  private async hasStock(tx: Tx, documentId: string) {
    const [r] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(stockMovements)
      .where(and(eq(stockMovements.documentId, documentId), sql`${stockMovements.type} <> 'CANCEL'`));
    return r.n > 0;
  }

  /** Recibos e pagamentos (para escolher no assistente). */
  async lookup(companyId: string, kind: string, id: string) {
    if (kind === 'receipt') {
      const [r] = await this.db
        .select()
        .from(receipts)
        .where(and(eq(receipts.companyId, companyId), eq(receipts.id, id)));
      if (!r) throw notFound('Recibo');
      return r;
    }
    const [p] = await this.db
      .select()
      .from(supplierPayments)
      .where(and(eq(supplierPayments.companyId, companyId), eq(supplierPayments.id, id)));
    if (!p) throw notFound('Pagamento');
    return p;
  }
}

const line = (l: {
  productId: string | null;
  description?: string;
  quantity: string;
  unitPrice?: string | null;
  discountPct?: string | null;
  discount2Pct?: string | null;
  exemptionCode?: string | null;
  originLineId?: string | null;
}) => {
  if (!l.productId) throw bad('Linha sem artigo');
  return {
    productId: l.productId,
    description: l.description,
    quantity: l.quantity,
    unitPrice: l.unitPrice ?? undefined,
    discountPct: l.discountPct ?? undefined,
    discount2Pct: l.discount2Pct ?? undefined,
    exemptionCode: l.exemptionCode ?? undefined,
    originLineId: l.originLineId ?? undefined,
  };
};
