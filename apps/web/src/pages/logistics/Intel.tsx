import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarList, ColumnChart, fmtInt, fmtPct, fmtQty, Kpi, KpiGrid, LineChart, MixBar } from '../../components/charts';
import { DataTable, Field, PageHead } from '../../components/ui';
import { eur } from '../../lib/format';
import { usePeriod } from '../finance/common';
import { Capacity } from './Warehouses';
import { Productivity } from './Resources';
import { LossesBreakage } from './Returns';
import { Bar, d2, PctBar, q2, useWms } from './common';

// ───────────── Warehouse Intelligence ─────────────

export function IntelStocks() {
  const { data } = useWms('/wms/intel/stocks');
  return (
    <>
      <PageHead title="📦 Análise de stocks" sub="Valor e unidades por armazém, zona, família e classe ABC" />
      {data && (
        <>
          <KpiGrid>
            <Kpi label="Valor total" value={data.byWarehouse.reduce((s: number, w: any) => s + w.value, 0)} />
            <Kpi label="Unidades" value={data.byWarehouse.reduce((s: number, w: any) => s + w.units, 0)} fmt={fmtQty} />
            {data.abc.map((a: any) => (
              <Kpi key={a.cls} label={`Classe ${a.cls}`} value={a.value} sub={`${a.products} artigos`} />
            ))}
          </KpiGrid>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
            <div className="card">
              <h3>Por armazém</h3>
              <BarList
                items={data.byWarehouse.map((w: any) => ({ id: w.code, label: `${w.code} ${w.name}`, value: w.value, sub: `${fmtQty(w.units)} un. · ${w.skus} artigos` }))}
              />
            </div>
            <div className="card">
              <h3>Por zona</h3>
              <BarList items={data.byZone.map((z: any) => ({ id: z.zone, label: z.zone, value: z.value, sub: `${fmtQty(z.units)} un.` }))} />
            </div>
            <div className="card">
              <h3>Por família</h3>
              <BarList items={data.byFamily.map((f: any) => ({ id: f.family, label: f.family, value: f.value, sub: `${fmtQty(f.units)} un.` }))} />
            </div>
            <div className="card">
              <h3>Classe ABC</h3>
              <MixBar parts={data.abc.map((a: any) => ({ label: `Classe ${a.cls}`, value: a.value }))} />
            </div>
          </div>
        </>
      )}
    </>
  );
}

const ROT_CLS: Record<string, string> = {
  RÁPIDO: '🚀 Rápido',
  NORMAL: 'Normal',
  LENTO: '🐢 Lento',
  PARADO: '⛔ Parado',
  EXCESSO: '📦 Excesso',
  CURTO: '⚠️ Cobertura curta',
  'SEM STOCK': 'Sem stock',
};

export function IntelRotation() {
  const nav = useNavigate();
  const { data } = useWms('/wms/intel/rotation');
  const [cls, setCls] = useState('');
  const rows = (data?.rows ?? []).filter((r: any) => !cls || r.cls === cls);
  return (
    <>
      <PageHead title="🔄 Rotação" sub="Rotações por ano, cobertura em dias e dias sem saídas — rápidos, lentos, parados e excesso de stock" />
      {data && (
        <KpiGrid>
          <Kpi label="Rotação global" value={data.turns} fmt={(v) => `${v}×/ano`} />
          {data.summary.map((s: any) => (
            <Kpi
              key={s.cls}
              label={ROT_CLS[s.cls] ?? s.cls}
              value={s.value}
              sub={`${s.products} artigos`}
              onClick={() => setCls(cls === s.cls ? '' : s.cls)}
              tone={cls === s.cls ? 'good' : undefined}
            />
          ))}
        </KpiGrid>
      )}
      <DataTable
        rows={data ? rows : undefined}
        exportTitle="Rotação"
        onRow={(r: any) => nav(`/logistica/artigo-360?id=${r.id}`)}
        columns={[
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Classe', r: (r: any) => ROT_CLS[r.cls] ?? r.cls },
          { h: 'Stock', r: (r: any) => q2(r.stock), num: true },
          { h: 'Saídas 12 m', r: (r: any) => q2(r.out365), num: true },
          { h: 'Rotação', r: (r: any) => (r.turns == null ? '—' : `${r.turns}×`), num: true },
          { h: 'Cobertura', r: (r: any) => (r.coverDays == null ? '—' : `${r.coverDays} d`), num: true },
          { h: 'Última saída', r: (r: any) => d2(r.lastOut) },
          { h: 'Parado há', r: (r: any) => (r.idleDays == null ? '' : `${r.idleDays} d`), num: true },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
        ]}
      />
    </>
  );
}

export function IntelOccupancy() {
  return <Capacity />;
}
export function IntelProductivity() {
  return <Productivity />;
}
export function IntelLosses() {
  return <LossesBreakage />;
}

export function IntelCosts() {
  const nav = useNavigate();
  const { from, to, bar } = usePeriod(new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const { data } = useWms('/wms/intel/costs', { from, to });
  return (
    <>
      <PageHead title="💶 Custos logísticos" sub="Custos fixos do armazém (das configurações), mão de obra, manutenção e perdas — por encomenda, expedição, unidade e posição" />
      {bar}
      {data && (
        <>
          {!data.configured && (
            <div className="alert info">
              Os custos fixos (renda, pessoal, equipamentos, energia…) ainda não estão definidos.{' '}
              <button className="btn small" onClick={() => nav('/logistica/configuracoes')}>
                Definir nas configurações
              </button>
            </div>
          )}
          <KpiGrid>
            <Kpi label="Custo total" value={data.total} invert />
            <Kpi label="Por encomenda" value={data.perOrder} sub={`${data.volume.orders} encomendas`} invert />
            <Kpi label="Por expedição" value={data.perShipment} sub={`${data.volume.shipments} cargas`} invert />
            <Kpi label="Por unidade expedida" value={data.perUnit} sub={`${fmtQty(data.volume.units_out)} un.`} invert />
            <Kpi label="Por posição / mês" value={data.perBinMonth} invert />
            {data.perM2Month != null && <Kpi label="Por m² / mês" value={data.perM2Month} invert />}
          </KpiGrid>
          <div className="card">
            <BarList items={data.lines.filter((l: any) => l.value > 0).map((l: any) => ({ id: l.item, label: l.item, value: l.value }))} />
          </div>
        </>
      )}
    </>
  );
}

// ───────────── IA ─────────────

const RISK: Record<string, string> = { RUTURA: '🔴 Rutura', ALTO: '🟠 Alto', MEDIO: '🟡 Médio' };

export function AiStockouts() {
  const nav = useNavigate();
  const { data } = useWms<any[]>('/wms/intel/ai/stockouts');
  return (
    <>
      <PageHead title="🔮 Previsão de ruturas" sub="Procura prevista (média com tendência das últimas semanas) face ao disponível, prazo do fornecedor e encomendas a caminho" />
      {data && (
        <KpiGrid>
          {['RUTURA', 'ALTO', 'MEDIO'].map((k) => (
            <Kpi key={k} label={RISK[k]} value={data.filter((r) => r.risk === k).length} fmt={fmtInt} tone={k === 'RUTURA' && data.some((r) => r.risk === k) ? 'bad' : undefined} />
          ))}
        </KpiGrid>
      )}
      <DataTable
        rows={data}
        empty="Sem risco de rutura à vista. 👍"
        exportTitle="Previsão de ruturas"
        onRow={(r: any) => nav(`/logistica/artigo-360?id=${r.id}`)}
        columns={[
          { h: 'Risco', r: (r: any) => RISK[r.risk] ?? r.risk },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Disponível', r: (r: any) => q2(r.available), num: true },
          { h: 'Previsão/dia', r: (r: any) => q2(r.dailyForecast), num: true },
          { h: 'Tendência', r: (r: any) => `${r.trendPct > 0 ? '+' : ''}${r.trendPct}%`, num: true },
          { h: 'Dura', r: (r: any) => `${r.daysLeft} d`, num: true },
          { h: 'Rutura a', r: (r: any) => d2(r.stockoutDate) },
          { h: 'Prazo', r: (r: any) => `${r.leadDays} d`, num: true },
          { h: 'A caminho', r: (r: any) => (r.onOrder ? `${q2(r.onOrder)}${r.eta ? ` (${d2(r.eta)})` : ''}` : ''), num: true },
        ]}
      />
    </>
  );
}

export function AiReplenishment() {
  const nav = useNavigate();
  const { data } = useWms<any[]>('/wms/intel/ai/replenishment');
  return (
    <>
      <PageHead title="🧠 Reposição inteligente" sub="Quanto encomendar: ponto de encomenda = procura no prazo + segurança; objetivo pela classe ABC; arredondado à palete">
        <button className="btn" onClick={() => nav('/compras/planeamento/sugestoes')}>
          Ir para as compras →
        </button>
      </PageHead>
      <DataTable
        rows={data}
        empty="Nada a encomendar agora."
        exportTitle="Reposição inteligente"
        columns={[
          { h: '', r: (r: any) => (r.urgency === 'URGENTE' ? '🔴' : '') },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Fornecedor', r: (r: any) => r.supplier ?? '' },
          { h: 'ABC', r: (r: any) => r.cls },
          { h: 'Stock', r: (r: any) => q2(r.stock), num: true },
          { h: 'Encomendado', r: (r: any) => q2(r.onOrder), num: true },
          { h: 'Previsão/dia', r: (r: any) => q2(r.dailyForecast), num: true },
          { h: 'Segurança', r: (r: any) => q2(r.safetyStock), num: true },
          { h: 'Ponto', r: (r: any) => q2(r.reorderPoint), num: true },
          { h: 'Objetivo', r: (r: any) => q2(r.target), num: true },
          {
            h: 'Encomendar',
            r: (r: any) => (
              <strong>
                {q2(r.quantity)}
                {r.roundedToPallet ? ' 🧱' : ''}
              </strong>
            ),
            num: true,
          },
        ]}
      />
    </>
  );
}

export function AiSlotting() {
  const nav = useNavigate();
  const { data } = useWms('/wms/intel/ai/slotting');
  return (
    <>
      <PageHead title="🎯 Otimização de localizações" sub="As mudanças de posição com maior ganho de percurso (artigos rápidos para perto da expedição)">
        <button className="btn primary" onClick={() => nav('/logistica/slotting')}>
          Aplicar no slotting →
        </button>
      </PageHead>
      {data && (
        <KpiGrid>
          <Kpi label="Propostas" value={data.proposals.length} fmt={fmtInt} />
          <Kpi label="Passos poupados (estimativa, 90 dias)" value={data.estimatedSavedSteps} fmt={fmtInt} />
        </KpiGrid>
      )}
      <DataTable
        rows={data?.proposals}
        empty="Sem propostas: o armazém está bem organizado."
        columns={[
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'ABC', r: (r: any) => r.cls },
          { h: 'Picks 90 d', r: (r: any) => r.picks90, num: true },
          { h: 'Atual', r: (r: any) => `${r.bin} (${r.zone ?? ''})` },
          { h: 'Proposta', r: (r: any) => <strong>{r.suggestion.code}</strong> },
          { h: 'Motivo', r: (r: any) => <span className="small">{r.issue}</span> },
          { h: 'Ganho', r: (r: any) => r.score, num: true },
        ]}
      />
    </>
  );
}

export function AiWorkload() {
  const { data } = useWms('/wms/intel/ai/workload');
  return (
    <>
      <PageHead title="📈 Previsão de carga de trabalho" sub="Próximos 7 dias: histórico por dia da semana + receções, cargas, encomendas e tarefas já conhecidas" />
      {data && (
        <>
          <KpiGrid>
            <Kpi label="Operadores ativos" value={data.operators} fmt={fmtInt} />
            <Kpi label="Trabalho em atraso" value={data.backlogHours} fmt={(v) => `${v} h`} />
            <Kpi label="Pico" value={Math.max(...data.days.map((d: any) => d.hours))} fmt={(v) => `${v} h`} />
          </KpiGrid>
          <div className="card" style={{ marginBottom: 16 }}>
            <ColumnChart
              labels={data.days.map((d: any) => `${d.weekday.slice(0, 3)} ${d.date.slice(8)}`)}
              series={[
                { name: 'Horas previstas', values: data.days.map((d: any) => d.hours), color: '#6a7d1e' },
                { name: 'Capacidade', values: data.days.map((d: any) => d.capacityHours), color: '#c9c9b6' },
              ]}
              fmt={(v) => `${q2(v)} h`}
            />
          </div>
          <DataTable
            rows={data.days}
            noExport
            rowClass={(d: any) => (d.loadPct > 100 ? 'warn' : '')}
            columns={[
              { h: 'Dia', r: (d: any) => `${d.weekday} ${d2(d.date)}` },
              { h: 'Horas', r: (d: any) => q2(d.hours), num: true },
              { h: 'Operadores', r: (d: any) => d.operatorsNeeded, num: true },
              { h: 'Capacidade', r: (d: any) => `${q2(d.capacityHours)} h`, num: true },
              { h: 'Carga', r: (d: any) => (d.loadPct == null ? 'fim de semana' : <PctBar value={d.loadPct} />), w: 140 },
              { h: 'Conhecido', r: (d: any) => <span className="small">{d.known.join(' · ')}</span> },
            ]}
          />
        </>
      )}
    </>
  );
}

const ANOM: Record<string, string> = { SAIDA_ANORMAL: '📤 Saída anormal', ACERTO: '✏️ Acerto grande', FORA_DE_HORAS: '🌙 Fora de horas', CONTAGEM: '🔢 Contagem' };

export function AiAnomalies() {
  const { data } = useWms<any[]>('/wms/intel/ai/anomalies');
  return (
    <>
      <PageHead title="🕵️ Deteção de anomalias" sub="Saídas muito acima do padrão (z > 3), acertos de valor elevado, movimentos fora de horas e contagens com grandes diferenças" />
      <DataTable
        rows={data}
        empty="Nada de anormal. 👍"
        exportTitle="Anomalias"
        columns={[
          { h: 'Gravidade', r: (a: any) => (a.severity === 'ALTA' ? '🔴 Alta' : '🟠 Média') },
          { h: 'Tipo', r: (a: any) => ANOM[a.type] ?? a.type },
          { h: 'O quê', r: (a: any) => <strong>{a.title}</strong> },
          { h: 'Detalhe', r: (a: any) => <span className="small">{a.detail}</span> },
        ]}
      />
    </>
  );
}

export function AiCapacity() {
  const [growth, setGrowth] = useState('10');
  const [newSkus, setNewSkus] = useState('0');
  const [months, setMonths] = useState('12');
  const { data } = useWms('/wms/intel/ai/capacity', { growth, newSkus, months });
  return (
    <>
      <PageHead title="🧪 Simulação de capacidade" sub="E se o volume crescer? Ocupação projetada, mês em que o armazém enche e posições a acrescentar" />
      <Bar>
        <Field label="Crescimento anual (%)">
          <input inputMode="decimal" value={growth} onChange={(e) => setGrowth(e.target.value)} />
        </Field>
        <Field label="Novos artigos">
          <input inputMode="numeric" value={newSkus} onChange={(e) => setNewSkus(e.target.value)} />
        </Field>
        <Field label="Meses">
          <input inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
        </Field>
      </Bar>
      {data && (
        <>
          <KpiGrid>
            <Kpi label="Posições" value={data.current.bins} fmt={fmtInt} />
            <Kpi label="Ocupação atual" value={data.current.occupancyPct} fmt={fmtPct} />
            <Kpi
              label="Ocupação no fim"
              value={data.projection[data.projection.length - 1]?.occupancyPct}
              fmt={fmtPct}
              tone={data.projection[data.projection.length - 1]?.occupancyPct > 90 ? 'bad' : undefined}
            />
            <Kpi label="Enche em" value={data.fullInMonths} fmt={(v) => `${v} meses`} sub={data.fullInMonths == null ? 'não enche no período' : '≥ 95%'} />
            <Kpi label="Posições a acrescentar" value={data.extraBinsNeeded} fmt={fmtInt} />
          </KpiGrid>
          <div className="card">
            <LineChart
              labels={data.projection.map((p: any) => `M${p.month}`)}
              series={[{ name: 'Ocupação', values: data.projection.map((p: any) => p.occupancyPct), color: '#6a7d1e', area: true }]}
              fmt={fmtPct}
            />
          </div>
        </>
      )}
    </>
  );
}
