import { Injectable } from '@nestjs/common';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { type Database, InjectDb } from '../../database/database.module';
import { chartAccounts, financeSettings } from '../../database/schema';

/**
 * Contabilidade (SNC) gerada a partir dos documentos do programa.
 *
 * Em vez de gravar lançamentos duplicados, o livro-razão é calculado em SQL a partir das fontes:
 * vendas, compras, tesouraria (recebimentos, pagamentos, movimentos), salários, regularizações de stock,
 * imobilizado e financiamentos, mais os lançamentos manuais. Fica sempre coerente com os documentos
 * (uma anulação desaparece da contabilidade) e é rápido porque agrega na base de dados.
 */

/** Plano de contas base (SNC). variablePct: parte variável do gasto, para o ponto de equilíbrio */
export const SNC: Array<[string, string, number?]> = [
  ['1', 'Meios financeiros líquidos'],
  ['11', 'Caixa'],
  ['12', 'Depósitos à ordem'],
  ['13', 'Outros depósitos bancários'],
  ['118', 'Transferências entre contas (transitória)'],
  ['2', 'Contas a receber e a pagar'],
  ['21', 'Clientes'],
  ['211', 'Clientes c/c'],
  ['22', 'Fornecedores'],
  ['221', 'Fornecedores c/c'],
  ['23', 'Pessoal'],
  ['231', 'Remunerações a pagar'],
  ['24', 'Estado e outros entes públicos'],
  ['241', 'Imposto sobre o rendimento (IRC)'],
  ['242', 'Retenção de impostos sobre rendimentos'],
  ['243', 'Imposto sobre o valor acrescentado (IVA)'],
  ['2432', 'IVA dedutível'],
  ['2433', 'IVA liquidado'],
  ['245', 'Contribuições para a Segurança Social'],
  ['25', 'Financiamentos obtidos'],
  ['251', 'Instituições de crédito e sociedades financeiras'],
  ['27', 'Outras contas a receber e a pagar'],
  ['2711', 'Fornecedores de investimentos'],
  ['278', 'Outros devedores e credores'],
  ['3', 'Inventários'],
  ['32', 'Mercadorias'],
  ['4', 'Investimentos'],
  ['43', 'Ativos fixos tangíveis'],
  ['432', 'Edifícios e outras construções'],
  ['433', 'Equipamento básico'],
  ['434', 'Equipamento de transporte'],
  ['435', 'Equipamento administrativo'],
  ['437', 'Outros ativos fixos tangíveis'],
  ['438', 'Depreciações acumuladas'],
  ['44', 'Ativos intangíveis'],
  ['442', 'Programas de computador'],
  ['448', 'Amortizações acumuladas'],
  ['5', 'Capital, reservas e resultados transitados'],
  ['51', 'Capital subscrito'],
  ['55', 'Reservas'],
  ['56', 'Resultados transitados'],
  ['6', 'Gastos'],
  ['61', 'Custo das mercadorias vendidas e matérias consumidas', 100],
  ['62', 'Fornecimentos e serviços externos', 25],
  ['621', 'Subcontratos', 100],
  ['622', 'Serviços especializados', 30],
  ['624', 'Energia e fluidos', 40],
  ['625', 'Deslocações, estadas e transportes', 60],
  ['626', 'Serviços diversos', 0],
  ['6261', 'Rendas e alugueres', 0],
  ['6262', 'Comunicação', 0],
  ['6263', 'Seguros', 0],
  ['6268', 'Outros serviços (inclui comissões bancárias)', 20],
  ['63', 'Gastos com o pessoal', 0],
  ['632', 'Remunerações do pessoal', 0],
  ['635', 'Encargos sobre remunerações', 0],
  ['64', 'Gastos de depreciação e de amortização', 0],
  ['642', 'Depreciações de ativos fixos tangíveis', 0],
  ['643', 'Amortizações de ativos intangíveis', 0],
  ['68', 'Outros gastos', 0],
  ['681', 'Impostos', 0],
  ['684', 'Perdas em inventários', 100],
  ['688', 'Outros gastos', 0],
  ['69', 'Gastos de financiamento', 0],
  ['691', 'Juros suportados', 0],
  ['7', 'Rendimentos'],
  ['71', 'Vendas'],
  ['711', 'Mercadorias'],
  ['72', 'Prestações de serviços'],
  ['78', 'Outros rendimentos'],
  ['784', 'Ganhos em inventários'],
  ['788', 'Outros rendimentos'],
  ['79', 'Juros, dividendos e outros rendimentos similares'],
  ['8', 'Resultados'],
  ['81', 'Resultado líquido do período'],
  ['812', 'Imposto estimado para o período'],
];

/** Categoria de movimento de tesouraria → conta (pode ser alterado no plano de contas) */
export const DEFAULT_CATEGORY_ACCOUNTS: Record<string, string> = {
  'Recebimento de clientes': '211',
  'Vendas a pronto': '211',
  'Pagamento a fornecedores': '221',
  Salários: '231',
  'Fornecimentos e serviços': '622',
  'Impostos e Segurança Social': '24',
  IVA: '243',
  'Comissões bancárias': '6268',
  Rendas: '6261',
  Seguros: '6263',
  Comunicações: '6262',
  Energia: '624',
  Combustíveis: '624',
  Deslocações: '625',
  Transferência: '118',
  Financiamento: '251',
  'Prestação de financiamento': '251',
  Juros: '691',
  Capital: '51',
  Investimentos: '2711',
};

export type Period = { from?: string | null; to: string };
export type LedgerRow = { acc: string; debit: number; credit: number };
const n = (v: unknown) => Number(v) || 0;
export const r2 = (v: number) => Math.round(v * 100) / 100;

@Injectable()
export class LedgerService {
  constructor(@InjectDb() private readonly db: Database) {}

  async rows<T = any>(q: SQL) {
    return (await this.db.execute(q)).rows as T[];
  }

  /** Cria o plano de contas base e os parâmetros na primeira utilização */
  async ensure(companyId: string) {
    const [{ c }] = await this.rows<{ c: number }>(sql`select count(*)::int c from chart_accounts where company_id = ${companyId}`);
    if (c < SNC.length)
      await this.db
        .insert(chartAccounts)
        .values(SNC.map(([code, name, v]) => ({ companyId, code, name, variablePct: v == null ? null : String(v) })))
        .onConflictDoNothing();
    await this.db.insert(financeSettings).values({ companyId }).onConflictDoNothing();
    const [s] = await this.db.select().from(financeSettings).where(eq(financeSettings.companyId, companyId));
    return s;
  }

  async chart(companyId: string) {
    await this.ensure(companyId);
    return this.db
      .select()
      .from(chartAccounts)
      .where(and(eq(chartAccounts.companyId, companyId)))
      .orderBy(chartAccounts.code);
  }

  async settings(companyId: string) {
    const s = await this.ensure(companyId);
    return { ...s, categoryAccounts: { ...DEFAULT_CATEGORY_ACCOUNTS, ...s.categoryAccounts } };
  }

  /**
   * O livro-razão completo como subconsulta SQL, com as colunas:
   * dt, jr (diário), ref, src, src_id, acc (conta), debit, credit, descr, fam (família), dept (departamento), sup (fornecedor), cc (centro de custo)
   */
  async ledgerSql(companyId: string, p: Period): Promise<SQL> {
    const s = await this.settings(companyId);
    const cats = Object.entries(s.categoryAccounts);
    const catValues = cats.length
      ? sql.join(
          cats.map(([k, v]) => sql`(${k}::text, ${v}::text)`),
          sql`, `,
        )
      : sql`(''::text, '278'::text)`;
    const c = companyId;
    const to = p.to;
    const from = p.from ?? '1900-01-01';
    const between = (col: SQL) => sql`${col} between ${from}::date and ${to}::date`;
    const NUL = sql`null::uuid fam, null::text dept, null::uuid sup, null::uuid cc`;
    const SALES = sql`d.company_id = ${c} and d.status <> 'A' and not d.imported and d.document_type in ('FT','FS','FR','ND','NC') and ${between(sql`d.date`)}`;
    const PURCH = sql`d.company_id = ${c} and d.status <> 'A' and d.document_type in ('VFT','VNC') and ${between(sql`d.date`)}`;
    const NC = sql`(d.document_type = 'NC')`;
    const VNC = sql`(d.document_type = 'VNC')`;
    const payDate = sql`coalesce(r.payment_date, (make_date(r.year, r.month, 1) + interval '1 month - 1 day')::date)`;
    return sql`(
      -- Vendas: cliente
      select d.date dt, 'VND' jr, d.full_number ref, 'SALE' src, d.id src_id, '211' acc,
        case when ${NC} then 0 else d.gross_total end debit, case when ${NC} then d.gross_total else 0 end credit, d.customer_name descr, ${NUL}
      from documents d where ${SALES}
      union all
      -- Vendas: rendimento por linha (mercadorias / serviços), por família
      select d.date, 'VND', d.full_number, 'SALE', d.id, case when p.type = 'S' then '72' else '711' end,
        sum(case when ${NC} then l.net_amount else 0 end), sum(case when ${NC} then 0 else l.net_amount end), d.customer_name,
        p.family_id, null, null, null
      from documents d join document_lines l on l.document_id = d.id left join products p on p.id = l.product_id
      where ${SALES} group by 1, 2, 3, 4, 5, 6, 9, 10
      union all
      -- Vendas: IVA liquidado
      select d.date, 'VND', d.full_number, 'SALE', d.id, '2433',
        case when ${NC} then d.gross_total - d.net_total else 0 end, case when ${NC} then 0 else d.gross_total - d.net_total end, d.customer_name, ${NUL}
      from documents d where ${SALES} and d.gross_total <> d.net_total
      union all
      -- Custo das mercadorias vendidas (custo médio gravado na linha)
      select d.date, 'VND', d.full_number, 'SALE', d.id, x.acc,
        case when (x.acc = '61') <> ${NC} then sum(l.quantity * l.unit_factor * l.unit_cost) else 0 end,
        case when (x.acc = '61') <> ${NC} then 0 else sum(l.quantity * l.unit_factor * l.unit_cost) end,
        d.customer_name, p.family_id, null, null, null
      from documents d join document_lines l on l.document_id = d.id join products p on p.id = l.product_id and p.track_stock
        cross join (values ('61'), ('32')) x(acc)
      where ${SALES} and l.unit_cost > 0 group by 1, 2, 3, 4, 5, 6, 9, 10, d.document_type
      union all
      -- Documentos importados de outro programa: só o valor em aberto, como saldo inicial
      select d.date, 'ABE', d.full_number, 'IMPORT', d.id, x.acc,
        case when (x.acc = '211') = (d.open_amount > 0) then abs(d.open_amount) else 0 end,
        case when (x.acc = '211') = (d.open_amount > 0) then 0 else abs(d.open_amount) end,
        d.customer_name, ${NUL}
      from documents d cross join (values ('211'), ('56')) x(acc)
      where d.company_id = ${c} and d.imported and d.status <> 'A' and d.open_amount <> 0 and ${between(sql`d.date`)}
      union all
      -- Compras: fornecedor
      select d.date, 'CMP', d.full_number, 'PURCHASE', d.id, '221',
        case when ${VNC} then d.gross_total else 0 end, case when ${VNC} then 0 else d.gross_total end, d.supplier_name, null, null, d.supplier_id, null
      from purchase_documents d where ${PURCH}
      union all
      -- Compras: mercadorias (inventário) ou fornecimentos e serviços
      select d.date, 'CMP', d.full_number, 'PURCHASE', d.id, case when p.track_stock then '32' else '622' end,
        sum(case when ${VNC} then 0 else l.net_amount end), sum(case when ${VNC} then l.net_amount else 0 end), d.supplier_name,
        p.family_id, null, d.supplier_id, null
      from purchase_documents d join purchase_lines l on l.document_id = d.id left join products p on p.id = l.product_id
      where ${PURCH} group by 1, 2, 3, 4, 5, 6, 9, 10, 12
      union all
      -- Compras: IVA dedutível
      select d.date, 'CMP', d.full_number, 'PURCHASE', d.id, '2432',
        case when ${VNC} then 0 else d.gross_total - d.net_total end, case when ${VNC} then d.gross_total - d.net_total else 0 end, d.supplier_name, ${NUL}
      from purchase_documents d where ${PURCH} and d.gross_total <> d.net_total
      union all
      -- Tesouraria: conta de caixa / banco
      select m.date, 'CXB', coalesce(nullif(m.reference, ''), a.code), 'TREASURY', m.id, case when a.type = 'CASH' then '11' else '12' end,
        greatest(m.amount, 0), greatest(-m.amount, 0), m.description, ${NUL}
      from treasury_movements m join treasury_accounts a on a.id = m.account_id
      where m.company_id = ${c} and ${between(sql`m.date`)}
      union all
      -- Tesouraria: contrapartida (cliente, fornecedor, pessoal, ou pela categoria)
      select m.date, 'CXB', coalesce(nullif(m.reference, ''), a.code), 'TREASURY', m.id,
        case m.origin_type when 'RECEIPT' then '211' when 'CUSTOMER_CREDIT' then '211' when 'SALE' then '211' when 'SUPPLIER_PAYMENT' then '221' when 'PAYROLL' then '231'
          when 'TRANSFER' then '118' when 'LOAN' then '251' else coalesce(cm.acc, '278') end,
        greatest(-m.amount, 0), greatest(m.amount, 0), m.description, ${NUL}
      from treasury_movements m join treasury_accounts a on a.id = m.account_id left join (values ${catValues}) cm(cat, acc) on cm.cat = m.category
      where m.company_id = ${c} and ${between(sql`m.date`)}
        and not exists (select 1 from loan_payments lp where lp.movement_id = m.id)
      union all
      -- Prestações de financiamentos: capital e juros
      select m.date, 'CXB', coalesce(nullif(m.reference, ''), a.code), 'TREASURY', m.id, x.acc,
        case x.acc when '251' then lp.principal else lp.interest end, 0, m.description, ${NUL}
      from loan_payments lp join treasury_movements m on m.id = lp.movement_id join treasury_accounts a on a.id = m.account_id
        cross join (values ('251'), ('691')) x(acc)
      where m.company_id = ${c} and ${between(sql`m.date`)}
      union all
      -- Saldos iniciais das contas de tesouraria
      select coalesce(a.opening_date, '2000-01-01'), 'ABE', a.code, 'OPENING', a.id, x.acc,
        case when (x.acc = '56') <> (a.opening_balance > 0) then abs(a.opening_balance) else 0 end,
        case when (x.acc = '56') <> (a.opening_balance > 0) then 0 else abs(a.opening_balance) end,
        'Saldo inicial ' || a.name, ${NUL}
      from treasury_accounts a cross join lateral (values (case when a.type = 'CASH' then '11' else '12' end), ('56')) x(acc)
      where a.company_id = ${c} and a.opening_balance <> 0 and ${between(sql`coalesce(a.opening_date, '2000-01-01')`)}
      union all
      -- Salários (por recibo, para imputar por departamento)
      select ${payDate}, 'SAL', 'SAL ' || r.year || '/' || lpad(r.month::text, 2, '0'), 'PAYROLL', r.id, x.acc,
        case x.acc when '632' then ps.gross_total when '635' then ps.employer_ss else 0 end,
        case x.acc when '242' then ps.irs when '245' then ps.ss + ps.employer_ss when '231' then ps.gross_total - ps.irs - ps.ss else 0 end,
        ps.employee_name, null, e.department, null, null
      from payroll_runs r join payslips ps on ps.run_id = r.id left join employees e on e.id = ps.employee_id
        cross join (values ('632'), ('635'), ('242'), ('245'), ('231')) x(acc)
      where r.company_id = ${c} and r.status in ('CLOSED', 'PAID') and ${between(payDate)}
      union all
      -- Regularizações de stock (acertos, inventários, entradas e saídas diversas): saídas ao custo de compra, sobras à última compra
      select sm.date, 'OPD', coalesce(nullif(sm.reference, ''), 'Stock'), 'STOCK', sm.id, x.acc,
        case when (x.acc = '32') = (sm.quantity > 0) then abs(sm.quantity) * coalesce(nullif(sm.unit_cost, 0), p.average_cost) else 0 end,
        case when (x.acc = '32') = (sm.quantity > 0) then 0 else abs(sm.quantity) * coalesce(nullif(sm.unit_cost, 0), p.average_cost) end,
        p.code || ' ' || coalesce(nullif(sm.reason, ''), sm.type) || case when sm.responsible_name <> '' then ' · ' || sm.responsible_name else '' end, p.family_id, null, null, null
      from stock_movements sm join products p on p.id = sm.product_id
        -- quebras imputadas ao responsável ficam a dever (278); as restantes são perdas (684) ou ganhos (784) em inventários
        cross join lateral (values ('32'), (case when sm.reference like 'Importação de stock%' then '56' when sm.quantity > 0 then '784' when sm.charge_responsible then '278' else '684' end)) x(acc)
      where sm.company_id = ${c} and sm.type in ('ADJUST', 'IN', 'OUT', 'INV') and sm.quantity <> 0 and ${between(sql`sm.date`)}
      union all
      -- Lançamentos manuais
      select je.date, je.journal, je.journal || ' ' || je.number, 'MANUAL', je.id, jl.account, jl.debit, jl.credit,
        coalesce(nullif(jl.description, ''), je.description), null, null, null, jl.cost_center_id
      from journal_entries je join journal_lines jl on jl.entry_id = je.id
      where je.company_id = ${c} and ${between(sql`je.date`)}
      union all
      -- Imobilizado: aquisição (se a fatura foi lançada em Compras, reclassifica o gasto)
      select fa.acquisition_date, 'OPD', fa.code, 'ASSET', fa.id, x.acc,
        case when x.acc = fa.account then fa.value else 0 end, case when x.acc = fa.account then 0 else fa.value end,
        fa.description, null, null, null, fa.cost_center_id
      from fixed_assets fa cross join lateral (values (fa.account), (case when fa.purchase_document_id is not null then '622' else '2711' end)) x(acc)
      where fa.company_id = ${c} and ${between(sql`fa.acquisition_date`)}
      union all
      -- Imobilizado: depreciação mensal em quotas constantes
      select g.dt, 'OPD', fa.code, 'DEPRECIATION', fa.id, x.acc,
        case when x.acc in ('642', '643') then g.q else 0 end, case when x.acc in ('642', '643') then 0 else g.q end,
        'Depreciação ' || fa.description, null, null, null, fa.cost_center_id
      from fixed_assets fa
        cross join lateral (
          select (date_trunc('month', s) + interval '1 month - 1 day')::date dt, round((fa.value - fa.residual) / ceil(fa.life_years * 12), 2) q
          from generate_series(date_trunc('month', fa.acquisition_date), date_trunc('month', fa.acquisition_date) + (ceil(fa.life_years * 12) - 1) * interval '1 month', interval '1 month') s
        ) g
        cross join lateral (values (case when fa.account like '44%' then '643' else '642' end), (case when fa.account like '44%' then '448' else '438' end)) x(acc)
      where fa.company_id = ${c} and fa.value > fa.residual and ${between(sql`g.dt`)} and (fa.disposal_date is null or g.dt <= fa.disposal_date)
    )`;
  }

  /** Saldos por conta num período (débito e crédito) */
  async balances(companyId: string, p: Period): Promise<LedgerRow[]> {
    const L = await this.ledgerSql(companyId, p);
    return (await this.rows(sql`select acc, sum(debit) debit, sum(credit) credit from ${L} l group by acc`)).map((r: any) => ({
      acc: r.acc,
      debit: n(r.debit),
      credit: n(r.credit),
    }));
  }

  /** Soma (débito − crédito) das contas começadas por um dos prefixos */
  static net(rows: LedgerRow[], ...prefixes: string[]) {
    return r2(rows.filter((r) => prefixes.some((p) => r.acc.startsWith(p))).reduce((a, r) => a + r.debit - r.credit, 0));
  }
}
