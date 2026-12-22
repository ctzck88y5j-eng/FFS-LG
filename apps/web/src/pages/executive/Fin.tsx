import { useState } from 'react';
import { C_CUR, C_GOOD, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtPct, Kpi, KpiGrid, LineChart, Waterfall } from '../../components/charts';
import { DataTable, Field, Loading, PageHead, Tabs } from '../../components/ui';
import { post } from '../../lib/api';
import { Forecast } from '../Treasury';
import { d0, e0, Go, k0, KV, Note, p1, type Row, Section, useEx, x2 } from './common';

const fE = (v: number) => k0(v);
const fX = (v: number) => x2(v);
const sign = (v: number | null | undefined, invert = false) => (v == null ? '' : (invert ? -v : v) >= 0 ? 'pos' : 'neg');

export const useEpm = () => useEx<Row>('epm').data;

/** Comparação ano a ano */
function Delta({ cur, prev, fmt = e0, invert }: { cur?: number | null; prev?: number | null; fmt?: (v: unknown) => string; invert?: boolean }) {
  if (cur == null || prev == null) return <span className="muted">—</span>;
  const d = cur - prev;
  return (
    <span className={sign(d, invert)}>
      {d > 0 ? '+' : ''}
      {fmt(d)}
    </span>
  );
}

// ───────────── PERFORMANCE FINANCEIRA ─────────────

export function EbitdaEbit() {
  const e = useEpm();
  const { data: years = [] } = useEx<Row[]>('years');
  if (!e) return <Loading />;
  const is = e.is;
  const p = e.isPrev;
  return (
    <>
      <PageHead title="📊 EBITDA e EBIT" sub={`Últimos 12 meses (${e.from} a ${e.at}) comparados com os 12 meses anteriores`} />
      <KpiGrid>
        <Kpi label="EBITDA" value={is.ebitda} prev={p.ebitda} fmt={fE} sub={`margem ${p1(is.ebitdaPct)}`} />
        <Kpi label="EBIT" value={is.ebit} prev={p.ebit} fmt={fE} sub={`margem ${p1(is.ebitPct)}`} />
        <Kpi label="Margem EBITDA" value={is.ebitdaPct} prev={p.ebitdaPct} fmt={fmtPct} deltaAbs />
        <Kpi label="Resultado líquido" value={is.result} prev={p.result} fmt={fE} />
        <Kpi
          label="Alavanca operacional"
          value={e.breakEven.operatingLeverage}
          fmt={fX}
          hint="Margem de contribuição / EBIT: quanto varia o EBIT por cada 1% de variação das vendas"
        />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="Das vendas ao resultado líquido" span={2}>
          <Waterfall
            steps={[
              { label: 'Vendas', value: is.sales, total: true },
              { label: 'CMVMC', value: -is.cogs },
              { label: 'FSE', value: -is.fse },
              { label: 'Pessoal', value: -is.staff },
              { label: 'Outros', value: is.otherInc - is.otherExp },
              { label: 'EBITDA', value: is.ebitda, total: true },
              { label: 'Depreciações', value: -is.dep },
              { label: 'EBIT', value: is.ebit, total: true },
              { label: 'Juros', value: is.finInc - is.finExp },
              { label: 'Impostos', value: -is.tax },
              { label: 'Resultado', value: is.result, total: true },
            ]}
          />
        </ChartCard>
        <ChartCard
          title="Evolução anual"
          table={{
            rows: years,
            columns: [
              { h: 'Ano', r: (y: Row) => `${y.year}${y.partial ? ' (incompleto)' : ''}` },
              { h: 'Vendas', r: (y: Row) => e0(y.sales), num: true },
              { h: 'EBITDA', r: (y: Row) => e0(y.ebitda), num: true },
              { h: 'Margem', r: (y: Row) => p1(y.ebitdaPct), num: true },
              { h: 'EBIT', r: (y: Row) => e0(y.ebit), num: true },
              { h: 'Resultado', r: (y: Row) => e0(y.result), num: true },
            ],
          }}
        >
          <ColumnChart
            labels={years.map((y) => `${y.year}${y.partial ? '*' : ''}`)}
            series={[
              { name: 'EBITDA', values: years.map((y) => y.ebitda) },
              { name: 'EBIT', values: years.map((y) => y.ebit), color: C_PREV },
              { name: 'Resultado', values: years.map((y) => y.result), color: C_GOOD },
            ]}
          />
        </ChartCard>
        <Section title="Demonstração resumida">
          <DataTable
            noExport
            rows={[
              ['Vendas e serviços', is.sales, p.sales],
              ['Custo das mercadorias', -is.cogs, -p.cogs],
              ['Margem bruta', is.gross, p.gross],
              ['Fornecimentos e serviços externos', -is.fse, -p.fse],
              ['Gastos com o pessoal', -is.staff, -p.staff],
              ['Outros rendimentos e gastos', is.otherInc - is.otherExp, p.otherInc - p.otherExp],
              ['EBITDA', is.ebitda, p.ebitda],
              ['Depreciações e amortizações', -is.dep, -p.dep],
              ['EBIT', is.ebit, p.ebit],
              ['Resultado financeiro', is.finInc - is.finExp, p.finInc - p.finExp],
              ['Resultado antes de impostos', is.rai, p.rai],
              ['Imposto sobre o rendimento', -is.tax, -p.tax],
              ['Resultado líquido', is.result, p.result],
            ].map(([l, a, b]) => ({ l, a, b }))}
            columns={[
              { h: '', r: (r: Row) => (['EBITDA', 'EBIT', 'Resultado líquido', 'Margem bruta'].includes(r.l) ? <b>{r.l}</b> : r.l) },
              { h: '12 meses', r: (r: Row) => e0(r.a), num: true },
              { h: 'Anteriores', r: (r: Row) => e0(r.b), num: true },
              { h: 'Variação', r: (r: Row) => <Delta cur={r.a} prev={r.b} />, num: true },
              { h: '% vendas', r: (r: Row) => p1(is.sales ? (r.a / is.sales) * 100 : null), num: true },
            ]}
          />
        </Section>
      </ChartGrid>
      <Note>
        Mais detalhe: <Go to="/financeiro/analises/margens">Financeiro › Margens, EBITDA e EBIT</Go> · <Go to="/executive/fin/income">Demonstração de resultados</Go>
      </Note>
    </>
  );
}

export function CashFlowView() {
  const e = useEpm();
  if (!e) return <Loading />;
  const c = e.cash;
  return (
    <>
      <PageHead title="💧 Cash Flow" sub="Fluxo de caixa operacional, livre e para o acionista (últimos 12 meses)">
        <Go to="/financeiro/tesouraria/cash-flow">Mapa de fluxos de caixa (método direto)</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="Fluxo de caixa operacional" value={c.operating} fmt={fE} />
        <Kpi label="CAPEX" value={c.capex} fmt={fE} invert />
        <Kpi label="Fluxo de caixa livre (FCF)" value={c.fcf} fmt={fE} tone={c.fcf < 0 ? 'bad' : 'good'} />
        <Kpi label="FCF para o acionista (FCFE)" value={c.fcfe} fmt={fE} />
        <Kpi label="Conversão do EBITDA em caixa" value={c.fcfConversion} fmt={fmtPct} />
        <Kpi label="Meses de gastos cobertos pela caixa" value={c.cashMonths} fmt={(v) => `${v.toLocaleString('pt-PT')} meses`} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="Do EBITDA ao fluxo de caixa livre" span={2}>
          <Waterfall
            steps={[
              { label: 'EBITDA', value: c.ebitda, total: true },
              { label: 'Impostos', value: -c.tax },
              { label: 'Δ fundo de maneio', value: -c.deltaWc },
              { label: 'FC operacional', value: c.operating, total: true },
              { label: 'CAPEX', value: -c.capex },
              { label: 'FCF', value: c.fcf, total: true },
              { label: 'Juros líquidos de imposto', value: c.fcfe - c.fcf },
              { label: 'FCFE', value: c.fcfe, total: true },
            ]}
          />
        </ChartCard>
        <Section title="Fundo de maneio e ciclo de caixa">
          <KV
            rows={[
              ['Fundo de maneio (ativo corrente − passivo corrente)', e0(c.workingCapital)],
              ['Fundo de maneio operacional (stocks + clientes − fornecedores)', e0(c.opWorkingCapital), `${p1(c.opWcPctSales)} das vendas`],
              ['Variação do fundo de maneio operacional', e0(c.deltaWc), c.deltaWc > 0 ? 'consumiu caixa' : 'libertou caixa'],
              ['Prazo médio de recebimento (DSO)', d0(c.dso)],
              ['Prazo médio de stocks (DIO)', d0(c.dio)],
              ['Prazo médio de pagamento (DPO)', d0(c.dpo)],
              [<b key="c">Ciclo de conversão de caixa</b>, <b key="v">{d0(c.ccc)}</b>, 'DSO + DIO − DPO'],
            ]}
          />
        </Section>
      </ChartGrid>
      <Note>FCF = EBITDA − imposto − aumento do fundo de maneio operacional − CAPEX (método indireto simplificado). FCFE = FCF − juros após imposto.</Note>
    </>
  );
}

export function Returns() {
  const e = useEpm();
  if (!e) return <Loading />;
  const r = e.returns;
  const rp = e.ratiosPrev;
  return (
    <>
      <PageHead title="💹 Rentabilidade do capital" sub="ROE, ROA, ROIC, ROCE, EVA e análise DuPont">
        <Go to="/executive/gov/settings">⚙️ Custo do capital</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="ROE — rendibilidade do capital próprio" value={r.roe} prev={rp.roe} deltaAbs fmt={fmtPct} />
        <Kpi label="ROA — rendibilidade do ativo" value={r.roa} prev={rp.roa} deltaAbs fmt={fmtPct} />
        <Kpi label="ROIC — retorno do capital investido" value={r.roic} fmt={fmtPct} sub={`NOPAT ${k0(r.nopat)} / capital ${k0(r.investedCapital)}`} />
        <Kpi label="ROCE — retorno do capital empregue" value={r.roce} prev={rp.roce} deltaAbs fmt={fmtPct} />
        <Kpi label="WACC — custo médio do capital" value={r.wacc} fmt={fmtPct} />
        <Kpi label="Spread ROIC − WACC" value={r.spread} fmt={fmtPct} tone={r.spread < 0 ? 'bad' : 'good'} />
        <Kpi label="EVA — valor económico acrescentado" value={r.eva} fmt={fE} tone={r.eva < 0 ? 'bad' : 'good'} />
        <Kpi label="Margem EBITDA" value={r.ebitdaMargin} fmt={fmtPct} />
      </KpiGrid>
      <ChartGrid>
        <Section title="🔬 Análise DuPont do ROE">
          <div className="dupont">
            <div>
              <b>{p1(r.dupont.margin)}</b>
              <span className="muted small">Margem líquida</span>
            </div>
            <span>×</span>
            <div>
              <b>{x2(r.dupont.turnover)}</b>
              <span className="muted small">Rotação do ativo</span>
            </div>
            <span>×</span>
            <div>
              <b>{x2(r.dupont.leverage)}</b>
              <span className="muted small">Alavancagem financeira</span>
            </div>
            <span>=</span>
            <div>
              <b>{p1(r.roe)}</b>
              <span className="muted small">ROE</span>
            </div>
          </div>
        </Section>
        <Section title="Criação de valor (EVA)">
          <KV
            rows={[
              ['EBIT', e0(e.is.ebit)],
              [`Imposto teórico (${p1(e.settings.taxRate)})`, e0(-(e.is.ebit - r.nopat))],
              ['NOPAT (resultado operacional após imposto)', e0(r.nopat)],
              ['Capital investido (capital próprio + dívida líquida)', e0(r.investedCapital)],
              [`Custo do capital (WACC ${p1(r.wacc)})`, e0(-(r.wacc / 100) * Math.max(0, r.investedCapital))],
              [
                <b key="e">EVA</b>,
                <b key="v" className={sign(r.eva)}>
                  {e0(r.eva)}
                </b>,
                r.eva >= 0 ? 'cria valor' : 'destrói valor',
              ],
            ]}
          />
          <Note>
            WACC = E/(D+E) × custo do capital próprio ({p1(e.settings.costOfEquity)}) + D/(D+E) × custo da dívida ({p1(e.settings.costOfDebt)}) × (1 − t).
          </Note>
        </Section>
      </ChartGrid>
    </>
  );
}

export function Debt() {
  const e = useEpm();
  if (!e) return <Loading />;
  const d = e.debt;
  return (
    <>
      <PageHead title="🏦 Endividamento" sub="Dívida financeira, dívida líquida, cobertura do serviço da dívida e financiamentos">
        <Go to="/financeiro/tesouraria/financiamentos">Financiamentos</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="Dívida financeira" value={d.total} fmt={fE} />
        <Kpi label="Caixa e depósitos" value={d.cash} fmt={fE} />
        <Kpi label="Dívida líquida" value={d.netDebt} fmt={fE} invert />
        <Kpi
          label="Dívida líquida / EBITDA"
          value={d.netDebtToEbitda}
          fmt={fX}
          invert
          tone={d.netDebtToEbitda > 3.5 ? 'bad' : d.netDebtToEbitda > 2.5 ? 'warn' : 'good'}
          hint="Acima de 3,5x é considerado elevado pela banca"
        />
        <Kpi
          label="DSCR — cobertura do serviço da dívida"
          value={d.dscr}
          fmt={fX}
          tone={d.dscr != null && d.dscr < 1.2 ? 'bad' : 'good'}
          hint="(EBITDA − impostos) / (capital + juros dos próximos 12 meses). Mínimo habitual 1,2x"
        />
        <Kpi label="Cobertura dos juros" value={d.interestCover} fmt={fX} />
        <Kpi label="Gearing (dívida líquida / capital próprio)" value={d.gearing} fmt={fmtPct} invert />
        <Kpi label="Autonomia financeira" value={d.equityRatio} fmt={fmtPct} />
      </KpiGrid>
      <ChartGrid>
        <Section title="Serviço da dívida">
          <KV
            rows={[
              ['Capital + juros a pagar nos próximos 12 meses', e0(d.service12)],
              ['Juros pagos nos últimos 12 meses', e0(d.interest12)],
              ['Rácio de endividamento (passivo / ativo)', p1(d.debtRatio)],
              ['Impacto de +1 p.p. nas taxas de juro', e0(d.total * 0.01), 'por ano'],
            ]}
          />
        </Section>
        <ChartCard title="Estrutura de financiamento">
          <ColumnChart
            labels={['Capital próprio', 'Dívida de longo prazo', 'Dívida de curto prazo', 'Fornecedores', 'Estado', 'Outros']}
            series={[
              {
                name: 'Valor',
                values: [e.bs.totalEquity, e.bs.liab.loansLong, e.bs.liab.loansShort, e.bs.liab.suppliers, e.bs.liab.state, e.bs.liab.other + e.bs.liab.customerAdvances],
              },
            ]}
          />
        </ChartCard>
      </ChartGrid>
      <DataTable
        rows={d.loans}
        exportTitle="Financiamentos"
        columns={[
          { h: 'Financiamento', r: (l: Row) => l.name },
          { h: 'Entidade', r: (l: Row) => l.lender },
          { h: 'Montante', r: (l: Row) => e0(l.principal), num: true },
          { h: 'Em dívida', r: (l: Row) => e0(l.outstanding), num: true },
          { h: 'Taxa', r: (l: Row) => p1(l.rate), num: true },
          { h: 'Prestação', r: (l: Row) => e0(l.installment), num: true },
          { h: 'Próxima', r: (l: Row) => l.nextDate ?? '—' },
          { h: 'Em atraso', r: (l: Row) => (l.overdue ? <span className="neg">{l.overdue}</span> : '—'), num: true },
        ]}
        empty="Sem financiamentos registados."
      />
    </>
  );
}

export function Liquidity() {
  const e = useEpm();
  if (!e) return <Loading />;
  const l = e.liquidity;
  const p = e.ratiosPrev;
  return (
    <>
      <PageHead title="💧 Liquidez e solvabilidade" sub="Capacidade de pagar as dívidas de curto prazo e solidez do balanço">
        <Go to="/financeiro/analises/racios">Todos os rácios</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="Liquidez geral" value={l.current} prev={p.currentRatio} fmt={fX} hint="Ativo corrente / passivo corrente (desejável > 1,2)" />
        <Kpi label="Liquidez reduzida" value={l.quick} prev={p.quickRatio} fmt={fX} hint="(Ativo corrente − inventários) / passivo corrente" />
        <Kpi label="Liquidez imediata" value={l.cash} prev={p.cashRatio} fmt={fX} hint="Caixa / passivo corrente" />
        <Kpi label="Solvabilidade" value={l.solvency} prev={p.solvency} fmt={fX} hint="Capital próprio / passivo" />
        <Kpi label="Autonomia financeira" value={e.debt.equityRatio} prev={p.equityRatio} deltaAbs fmt={fmtPct} />
        <Kpi label="Fundo de maneio" value={l.workingCapital} prev={p.workingCapital} fmt={fE} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="Ativo corrente vs. passivo corrente">
          <ColumnChart
            labels={['Inventários', 'Clientes', 'Estado', 'Outros', 'Caixa', 'Fornecedores', 'Empréstimos CP', 'Estado (passivo)', 'Outros (passivo)']}
            series={[
              {
                name: 'Valor',
                values: [
                  e.bs.assets.inventories,
                  e.bs.assets.customers,
                  e.bs.assets.state,
                  e.bs.assets.other,
                  e.bs.assets.cash,
                  -e.bs.liab.suppliers,
                  -e.bs.liab.loansShort,
                  -e.bs.liab.state,
                  -(e.bs.liab.other + e.bs.liab.customerAdvances),
                ],
              },
            ]}
          />
        </ChartCard>
        <Section title="Leitura">
          <KV
            rows={[
              ['Ativo corrente', e0(e.bs.currentAssets)],
              ['Passivo corrente', e0(e.bs.currentLiab)],
              ['Capital próprio', e0(e.bs.totalEquity)],
              ['Passivo total', e0(e.bs.totalLiab)],
              ['Capital social', e0(e.bs.equity.capital)],
              ['Capital próprio / capital social', p1(e.bs.equity.capital ? (e.bs.totalEquity / e.bs.equity.capital) * 100 : null), 'abaixo de 50%: art. 35.º do CSC'],
            ]}
          />
        </Section>
      </ChartGrid>
    </>
  );
}

// ───────────── ANÁLISES EPM ─────────────

type A = { k: string; n: string; v: string; def: string; f: string; tone?: 'good' | 'bad' | 'warn' };
export function EpmAnalyses() {
  const e = useEpm();
  const [q, setQ] = useState('');
  if (!e) return <Loading />;
  const r = e.returns;
  const c = e.cash;
  const d = e.debt;
  const g = e.growth;
  const b = e.breakEven;
  const v = e.valuation;
  const groups: Array<{ t: string; items: A[] }> = [
    {
      t: '💹 Rentabilidade e criação de valor',
      items: [
        { k: 'ROE', n: 'Return on Equity', v: p1(r.roe), def: 'Rendibilidade do capital dos sócios', f: 'Resultado líquido / capital próprio' },
        { k: 'ROA', n: 'Return on Assets', v: p1(r.roa), def: 'Rendibilidade de todo o ativo', f: 'Resultado líquido / ativo total' },
        { k: 'ROIC', n: 'Return on Invested Capital', v: p1(r.roic), def: 'Retorno operacional do capital investido', f: 'NOPAT / (capital próprio + dívida líquida)' },
        { k: 'ROCE', n: 'Return on Capital Employed', v: p1(r.roce), def: 'Retorno do capital empregue', f: 'EBIT / (ativo − passivo corrente)' },
        {
          k: 'EVA',
          n: 'Economic Value Added',
          v: e0(r.eva),
          def: 'Valor criado acima do custo do capital',
          f: 'NOPAT − WACC × capital investido',
          tone: r.eva < 0 ? 'bad' : 'good',
        },
        { k: 'EBITDA Margin', n: 'Margem EBITDA', v: p1(r.ebitdaMargin), def: 'Rentabilidade operacional antes de amortizações', f: 'EBITDA / vendas' },
        { k: 'CAGR', n: 'Compound Annual Growth Rate', v: p1(g.cagr), def: `Crescimento anual composto das vendas ${g.cagrYears}`, f: '(vendas finais / iniciais)^(1/anos) − 1' },
        {
          k: 'Shareholder Value',
          n: 'Valor para o acionista',
          v: e0(e.shareholder.equityValue),
          def: `MVA (valor − capital próprio contabilístico): ${e0(e.shareholder.mva)}`,
          f: 'Valor do capital próprio por fluxos de caixa descontados',
        },
      ],
    },
    {
      t: '🧮 Margens, equilíbrio e caixa',
      items: [
        { k: 'Break-even', n: 'Ponto de equilíbrio', v: e0(b.breakEven), def: `Margem de segurança ${p1(b.safetyMarginPct)}`, f: 'Custos fixos / taxa de margem de contribuição' },
        {
          k: 'Contribution Margin',
          n: 'Margem de contribuição',
          v: `${e0(b.contribution)} (${p1(b.contributionPct)})`,
          def: 'O que sobra das vendas após os custos variáveis',
          f: 'Vendas − custos variáveis',
        },
        {
          k: 'Free Cash Flow',
          n: 'Fluxo de caixa livre',
          v: e0(c.fcf),
          def: 'Caixa gerada depois de investir',
          f: 'EBITDA − impostos − Δ fundo de maneio − CAPEX',
          tone: c.fcf < 0 ? 'bad' : undefined,
        },
        {
          k: 'Working Capital',
          n: 'Fundo de maneio',
          v: e0(c.workingCapital),
          def: `Operacional: ${e0(c.opWorkingCapital)} (${p1(c.opWcPctSales)} das vendas)`,
          f: 'Ativo corrente − passivo corrente',
        },
        {
          k: 'Cash Conversion Cycle',
          n: 'Ciclo de conversão de caixa',
          v: d0(c.ccc),
          def: `DSO ${d0(c.dso)} + DIO ${d0(c.dio)} − DPO ${d0(c.dpo)}`,
          f: 'Dias entre pagar ao fornecedor e receber do cliente',
        },
      ],
    },
    {
      t: '🏦 Dívida',
      items: [
        {
          k: 'Net Debt / EBITDA',
          n: 'Dívida líquida / EBITDA',
          v: x2(d.netDebtToEbitda),
          def: 'Anos de EBITDA para pagar a dívida líquida',
          f: '(dívida financeira − caixa) / EBITDA',
          tone: d.netDebtToEbitda > 3.5 ? 'bad' : undefined,
        },
        {
          k: 'DSCR',
          n: 'Debt Service Coverage Ratio',
          v: x2(d.dscr),
          def: 'Cobertura do serviço da dívida dos próximos 12 meses',
          f: '(EBITDA − impostos) / (capital + juros)',
          tone: d.dscr != null && d.dscr < 1.2 ? 'bad' : undefined,
        },
      ],
    },
    {
      t: '🎯 Desempenho e orçamento',
      items: [
        { k: 'Business Unit Profitability', n: 'Rentabilidade por unidade', v: '→', def: 'Resultado de cada unidade de negócio', f: 'Ver Business Performance' },
        { k: 'Budget Variance', n: 'Desvio orçamental', v: '→', def: 'Real vs. orçado por conta e mês', f: 'Ver Orçamentos e previsões' },
        { k: 'Investment ROI', n: 'Retorno dos investimentos', v: '→', def: 'VAL, TIR, ROI e payback de cada projeto', f: 'Ver Patrimónios e investimentos' },
      ],
    },
    {
      t: '🔮 Avaliação e cenários',
      items: [
        {
          k: 'Business Valuation',
          n: 'Avaliação da empresa',
          v: e0(v.dcf.equity),
          def: `Múltiplo EV/EBITDA ${v.multiples.multiple}x: ${e0(v.multiples.equity)}`,
          f: 'Fluxos de caixa descontados ao WACC + valor terminal',
        },
        { k: 'Sensitivity Analysis', n: 'Análise de sensibilidade', v: '→', def: 'Efeito de ±10% em preço, volume e custos', f: 'Ver Simulação de cenários' },
        { k: 'What-if Analysis', n: 'Análise "e se…"', v: '→', def: 'Simule preços, volumes, contratações, CAPEX e dívida', f: 'Ver Simulação de cenários' },
        {
          k: 'Opportunity Cost',
          n: 'Custo de oportunidade',
          v: e0(e.opportunity.idleCashCost),
          def: `Caixa excedentária ${e0(e.opportunity.idleCash)}; custo do capital ${e0(e.opportunity.capitalCharge)}/ano`,
          f: 'Caixa parada × (custo do capital − remuneração dos depósitos)',
        },
        {
          k: 'Sustainable Growth Rate',
          n: 'Crescimento sustentável',
          v: p1(g.sustainable),
          def: `Crescimento atual ${p1(g.salesYoY)}`,
          f: 'ROE × (1 − taxa de distribuição)',
          tone: g.salesYoY > (g.sustainable ?? 100) ? 'warn' : undefined,
        },
      ],
    },
    {
      t: '🏁 Comparação e risco',
      items: [
        {
          k: 'Competitive Benchmarking',
          n: 'Comparação com o setor',
          v: '→',
          def: 'Margens, rentabilidade, prazos e dívida vs. referências',
          f: 'Ver Business Performance › Benchmarking',
        },
        {
          k: 'Risk Concentration',
          n: 'Concentração do risco',
          v: `Top 5: ${p1(e.concentration.customers.top5)}`,
          def: `Índice HHI ${e.concentration.customers.hhi} (${e.concentration.customers.level.toLowerCase()}); fornecedores top 5 ${p1(e.concentration.suppliers.top5)}`,
          f: 'Σ (quota de cada cliente)²',
        },
      ],
    },
  ];
  const links: Record<string, string> = {
    'Business Unit Profitability': '/executive/perf/units',
    'Budget Variance': '/executive/budget/variance',
    'Investment ROI': '/executive/assets/roi',
    'Sensitivity Analysis': '/executive/budget/scenarios',
    'What-if Analysis': '/executive/budget/scenarios',
    'Competitive Benchmarking': '/executive/perf/benchmarking',
    'Business Valuation': '/executive/assets/valuation',
    'Risk Concentration': '/executive/risk/commercial',
  };
  const s = q.toLowerCase();
  return (
    <>
      <PageHead title="🧮 Análises EPM" sub="As principais análises de gestão do desempenho empresarial, calculadas com os dados do ERP">
        <Field label="Procurar">
          <input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="ROIC, EVA, DSCR…" />
        </Field>
      </PageHead>
      {groups.map((gr) => {
        const items = gr.items.filter((i) => !s || `${i.k} ${i.n} ${i.def}`.toLowerCase().includes(s));
        if (!items.length) return null;
        return (
          <section key={gr.t} style={{ marginBottom: 16 }}>
            <h3>{gr.t}</h3>
            <div className="epm-grid">
              {items.map((i) => (
                <div key={i.k} className={`card epm-card ${i.tone ?? ''}`}>
                  <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                    <b>{i.k}</b>
                    <span className="muted small">{i.n}</span>
                  </div>
                  <div className="epm-value">{links[i.k] && i.v === '→' ? <Go to={links[i.k]}>Abrir →</Go> : i.v}</div>
                  <div className="small">{i.def}</div>
                  <div className="muted small">{i.f}</div>
                  {links[i.k] && i.v !== '→' && (
                    <div className="small">
                      <Go to={links[i.k]}>Detalhe →</Go>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

// ───────────── ORÇAMENTOS E PREVISÕES ─────────────

export function BudgetVariance() {
  const [y, setY] = useState(new Date().getFullYear());
  const { data } = useEx<Row>('budget-variance', { year: y });
  const yearSel = (
    <select value={y} onChange={(ev) => setY(Number(ev.target.value))}>
      {[1, 0, -1, -2].map((i) => (
        <option key={i}>{new Date().getFullYear() + i}</option>
      ))}
    </select>
  );
  if (!data) return <Loading />;
  if (!data.report)
    return (
      <>
        <PageHead title="🎯 Real vs. orçamento">{yearSel}</PageHead>
        <div className="card">
          Não há orçamento para {y}. <Go to="/financeiro/orcamentos/lista">Criar o orçamento</Go>
        </div>
      </>
    );
  const r = data.report;
  const res = r.result;
  const months = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const top = [...r.rows].sort((a: Row, b: Row) => Math.abs(b.variance) - Math.abs(a.variance)).slice(0, 10);
  return (
    <>
      <PageHead title="🎯 Real vs. orçamento" sub={`${data.budget.name} · ${r.closedMonths} meses fechados`}>
        {yearSel}
        <Go to="/financeiro/orcamentos/controlo">Controlo orçamental detalhado</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="Resultado orçado no ano" value={res.year} fmt={fE} />
        <Kpi label="Orçado até à data" value={res.ytdBudget} fmt={fE} />
        <Kpi label="Real até à data" value={res.ytdReal} fmt={fE} tone={res.ytdReal < res.ytdBudget ? 'warn' : 'good'} />
        <Kpi label="Desvio" value={res.ytdReal - res.ytdBudget} fmt={fE} tone={res.ytdReal < res.ytdBudget ? 'bad' : 'good'} />
        <Kpi label="Previsão de fecho" value={res.forecast} fmt={fE} sub={`${p1(res.year ? ((res.forecast - res.year) / Math.abs(res.year)) * 100 : null)} face ao orçado`} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="Resultado mensal: real vs. orçado" span={2}>
          <ColumnChart
            labels={months}
            series={[
              { name: 'Orçado', values: res.budget, color: C_PREV },
              { name: 'Real', values: res.actual.map((v: number, i: number) => (i < r.closedMonths ? v : null)), color: C_CUR },
            ]}
          />
        </ChartCard>
      </ChartGrid>
      <h3>Maiores desvios</h3>
      <DataTable
        rows={top}
        exportTitle="Desvios orçamentais"
        columns={[
          { h: 'Conta', r: (x: Row) => `${x.account} ${x.name}` },
          { h: 'Orçado até à data', r: (x: Row) => e0(x.ytdBudget), num: true },
          { h: 'Real até à data', r: (x: Row) => e0(x.ytdReal), num: true },
          { h: 'Desvio', r: (x: Row) => <span className={x.favourable ? 'pos' : 'neg'}>{e0(x.variance)}</span>, num: true },
          { h: '%', r: (x: Row) => p1(x.variancePct), num: true },
          { h: 'Previsão de fecho', r: (x: Row) => e0(x.forecast), num: true },
          { h: 'Orçado no ano', r: (x: Row) => e0(x.year), num: true },
        ]}
      />
    </>
  );
}

export function DepartmentBudgets() {
  const { data: rcs = [] } = useEx<Row[]>('/exec/r/respCenters');
  const { data: u } = useEx<Row>('perf/units', { from: `${new Date().getFullYear()}-01-01` });
  const centers: Row[] = u?.centers ?? [];
  const elapsed = (Date.now() - Date.UTC(new Date().getFullYear(), 0, 1)) / (365 * 86400000);
  const rows: Row[] = rcs.map((r) => {
    const c = centers.find((x) => x.code === r.centerCode);
    const actual = c ? (r.kind === 'CUSTO' ? Number(c.direct ?? 0) + Number(c.allocated ?? 0) : r.kind === 'PROVEITO' ? Number(c.revenue ?? 0) : Number(c.result ?? 0)) : null;
    const budgetToDate = Number(r.budget || 0) * elapsed;
    return { ...r, actual, budgetToDate, variance: actual == null ? null : actual - budgetToDate, usedPct: r.budget && actual != null ? (actual / r.budget) * 100 : null };
  });
  return (
    <>
      <PageHead title="🏢 Orçamentos departamentais" sub="Orçamento de cada centro de responsabilidade comparado com o real do controlo de gestão (ano corrente)">
        <Go to="/executive/org/centers">✏️ Centros de responsabilidade</Go>
      </PageHead>
      <ChartCard title="Execução do orçamento por centro" sub={`${p1(elapsed * 100)} do ano decorrido`}>
        <ColumnChart
          labels={rows.map((r) => r.code)}
          series={[
            { name: 'Orçamento proporcional', values: rows.map((r) => r.budgetToDate), color: C_PREV },
            { name: 'Real', values: rows.map((r) => r.actual), color: C_CUR },
          ]}
        />
      </ChartCard>
      <DataTable
        rows={rows}
        exportTitle="Orçamentos departamentais"
        columns={[
          { h: 'Centro', r: (r: Row) => `${r.code} ${r.name}` },
          { h: 'Tipo', r: (r: Row) => r.kind },
          { h: 'Responsável', r: (r: Row) => r.manager },
          { h: 'Orçamento anual', r: (r: Row) => e0(r.budget), num: true },
          { h: 'Orçamento até hoje', r: (r: Row) => e0(r.budgetToDate), num: true },
          { h: 'Real', r: (r: Row) => e0(r.actual), num: true },
          {
            h: 'Desvio',
            r: (r: Row) => (r.variance == null ? '—' : <span className={(r.kind === 'CUSTO' ? -r.variance : r.variance) >= 0 ? 'pos' : 'neg'}>{e0(r.variance)}</span>),
            num: true,
          },
          { h: 'Executado', r: (r: Row) => p1(r.usedPct), num: true },
        ]}
        empty="Registe os centros de responsabilidade com o orçamento anual."
      />
      <Note>Centros de custo: gastos diretos + imputados; de proveitos: vendas; de resultados: resultado. O orçamento até hoje é proporcional ao tempo decorrido.</Note>
    </>
  );
}

export function RollingForecast() {
  const { data } = useEx<Row>('rolling');
  if (!data) return <Loading />;
  const all = [...data.history.slice(-12), ...data.forecast];
  return (
    <>
      <PageHead title="🔄 Rolling Forecast" sub="Previsão contínua dos próximos 12 meses, atualizada todos os meses com o real" />
      <KpiGrid>
        <Kpi label="Vendas dos últimos 12 meses" value={data.last12.sales} fmt={fE} />
        <Kpi label="Vendas previstas (próximos 12)" value={data.next12.sales} prev={data.last12.sales} fmt={fE} />
        <Kpi label="EBITDA dos últimos 12 meses" value={data.last12.ebitda} fmt={fE} />
        <Kpi label="EBITDA previsto (próximos 12)" value={data.next12.ebitda} prev={data.last12.ebitda} fmt={fE} />
        <Kpi label="Tendência" value={data.trendPct} fmt={fmtPct} />
      </KpiGrid>
      <ChartCard
        title="Real e previsão"
        table={{
          rows: all,
          columns: [
            { h: 'Mês', r: (m: Row) => m.label },
            { h: 'Vendas', r: (m: Row) => e0(m.sales), num: true },
            { h: 'Margem bruta', r: (m: Row) => e0(m.gross), num: true },
            { h: 'EBITDA', r: (m: Row) => e0(m.ebitda), num: true },
            { h: '', r: (m: Row) => (m.forecast ? 'previsão' : 'real') },
          ],
        }}
      >
        <LineChart
          labels={all.map((m) => m.label)}
          series={[
            { name: 'Vendas reais', values: all.map((m) => (m.forecast ? null : m.sales)), area: true },
            { name: 'Vendas previstas', values: all.map((m, i) => (m.forecast || (all[i + 1]?.forecast && !m.forecast) ? m.sales : null)), dashed: true, color: C_PREV },
            { name: 'EBITDA', values: all.map((m) => m.ebitda), color: C_GOOD },
          ]}
        />
      </ChartCard>
      <Note>{data.method}</Note>
    </>
  );
}

const WI: Array<[string, string, string]> = [
  ['pricePct', 'Preço de venda (%)', 'ex.: 3'],
  ['volumePct', 'Volume de vendas (%)', 'ex.: -5'],
  ['cogsPct', 'Custo das mercadorias (%)', ''],
  ['fsePct', 'Fornecimentos e serviços (%)', ''],
  ['staffPct', 'Salários existentes (%)', ''],
  ['newHires', 'Novas contratações (pessoas)', ''],
  ['hireCost', 'Salário base de cada contratação (€)', '1200'],
  ['capex', 'Investimento (CAPEX €)', ''],
  ['newDebt', 'Novo financiamento (€)', ''],
  ['debtRate', 'Taxa do financiamento (%)', ''],
  ['dsoDays', 'Variação do prazo de recebimento (dias)', ''],
];
export function Scenarios() {
  const [tab, setTab] = useState<'wi' | 'sens'>('wi');
  const [v, setV] = useState<Record<string, string>>({});
  const [res, setRes] = useState<Row | null>(null);
  const { data: sens } = useEx<Row>('sensitivity', {}, tab === 'sens');
  const run = async () =>
    setRes(
      await post<Row>(
        '/exec/what-if',
        Object.fromEntries(
          Object.entries(v)
            .filter(([, x]) => x !== '')
            .map(([k, x]) => [k, Number(String(x).replace(',', '.'))]),
        ),
      ),
    );
  const preset = (p: Record<string, string>) => setV(p);
  return (
    <>
      <PageHead title="🧪 Simulação de cenários" sub="Análise what-if e análise de sensibilidade sobre os últimos 12 meses">
        <Go to="/financeiro/orcamentos/cenarios">Cenários do orçamento</Go>
      </PageHead>
      <Tabs
        tabs={[
          ['wi', 'E se… (what-if)'],
          ['sens', 'Sensibilidade'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'wi' && (
        <ChartGrid>
          <Section title="Pressupostos">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              <button className="btn small" onClick={() => preset({ pricePct: '3', volumePct: '-2' })}>
                Aumento de preços
              </button>
              <button className="btn small" onClick={() => preset({ volumePct: '-15' })}>
                Recessão (−15% volume)
              </button>
              <button className="btn small" onClick={() => preset({ volumePct: '10', newHires: '2', hireCost: '1100' })}>
                Expansão
              </button>
              <button className="btn small" onClick={() => preset({ capex: '90000', newDebt: '70000', debtRate: '5' })}>
                Investimento com dívida
              </button>
              <button className="btn small" onClick={() => preset({})}>
                Limpar
              </button>
            </div>
            <div className="form-grid">
              {WI.map(([k, l, ph]) => (
                <Field key={k} label={l}>
                  <input type="number" step="any" value={v[k] ?? ''} placeholder={ph} onChange={(ev) => setV({ ...v, [k]: ev.target.value })} />
                </Field>
              ))}
            </div>
            <button className="btn primary" style={{ marginTop: 8 }} onClick={run}>
              ▶️ Simular
            </button>
          </Section>
          {res && (
            <Section title="Resultado">
              <DataTable
                noExport
                rows={res.lines}
                columns={[
                  { h: '', r: (l: Row) => l.label },
                  { h: 'Atual', r: (l: Row) => e0(l.base), num: true },
                  { h: 'Cenário', r: (l: Row) => <b>{e0(l.scenario)}</b>, num: true },
                  {
                    h: 'Diferença',
                    r: (l: Row) => (
                      <span
                        className={
                          ['Custo das vendas', 'Fornecimentos e serviços externos', 'Gastos com o pessoal', 'Depreciações', 'Juros'].includes(l.label)
                            ? sign(l.delta, true)
                            : sign(l.delta)
                        }
                      >
                        {e0(l.delta)}
                      </span>
                    ),
                    num: true,
                  },
                ]}
              />
              <KV
                rows={[
                  ['Margem EBITDA', `${p1(res.kpis.ebitdaPct.base)} → ${p1(res.kpis.ebitdaPct.scenario)}`],
                  ['Margem líquida', `${p1(res.kpis.netMarginPct.base)} → ${p1(res.kpis.netMarginPct.scenario)}`],
                  ['ROE', `${p1(res.kpis.roe.base)} → ${p1(res.kpis.roe.scenario)}`],
                  ['Dívida líquida', `${e0(res.kpis.netDebt.base)} → ${e0(res.kpis.netDebt.scenario)}`],
                  ['Dívida líquida / EBITDA', `${x2(res.kpis.netDebtToEbitda.base)} → ${x2(res.kpis.netDebtToEbitda.scenario)}`],
                  ['Efeito na caixa (1.º ano)', e0(res.kpis.cashImpact.scenario)],
                ]}
              />
            </Section>
          )}
        </ChartGrid>
      )}
      {tab === 'sens' &&
        (!sens ? (
          <Loading />
        ) : (
          <ChartGrid>
            <ChartCard title={`Tornado: efeito de ±${sens.step}% no EBITDA`} sub={`EBITDA atual ${e0(sens.ebitda)}`}>
              <div className="tornado">
                {sens.rows.map((r: Row) => {
                  const max = Math.max(...sens.rows.map((x: Row) => Math.max(Math.abs(x.up), Math.abs(x.down)))) || 1;
                  return (
                    <div key={r.label} className="tornado-row">
                      <span className="small">{r.label}</span>
                      <div className="tornado-bar">
                        <span className="neg-bar" style={{ width: `${(Math.abs(Math.min(r.up, r.down)) / max) * 50}%` }} />
                        <span className="pos-bar" style={{ width: `${(Math.max(r.up, r.down) / max) * 50}%` }} />
                      </div>
                      <span className="small num">
                        {e0(Math.min(r.up, r.down))} / +{e0(Math.max(r.up, r.down))}
                      </span>
                    </div>
                  );
                })}
              </div>
            </ChartCard>
            <Section title="Sensibilidade do valor da empresa (WACC × crescimento na perpetuidade)">
              <table className="matrix">
                <thead>
                  <tr>
                    <th>WACC \ g</th>
                    {sens.valuation.growths.map((g: number) => (
                      <th key={g}>{p1(g)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sens.valuation.rows.map((r: Row, i: number) => (
                    <tr key={i}>
                      <th>{p1(r.wacc)}</th>
                      {r.values.map((x: number | null, j: number) => (
                        <td key={j} className={i === 2 && j === 2 ? 'num strong' : 'num'}>
                          {x == null ? '—' : k0(x)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          </ChartGrid>
        ))}
    </>
  );
}

export function TreasuryForecast() {
  return (
    <>
      <PageHead title="🔮 Previsão de tesouraria" sub="Saldo previsto semana a semana: recebimentos de clientes, pagamentos a fornecedores, salários, impostos e financiamentos">
        <Go to="/financeiro/tesouraria/previsao">Abrir em Financeiro</Go>
      </PageHead>
      <Forecast />
    </>
  );
}
