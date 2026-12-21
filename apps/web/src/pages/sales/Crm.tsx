import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BarList, ChartCard, ChartGrid, fmtDays, fmtInt, fmtPct, Funnel, Kpi, KpiGrid } from '../../components/charts';
import { Badge, CustomerPicker, type CustomerRef, DataTable, Field, Loading, Modal, PageHead, Tabs, useAction } from '../../components/ui';
import { del, get, post, put } from '../../lib/api';
import { dmy, eur, today } from '../../lib/format';
import { Tasks } from '../Crm';
import { useFin } from '../finance/common';
import { RefSelect, useSalesRefs } from './common';

/** Prospeção comercial: funil de clientes potenciais e próximas ações */
export function Prospecting() {
  const nav = useNavigate();
  const { data: d } = useFin('/commercial/prospecting');
  if (!d) return <Loading />;
  return (
    <>
      <PageHead title="🔭 Prospeção comercial" sub="Funil dos clientes potenciais, conversão e as próximas ações a fazer">
        <button className="btn primary" onClick={() => nav('/vendas/clientes/potenciais')}>
          Clientes potenciais
        </button>
      </PageHead>
      <KpiGrid>
        <Kpi label="Clientes potenciais" value={d.funnel.reduce((a: number, f: any) => a + f.count, 0)} fmt={fmtInt} />
        <Kpi label="Taxa de conversão" value={d.conversionRate} fmt={fmtPct} />
        <Kpi label="Dias até à 1.ª compra" value={d.daysToConvert} fmt={fmtDays} />
        <Kpi label="Potencial em aberto" value={d.funnel.filter((f: any) => !['Convertido', 'Perdido'].includes(f.status)).reduce((a: number, f: any) => a + f.potential, 0)} />
      </KpiGrid>
      <ChartGrid>
        <ChartCard title="Funil de prospeção">
          <Funnel stages={d.funnel.map((f: any) => ({ label: f.status, value: f.count, sub: eur(f.potential) }))} />
        </ChartCard>
        <ChartCard
          title="Por vendedor"
          table={{
            rows: d.bySalesperson,
            columns: [
              { h: 'Vendedor', r: (r: any) => r.label },
              { h: 'Leads', r: (r: any) => r.leads, num: true },
              { h: 'Convertidos', r: (r: any) => r.converted, num: true },
            ],
          }}
        >
          <BarList items={d.bySalesperson.map((r: any) => ({ id: r.label, label: r.label, value: r.leads, sub: `${r.converted} convertidos` }))} fmt={fmtInt} showDelta={false} />
        </ChartCard>
      </ChartGrid>
      <h3>Próximas ações (7 dias e em atraso)</h3>
      <DataTable
        rows={d.due}
        empty="Sem ações agendadas."
        onRow={() => nav('/vendas/clientes/potenciais')}
        rowClass={(r: any) => (r.overdue ? 'row-warn' : '')}
        columns={[
          { h: 'Data', r: (r: any) => (r.nextActionDate ? dmy(r.nextActionDate) : <span className="muted">sem data</span>) },
          { h: 'Cliente potencial', r: (r: any) => <strong>{r.name}</strong> },
          { h: 'Localidade', r: (r: any) => r.city },
          { h: 'Estado', r: (r: any) => r.status },
          { h: 'Próxima ação', r: (r: any) => r.nextAction || '—' },
          { h: 'Vendedor', r: (r: any) => r.salesperson ?? '—' },
          { h: 'Potencial', r: (r: any) => eur(r.potential), num: true },
        ]}
      />
      <h3>Visitas recentes a clientes potenciais</h3>
      <DataTable
        rows={d.leadVisits}
        empty="Sem visitas."
        columns={[
          { h: 'Data', r: (r: any) => dmy(r.date) },
          { h: 'Cliente potencial', r: (r: any) => r.name },
          { h: 'Motivo', r: (r: any) => r.reason },
          { h: 'Vendedor', r: (r: any) => r.salesperson ?? '—' },
          { h: 'Notas', r: (r: any) => <span className="small">{r.notes}</span> },
        ]}
      />
    </>
  );
}

const STAGE_COLOR: Record<string, string> = { QUALIFY: 'gray', PROPOSAL: 'blue', NEGOTIATION: 'orange', WON: 'green', LOST: 'red' };

function useOpps() {
  return useFin('/commercial/opportunities');
}

function OpportunityForm({ initial, onClose }: { initial: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { salespeople } = useSalesRefs();
  const { data: leads = [] } = useQuery({ queryKey: ['crm', 'leads'], queryFn: () => get<any[]>('/crm/leads') });
  const [o, setO] = useState<any>({ ...initial, value: String(Number(initial.value ?? 0)) });
  const [cust, setCust] = useState<CustomerRef | null>(initial.customerId ? ({ id: initial.customerId, name: initial.who } as CustomerRef) : null);
  const set = (k: string, v: any) => setO((x: any) => ({ ...x, [k]: v }));
  const save = () =>
    run(async () => {
      const body = {
        title: o.title,
        customerId: cust?.id ?? null,
        leadId: cust ? null : o.leadId || null,
        salespersonId: o.salespersonId || null,
        stage: o.stage,
        value: String(Number(String(o.value).replace(',', '.')) || 0),
        probability: o.probability === '' ? undefined : Number(o.probability),
        expectedClose: o.expectedClose || null,
        source: o.source ?? '',
        lostReason: o.lostReason ?? '',
        notes: o.notes ?? '',
      };
      if (o.id) await put(`/commercial/opportunities/${o.id}`, body);
      else await post('/commercial/opportunities', body);
      qc.invalidateQueries();
      onClose();
    }, 'Oportunidade guardada');
  const remove = () =>
    confirm('Apagar esta oportunidade?') &&
    run(async () => {
      await del(`/commercial/opportunities/${o.id}`);
      qc.invalidateQueries();
      onClose();
    }, 'Oportunidade apagada');
  return (
    <Modal
      wide
      title={o.id ? o.title : 'Nova oportunidade'}
      onClose={onClose}
      footer={
        <>
          {o.id && (
            <button className="btn danger" disabled={busy} onClick={remove}>
              Apagar
            </button>
          )}
          <button className="btn primary" disabled={busy || !o.title || (!cust && !o.leadId)} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Oportunidade" className="span-2">
          <input value={o.title} placeholder="ex.: Fornecimento de vinhos para a época de verão" onChange={(e) => set('title', e.target.value)} />
        </Field>
        <Field label="Cliente">
          <CustomerPicker value={cust} onChange={setCust} placeholder="Cliente existente…" />
        </Field>
        {!cust && (
          <Field label="…ou cliente potencial">
            <RefSelect items={leads.filter((l) => l.status !== 'Convertido')} value={o.leadId} onChange={(v) => set('leadId', v)} />
          </Field>
        )}
        <Field label="Vendedor">
          <RefSelect items={salespeople} value={o.salespersonId} onChange={(v) => set('salespersonId', v)} />
        </Field>
        <Field label="Fase">
          <select value={o.stage} onChange={(e) => set('stage', e.target.value)}>
            {Object.entries(initial.meta ?? {}).map(([k, s]: any) => (
              <option key={k} value={k}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Valor estimado €">
          <input inputMode="decimal" value={o.value} onChange={(e) => set('value', e.target.value)} />
        </Field>
        <Field label="Probabilidade % (vazio = da fase)">
          <input inputMode="numeric" value={o.probability ?? ''} onChange={(e) => set('probability', e.target.value)} />
        </Field>
        <Field label="Fecho previsto">
          <input type="date" value={o.expectedClose ?? ''} onChange={(e) => set('expectedClose', e.target.value)} />
        </Field>
        <Field label="Origem">
          <input value={o.source ?? ''} placeholder="Feira, referência, site…" onChange={(e) => set('source', e.target.value)} />
        </Field>
        {o.stage === 'LOST' && (
          <Field label="Motivo da perda" className="span-2">
            <input value={o.lostReason ?? ''} onChange={(e) => set('lostReason', e.target.value)} />
          </Field>
        )}
        <Field label="Notas" className="span-2">
          <textarea value={o.notes ?? ''} onChange={(e) => set('notes', e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

const blankOpp = (meta: any) => ({ title: '', stage: 'QUALIFY', value: '0', probability: '', expectedClose: '', leadId: '', salespersonId: '', meta });

/** Pipeline de vendas: quadro por fases */
export function Pipeline() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: d } = useOpps();
  const [edit, setEdit] = useState<any | null>(null);
  if (!d) return <Loading />;
  const move = (o: any, stage: string) =>
    run(async () => {
      const lostReason = stage === 'LOST' ? prompt('Motivo da perda:', '') : undefined;
      if (lostReason === null) return;
      await post(`/commercial/opportunities/${o.id}/stage`, { stage, lostReason });
      qc.invalidateQueries();
    });
  const open = d.stages.filter((s: any) => !['WON', 'LOST'].includes(s.stage));
  const order = Object.keys(d.meta);
  return (
    <>
      <PageHead title="🧭 Pipeline de vendas" sub="Oportunidades por fase. Use as setas para avançar ou recuar; ganhar ou perder fecha a oportunidade.">
        <button className="btn primary" onClick={() => setEdit(blankOpp(d.meta))}>
          + Oportunidade
        </button>
      </PageHead>
      <KpiGrid>
        <Kpi label="Em aberto" value={open.reduce((a: number, s: any) => a + s.value, 0)} sub={`${open.reduce((a: number, s: any) => a + s.count, 0)} oportunidade(s)`} />
        <Kpi label="Valor ponderado" value={open.reduce((a: number, s: any) => a + s.weighted, 0)} hint="Valor × probabilidade" />
        <Kpi label="Ganhas" value={d.stages.find((s: any) => s.stage === 'WON').value} tone="good" />
        <Kpi label="Perdidas" value={d.stages.find((s: any) => s.stage === 'LOST').value} tone="bad" />
      </KpiGrid>
      <div className="kanban">
        {d.stages.map((s: any) => (
          <div key={s.stage} className="kanban-col">
            <div className="kanban-head">
              <strong>{s.label}</strong>
              <span className="muted small">
                {s.count} · {eur(s.value)}
              </span>
            </div>
            {d.rows
              .filter((o: any) => o.stage === s.stage)
              .slice(0, 50)
              .map((o: any) => {
                const i = order.indexOf(o.stage);
                const late = o.expectedClose && o.expectedClose < today() && !['WON', 'LOST'].includes(o.stage);
                return (
                  <div key={o.id} className={`kanban-card ${late ? 'warn' : ''}`} onClick={() => setEdit({ ...o, meta: d.meta })}>
                    <strong>{o.title}</strong>
                    <div className="small">{o.who}</div>
                    <div className="row small" style={{ justifyContent: 'space-between' }}>
                      <span>{eur(o.value)}</span>
                      <span className="muted">{o.probability}%</span>
                    </div>
                    {o.expectedClose && (
                      <div className={`small ${late ? '' : 'muted'}`}>
                        {late ? '⚠️ ' : ''}fecho {dmy(o.expectedClose)}
                      </div>
                    )}
                    {!['WON', 'LOST'].includes(o.stage) && (
                      <div className="row" style={{ gap: 4, marginTop: 6 }} onClick={(e) => e.stopPropagation()}>
                        {i > 0 && (
                          <button className="btn small" disabled={busy} onClick={() => move(o, order[i - 1])}>
                            ◀
                          </button>
                        )}
                        {i < 2 && (
                          <button className="btn small" disabled={busy} onClick={() => move(o, order[i + 1])}>
                            ▶
                          </button>
                        )}
                        <button className="btn small primary" disabled={busy} onClick={() => move(o, 'WON')}>
                          Ganha
                        </button>
                        <button className="btn small danger" disabled={busy} onClick={() => move(o, 'LOST')}>
                          Perdida
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        ))}
      </div>
      {edit && <OpportunityForm initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

/** Oportunidades de negócio: lista */
export function Opportunities() {
  const { data: d } = useOpps();
  const [edit, setEdit] = useState<any | null>(null);
  const [stage, setStage] = useState('OPEN');
  if (!d) return <Loading />;
  const rows = d.rows.filter((o: any) => (stage === 'OPEN' ? !['WON', 'LOST'].includes(o.stage) : stage ? o.stage === stage : true));
  return (
    <>
      <PageHead title="💼 Oportunidades de negócio" sub="Negócios em curso com clientes e clientes potenciais, valor e probabilidade de fecho">
        <button className="btn primary" onClick={() => setEdit(blankOpp(d.meta))}>
          + Oportunidade
        </button>
      </PageHead>
      <div className="seg" style={{ marginBottom: 12 }}>
        {[['OPEN', 'Em aberto'], ...Object.entries(d.meta).map(([k, s]: any) => [k, s.label]), ['', 'Todas']].map(([k, l]) => (
          <button key={k} className={stage === k ? 'active' : ''} onClick={() => setStage(k)}>
            {l}
          </button>
        ))}
      </div>
      <DataTable
        rows={rows}
        empty="Sem oportunidades."
        onRow={(o: any) => setEdit({ ...o, meta: d.meta })}
        columns={[
          { h: 'Oportunidade', r: (o: any) => <strong>{o.title}</strong> },
          { h: 'Cliente', r: (o: any) => o.who },
          { h: 'Vendedor', r: (o: any) => o.salesperson || '—' },
          { h: 'Fase', r: (o: any) => <Badge color={STAGE_COLOR[o.stage]} label={o.stageLabel} /> },
          { h: 'Fecho previsto', r: (o: any) => (o.expectedClose ? dmy(o.expectedClose) : '—') },
          { h: 'Valor', r: (o: any) => eur(o.value), num: true },
          { h: 'Prob.', r: (o: any) => `${o.probability}%`, num: true },
          { h: 'Ponderado', r: (o: any) => eur(o.weighted), num: true },
          { h: 'Origem', r: (o: any) => o.source || '—' },
        ]}
      />
      {edit && <OpportunityForm initial={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

/** Contactos e atividades */
export function ContactsActivities() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'tarefas' ? 'tarefas' : 'contactos';
  const setTab = (t: 'contactos' | 'tarefas') => setParams(t === 'tarefas' ? { tab: t } : {}, { replace: true });
  const [q, setQ] = useState('');
  const { data = [] } = useFin<any[]>('/commercial/contacts');
  const rows = q ? data.filter((c) => `${c.company} ${c.name} ${c.phone} ${c.email} ${c.role}`.toLowerCase().includes(q.toLowerCase())) : data;
  return (
    <>
      <PageHead title="📇 Contactos e atividades" sub="As pessoas de contacto dos clientes e clientes potenciais, e as tarefas comerciais por fazer" />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          ['contactos', 'Contactos'],
          ['tarefas', 'Tarefas e atividades'],
        ]}
      />
      {tab === 'tarefas' ? (
        <Tasks />
      ) : (
        <>
          <div className="card" style={{ marginBottom: 12 }}>
            <Field label="Pesquisar">
              <input value={q} placeholder="Nome, empresa, telefone…" onChange={(e) => setQ(e.target.value)} />
            </Field>
          </div>
          <DataTable
            rows={rows}
            empty="Sem contactos. Acrescente-os na ficha do cliente (Editar › Contactos)."
            onRow={(c: any) => (c.kind === 'C' ? nav(`/clientes/${c.id}`) : nav('/vendas/clientes/potenciais'))}
            columns={[
              { h: 'Nome', r: (c: any) => <strong>{c.name || '—'}</strong> },
              { h: 'Função', r: (c: any) => c.role || '—' },
              { h: 'Empresa', r: (c: any) => c.company },
              { h: 'Tipo', r: (c: any) => (c.kind === 'C' ? <Badge color="green" label="Cliente" /> : <Badge color="blue" label="Potencial" />) },
              {
                h: 'Telefone',
                r: (c: any) =>
                  c.phone ? (
                    <a href={`tel:${c.phone}`} onClick={(e) => e.stopPropagation()}>
                      {c.phone}
                    </a>
                  ) : (
                    '—'
                  ),
              },
              {
                h: 'Email',
                r: (c: any) =>
                  c.email ? (
                    <a href={`mailto:${c.email}`} onClick={(e) => e.stopPropagation()}>
                      {c.email}
                    </a>
                  ) : (
                    '—'
                  ),
              },
              { h: 'Aniversário', r: (c: any) => c.birthday || '' },
            ]}
          />
        </>
      )}
    </>
  );
}
