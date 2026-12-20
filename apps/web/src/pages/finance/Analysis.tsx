import { useState } from 'react';
import { C_BAD, C_CUR, C_GOOD, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtPct, Kpi, KpiGrid, LineChart, Waterfall } from '../../components/charts';
import { DataTable, Loading } from '../../components/ui';
import { dmy, eur, today } from '../../lib/format';
import { Change, FinHead, Money, MONTHS, numTxt, pctTxt, useFin, usePeriod } from './common';

export function Margins() {
  const p = usePeriod();
  const { data } = useFin('/finance/accounting/income-statement', { from: p.from, to: p.to });
  if (!data) return <Loading />;
  const c = data.cur;
  const v = data.prev;
  const rows: Array<[string, string, string?]> = [
    ['Margem bruta', 'gross', 'grossMarginPct'],
    ['EBITDA', 'ebitda', 'ebitdaPct'],
    ['EBIT (resultado operacional)', 'ebit', 'ebitPct'],
    ['Resultado antes de impostos', 'rai'],
    ['Resultado líquido', 'result', 'netMarginPct'],
  ];
  return (
    <>
      <FinHead title="📊 Margens, EBITDA e EBIT" sub="Dos rendimentos ao resultado líquido, comparado com o período homólogo" />
      {p.bar}
      <KpiGrid>
        <Kpi label="Vendas" value={c.sales} prev={v.sales} />
        <Kpi label="Margem bruta" value={c.grossMarginPct} prev={v.grossMarginPct} fmt={fmtPct} deltaAbs sub={eur(c.gross)} />
        <Kpi label="Margem EBITDA" value={c.ebitdaPct} prev={v.ebitdaPct} fmt={fmtPct} deltaAbs sub={eur(c.ebitda)} />
        <Kpi label="Margem EBIT" value={c.ebitPct} prev={v.ebitPct} fmt={fmtPct} deltaAbs sub={eur(c.ebit)} />
        <Kpi label="Margem líquida" value={c.netMarginPct} prev={v.netMarginPct} fmt={fmtPct} deltaAbs sub={eur(c.result)} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="Das vendas ao resultado">
          <Waterfall
            steps={[
              { label: 'Vendas', value: c.sales, total: true },
              { label: 'Custo vendas', value: -c.cogs },
              { label: 'FSE', value: -c.fse },
              { label: 'Pessoal', value: -c.staff },
              { label: 'Outros', value: c.otherInc - c.otherExp },
              { label: 'EBITDA', value: c.ebitda, total: true },
              { label: 'Deprec.', value: -c.dep },
              { label: 'Financ.', value: c.finInc - c.finExp },
              { label: 'Imposto', value: -c.tax },
              { label: 'Resultado', value: c.result, total: true },
            ]}
          />
        </ChartCard>
        <ChartCard title="Estrutura de gastos (% das vendas)">
          <ColumnChart
            labels={['Custo vendas', 'FSE', 'Pessoal', 'Deprec.', 'Juros']}
            fmt={fmtPct}
            series={[
              { name: data.from.slice(0, 4), values: [c.cogs, c.fse, c.staff, c.dep, c.finExp].map((x: number) => (c.sales ? (x / c.sales) * 100 : 0)), color: C_CUR },
              { name: data.prevFrom.slice(0, 4), values: [v.cogs, v.fse, v.staff, v.dep, v.finExp].map((x: number) => (v.sales ? (x / v.sales) * 100 : 0)), color: C_PREV },
            ]}
          />
        </ChartCard>
      </ChartGrid>
      <div className="card" style={{ marginTop: 16 }}>
        <DataTable
          rows={rows.map(([l, k, pk]) => ({ id: k, l, k, pk }))}
          columns={[
            { h: 'Indicador', r: (r: any) => r.l },
            { h: 'Período', r: (r: any) => <Money v={c[r.k]} strong />, num: true },
            { h: '% vendas', r: (r: any) => pctTxt(c.sales ? (c[r.k] / c.sales) * 100 : null), num: true },
            { h: 'Homólogo', r: (r: any) => <Money v={v[r.k]} />, num: true },
            { h: '% vendas', r: (r: any) => pctTxt(v.sales ? (v[r.k] / v.sales) * 100 : null), num: true },
            { h: 'Variação', r: (r: any) => <Change cur={c[r.k]} prev={v[r.k]} />, num: true },
          ]}
        />
      </div>
    </>
  );
}

type R = { k: string; label: string; fmt: (v: number | null) => string; hint: string; good?: (v: number) => boolean | null; invert?: boolean };
const x = (v: number | null) => (v == null ? '—' : numTxt(v));
const p0 = (v: number | null) => pctTxt(v);
const d0 = (v: number | null) => (v == null ? '—' : `${v} dias`);
const e0 = (v: number | null) => (v == null ? '—' : eur(v));
const GROUPS: Array<[string, R[]]> = [
  [
    'Liquidez',
    [
      {
        k: 'currentRatio',
        label: 'Liquidez geral',
        fmt: x,
        hint: 'Ativo corrente ÷ passivo corrente. Acima de 1: o ativo de curto prazo cobre as dívidas de curto prazo.',
        good: (v) => v >= 1.2,
      },
      { k: 'quickRatio', label: 'Liquidez reduzida', fmt: x, hint: '(Ativo corrente − inventários) ÷ passivo corrente. Ideal perto de 1.', good: (v) => v >= 0.9 },
      { k: 'cashRatio', label: 'Liquidez imediata', fmt: x, hint: 'Caixa e bancos ÷ passivo corrente.', good: (v) => v >= 0.2 },
      { k: 'workingCapital', label: 'Fundo de maneio', fmt: e0, hint: 'Ativo corrente − passivo corrente: o que sobra para financiar a atividade.', good: (v) => v > 0 },
    ],
  ],
  [
    'Solvabilidade e endividamento',
    [
      { k: 'solvency', label: 'Solvabilidade', fmt: x, hint: 'Capital próprio ÷ passivo. Acima de 0,5 é confortável.', good: (v) => v >= 0.5 },
      { k: 'equityRatio', label: 'Autonomia financeira', fmt: p0, hint: 'Capital próprio ÷ ativo. Os bancos gostam de ver acima de 30%.', good: (v) => v >= 30 },
      { k: 'debtRatio', label: 'Endividamento', fmt: p0, hint: 'Passivo ÷ ativo.', good: (v) => v <= 70, invert: true },
      { k: 'gearing', label: 'Dívida financeira ÷ capital próprio', fmt: x, hint: 'Peso dos empréstimos face aos capitais próprios.', good: (v) => v <= 1, invert: true },
      { k: 'netDebt', label: 'Dívida líquida', fmt: e0, hint: 'Empréstimos − caixa e bancos. Negativa: a empresa tem mais dinheiro do que dívida.', invert: true },
      { k: 'netDebtToEbitda', label: 'Dívida líquida ÷ EBITDA', fmt: x, hint: 'Anos de EBITDA para pagar a dívida. Abaixo de 3 é saudável.', good: (v) => v <= 3, invert: true },
      { k: 'interestCover', label: 'Cobertura dos juros', fmt: x, hint: 'EBIT ÷ juros suportados. Acima de 3 é confortável.', good: (v) => v >= 3 },
    ],
  ],
  [
    'Rentabilidade',
    [
      { k: 'roe', label: 'Rentabilidade do capital próprio (ROE)', fmt: p0, hint: 'Resultado líquido ÷ capital próprio.', good: (v) => v >= 8 },
      { k: 'roa', label: 'Rentabilidade do ativo (ROA)', fmt: p0, hint: 'Resultado líquido ÷ ativo total.', good: (v) => v >= 4 },
      { k: 'roce', label: 'Rentabilidade do capital investido (ROCE)', fmt: p0, hint: 'EBIT ÷ (capital próprio + dívida financeira).', good: (v) => v >= 10 },
    ],
  ],
  [
    'Prazos médios',
    [
      { k: 'dso', label: 'Prazo médio de recebimento', fmt: d0, hint: 'Saldo de clientes ÷ vendas com IVA × 365.', invert: true },
      { k: 'dpo', label: 'Prazo médio de pagamento', fmt: d0, hint: 'Saldo de fornecedores ÷ compras e FSE com IVA × 365.' },
      { k: 'dio', label: 'Rotação do inventário', fmt: d0, hint: 'Inventário ÷ custo das vendas × 365.', invert: true },
    ],
  ],
];

export function Ratios() {
  const [at, setAt] = useState(today());
  const { data } = useFin('/finance/analysis/ratios', { at });
  if (!data) return <Loading />;
  const c = data.cur.ratios;
  const v = data.prev.ratios;
  const cycle = c.dso != null && c.dio != null && c.dpo != null ? c.dso + c.dio - c.dpo : null;
  return (
    <>
      <FinHead title="🧮 Rácios financeiros" sub={`Balanço a ${dmy(at)} e resultados dos últimos 12 meses, comparados com há um ano`}>
        <input type="date" value={at} onChange={(e) => setAt(e.target.value)} />
      </FinHead>
      <KpiGrid>
        <Kpi label="Fundo de maneio" value={c.workingCapital} prev={v.workingCapital} />
        <Kpi label="Liquidez geral" value={c.currentRatio} prev={v.currentRatio} fmt={(z) => numTxt(z)} />
        <Kpi label="Autonomia financeira" value={c.equityRatio} prev={v.equityRatio} fmt={fmtPct} deltaAbs />
        <Kpi label="ROE" value={c.roe} prev={v.roe} fmt={fmtPct} deltaAbs />
        <Kpi label="Ciclo de caixa" value={cycle} fmt={(z) => `${z} dias`} hint="Recebimento + inventário − pagamento: dias que a empresa tem de financiar" invert />
      </KpiGrid>
      {GROUPS.map(([g, rs]) => (
        <section className="card" key={g} style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>{g}</h3>
          <DataTable
            rows={rs.map((r) => ({ ...r, id: r.k }))}
            noExport={false}
            exportTitle={`Rácios ${g}`}
            columns={[
              { h: 'Rácio', r: (r: any) => r.label },
              {
                h: dmy(data.cur.at),
                r: (r: any) => {
                  const val = c[r.k];
                  const ok = val == null || !r.good ? null : r.good(val);
                  return <strong style={{ color: ok == null ? undefined : ok ? 'var(--green)' : 'var(--red)' }}>{r.fmt(val)}</strong>;
                },
                num: true,
              },
              { h: dmy(data.prev.at), r: (r: any) => r.fmt(v[r.k]), num: true },
              { h: 'Como se calcula', r: (r: any) => <span className="muted small">{r.hint}</span> },
            ]}
          />
        </section>
      ))}
    </>
  );
}

export function Evolution() {
  const { data } = useFin('/finance/analysis/evolution');
  if (!data) return <Loading />;
  const m = data.months;
  const labels = m.map((r: any) => `${MONTHS[Number(r.month.slice(5)) - 1]} ${r.month.slice(2, 4)}`);
  const cum = (k: string) => {
    let s = 0;
    let y = '';
    return m.map((r: any) => {
      if (r.month.slice(0, 4) !== y) {
        y = r.month.slice(0, 4);
        s = 0;
      }
      s += r[k];
      return s;
    });
  };
  return (
    <>
      <FinHead title="📉 Evolução de resultados" sub={`Últimos 24 meses (${dmy(data.from)} a ${dmy(data.to)})`} />
      <ChartGrid>
        <ChartCard
          title="Vendas e margem bruta"
          table={{
            rows: m,
            columns: [
              { h: 'Mês', r: (r: any) => r.month },
              { h: 'Vendas', r: (r: any) => eur(r.sales), num: true },
              { h: 'Margem bruta', r: (r: any) => eur(r.gross), num: true },
              { h: 'EBITDA', r: (r: any) => eur(r.ebitda), num: true },
              { h: 'EBIT', r: (r: any) => eur(r.ebit), num: true },
              { h: 'Resultado', r: (r: any) => eur(r.result), num: true },
            ],
          }}
        >
          <ColumnChart
            labels={labels}
            series={[
              { name: 'Vendas', values: m.map((r: any) => r.sales), color: C_CUR },
              { name: 'Margem bruta', values: m.map((r: any) => r.gross), color: C_PREV },
            ]}
          />
        </ChartCard>
        <ChartCard title="EBITDA, EBIT e resultado">
          <LineChart
            labels={labels}
            series={[
              { name: 'EBITDA', values: m.map((r: any) => r.ebitda), color: C_GOOD },
              { name: 'EBIT', values: m.map((r: any) => r.ebit), color: C_PREV },
              { name: 'Resultado', values: m.map((r: any) => r.result), color: C_BAD, dashed: true },
            ]}
          />
        </ChartCard>
        <ChartCard title="Margens (%)">
          <LineChart
            labels={labels}
            fmt={fmtPct}
            yFmt={fmtPct}
            series={[
              { name: 'Margem bruta', values: m.map((r: any) => r.grossMarginPct ?? null), color: C_CUR },
              { name: 'Margem líquida', values: m.map((r: any) => r.netMarginPct ?? null), color: C_BAD },
            ]}
          />
        </ChartCard>
        <ChartCard title="Resultado acumulado no ano">
          <LineChart labels={labels} series={[{ name: 'Resultado acumulado', values: cum('result'), color: C_GOOD, area: true }]} />
        </ChartCard>
      </ChartGrid>
    </>
  );
}
