import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Badge, CustomerPicker, type CustomerRef, DataTable, Loading, PageHead } from '../../components/ui';
import { dmy, eur } from '../../lib/format';
import { pctTxt, useFin } from '../finance/common';

const Note = () => (
  <p className="muted small">
    Calculado pelo programa a partir do histórico de vendas (ritmos de compra, comparação entre clientes parecidos e tendências). São sugestões: confirme antes de agir.
  </p>
);

export function AiGrowth() {
  const nav = useNavigate();
  const { data } = useFin<any[]>('/commercial/ai/growth');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="🌱 Oportunidades de crescimento" sub="Famílias de artigos que a maioria dos clientes parecidos (mesmo canal ou segmento) compra e este cliente ainda não" />
      <KpiGrid>
        <Kpi label="Oportunidades" value={data.length} fmt={fmtInt} />
        <Kpi label="Potencial anual estimado" value={data.reduce((a, o) => a + o.potential, 0)} />
        <Kpi label="Clientes" value={new Set(data.map((o) => o.customerId)).size} fmt={fmtInt} />
      </KpiGrid>
      <DataTable
        rows={data}
        empty="Sem oportunidades detetadas (é preciso histórico de vendas suficiente)."
        onRow={(o: any) => nav(`/clientes/${o.customerId}`)}
        exportTitle="Oportunidades de crescimento"
        columns={[
          { h: 'Cliente', r: (o: any) => <strong>{o.customer}</strong> },
          { h: 'Família a propor', r: (o: any) => o.family },
          { h: 'Clientes parecidos', r: (o: any) => o.group },
          { h: 'Pares que compram', r: (o: any) => pctTxt(o.peerShare, 0), num: true },
          { h: 'Potencial', r: (o: any) => eur(o.potential), num: true },
        ]}
      />
      <Note />
    </>
  );
}

const RISK: Record<string, [string, string]> = { HIGH: ['Alto', 'red'], MEDIUM: ['Médio', 'orange'], LOW: ['Baixo', 'blue'] };

export function AiRisk() {
  const nav = useNavigate();
  const { data } = useFin<any[]>('/commercial/ai/risk');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="⚠️ Clientes em risco" sub="Clientes que estão a comprar menos ou mais espaçado do que é habitual, com dívida vencida ou reclamações abertas" />
      <KpiGrid>
        <Kpi label="Clientes em risco" value={data.length} fmt={fmtInt} />
        <Kpi label="Risco alto" value={data.filter((c) => c.level === 'HIGH').length} fmt={fmtInt} tone="bad" />
        <Kpi label="Vendas em risco (12 meses)" value={data.reduce((a, c) => a + c.sales12, 0)} invert />
      </KpiGrid>
      <DataTable
        rows={data}
        empty="Nenhum cliente em risco. 👍"
        onRow={(c: any) => nav(`/clientes/${c.id}`)}
        exportTitle="Clientes em risco"
        columns={[
          { h: 'Cliente', r: (c: any) => <strong>{c.name}</strong> },
          { h: 'Risco', r: (c: any) => <Badge color={RISK[c.level][1]} label={`${RISK[c.level][0]} · ${c.score}`} /> },
          { h: 'Dias sem comprar', r: (c: any) => c.daysSince ?? '—', num: true },
          { h: 'Ritmo habitual', r: (c: any) => (c.usualDays ? `${c.usualDays} dias` : '—'), num: true },
          { h: 'Tendência', r: (c: any) => (c.trendPct == null ? '—' : `${c.trendPct > 0 ? '+' : ''}${pctTxt(c.trendPct)}`), num: true },
          { h: 'Vendas 12m', r: (c: any) => eur(c.sales12), num: true },
          { h: 'Porquê', r: (c: any) => <span className="small">{c.reasons.join(' · ')}</span> },
        ]}
      />
      <Note />
    </>
  );
}

const KIND: Record<string, string> = { PAIR: 'Vendidos juntos', CROSS: 'Venda cruzada', REGULAR: 'Deixou de comprar' };

export function AiSuggestions() {
  const [c, setC] = useState<CustomerRef | null>(null);
  const { data } = useFin<any[]>('/commercial/ai/suggestions', c ? { customerId: c.id } : {});
  return (
    <>
      <PageHead title="💡 Sugestões de venda" sub="Escolha um cliente para ver o que lhe propor; sem cliente, os artigos que mais se vendem em conjunto" />
      <div className="card" style={{ marginBottom: 12, maxWidth: 520 }}>
        <CustomerPicker value={c} onChange={setC} placeholder="Escolher cliente…" />
      </div>
      {!data ? (
        <Loading />
      ) : (
        <DataTable
          rows={data}
          empty={c ? 'Sem sugestões para este cliente.' : 'Sem pares de artigos frequentes.'}
          exportTitle="Sugestões de venda"
          columns={[
            { h: 'Tipo', r: (s: any) => <Badge color="blue" label={KIND[s.kind] ?? s.kind} /> },
            { h: c ? 'Artigo a propor' : 'Artigos', r: (s: any) => <strong>{s.product}</strong> },
            { h: 'Porquê', r: (s: any) => s.reason },
            { h: 'Força', r: (s: any) => s.score, num: true },
          ]}
        />
      )}
      {c && (
        <p>
          <Link className="btn primary" to={`/vendas/novo?type=OR&customer=${c.id}`}>
            Fazer proposta a {c.name}
          </Link>
        </p>
      )}
      <Note />
    </>
  );
}

export function AiNextOrders() {
  const nav = useNavigate();
  const { data } = useFin<any[]>('/commercial/ai/next-orders');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="🔮 Previsão de encomendas" sub="Clientes que, pelo ritmo habitual, devem encomendar nos próximos 30 dias — para ligar antes da concorrência" />
      <KpiGrid>
        <Kpi label="Encomendas previstas" value={data.length} fmt={fmtInt} />
        <Kpi label="Valor previsto" value={data.reduce((a, o) => a + o.expectedValue, 0)} />
        <Kpi label="Já em atraso" value={data.filter((o) => o.daysToNext < 0).length} fmt={fmtInt} tone="warn" />
      </KpiGrid>
      <DataTable
        rows={data}
        empty="Sem previsões (são precisos clientes com pelo menos 3 compras regulares)."
        onRow={(o: any) => nav(`/clientes/${o.id}`)}
        rowClass={(o: any) => (o.daysToNext < 0 ? 'row-warn' : '')}
        exportTitle="Previsão de encomendas"
        columns={[
          { h: 'Cliente', r: (o: any) => <strong>{o.name}</strong> },
          { h: 'Última compra', r: (o: any) => dmy(o.lastOrder) },
          { h: 'Compra a cada', r: (o: any) => `${o.usualDays} dias`, num: true },
          { h: 'Próxima prevista', r: (o: any) => dmy(o.nextDate) },
          { h: 'Dias', r: (o: any) => (o.daysToNext < 0 ? `${-o.daysToNext} em atraso` : o.daysToNext), num: true },
          { h: 'Valor esperado', r: (o: any) => eur(o.expectedValue), num: true },
          { h: 'Confiança', r: (o: any) => o.confidence },
          { h: 'Costuma levar', r: (o: any) => <span className="small">{o.products.join(', ')}</span> },
        ]}
      />
      <Note />
    </>
  );
}

export function AiRecommendations() {
  const nav = useNavigate();
  const { data } = useFin<any[]>('/commercial/ai/recommendations');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead
        title="🤖 Recomendações comerciais"
        sub="As ações com mais impacto para hoje, ordenadas por prioridade: reter clientes, vendas cruzadas, rappel, preços e seguimento de propostas"
      />
      <DataTable
        rows={data}
        empty="Sem recomendações de momento."
        onRow={(r: any) => nav(r.link)}
        exportTitle="Recomendações comerciais"
        columns={[
          { h: 'Prioridade', r: (r: any) => <Badge color={r.priority >= 60 ? 'red' : r.priority >= 40 ? 'orange' : 'blue'} label={String(Math.round(r.priority))} /> },
          { h: 'Tipo', r: (r: any) => r.kind },
          { h: 'Ação', r: (r: any) => <strong>{r.title}</strong> },
          { h: 'Detalhe', r: (r: any) => <span className="small">{r.detail}</span> },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
        ]}
      />
      <Note />
    </>
  );
}
