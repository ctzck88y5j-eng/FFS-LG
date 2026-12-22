import { useState } from 'react';
import { BarList, C_CUR, C_GOOD, C_PREV, ChartCard, ChartGrid, ColumnChart, fmtPct, Kpi, KpiGrid, LineChart, MixBar, Scatter } from '../../components/charts';
import { DataTable, Field, Loading, PageHead } from '../../components/ui';
import { post } from '../../lib/api';
import { Dot, e0, ExCrud, ExFile, Go, i0, k0, KV, Note, o, p1, type Row, Section, St, useEx, x2 } from './common';
import { useEpm } from './Fin';

const fE = (v: number) => k0(v);
const ltm = (): [string, string] => {
  const t = new Date();
  const f = new Date(t);
  f.setFullYear(t.getFullYear() - 1);
  f.setDate(f.getDate() + 1);
  return [f.toISOString().slice(0, 10), t.toISOString().slice(0, 10)];
};
function Period({ v, set }: { v: [string, string]; set: (v: [string, string]) => void }) {
  return (
    <>
      <Field label="De">
        <input type="date" value={v[0]} onChange={(e) => set([e.target.value, v[1]])} />
      </Field>
      <Field label="Até">
        <input type="date" value={v[1]} onChange={(e) => set([v[0], e.target.value])} />
      </Field>
    </>
  );
}

// ───────────── BUSINESS PERFORMANCE ─────────────

export function ByCompany() {
  const { data } = useEx<Row>('consolidated');
  if (!data) return <Loading />;
  const rows: Row[] = data.rows.filter((r: Row) => r.revenue);
  return (
    <>
      <PageHead title="🏢 Desempenho por empresa" sub={`Empresas do grupo em ${data.year} (a desta empresa até hoje; as restantes pelas últimas contas registadas)`}>
        <Go to="/executive/org/entities">✏️ Contas das participadas</Go>
      </PageHead>
      <ChartGrid>
        <ChartCard title="Vendas e EBITDA por empresa">
          <ColumnChart
            labels={rows.map((r) => r.name.split(',')[0].slice(0, 24))}
            series={[
              { name: 'Vendas', values: rows.map((r) => r.revenue) },
              { name: 'EBITDA', values: rows.map((r) => r.ebitda), color: C_PREV },
            ]}
          />
        </ChartCard>
        <ChartCard title="Margem EBITDA × ROE">
          <Scatter
            points={rows.map((r) => ({ id: r.id, label: r.name, x: r.ebitdaPct ?? 0, y: r.roe ?? 0, r: r.revenue }))}
            xLabel="Margem EBITDA (%)"
            yLabel="ROE (%)"
            fmtX={fmtPct}
            fmtY={fmtPct}
          />
        </ChartCard>
      </ChartGrid>
      <DataTable
        rows={data.rows}
        exportTitle="Desempenho por empresa"
        columns={[
          { h: 'Empresa', r: (r: Row) => r.name },
          { h: '% detida', r: (r: Row) => p1(r.ownershipPct), num: true },
          { h: 'Vendas', r: (r: Row) => e0(r.revenue), num: true },
          { h: 'EBITDA', r: (r: Row) => e0(r.ebitda), num: true },
          { h: 'Margem', r: (r: Row) => p1(r.ebitdaPct), num: true },
          { h: 'Resultado', r: (r: Row) => e0(r.netIncome), num: true },
          { h: 'ROE', r: (r: Row) => p1(r.roe), num: true },
          { h: 'Dívida líquida', r: (r: Row) => e0(r.netDebt), num: true },
          { h: 'Pessoas', r: (r: Row) => i0(r.employees), num: true },
          { h: 'Vendas/pessoa', r: (r: Row) => e0(r.employees ? r.revenue / r.employees : null), num: true },
        ]}
      />
    </>
  );
}

export function ByUnit() {
  const [p, setP] = useState<[string, string]>(ltm());
  const { data } = useEx<Row>('perf/units', { from: p[0], to: p[1] });
  return (
    <>
      <PageHead title="🧭 Desempenho por unidade de negócio" sub="Vendas, margens e resultado de cada unidade (soma dos seus centros de lucro e custo)">
        <Period v={p} set={setP} />
      </PageHead>
      {!data ? (
        <Loading />
      ) : (
        <>
          <ChartGrid>
            <ChartCard title="Resultado por unidade">
              <BarList showDelta={false} items={data.units.map((u: Row) => ({ id: u.id, label: u.name, value: u.result, sub: `margem ${p1(u.resultPct)}` }))} />
            </ChartCard>
            <ChartCard title="Peso nas vendas">
              <MixBar parts={data.units.filter((u: Row) => u.revenue > 0).map((u: Row) => ({ label: u.name, value: u.revenue }))} />
            </ChartCard>
          </ChartGrid>
          <DataTable
            rows={data.units}
            exportTitle="Desempenho por unidade de negócio"
            columns={[
              { h: 'Unidade', r: (u: Row) => <b>{u.name}</b> },
              { h: 'Responsável', r: (u: Row) => u.manager },
              { h: 'Vendas', r: (u: Row) => e0(u.revenue), num: true },
              {
                h: 'Objetivo',
                r: (u: Row) =>
                  u.revenueTarget ? (
                    <>
                      {e0(u.revenueTarget)} <span className="muted small">({p1(u.targetPct)})</span>
                    </>
                  ) : (
                    '—'
                  ),
                num: true,
              },
              { h: 'Margem bruta', r: (u: Row) => e0(u.gross), num: true },
              { h: 'Contribuição', r: (u: Row) => e0(u.contribution), num: true },
              { h: 'Custos imputados', r: (u: Row) => e0(u.allocated), num: true },
              { h: 'Resultado', r: (u: Row) => <span className={u.result < 0 ? 'neg' : ''}>{e0(u.result)}</span>, num: true },
              { h: 'Margem', r: (u: Row) => p1(u.resultPct), num: true },
              { h: 'Centros', r: (u: Row) => <span className="small">{u.centers.join(', ')}</span> },
            ]}
          />
          <Note>
            Os centros são definidos em <Go to="/financeiro/gestao/centros">Financeiro › Centros de custo e de lucro</Go> e ligados às unidades em{' '}
            <Go to="/executive/org/units">Unidades de negócio</Go>. Custos de estrutura imputados em {p1(data.indirectPct)}.
          </Note>
        </>
      )}
    </>
  );
}

export function ByDepartment() {
  const [p, setP] = useState<[string, string]>([`${new Date().getFullYear()}-01-01`, new Date().toISOString().slice(0, 10)]);
  const { data } = useEx<Row>('perf/departments', { from: p[0], to: p[1] });
  return (
    <>
      <PageHead title="👥 Desempenho por departamento" sub="Pessoas, custo do pessoal, despesas e vendas por departamento (Recursos humanos)">
        <Period v={p} set={setP} />
      </PageHead>
      {!data ? (
        <Loading />
      ) : (
        <>
          <ChartCard title="Custo do pessoal e vendas por departamento">
            <ColumnChart
              labels={data.rows.map((r: Row) => r.department)}
              series={[
                { name: 'Custo do pessoal', values: data.rows.map((r: Row) => r.staffCost), color: C_PREV },
                { name: 'Despesas', values: data.rows.map((r: Row) => r.expenses), color: '#c48a1c' },
                { name: 'Vendas', values: data.rows.map((r: Row) => r.revenue), color: C_CUR },
              ]}
            />
          </ChartCard>
          <DataTable
            rows={data.rows}
            exportTitle="Desempenho por departamento"
            columns={[
              { h: 'Departamento', r: (r: Row) => r.department },
              { h: 'Pessoas', r: (r: Row) => r.people, num: true },
              { h: 'Custo do pessoal (estimado)', r: (r: Row) => e0(r.staffCost), num: true },
              { h: 'Despesas', r: (r: Row) => e0(r.expenses), num: true },
              { h: 'Vendas', r: (r: Row) => e0(r.revenue), num: true },
              { h: 'Vendas/pessoa', r: (r: Row) => e0(r.revenuePerHead), num: true },
              { h: 'Custo / vendas', r: (r: Row) => p1(r.costToRevenue), num: true },
            ]}
          />
          <Note>
            Custo do pessoal: salário base × 14 meses × 1,2375 (TSU da entidade patronal), proporcional ao período. Vendas: faturação dos vendedores ligados a colaboradores do
            departamento.
          </Note>
        </>
      )}
    </>
  );
}

export function ByActivity() {
  const [p, setP] = useState<[string, string]>(ltm());
  const { data } = useEx<Row>('perf/activity', { from: p[0], to: p[1] });
  return (
    <>
      <PageHead title="🏷️ Rentabilidade por atividade" sub="Vendas, custo e margem por família de artigos">
        <Period v={p} set={setP} />
      </PageHead>
      {!data ? (
        <Loading />
      ) : (
        <>
          <ChartGrid>
            <ChartCard title="Margem por atividade">
              <BarList
                showDelta={false}
                items={data.rows.map((r: Row) => ({ id: r.activity, label: r.activity, value: r.margin, sub: `${p1(r.marginPct)} · ${p1(r.share)} das vendas` }))}
              />
            </ChartCard>
            <ChartCard title="Peso nas vendas × margem">
              <Scatter
                points={data.rows.map((r: Row) => ({ id: r.activity, label: r.activity, x: r.share, y: r.marginPct ?? 0, r: r.revenue }))}
                xLabel="Peso nas vendas (%)"
                yLabel="Margem (%)"
                fmtX={fmtPct}
                fmtY={fmtPct}
              />
            </ChartCard>
          </ChartGrid>
          <DataTable
            rows={data.rows}
            exportTitle="Rentabilidade por atividade"
            columns={[
              { h: 'Atividade', r: (r: Row) => r.activity },
              { h: 'Vendas', r: (r: Row) => e0(r.revenue), num: true },
              { h: 'Custo', r: (r: Row) => e0(r.cost), num: true },
              { h: 'Margem', r: (r: Row) => e0(r.margin), num: true },
              { h: 'Margem %', r: (r: Row) => p1(r.marginPct), num: true },
              { h: 'Peso', r: (r: Row) => p1(r.share), num: true },
              { h: 'Clientes', r: (r: Row) => r.customers, num: true },
            ]}
          />
        </>
      )}
    </>
  );
}

export function Efficiency() {
  const { data } = useEx<Row>('perf/efficiency');
  if (!data) return <Loading />;
  const c = data.current;
  const m = data.months;
  return (
    <>
      <PageHead title="⚙️ Eficiência operacional" sub="Produtividade, peso dos gastos e rotação do ativo" />
      <KpiGrid>
        <Kpi label="Vendas por colaborador" value={c.revenuePerEmployee} fmt={fE} />
        <Kpi label="EBITDA por colaborador" value={c.ebitdaPerEmployee} fmt={fE} />
        <Kpi label="Pessoal / vendas" value={c.staffCostPct} fmt={fmtPct} invert />
        <Kpi label="FSE / vendas" value={c.fsePct} fmt={fmtPct} invert />
        <Kpi label="Gastos operacionais / vendas" value={c.opexPct} fmt={fmtPct} invert />
        <Kpi label="Rotação do ativo" value={c.assetTurnover} fmt={(v) => x2(v)} />
        <Kpi label="Ciclo de caixa" value={c.ccc} fmt={(v) => `${i0(v)} dias`} invert />
        <Kpi label="Colaboradores" value={c.headcount} fmt={i0} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Vendas por colaborador"
          table={{
            rows: m,
            columns: [
              { h: 'Mês', r: (x: Row) => x.label },
              { h: 'Vendas', r: (x: Row) => e0(x.sales), num: true },
              { h: 'Colaboradores', r: (x: Row) => x.headcount, num: true },
              { h: 'Vendas/colaborador', r: (x: Row) => e0(x.salesPerHead), num: true },
              { h: 'Pessoal %', r: (x: Row) => p1(x.staffPct), num: true },
              { h: 'FSE %', r: (x: Row) => p1(x.fsePct), num: true },
            ],
          }}
        >
          <ColumnChart labels={m.map((x: Row) => x.label)} series={[{ name: 'Vendas por colaborador', values: m.map((x: Row) => x.salesPerHead) }]} />
        </ChartCard>
        <ChartCard title="Gastos operacionais em % das vendas">
          <LineChart
            fmt={fmtPct}
            labels={m.map((x: Row) => x.label)}
            series={[
              { name: 'Pessoal + FSE', values: m.map((x: Row) => x.opexPct), area: true },
              { name: 'Margem bruta', values: m.map((x: Row) => x.grossPct), color: C_GOOD, dashed: true },
            ]}
          />
        </ChartCard>
      </ChartGrid>
    </>
  );
}

export function Benchmarking() {
  const { data } = useEx<Row>('perf/benchmarking');
  if (!data) return <Loading />;
  const fmt = (v: number | null, u: string) => (v == null ? '—' : u === '%' ? p1(v) : u === 'x' ? x2(v) : u === '€' ? e0(v) : `${i0(v)} ${u}`);
  return (
    <>
      <PageHead title="🏁 Benchmarking" sub="Comparação com as referências do setor">
        <Go to="/executive/gov/settings">⚙️ Referências do setor</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="🟢 Melhor que o setor" value={data.rows.filter((r: Row) => r.status === 'MELHOR').length} fmt={i0} />
        <Kpi label="🟡 Próximo" value={data.rows.filter((r: Row) => r.status === 'PROXIMO').length} fmt={i0} />
        <Kpi label="🔴 Pior" value={data.rows.filter((r: Row) => r.status === 'PIOR').length} fmt={i0} />
      </KpiGrid>
      <DataTable
        rows={data.rows}
        exportTitle="Benchmarking"
        columns={[
          { h: '', r: (r: Row) => <Dot s={r.status} /> },
          { h: 'Indicador', r: (r: Row) => r.label },
          { h: 'Empresa', r: (r: Row) => <b>{fmt(r.value, r.unit)}</b>, num: true },
          { h: 'Setor', r: (r: Row) => fmt(r.ref, r.unit), num: true },
          { h: 'Diferença', r: (r: Row) => fmt(r.gap, r.unit), num: true },
          { h: 'Posição', r: (r: Row) => <St s={r.status} /> },
        ]}
      />
      <Note>{data.note}</Note>
    </>
  );
}

// ───────────── PATRIMÓNIOS E INVESTIMENTOS ─────────────

export function Participations() {
  const { data: ents = [] } = useEx<Row[]>('/exec/r/entities');
  const { data: c } = useEx<Row>('consolidated');
  const parts = ents.filter((e) => !e.isCurrent && e.kind !== 'MAE');
  const perf = new Map((c?.rows ?? []).map((r: Row) => [r.id, r]));
  const total = parts.reduce((t, e) => t + (Number(e.acquisitionCost) || 0), 0);
  return (
    <>
      <PageHead title="📈 Participações financeiras" sub="Investimentos em subsidiárias, associadas e outras participações, com o retorno de cada uma">
        <Go to="/executive/org/entities">✏️ Empresas e participações</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="Participações" value={parts.length} fmt={i0} />
        <Kpi label="Custo de aquisição total" value={total} fmt={fE} />
        <Kpi label="Resultado atribuível" value={parts.reduce((t, e) => t + (Number((perf.get(e.id) as Row)?.attributable) || 0), 0)} fmt={fE} />
        <Kpi label="Dividendos recebidos" value={parts.reduce((t, e) => t + (Number(e.dividendsReceived) || 0), 0)} fmt={fE} />
      </KpiGrid>
      <DataTable
        rows={parts.map((e) => {
          const p = (perf.get(e.id) ?? {}) as Row;
          const share = (Number(p.equity) || 0) * ((Number(e.ownershipPct) || 0) / 100);
          return {
            ...e,
            attributable: p.attributable,
            share,
            gain: share - (Number(e.acquisitionCost) || 0),
            yieldPct: e.acquisitionCost ? ((Number(p.attributable) || 0) / e.acquisitionCost) * 100 : null,
          };
        })}
        exportTitle="Participações financeiras"
        columns={[
          { h: 'Participada', r: (r: Row) => r.name },
          { h: 'Tipo', r: (r: Row) => <St s={r.kind} /> },
          { h: '% detida', r: (r: Row) => p1(r.ownershipPct), num: true },
          { h: 'Aquisição', r: (r: Row) => r.acquisitionDate ?? '—' },
          { h: 'Custo', r: (r: Row) => e0(r.acquisitionCost), num: true },
          { h: 'Quota no capital próprio', r: (r: Row) => e0(r.share), num: true },
          { h: 'Mais/menos-valia latente', r: (r: Row) => <span className={r.gain < 0 ? 'neg' : 'pos'}>{e0(r.gain)}</span>, num: true },
          { h: 'Resultado atribuível', r: (r: Row) => e0(r.attributable), num: true },
          { h: 'Rendibilidade', r: (r: Row) => p1(r.yieldPct), num: true },
          { h: 'Dividendos', r: (r: Row) => e0(r.dividendsReceived), num: true },
        ]}
      />
    </>
  );
}

const PROP_USE = { USO_PROPRIO: 'Uso próprio', ARRENDADO_A_TERCEIROS: 'Arrendado a terceiros', DEVOLUTO: 'Devoluto', EM_VENDA: 'Em venda' };
const PROP_KIND = { ARMAZEM: 'Armazém', ESCRITORIO: 'Escritório', LOJA: 'Loja', TERRENO: 'Terreno', HABITACAO: 'Habitação', INDUSTRIAL: 'Industrial', OUTRO: 'Outro' };
export function Properties() {
  return (
    <ExCrud
      entity="properties"
      title="🏠 Património imobiliário"
      sub="Imóveis da empresa: valor de aquisição, valor de mercado, rendas, custos e rendibilidade"
      newLabel="➕ Novo imóvel"
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Imóveis" value={rows.length} fmt={i0} />
          <Kpi label="Valor de aquisição" value={rows.reduce((t, r) => t + (Number(r.acquisitionValue) || 0), 0)} fmt={fE} />
          <Kpi label="Valor de mercado" value={rows.reduce((t, r) => t + (Number(r.marketValue) || 0), 0)} fmt={fE} />
          <Kpi label="Mais-valias latentes" value={rows.reduce((t, r) => t + (Number(r.gain) || 0), 0)} fmt={fE} />
          <Kpi label="Rendas anuais" value={rows.reduce((t, r) => t + (Number(r.annualRent) || 0), 0)} fmt={fE} />
        </KpiGrid>
      )}
      columns={[
        { h: 'Imóvel', r: (r) => r.name },
        { h: 'Tipo', r: (r) => PROP_KIND[r.kind as keyof typeof PROP_KIND] },
        { h: 'Utilização', r: (r) => PROP_USE[r.use as keyof typeof PROP_USE] },
        { h: 'Área', r: (r) => (r.areaM2 ? `${i0(r.areaM2)} m²` : '—'), num: true },
        { h: 'Aquisição', r: (r) => e0(r.acquisitionValue), num: true },
        { h: 'Mercado', r: (r) => e0(r.marketValue), num: true },
        { h: 'Mais-valia', r: (r) => e0(r.gain), num: true },
        { h: 'Renda/ano', r: (r) => e0(r.annualRent), num: true },
        { h: 'Rendib. líquida', r: (r) => p1(r.netYield), num: true },
        { h: 'IMI', r: (r) => e0(r.imi), num: true },
      ]}
      fields={[
        { k: 'name', label: 'Imóvel', req: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: PROP_KIND, req: true },
        { k: 'use', label: 'Utilização', type: 'select', options: PROP_USE, req: true },
        { k: 'address', label: 'Morada', span: true },
        { k: 'areaM2', label: 'Área (m²)', type: 'number' },
        { k: 'acquisitionDate', label: 'Data de aquisição', type: 'date' },
        { k: 'acquisitionValue', label: 'Valor de aquisição', type: 'number' },
        { k: 'marketValue', label: 'Valor de mercado', type: 'number' },
        { k: 'valuationDate', label: 'Data da avaliação', type: 'date' },
        { k: 'annualRent', label: 'Renda anual recebida', type: 'number' },
        { k: 'annualCosts', label: 'Custos anuais (condomínio, manutenção)', type: 'number' },
        { k: 'imi', label: 'IMI anual', type: 'number' },
        { k: 'mortgage', label: 'Hipoteca em dívida', type: 'number' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
      formExtra={(r) => r && <ExFile id={r.id} name={r.fileName} />}
    />
  );
}

export function BusinessAssets() {
  const { data } = useEx<Row>('/finance/assets');
  const e = useEpm();
  if (!data || !e) return <Loading />;
  const t = data.totals;
  return (
    <>
      <PageHead title="🏗️ Ativos empresariais" sub="Ativos fixos tangíveis e intangíveis por categoria (do imobilizado)">
        <Go to="/financeiro/ativos/imobilizado">Imobilizado e depreciações</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="Valor de aquisição" value={t.value} fmt={fE} />
        <Kpi label="Depreciações acumuladas" value={t.accumulated} fmt={fE} />
        <Kpi label="Valor líquido" value={t.netBook} fmt={fE} />
        <Kpi label="Depreciações do ano" value={t.yearDepreciation} fmt={fE} />
        <Kpi label="Grau de depreciação" value={t.value ? (t.accumulated / t.value) * 100 : null} fmt={fmtPct} hint="Acima de 70%: ativos envelhecidos, a precisar de renovação" />
        <Kpi label="Rotação do ativo" value={e.returns.dupont.turnover} fmt={(v) => x2(v)} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="Valor líquido por categoria">
          <BarList
            showDelta={false}
            items={(data.categories ?? []).filter((c: Row) => c.count).map((c: Row) => ({ id: c.account, label: c.name, value: c.netBook, sub: `${c.count} ativos` }))}
          />
        </ChartCard>
        <Section title="Ativo do balanço">
          <KV
            rows={[
              ['Ativos fixos tangíveis', e0(e.bs.assets.tangible)],
              ['Ativos intangíveis', e0(e.bs.assets.intangible)],
              ['Inventários', e0(e.bs.assets.inventories)],
              ['Clientes', e0(e.bs.assets.customers)],
              ['Caixa e depósitos', e0(e.bs.assets.cash)],
              [<b key="t">Total do ativo</b>, <b key="v">{e0(e.bs.totalAssets)}</b>],
            ]}
          />
        </Section>
      </ChartGrid>
    </>
  );
}

const INV_KIND = {
  EXPANSAO: 'Expansão',
  SUBSTITUICAO: 'Substituição',
  EFICIENCIA: 'Eficiência',
  DIGITAL: 'Digital',
  SUSTENTABILIDADE: 'Sustentabilidade',
  AQUISICAO: 'Aquisição',
  OUTRO: 'Outro',
};
const INV_ST = o(['EM_ANALISE', 'APROVADO', 'EM_EXECUCAO', 'CONCLUIDO', 'REJEITADO']);
export function Investments() {
  return (
    <ExCrud
      entity="investments"
      title="💼 Projetos de investimento"
      sub="Cada investimento com os fluxos de caixa estimados: VAL, TIR, payback e ROI calculados automaticamente"
      filters={[{ k: 'status', label: 'Estado', options: INV_ST }]}
      newLabel="➕ Novo investimento"
      summary={(rows) => (
        <KpiGrid>
          <Kpi label="Projetos" value={rows.length} fmt={i0} />
          <Kpi label="CAPEX em análise" value={rows.filter((r) => r.status === 'EM_ANALISE').reduce((t, r) => t + (Number(r.capex) || 0), 0)} fmt={fE} />
          <Kpi
            label="CAPEX aprovado/em execução"
            value={rows.filter((r) => ['APROVADO', 'EM_EXECUCAO'].includes(r.status)).reduce((t, r) => t + (Number(r.capex) || 0), 0)}
            fmt={fE}
          />
          <Kpi label="VAL total" value={rows.filter((r) => r.status !== 'REJEITADO').reduce((t, r) => t + (Number(r.npv) || 0), 0)} fmt={fE} />
        </KpiGrid>
      )}
      columns={[
        { h: 'N.º', r: (r) => r.number },
        { h: 'Investimento', r: (r) => r.name },
        { h: 'Tipo', r: (r) => INV_KIND[r.kind as keyof typeof INV_KIND] },
        { h: 'CAPEX', r: (r) => e0(r.capex), num: true },
        { h: 'VAL', r: (r) => <span className={r.npv < 0 ? 'neg' : 'pos'}>{e0(r.npv)}</span>, num: true },
        { h: 'TIR', r: (r) => p1(r.irr), num: true },
        { h: 'Payback', r: (r) => (r.payback == null ? '—' : `${r.payback.toLocaleString('pt-PT')} anos`), num: true },
        { h: 'ROI', r: (r) => p1(r.roi), num: true },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
      ]}
      fields={[
        { k: 'name', label: 'Investimento', req: true, span: true },
        { k: 'kind', label: 'Tipo', type: 'select', options: INV_KIND, req: true },
        { k: 'startDate', label: 'Início', type: 'date' },
        { k: 'capex', label: 'Investimento inicial (CAPEX)', type: 'number' },
        { k: 'cashFlows', label: 'Fluxos de caixa líquidos anuais (separados por ;)', type: 'list', span: true, hint: 'Ano 1; ano 2; … ex.: 15000; 16000; 17000' },
        { k: 'residualValue', label: 'Valor residual no fim', type: 'number' },
        { k: 'discountRate', label: 'Taxa de atualização (%)', type: 'number', hint: 'Por omissão 8%. Use o WACC para projetos de risco normal' },
        { k: 'status', label: 'Estado', type: 'select', options: INV_ST, req: true },
        { k: 'actualCapex', label: 'CAPEX real', type: 'number' },
        { k: 'owner', label: 'Responsável' },
        { k: 'notes', label: 'Notas', type: 'textarea' },
      ]}
    />
  );
}

export function CapexOpex() {
  const { data: capex } = useEx<Row>('/finance/assets/capex');
  const { data: years = [] } = useEx<Row[]>('years');
  const { data: costs = [] } = useEx<Row[]>('/exec/r/projectCosts');
  const capexYears: Row[] = capex?.years ?? capex?.rows ?? [];
  const byProj = new Map<string, Row>();
  for (const c of costs) {
    const p = byProj.get(c.projectName) ?? { project: c.projectName, CAPEX: 0, OPEX: 0 };
    p[c.kind] += Number(c.amount) || 0;
    byProj.set(c.projectName, p);
  }
  return (
    <>
      <PageHead title="📐 CAPEX e OPEX" sub="Investimento em ativos (CAPEX) e gastos operacionais (OPEX)">
        <Go to="/financeiro/ativos/capex">Plano de CAPEX</Go>
      </PageHead>
      <ChartGrid>
        <ChartCard title="OPEX por ano (gastos operacionais)">
          <ColumnChart
            stacked
            labels={years.map((y) => `${y.year}${y.partial ? '*' : ''}`)}
            series={[
              { name: 'Mercadorias', values: years.map((y) => y.cogs) },
              { name: 'FSE', values: years.map((y) => y.fse), color: C_PREV },
              { name: 'Pessoal', values: years.map((y) => y.staff), color: '#c48a1c' },
            ]}
          />
        </ChartCard>
        <ChartCard title="CAPEX por ano">
          <ColumnChart labels={capexYears.map((y) => String(y.year))} series={[{ name: 'CAPEX', values: capexYears.map((y) => Number(y.total ?? y.value ?? y.capex ?? 0)) }]} />
        </ChartCard>
      </ChartGrid>
      <h3>Projetos estratégicos: CAPEX e OPEX</h3>
      <DataTable
        rows={[...byProj.values()]}
        exportTitle="CAPEX e OPEX por projeto"
        columns={[
          { h: 'Projeto', r: (r: Row) => r.project },
          { h: 'CAPEX', r: (r: Row) => e0(r.CAPEX), num: true },
          { h: 'OPEX', r: (r: Row) => e0(r.OPEX), num: true },
          { h: 'Total', r: (r: Row) => e0(r.CAPEX + r.OPEX), num: true },
        ]}
        empty="Sem custos de projetos registados."
      />
    </>
  );
}

export function RoiPayback() {
  const { data: inv = [] } = useEx<Row[]>('/exec/r/investments');
  const [sim, setSim] = useState({ capex: '50000', flows: '15000; 15000; 15000; 15000; 15000', rate: '8', residual: '0' });
  const [res, setRes] = useState<Row | null>(null);
  const live = inv.filter((i) => i.status !== 'REJEITADO');
  const run = async () => {
    const flows = sim.flows
      .split(/[;\n]/)
      .map((x) => Number(x.trim().replace(',', '.')))
      .filter((x) => Number.isFinite(x));
    const r = await post<Row>('/exec/ai/simulate', {
      options: [{ name: 'Simulação', capex: Number(sim.capex), cashFlows: flows.map((f, i) => (i === flows.length - 1 ? f + Number(sim.residual || 0) : f)) }],
    });
    setRes(r.options[0]);
  };
  return (
    <>
      <PageHead title="⏱️ ROI e período de recuperação" sub="Retorno, VAL, TIR e payback (simples e atualizado) dos investimentos" />
      <ChartGrid>
        <ChartCard title="VAL × TIR por investimento">
          <Scatter
            points={live.filter((i) => i.irr != null).map((i) => ({ id: i.id, label: i.name, x: i.irr, y: i.npv, r: i.capex }))}
            xLabel="TIR (%)"
            yLabel="VAL (€)"
            fmtX={fmtPct}
            fmtY={fE}
          />
        </ChartCard>
        <Section title="🧮 Calculadora de investimento">
          <div className="form-grid">
            <Field label="Investimento inicial (€)">
              <input type="number" value={sim.capex} onChange={(e) => setSim({ ...sim, capex: e.target.value })} />
            </Field>
            <Field label="Valor residual (€)">
              <input type="number" value={sim.residual} onChange={(e) => setSim({ ...sim, residual: e.target.value })} />
            </Field>
            <Field label="Fluxos anuais (;)" className="span-2">
              <input value={sim.flows} onChange={(e) => setSim({ ...sim, flows: e.target.value })} />
            </Field>
          </div>
          <button className="btn primary" style={{ marginTop: 8 }} onClick={run}>
            Calcular
          </button>
          {res && (
            <KV
              rows={[
                [`VAL (a ${p1(res.rate)} — WACC)`, <b key="v">{e0(res.npv)}</b>],
                ['TIR', p1(res.irr)],
                ['ROI', p1(res.roi)],
                ['Índice de rendibilidade', x2(res.profitabilityIndex)],
                ['Payback simples', res.payback == null ? 'não recupera' : `${res.payback.toLocaleString('pt-PT')} anos`],
                ['Payback atualizado', res.discountedPayback == null ? 'não recupera' : `${res.discountedPayback.toLocaleString('pt-PT')} anos`],
              ]}
            />
          )}
        </Section>
      </ChartGrid>
      <DataTable
        rows={live}
        exportTitle="ROI e payback"
        columns={[
          { h: 'Investimento', r: (r: Row) => r.name },
          { h: 'Estado', r: (r: Row) => <St s={r.status} /> },
          { h: 'CAPEX', r: (r: Row) => e0(r.capex), num: true },
          { h: 'Fluxos', r: (r: Row) => <span className="small">{(r.cashFlows ?? []).length} anos</span> },
          { h: 'Taxa', r: (r: Row) => p1(r.discountRate || 8), num: true },
          { h: 'VAL', r: (r: Row) => e0(r.npv), num: true },
          { h: 'TIR', r: (r: Row) => p1(r.irr), num: true },
          { h: 'ROI', r: (r: Row) => p1(r.roi), num: true },
          { h: 'IR', r: (r: Row) => x2(r.profitabilityIndex), num: true },
          { h: 'Payback', r: (r: Row) => (r.payback == null ? '—' : `${r.payback.toLocaleString('pt-PT')} a`), num: true },
          { h: 'Payback atualizado', r: (r: Row) => (r.discountedPayback == null ? '—' : `${r.discountedPayback.toLocaleString('pt-PT')} a`), num: true },
          {
            h: 'Decisão',
            r: (r: Row) =>
              r.npv > 0 && (r.irr == null || r.irr > (r.discountRate || 8)) ? <span className="badge green">Viável</span> : <span className="badge red">Não viável</span>,
          },
        ]}
      />
      <Note>VAL &gt; 0 e TIR acima da taxa de atualização: o investimento cria valor. O payback atualizado considera o valor temporal do dinheiro.</Note>
    </>
  );
}

export function Valuation() {
  const e = useEpm();
  if (!e) return <Loading />;
  const v = e.valuation;
  return (
    <>
      <PageHead title="🏷️ Avaliação de empresas" sub="Valor da empresa por fluxos de caixa descontados (DCF), múltiplos e valor contabilístico">
        <Go to="/executive/gov/settings">⚙️ Pressupostos</Go>
      </PageHead>
      <KpiGrid>
        <Kpi label="Valor do capital próprio (DCF)" value={v.dcf.equity} fmt={fE} />
        <Kpi label="Valor da empresa — EV (DCF)" value={v.dcf.ev} fmt={fE} />
        <Kpi label={`Por múltiplo (${v.multiples.multiple}x EBITDA)`} value={v.multiples.equity} fmt={fE} />
        <Kpi label="Valor contabilístico" value={v.book.equity} fmt={fE} />
        <Kpi label="Intervalo de valor" value={null} sub={`${k0(v.range.low)} a ${k0(v.range.high)}`} />
        <Kpi label="Peso do valor terminal" value={v.dcf.terminalShare} fmt={fmtPct} hint="Acima de 75%: a avaliação depende muito dos pressupostos de longo prazo" />
      </KpiGrid>
      <ChartGrid>
        <ChartCard
          title="Fluxos de caixa livres projetados"
          sub={`Base ${e0(v.dcf.base)} · crescimento ${p1(v.dcf.growth)} · WACC ${p1(v.dcf.wacc)}`}
          table={{
            rows: v.dcf.flows,
            columns: [
              { h: 'Ano', r: (f: Row) => f.year },
              { h: 'FCF', r: (f: Row) => e0(f.fcf), num: true },
              { h: 'Valor atual', r: (f: Row) => e0(f.pv), num: true },
            ],
          }}
        >
          <ColumnChart
            labels={v.dcf.flows.map((f: Row) => `Ano ${f.year}`)}
            series={[
              { name: 'FCF', values: v.dcf.flows.map((f: Row) => f.fcf) },
              { name: 'Valor atual', values: v.dcf.flows.map((f: Row) => f.pv), color: C_PREV },
            ]}
          />
        </ChartCard>
        <Section title="Da empresa ao capital próprio">
          <KV
            rows={[
              ['Valor atual dos fluxos projetados', e0(v.dcf.pvFlows)],
              [`Valor terminal (crescimento ${p1(v.dcf.terminalGrowth)})`, e0(v.dcf.terminal)],
              ['Valor atual do valor terminal', e0(v.dcf.pvTerminal)],
              [<b key="ev">Valor da empresa (EV)</b>, <b key="v">{e0(v.dcf.ev)}</b>],
              ['(−) Dívida líquida', e0(-v.dcf.netDebt)],
              [<b key="eq">Valor do capital próprio</b>, <b key="v2">{e0(v.dcf.equity)}</b>],
              ['P/E implícito (múltiplo)', x2(v.multiples.peImplied)],
            ]}
          />
        </Section>
        <Section title="Sensibilidade: WACC × crescimento na perpetuidade">
          <table className="matrix">
            <thead>
              <tr>
                <th>WACC \ g</th>
                {v.sensitivity.growths.map((g: number) => (
                  <th key={g}>{p1(g)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {v.sensitivity.rows.map((r: Row, i: number) => (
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
      <Note>
        Avaliação indicativa para gestão. Uma avaliação para transação deve ser feita por avaliador independente, com normalização de resultados e análise de comparáveis.
      </Note>
    </>
  );
}
