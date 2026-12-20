import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { C_CUR, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtEur0, Kpi, KpiGrid, LineChart } from '../../components/charts';
import { Loading } from '../../components/ui';
import { dmy, eur } from '../../lib/format';
import { FinHead, MONTHS, pctTxt, useFin } from './common';

const LEVEL: Record<string, [string, string]> = { critical: ['🔴', 'error'], warning: ['🟠', 'warn'], info: ['🔵', 'info'] };

export function FinanceDashboard() {
  const nav = useNavigate();
  const { data: d } = useFin('/finance/dashboard');
  const [scope, setScope] = useState<'month' | 'ytd'>('month');
  if (!d) return <Loading />;
  const k = d.kpis;
  const v = (x: any) => (scope === 'month' ? x.month : x.ytd);
  const p = (x: any) => (scope === 'month' ? x.monthPrev : x.ytdPrev);
  const m = scope === 'month' ? d.margins.month : d.margins.ytd;
  const y = Number(d.today.slice(0, 4));
  return (
    <>
      <FinHead title="📊 Dashboard financeiro" sub={`Situação a ${dmy(d.today)} — comparação com o período homólogo de ${y - 1}`}>
        <div className="seg">
          <button className={`btn small${scope === 'month' ? ' primary' : ''}`} onClick={() => setScope('month')}>
            Mês
          </button>
          <button className={`btn small${scope === 'ytd' ? ' primary' : ''}`} onClick={() => setScope('ytd')}>
            Acumulado do ano
          </button>
        </div>
      </FinHead>
      <KpiGrid>
        <Kpi label={scope === 'month' ? 'Vendas do mês' : 'Vendas acumuladas'} value={v(k.sales)} prev={p(k.sales)} onClick={() => nav('/financeiro/analises/margens')} />
        <Kpi label="Margem bruta" value={v(k.gross)} prev={p(k.gross)} sub={pctTxt(m.gross)} />
        <Kpi label="EBITDA" value={v(k.ebitda)} prev={p(k.ebitda)} sub={pctTxt(m.ebitda)} tone={v(k.ebitda) < 0 ? 'bad' : undefined} />
        <Kpi label="Resultado líquido (estimado)" value={v(k.result)} prev={p(k.result)} sub={pctTxt(m.net)} tone={v(k.result) < 0 ? 'bad' : undefined} />
      </KpiGrid>
      <KpiGrid>
        <Kpi label="Caixa e bancos" value={d.cash} tone={d.cash < 0 ? 'bad' : undefined} onClick={() => nav('/financeiro/tesouraria/contas')} />
        <Kpi
          label="Clientes por receber"
          value={d.receivables}
          sub={`${eur(d.overdue.total)} vencido`}
          tone={d.overdue.b90p > 0 ? 'warn' : undefined}
          onClick={() => nav('/financeiro/receber/vencidas')}
        />
        <Kpi label="Fornecedores a pagar (30 dias)" value={d.payables30} sub={`${eur(d.payables)} em dívida`} onClick={() => nav('/financeiro/pagar/calendario')} />
        <Kpi
          label="Impostos a pagar"
          value={d.taxes.total}
          sub={d.taxes.overdue > 0 ? `${eur(d.taxes.overdue)} em atraso` : `${eur(d.taxes.next30)} nos próximos 30 dias`}
          tone={d.taxes.overdue > 0 ? 'bad' : undefined}
          onClick={() => nav('/financeiro/fiscal/impostos')}
        />
        <Kpi
          label="Previsão de tesouraria a 30 dias"
          value={d.projected30}
          tone={d.projected30 < 0 ? 'bad' : 'good'}
          hint="Caixa + recebimentos previstos − pagamentos a fornecedores, prestações, rendas e impostos"
          onClick={() => nav('/financeiro/tesouraria/previsao')}
        />
        <Kpi label="IRC estimado do ano" value={d.estimatedIrc} onClick={() => nav('/financeiro/fiscal/irc')} />
        {d.taxes.vat && (
          <Kpi label={`IVA ${d.taxes.vat.label}`} value={d.taxes.vat.balance} sub={`a pagar até ${dmy(d.taxes.vat.paymentDue)}`} onClick={() => nav('/financeiro/fiscal/iva')} />
        )}
        {d.budget && (
          <Kpi
            label={`Resultado vs. ${d.budget.name}`}
            value={d.budget.ytdReal}
            prev={d.budget.ytdBudget}
            sub="real vs. orçamentado"
            onClick={() => nav(`/financeiro/orcamentos/controlo?id=${d.budget.id}`)}
          />
        )}
      </KpiGrid>

      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>⚠️ Alertas</h3>
        {d.alerts.length === 0 ? (
          <div className="muted">Sem alertas. Está tudo em dia.</div>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            {d.alerts.map((a: any, i: number) => (
              <div
                key={i}
                className={`alert ${LEVEL[a.level][1]}`}
                style={{ margin: 0, cursor: a.to ? 'pointer' : undefined, display: 'flex', gap: 10, alignItems: 'baseline' }}
                onClick={() => a.to && nav(a.to)}
              >
                <span aria-hidden>{LEVEL[a.level][0]}</span>
                <strong style={{ minWidth: 110 }}>{a.area}</strong>
                <span style={{ flex: 1 }}>{a.text}</span>
                {a.amount != null && <strong style={{ whiteSpace: 'nowrap' }}>{eur(a.amount)}</strong>}
                {a.to && <span className="muted">›</span>}
              </div>
            ))}
          </div>
        )}
      </section>

      <ChartGrid>
        <ChartCard
          title="Vendas por mês"
          sub={`${y} vs. ${y - 1}`}
          table={{
            rows: d.monthly,
            columns: [
              { h: 'Mês', r: (r: any) => MONTHS[r.month - 1] },
              { h: String(y), r: (r: any) => (r.sales == null ? '—' : eur(r.sales)), num: true },
              { h: String(y - 1), r: (r: any) => eur(r.salesPrev), num: true },
            ],
          }}
        >
          <ColumnChart
            labels={MONTHS}
            series={[
              { name: String(y), values: d.monthly.map((r: any) => r.sales), color: C_CUR },
              { name: String(y - 1), values: d.monthly.map((r: any) => r.salesPrev), color: C_PREV },
            ]}
            fmt={fmtEur0}
          />
        </ChartCard>
        <ChartCard
          title="EBITDA por mês"
          sub={`${y} vs. ${y - 1}`}
          table={{
            rows: d.monthly,
            columns: [
              { h: 'Mês', r: (r: any) => MONTHS[r.month - 1] },
              { h: String(y), r: (r: any) => (r.ebitda == null ? '—' : eur(r.ebitda)), num: true },
              { h: String(y - 1), r: (r: any) => eur(r.ebitdaPrev), num: true },
            ],
          }}
        >
          <LineChart
            labels={MONTHS}
            series={[
              { name: String(y), values: d.monthly.map((r: any) => r.ebitda), color: C_CUR },
              { name: String(y - 1), values: d.monthly.map((r: any) => r.ebitdaPrev), color: C_PREV, dashed: true },
            ]}
          />
        </ChartCard>
      </ChartGrid>
    </>
  );
}
