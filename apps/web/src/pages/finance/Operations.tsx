import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, today } from '../../lib/format';
import { C_BAD, C_CUR, C_GOOD, C_PREV, ChartCard, ChartGrid, ColumnChart, Kpi, KpiGrid, LineChart, MixBar } from '../../components/charts';
import { Badge, DataTable, Field, Loading, Modal, useAction } from '../../components/ui';
import { FinHead, Money, MONTHS, n, pctTxt, thisYear, useFin, YearSelect } from './common';

const BUCKETS: Array<[string, string]> = [
  ['b30', '1–30 dias'],
  ['b60', '31–60 dias'],
  ['b90', '61–90 dias'],
  ['b90p', '+90 dias'],
];

// ───────────── Contas a receber ─────────────

export function Overdue() {
  const nav = useNavigate();
  const { data } = useFin('/finance/receivables/overdue');
  const [open, setOpen] = useState<any>(null);
  if (!data) return <Loading />;
  const t = data.totals;
  return (
    <>
      <FinHead title="⏰ Dívidas vencidas" sub="Faturas de clientes com o prazo de pagamento ultrapassado, por escalão de atraso" />
      <KpiGrid>
        <Kpi label="Total vencido" value={t.total} sub={`${t.docs} faturas · ${t.customers} clientes`} tone={t.total ? 'warn' : 'good'} />
        {BUCKETS.map(([k, l]) => (
          <Kpi key={k} label={l} value={t[k]} tone={k === 'b90p' && t[k] > 0 ? 'bad' : undefined} />
        ))}
      </KpiGrid>
      {t.total > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <MixBar parts={BUCKETS.map(([k, l]) => ({ label: l, value: t[k] }))} />
        </div>
      )}
      <div className="card">
        <DataTable
          rows={data.customers}
          empty="Não há dívidas vencidas."
          onRow={setOpen}
          columns={[
            { h: 'Cliente', r: (c: any) => c.name },
            ...BUCKETS.map(([k, l]) => ({ h: l, r: (c: any) => (c[k] ? eur(c[k]) : ''), num: true })),
            { h: 'Total vencido', r: (c: any) => <strong>{eur(c.total)}</strong>, num: true },
            { h: 'Maior atraso', r: (c: any) => `${c.maxDays} d.`, num: true },
          ]}
        />
      </div>
      {open && (
        <Modal
          title={open.name}
          onClose={() => setOpen(null)}
          wide
          footer={
            <>
              <button className="btn" onClick={() => nav(`/financeiro/receber/conta-corrente?id=${open.customerId}&n=${encodeURIComponent(open.name)}`)}>
                Conta corrente
              </button>
              <button className="btn primary" onClick={() => nav(`/vendas/recibos?customer=${open.customerId}`)}>
                Registar recibo
              </button>
            </>
          }
        >
          <DataTable
            rows={open.docs}
            noExport
            onRow={(d: any) => nav(`/vendas/documentos/${d.id}`)}
            columns={[
              { h: 'Documento', r: (d: any) => d.number },
              { h: 'Data', r: (d: any) => dmy(d.date) },
              { h: 'Vencimento', r: (d: any) => dmy(d.due) },
              { h: 'Dias', r: (d: any) => d.days, num: true },
              { h: 'Em dívida', r: (d: any) => eur(d.open), num: true },
            ]}
          />
        </Modal>
      )}
    </>
  );
}

const RATING: Record<string, string> = { A: 'green', B: 'teal', C: 'orange', D: 'red' };
const STATUS: Record<string, [string, string]> = {
  OK: ['Dentro do limite', 'green'],
  NEAR: ['Perto do limite', 'orange'],
  OVER: ['Acima do limite', 'red'],
  NOLIMIT: ['Sem limite', ''],
};

export function CreditRisk() {
  const nav = useNavigate();
  const { data } = useFin('/finance/receivables/credit-risk');
  const [f, setF] = useState('');
  if (!data) return <Loading />;
  const rows = data.customers.filter((c: any) => !f || c.rating === f || c.status === f || (f === 'NOLIMIT' && !c.creditLimit && c.balance > 0));
  return (
    <>
      <FinHead
        title="🛡️ Limites de crédito e risco"
        sub="Classificação de risco de 0 (sem risco) a 100: atraso médio nos pagamentos, % vencido, antiguidade da dívida e utilização do limite de crédito"
      />
      <KpiGrid>
        <Kpi label="Exposição total (saldo de clientes)" value={data.exposure} />
        <Kpi
          label="Clientes acima do limite"
          value={data.overLimit}
          fmt={(v) => String(v)}
          tone={data.overLimit ? 'warn' : 'good'}
          onClick={() => setF(f === 'OVER' ? '' : 'OVER')}
        />
        <Kpi label="Clientes com saldo e sem limite definido" value={data.noLimit} fmt={(v) => String(v)} onClick={() => setF(f === 'NOLIMIT' ? '' : 'NOLIMIT')} />
        {data.byRating.map((r: any) => (
          <Kpi
            key={r.rating}
            label={`Risco ${r.rating}`}
            value={r.balance}
            sub={`${r.customers} clientes`}
            tone={r.rating === 'D' && r.balance > 0 ? 'bad' : undefined}
            onClick={() => setF(f === r.rating ? '' : r.rating)}
          />
        ))}
      </KpiGrid>
      {f && (
        <div className="row" style={{ marginBottom: 8 }}>
          <span className="muted">Filtro: {STATUS[f]?.[0] ?? `risco ${f}`}</span>
          <button className="btn small" onClick={() => setF('')}>
            Limpar
          </button>
        </div>
      )}
      <div className="card">
        <DataTable
          rows={rows}
          onRow={(c: any) => nav(`/clientes/${c.id}`)}
          columns={[
            { h: 'Cliente', r: (c: any) => `${c.code} · ${c.name}` },
            { h: 'Risco', r: (c: any) => <Badge color={RATING[c.rating]} label={`${c.rating} · ${c.score}`} /> },
            { h: 'Saldo', r: (c: any) => eur(c.balance), num: true },
            { h: 'Vencido', r: (c: any) => (c.overdue ? eur(c.overdue) : ''), num: true },
            { h: 'Limite', r: (c: any) => (c.creditLimit ? eur(c.creditLimit) : '—'), num: true },
            { h: 'Utilização', r: (c: any) => (c.usage == null ? '' : pctTxt(c.usage, 0)), num: true },
            { h: 'Disponível', r: (c: any) => (c.creditLimit ? <Money v={c.available} /> : ''), num: true },
            { h: 'Atraso médio', r: (c: any) => (c.avgDelay == null ? '' : `${c.avgDelay} d.`), num: true },
            { h: 'Mais antigo', r: (c: any) => (c.oldestDays ? `${c.oldestDays} d.` : ''), num: true },
            { h: 'Estado', r: (c: any) => <Badge color={STATUS[c.status]?.[1]} label={STATUS[c.status]?.[0] ?? c.status} /> },
          ]}
        />
      </div>
    </>
  );
}

// ───────────── Contas a pagar ─────────────

const KIND: Record<string, string> = { SUPPLIER: 'Fornecedor', LOAN: 'Empréstimo', LEASING: 'Leasing', RENTING: 'Renting' };

export function PaymentCalendar() {
  const nav = useNavigate();
  const [days, setDays] = useState(60);
  const to = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const { data } = useFin('/finance/payables/calendar', { from: today(), to });
  const weeks = new Map<string, number>();
  for (const d of data?.days ?? []) {
    const dt = new Date(d.date + 'T12:00:00Z');
    const monday = new Date(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
    weeks.set(monday, (weeks.get(monday) ?? 0) + d.amount);
  }
  const wk = [...weeks.entries()].sort();
  return (
    <>
      <FinHead title="🗓️ Calendário de pagamentos" sub="Faturas de fornecedores por pagar, prestações de empréstimos e rendas de leasing e renting">
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Horizonte">
          <option value={30}>Próximos 30 dias</option>
          <option value={60}>Próximos 60 dias</option>
          <option value={90}>Próximos 90 dias</option>
          <option value={180}>Próximos 6 meses</option>
        </select>
      </FinHead>
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Total a pagar no período" value={data.total} />
            <Kpi label="Já vencido" value={data.items.filter((i: any) => i.overdue).reduce((a: number, i: any) => a + i.amount, 0)} tone="warn" />
            {Object.keys(KIND).map((k) => {
              const v = data.items.filter((i: any) => i.kind === k).reduce((a: number, i: any) => a + i.amount, 0);
              return v ? <Kpi key={k} label={KIND[k]} value={v} /> : null;
            })}
          </KpiGrid>
          {wk.length > 0 && (
            <ChartCard title="Pagamentos por semana" sub="Os vencidos contam na semana atual">
              <ColumnChart labels={wk.map(([d]) => dmy(d).slice(0, 5))} series={[{ name: 'A pagar', values: wk.map(([, v]) => v), color: C_BAD }]} />
            </ChartCard>
          )}
          <div className="card" style={{ marginTop: 16 }}>
            <DataTable
              rows={data.items}
              onRow={(i: any) =>
                i.kind === 'SUPPLIER' ? nav(`/compras/documentos/${i.id}`) : i.kind === 'LOAN' ? nav('/financeiro/tesouraria/financiamentos') : nav('/financeiro/ativos/leasing')
              }
              columns={[
                { h: 'Data', r: (i: any) => (i.overdue ? <span style={{ color: 'var(--red)' }}>{dmy(i.date)} · vencido</span> : dmy(i.date)) },
                { h: 'Tipo', r: (i: any) => KIND[i.kind] ?? i.kind },
                { h: 'Descrição', r: (i: any) => i.label },
                { h: 'Documento', r: (i: any) => i.ref ?? '' },
                { h: 'Valor', r: (i: any) => eur(i.amount), num: true },
              ]}
            />
          </div>
        </>
      )}
    </>
  );
}

export function PayablesAging() {
  const { data } = useFin('/finance/payables/aging');
  if (!data) return <Loading />;
  const t = data.totals;
  return (
    <>
      <FinHead title="⏱️ Antiguidade de saldos de fornecedores" sub="Dívida a fornecedores por escalão de vencimento" />
      <KpiGrid>
        <Kpi label="Total em dívida" value={t.total} />
        <Kpi label="Não vencido" value={t.notDue} tone="good" />
        {BUCKETS.map(([k, l]) => (
          <Kpi key={k} label={`Vencido ${l}`} value={t[k]} tone={t[k] > 0 ? 'warn' : undefined} />
        ))}
      </KpiGrid>
      <div className="card">
        <DataTable
          rows={data.suppliers}
          columns={[
            { h: 'Fornecedor', r: (s: any) => s.name },
            { h: 'Não vencido', r: (s: any) => (s.notDue ? eur(s.notDue) : ''), num: true },
            ...BUCKETS.map(([k, l]) => ({ h: l, r: (s: any) => (s[k] ? eur(s[k]) : ''), num: true })),
            { h: 'Total', r: (s: any) => <strong>{eur(s.total)}</strong>, num: true },
          ]}
        />
      </div>
    </>
  );
}

export function Commitments() {
  const { data } = useFin('/finance/payables/commitments');
  if (!data) return <Loading />;
  return (
    <>
      <FinHead title="📌 Compromissos" sub="Encomendas a fornecedores em aberto, financiamentos e contratos de leasing e renting" />
      <KpiGrid>
        <Kpi label="Encomendas em aberto" value={data.totals.orders} />
        <Kpi label="Financiamentos em dívida" value={data.totals.loans} />
        <Kpi label="Rendas por vencer" value={data.totals.leases} />
        <Kpi label="A pagar nos próximos 12 meses" value={data.totals.next12} sub="prestações e rendas" />
      </KpiGrid>
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Encomendas a fornecedores</h3>
        <DataTable
          rows={data.orders}
          empty="Sem encomendas em aberto."
          columns={[
            { h: 'Encomenda', r: (o: any) => o.full_number },
            { h: 'Data', r: (o: any) => dmy(o.date) },
            { h: 'Entrega prevista', r: (o: any) => dmy(o.expected_date) },
            { h: 'Fornecedor', r: (o: any) => o.supplier_name },
            { h: 'Valor', r: (o: any) => eur(o.gross_total), num: true },
          ]}
        />
      </section>
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Financiamentos</h3>
        <DataTable
          rows={data.loans}
          empty="Sem financiamentos."
          columns={[
            { h: 'Financiamento', r: (l: any) => `${l.name}${l.lender ? ` · ${l.lender}` : ''}` },
            { h: 'Capital em dívida', r: (l: any) => eur(l.outstanding), num: true },
            { h: 'Juros por pagar', r: (l: any) => eur(l.interestLeft), num: true },
            { h: 'Próximos 12 meses', r: (l: any) => eur(l.next12), num: true },
            { h: 'Próxima prestação', r: (l: any) => (l.nextDate ? `${dmy(l.nextDate)} · ${eur(l.nextAmount)}` : '—') },
            { h: 'Fim', r: (l: any) => dmy(l.endDate) },
          ]}
        />
      </section>
      <section className="card">
        <h3 style={{ marginTop: 0 }}>Leasing e renting</h3>
        <DataTable
          rows={data.leases}
          empty="Sem contratos."
          columns={[
            { h: 'Contrato', r: (l: any) => `${KIND[l.kind]} · ${l.description}` },
            { h: 'Locador', r: (l: any) => l.lessor },
            { h: 'Renda', r: (l: any) => eur(l.monthly), num: true },
            { h: 'Rendas por vencer', r: (l: any) => l.remainingMonths, num: true },
            { h: 'Valor por vencer', r: (l: any) => eur(l.remaining), num: true },
            { h: 'Fim', r: (l: any) => dmy(l.endDate) },
          ]}
        />
      </section>
    </>
  );
}

// ───────────── Tesouraria ─────────────

const GROUP: Record<string, string> = { OP: 'Atividades operacionais', INV: 'Atividades de investimento', FIN: 'Atividades de financiamento' };

export function CashFlow() {
  const [year, setYear] = useState(thisYear());
  const { data } = useFin('/finance/cash-flow', { year });
  return (
    <>
      <FinHead title="💧 Cash flow" sub="Fluxos de caixa pelo método direto: recebimentos e pagamentos por atividade, mês a mês">
        <YearSelect value={year} onChange={setYear} ahead={0} />
      </FinHead>
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label={`Saldo a 1/1/${year}`} value={data.opening} />
            <Kpi
              label="Fluxo operacional"
              value={data.operating.reduce((a: number, v: number) => a + v, 0)}
              tone={data.operating.reduce((a: number, v: number) => a + v, 0) < 0 ? 'bad' : 'good'}
            />
            <Kpi label="Fluxo de investimento" value={data.investing.reduce((a: number, v: number) => a + v, 0)} />
            <Kpi label="Fluxo de financiamento" value={data.financing.reduce((a: number, v: number) => a + v, 0)} />
            <Kpi label="Saldo final" value={data.balance[data.balance.length - 1]} />
          </KpiGrid>
          <ChartGrid>
            <ChartCard title="Fluxos por mês">
              <ColumnChart
                labels={MONTHS}
                stacked
                series={[
                  { name: 'Operacional', values: data.operating, color: C_CUR },
                  { name: 'Investimento', values: data.investing, color: '#f2a600' },
                  { name: 'Financiamento', values: data.financing, color: C_PREV },
                ]}
              />
            </ChartCard>
            <ChartCard title="Saldo de caixa e bancos no fim do mês">
              <LineChart labels={MONTHS} series={[{ name: 'Saldo', values: data.balance, color: C_GOOD, area: true }]} />
            </ChartCard>
          </ChartGrid>
          <section className="card" style={{ marginTop: 16 }}>
            <div className="table-wrap">
              <table className="compact">
                <thead>
                  <tr>
                    <th>Fluxo</th>
                    {MONTHS.map((m) => (
                      <th key={m} className="num">
                        {m}
                      </th>
                    ))}
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {(['OP', 'INV', 'FIN'] as const).map((g) => {
                    const ls = data.lines.filter((l: any) => l.group === g);
                    const tot = g === 'OP' ? data.operating : g === 'INV' ? data.investing : data.financing;
                    return [
                      <tr key={g} className="strong">
                        <td>
                          <strong>{GROUP[g]}</strong>
                        </td>
                        {tot.map((v: number, i: number) => (
                          <td key={i} className="num">
                            <Money v={v} strong />
                          </td>
                        ))}
                        <td className="num">
                          <Money v={tot.reduce((a: number, v: number) => a + v, 0)} strong />
                        </td>
                      </tr>,
                      ...ls.map((l: any) => (
                        <tr key={g + l.label}>
                          <td style={{ paddingLeft: 20 }}>{l.label}</td>
                          {l.months.map((v: number, i: number) => (
                            <td key={i} className="num">
                              {v ? <Money v={v} /> : ''}
                            </td>
                          ))}
                          <td className="num">
                            <Money v={l.total} />
                          </td>
                        </tr>
                      )),
                    ];
                  })}
                  <tr className="strong">
                    <td>
                      <strong>Saldo no fim do mês</strong>
                    </td>
                    {data.balance.map((v: number, i: number) => (
                      <td key={i} className="num">
                        <Money v={v} strong />
                      </td>
                    ))}
                    <td />
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}

export function Loans() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data } = useFin<any[]>('/finance/loans');
  const { data: accounts = [] } = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get<any[]>('/treasury/accounts') });
  const [openId, setOpenId] = useState<string | null>(null);
  const [edit, setEdit] = useState<any>(null);
  const { data: loan } = useFin(`/finance/loans/${openId}`, {}, !!openId);
  const refresh = () => qc.invalidateQueries({ queryKey: ['fin'] });
  const total = (k: string) => (data ?? []).filter((l) => l.active).reduce((a, l) => a + n(l[k]), 0);
  return (
    <>
      <FinHead
        title="🏦 Financiamentos"
        sub="Empréstimos bancários com plano de pagamentos (prestação constante ou capital constante). O pagamento de cada prestação fica na tesouraria e na contabilidade."
      >
        {can('MANAGER') && (
          <button
            className="btn primary"
            onClick={() =>
              setEdit({
                name: '',
                lender: '',
                accountId: accounts.find((a) => a.isDefault)?.id ?? '',
                principal: '',
                annualRate: '',
                startDate: today(),
                firstPaymentDate: today(),
                termMonths: 60,
                method: 'FRENCH',
                recordDisbursement: true,
                notes: '',
              })
            }
          >
            + Novo financiamento
          </button>
        )}
      </FinHead>
      <KpiGrid>
        <Kpi label="Capital em dívida" value={total('outstanding')} />
        <Kpi label="Prestações mensais" value={total('installment')} />
        <Kpi label="Juros pagos" value={total('interestPaid')} />
        <Kpi label="Prestações em atraso" value={total('overdue')} fmt={(v) => String(v)} tone={total('overdue') ? 'bad' : 'good'} />
      </KpiGrid>
      <div className="card">
        <DataTable
          rows={data}
          empty="Sem financiamentos registados."
          onRow={(l: any) => setOpenId(l.id)}
          columns={[
            { h: 'Financiamento', r: (l: any) => `${l.name}${l.lender ? ` · ${l.lender}` : ''}` },
            { h: 'Capital', r: (l: any) => eur(l.principal), num: true },
            { h: 'Taxa', r: (l: any) => pctTxt(n(l.annualRate), 2), num: true },
            { h: 'Prazo', r: (l: any) => `${l.termMonths} meses`, num: true },
            { h: 'Prestação', r: (l: any) => eur(l.installment), num: true },
            { h: 'Pagas', r: (l: any) => `${l.paidCount}/${l.termMonths}`, num: true },
            { h: 'Em dívida', r: (l: any) => <strong>{eur(l.outstanding)}</strong>, num: true },
            { h: 'Próxima', r: (l: any) => (l.overdue ? <span style={{ color: 'var(--red)' }}>{l.overdue} em atraso</span> : dmy(l.nextDate)) },
          ]}
        />
      </div>
      {openId && loan && (
        <Modal
          wide
          title={loan.name}
          onClose={() => setOpenId(null)}
          footer={
            can('MANAGER') && (
              <>
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() =>
                    confirm('Apagar este financiamento? Só é possível sem prestações pagas.') &&
                    run(async () => {
                      await del(`/finance/loans/${loan.id}`);
                      setOpenId(null);
                      refresh();
                    }, 'Financiamento apagado')
                  }
                >
                  Apagar
                </button>
                <button
                  className="btn"
                  onClick={() => {
                    setEdit({ ...loan, recordDisbursement: false });
                    setOpenId(null);
                  }}
                >
                  Editar
                </button>
              </>
            )
          }
        >
          <div className="muted" style={{ marginBottom: 8 }}>
            {eur(loan.principal)} a {pctTxt(n(loan.annualRate), 2)} em {loan.termMonths} meses ({loan.method === 'FRENCH' ? 'prestação constante' : 'capital constante'}) · juros
            totais {eur(loan.totalInterest)}
          </div>
          <DataTable
            rows={loan.schedule}
            exportTitle={`Plano ${loan.name}`}
            columns={[
              { h: 'N.º', r: (i: any) => i.n, num: true },
              { h: 'Data', r: (i: any) => dmy(i.date) },
              { h: 'Capital', r: (i: any) => eur(i.principal), num: true },
              { h: 'Juros', r: (i: any) => eur(i.interest), num: true },
              { h: 'Prestação', r: (i: any) => eur(i.payment), num: true },
              { h: 'Em dívida', r: (i: any) => eur(i.balance), num: true },
              {
                h: 'Pagamento',
                r: (i: any) =>
                  i.paidDate ? (
                    <Badge color="green" label={`Paga ${dmy(i.paidDate)}`} />
                  ) : can('MANAGER') && loan.schedule.find((x: any) => !x.paidDate)?.n === i.n ? (
                    <button
                      className="btn small primary"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        run(async () => {
                          await post(`/finance/loans/${loan.id}/pay`, { n: i.n, date: i.date < today() ? i.date : today() });
                          refresh();
                        }, 'Prestação paga e registada na tesouraria');
                      }}
                    >
                      Pagar
                    </button>
                  ) : i.date < today() ? (
                    <span style={{ color: 'var(--red)' }}>em atraso</span>
                  ) : (
                    ''
                  ),
              },
            ]}
          />
        </Modal>
      )}
      {edit && (
        <Modal
          title={edit.id ? 'Editar financiamento' : 'Novo financiamento'}
          onClose={() => setEdit(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const body = {
                    name: edit.name,
                    lender: edit.lender,
                    accountId: edit.accountId || null,
                    principal: String(n(String(edit.principal).replace(',', '.'))),
                    annualRate: String(n(String(edit.annualRate).replace(',', '.'))),
                    startDate: edit.startDate,
                    firstPaymentDate: edit.firstPaymentDate,
                    termMonths: Number(edit.termMonths),
                    method: edit.method,
                    recordDisbursement: edit.id ? undefined : edit.recordDisbursement,
                    notes: edit.notes ?? '',
                  };
                  if (edit.id) await put(`/finance/loans/${edit.id}`, body);
                  else await post('/finance/loans', body);
                  setEdit(null);
                  refresh();
                }, 'Financiamento gravado')
              }
            >
              Gravar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Designação" className="span-2">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="ex.: Empréstimo para viaturas" />
            </Field>
            <Field label="Banco / entidade">
              <input value={edit.lender} onChange={(e) => setEdit({ ...edit, lender: e.target.value })} />
            </Field>
            <Field label="Conta bancária">
              <select value={edit.accountId ?? ''} onChange={(e) => setEdit({ ...edit, accountId: e.target.value })}>
                <option value="">—</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Capital (€)">
              <input value={edit.principal} onChange={(e) => setEdit({ ...edit, principal: e.target.value })} />
            </Field>
            <Field label="Taxa de juro anual (%)">
              <input value={edit.annualRate} onChange={(e) => setEdit({ ...edit, annualRate: e.target.value })} />
            </Field>
            <Field label="Prazo (meses)">
              <input type="number" value={edit.termMonths} onChange={(e) => setEdit({ ...edit, termMonths: e.target.value })} />
            </Field>
            <Field label="Método">
              <select value={edit.method} onChange={(e) => setEdit({ ...edit, method: e.target.value })}>
                <option value="FRENCH">Prestação constante (francês)</option>
                <option value="CONSTANT">Capital constante</option>
              </select>
            </Field>
            <Field label="Data do contrato">
              <input type="date" value={edit.startDate} onChange={(e) => setEdit({ ...edit, startDate: e.target.value })} />
            </Field>
            <Field label="1.ª prestação">
              <input type="date" value={edit.firstPaymentDate} onChange={(e) => setEdit({ ...edit, firstPaymentDate: e.target.value })} />
            </Field>
            {!edit.id && (
              <label className="check span-2">
                <input type="checkbox" checked={edit.recordDisbursement} onChange={(e) => setEdit({ ...edit, recordDisbursement: e.target.checked })} /> Registar a entrada do
                dinheiro na conta bancária
              </label>
            )}
          </div>
          {n(edit.principal) > 0 && n(edit.termMonths) > 0 && (
            <div className="muted">
              Prestação estimada:{' '}
              {eur(
                (() => {
                  const P = n(String(edit.principal).replace(',', '.'));
                  const r = n(String(edit.annualRate).replace(',', '.')) / 1200;
                  const N = n(edit.termMonths);
                  return edit.method === 'FRENCH' ? (r ? (P * r) / (1 - Math.pow(1 + r, -N)) : P / N) : P / N + P * r;
                })(),
              )}
              {edit.method === 'CONSTANT' && ' (1.ª prestação, depois desce)'}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
