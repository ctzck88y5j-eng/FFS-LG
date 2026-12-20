import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { post } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, today } from '../../lib/format';
import { C_CUR, C_PREV, ChartCard, ColumnChart, Kpi, KpiGrid } from '../../components/charts';
import { Badge, DataTable, Loading, useAction } from '../../components/ui';
import { FinHead, KeyTable, MONTHS, Note, pctTxt, thisYear, useFin, YearSelect } from './common';

function useObligation() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const toggle = (key: string, period: string, done: boolean) =>
    run(
      async () => {
        await post('/finance/tax/obligations', { key, period, done });
        qc.invalidateQueries({ queryKey: ['fin'] });
      },
      done ? 'Marcado como cumprido' : 'Marcação retirada',
    );
  return { toggle, busy, can: can('MANAGER') };
}

const Done = ({ done, label, onClick, disabled }: { done: boolean; label: string; onClick?: () => void; disabled?: boolean }) =>
  onClick ? (
    <button className={`btn small${done ? ' primary' : ''}`} disabled={disabled} onClick={onClick} title={done ? 'Retirar a marcação' : 'Marcar como cumprido'}>
      {done ? `✓ ${label}` : label}
    </button>
  ) : done ? (
    <Badge color="green" label={`✓ ${label}`} />
  ) : (
    <span className="muted">—</span>
  );

export function VatPeriods() {
  const [year, setYear] = useState(thisYear());
  const { data } = useFin('/finance/tax/vat', { year });
  const ob = useObligation();
  return (
    <>
      <FinHead
        title="🧾 IVA"
        sub="Apuramento por período a partir da contabilidade (IVA liquidado nas vendas − IVA dedutível nas compras), com os prazos da declaração periódica e do pagamento"
      >
        <YearSelect value={year} onChange={setYear} ahead={0} />
      </FinHead>
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="IVA liquidado" value={data.totals.output} />
            <Kpi label="IVA dedutível" value={data.totals.input} />
            <Kpi label="IVA a entregar (ano)" value={data.totals.output - data.totals.input} />
            <Kpi label="Periodicidade" value={0} fmt={() => (data.vatPeriod === 'QUARTERLY' ? 'Trimestral' : 'Mensal')} />
          </KpiGrid>
          <div className="card" style={{ marginBottom: 16 }}>
            <DataTable
              rows={data.periods}
              columns={[
                { h: 'Período', r: (p: any) => p.label },
                { h: 'IVA liquidado', r: (p: any) => eur(p.output), num: true },
                { h: 'IVA dedutível', r: (p: any) => eur(p.input), num: true },
                { h: 'A pagar / (a recuperar)', r: (p: any) => <strong style={{ color: p.balance < 0 ? 'var(--green)' : undefined }}>{eur(p.balance)}</strong>, num: true },
                {
                  h: 'Declaração até',
                  r: (p: any) => <span style={{ color: !p.declared && p.declarationDue < today() ? 'var(--red)' : undefined }}>{dmy(p.declarationDue)}</span>,
                },
                {
                  h: 'Declarada',
                  r: (p: any) => <Done done={p.declared} label="Declarada" disabled={ob.busy} onClick={ob.can ? () => ob.toggle('IVA_D', p.period, !p.declared) : undefined} />,
                },
                { h: 'Pagamento até', r: (p: any) => dmy(p.paymentDue) },
                {
                  h: 'Paga',
                  r: (p: any) =>
                    p.balance > 0 ? (
                      <Done done={p.paid} label="Paga" disabled={ob.busy} onClick={ob.can ? () => ob.toggle('IVA_P', p.period, !p.paid) : undefined} />
                    ) : (
                      <span className="muted">—</span>
                    ),
                },
              ]}
            />
          </div>
          <ChartCard title="IVA por mês">
            <ColumnChart
              labels={MONTHS}
              series={[
                { name: 'Liquidado', values: data.months.map((m: any) => m.output), color: C_CUR },
                { name: 'Dedutível', values: data.months.map((m: any) => m.input), color: C_PREV },
              ]}
            />
          </ChartCard>
        </>
      )}
    </>
  );
}

export function Irc() {
  const [year, setYear] = useState(thisYear());
  const { data } = useFin('/finance/tax/irc', { year });
  if (!data) return <Loading />;
  const s = data.settings;
  return (
    <>
      <FinHead title="🏢 IRC" sub="Estimativa do imposto sobre o rendimento a partir do resultado contabilístico, pagamentos por conta e autoliquidação (Modelo 22)">
        <YearSelect value={year} onChange={setYear} ahead={0} />
      </FinHead>
      <Note>
        Estimativa sobre o resultado contabilístico, sem correções fiscais (tributações autónomas, gastos não dedutíveis, benefícios fiscais, prejuízos reportáveis). Taxas em uso:
        IRC {s.ircRate}%{s.isSme ? `, PME ${s.smeRate}% até ${eur(s.smeLimit)}` : ''}, derrama {s.derramaPct}% — altere-as no Plano de contas. Confirme sempre com o seu
        contabilista.
      </Note>
      <KpiGrid>
        <Kpi label={`Resultado antes de impostos até ${dmy(data.ytd.to)}`} value={data.ytd.rai} />
        <Kpi label="IRC + derrama sobre o acumulado" value={data.ytd.estimate.total} />
        <Kpi label="Resultado projetado para o ano" value={data.projection.rai} />
        <Kpi label="IRC projetado do ano" value={data.projection.total} sub={`taxa efetiva ${pctTxt(data.projection.effectivePct)}`} />
        <Kpi label="Pagamentos por conta" value={data.ppc.total} sub={`${data.ppc.pct}% do IRC do ano anterior`} />
        <Kpi label="A pagar na autoliquidação" value={data.settlement} sub={`Modelo 22 até ${dmy(data.modelo22Due)}`} />
      </KpiGrid>
      <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Cálculo projetado</h3>
          <KeyTable
            rows={[
              ['Resultado antes de impostos (projeção anual)', eur(data.projection.rai)],
              ['IRC', eur(data.projection.irc)],
              ['Derrama municipal', eur(data.projection.derrama)],
              ['Total', <strong key="t">{eur(data.projection.total)}</strong>],
              ['(−) Pagamentos por conta', eur(data.ppc.total)],
              ['A pagar / (a recuperar) no Modelo 22', <strong key="s">{eur(data.settlement)}</strong>],
            ]}
          />
        </section>
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Pagamentos por conta {year}</h3>
          <div className="muted small" style={{ marginBottom: 8 }}>
            Volume de negócios {year - 1}: {eur(data.ppc.turnover)} → {data.ppc.pct}% do IRC de {year - 1} ({eur(s.lastYearIrc)}).
          </div>
          <DataTable
            rows={data.ppc.installments}
            noExport
            columns={[
              { h: 'Prestação', r: (i: any) => `${i.n}.ª` },
              { h: 'Até', r: (i: any) => dmy(i.due) },
              { h: 'Valor', r: (i: any) => eur(i.amount), num: true },
            ]}
          />
        </section>
      </div>
    </>
  );
}

export function Withholdings() {
  const [year, setYear] = useState(thisYear());
  const { data } = useFin('/finance/tax/withholdings', { year });
  const ob = useObligation();
  return (
    <>
      <FinHead
        title="✂️ Retenções na fonte e Segurança Social"
        sub="Retenções de IRS e contribuições dos salários processados, com a data-limite de entrega (dia 20 do mês seguinte)"
      >
        <YearSelect value={year} onChange={setYear} ahead={0} />
      </FinHead>
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Remunerações processadas" value={data.totals.gross} />
            <Kpi label="IRS retido" value={data.totals.irs} />
            <Kpi label="Segurança Social (trabalhador + empresa)" value={data.totals.ss} />
          </KpiGrid>
          <div className="card">
            <DataTable
              rows={data.months.filter((m: any) => m.gross)}
              empty="Sem salários processados neste ano."
              columns={[
                { h: 'Mês', r: (m: any) => m.label },
                { h: 'Remunerações', r: (m: any) => eur(m.gross), num: true },
                { h: 'IRS retido', r: (m: any) => eur(m.irs), num: true },
                { h: 'SS trabalhador', r: (m: any) => eur(m.ss), num: true },
                { h: 'SS empresa', r: (m: any) => eur(m.employerSs), num: true },
                { h: 'Total SS', r: (m: any) => eur(m.ssTotal), num: true },
                { h: 'Até', r: (m: any) => <span style={{ color: (!m.irsPaid || !m.ssPaid) && m.due < today() ? 'var(--red)' : undefined }}>{dmy(m.due)}</span> },
                {
                  h: 'IRS',
                  r: (m: any) => (
                    <Done
                      done={m.irsPaid}
                      label="Entregue"
                      disabled={ob.busy}
                      onClick={ob.can ? () => ob.toggle('RET', `${year}-${String(m.month).padStart(2, '0')}`, !m.irsPaid) : undefined}
                    />
                  ),
                },
                {
                  h: 'SS',
                  r: (m: any) => (
                    <Done
                      done={m.ssPaid}
                      label="Paga"
                      disabled={ob.busy}
                      onClick={ob.can ? () => ob.toggle('SS', `${year}-${String(m.month).padStart(2, '0')}`, !m.ssPaid) : undefined}
                    />
                  ),
                },
              ]}
            />
          </div>
        </>
      )}
    </>
  );
}

export function TaxesPayable() {
  const { data } = useFin('/finance/tax/payable');
  const ob = useObligation();
  if (!data) return <Loading />;
  return (
    <>
      <FinHead title="💶 Impostos a pagar" sub="Impostos e contribuições por pagar, vencidos ou com prazo nos próximos 90 dias" />
      <KpiGrid>
        <Kpi label="Total a pagar" value={data.total} />
        <Kpi label="Em atraso" value={data.overdue} tone={data.overdue > 0 ? 'bad' : 'good'} />
        {data.byTax.map((t: any) => (t.amount ? <Kpi key={t.tax} label={t.tax} value={t.amount} /> : null))}
      </KpiGrid>
      <div className="card">
        <DataTable
          rows={data.items}
          empty="Não há impostos por pagar."
          columns={[
            { h: 'Prazo', r: (o: any) => <span style={{ color: o.overdue ? 'var(--red)' : undefined }}>{dmy(o.due)}</span> },
            { h: 'Imposto', r: (o: any) => o.tax },
            { h: 'Obrigação', r: (o: any) => o.name },
            { h: 'Período', r: (o: any) => o.periodLabel },
            { h: 'Valor', r: (o: any) => eur(o.amount), num: true },
            { h: '', r: (o: any) => <Done done={o.done} label="Paga" disabled={ob.busy} onClick={ob.can ? () => ob.toggle(o.key, o.period, true) : undefined} /> },
          ]}
        />
      </div>
    </>
  );
}

export function FiscalCalendar({ declarations }: { declarations?: boolean }) {
  const [year, setYear] = useState(thisYear());
  const [pending, setPending] = useState(false);
  const { data } = useFin<any[]>('/finance/tax/calendar', { year });
  const ob = useObligation();
  const rows = (data ?? []).filter((o) => (!declarations || o.kind !== 'PAY') && (!pending || !o.done));
  const late = rows.filter((o) => o.overdue && !o.done).length;
  return (
    <>
      <FinHead
        title={declarations ? '📤 Obrigações declarativas' : '📅 Calendário fiscal'}
        sub={
          declarations
            ? 'Declarações a entregar à AT e à Segurança Social: marque as que já estão entregues'
            : 'Todas as obrigações do ano: declarações e pagamentos, com os prazos legais'
        }
      >
        <label className="check">
          <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> Só por cumprir
        </label>
        <YearSelect value={year} onChange={setYear} ahead={1} />
      </FinHead>
      {late > 0 && <div className="alert warn">Há {late} obrigação(ões) com o prazo ultrapassado e não marcadas como cumpridas.</div>}
      <div className="card">
        <DataTable
          rows={data ? rows : undefined}
          rowClass={(o: any) => (o.done ? 'muted' : '')}
          columns={[
            {
              h: 'Prazo',
              r: (o: any) => (
                <span style={{ color: o.overdue && !o.done ? 'var(--red)' : o.soon && !o.done ? 'var(--orange, #c77700)' : undefined, fontWeight: o.soon ? 600 : undefined }}>
                  {dmy(o.due)}
                </span>
              ),
            },
            { h: 'Obrigação', r: (o: any) => o.name },
            { h: 'Período', r: (o: any) => o.periodLabel },
            { h: 'Imposto', r: (o: any) => o.tax },
            { h: 'Tipo', r: (o: any) => (o.kind === 'PAY' ? 'Pagamento' : o.kind === 'DECL' ? 'Declaração' : 'Declaração e pagamento') },
            { h: 'Valor', r: (o: any) => (o.amount ? eur(o.amount) : o.note ? <span className="muted small">{o.note}</span> : ''), num: true },
            {
              h: 'Estado',
              r: (o: any) => (
                <Done
                  done={o.done}
                  label={o.done ? `Cumprida ${o.doneAt ? dmy(String(o.doneAt).slice(0, 10)) : ''}` : 'Marcar cumprida'}
                  disabled={ob.busy}
                  onClick={ob.can ? () => ob.toggle(o.key, o.period, !o.done) : undefined}
                />
              ),
            },
          ]}
        />
      </div>
    </>
  );
}
