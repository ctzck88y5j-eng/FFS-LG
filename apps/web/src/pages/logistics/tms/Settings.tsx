import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DataTable, Field, Loading, Modal, PageHead, useAction } from '../../../components/ui';
import { del, post, put } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { dd, dhm, Section, useTms, useTmsRefresh, WEEKDAYS } from './common';

type S = 'rules' | 'calendar' | 'costs' | 'automations' | 'audit';

const RULES: Array<[string, string, string?]> = [
  ['departureTime', 'Hora de saída por omissão', 'time'],
  ['avgSpeedKmh', 'Velocidade média em estrada (km/h)'],
  ['urbanSpeedKmh', 'Velocidade média em cidade (km/h)'],
  ['stopMinutes', 'Minutos por paragem'],
  ['roadFactor', 'Fator de estrada (km reais / km em linha reta)'],
  ['maxStopsPerTrip', 'Máximo de paragens por viagem'],
  ['maxDriveDayMin', 'Condução máxima por dia (min)'],
  ['maxDriveContinuousMin', 'Condução seguida máxima (min)'],
  ['breakMin', 'Pausa obrigatória (min)'],
  ['maxDutyDayMin', 'Jornada máxima (min)'],
  ['loadFactorTargetPct', 'Ocupação de carga objetivo (%)'],
  ['delayAlertMin', 'Alerta de atraso a partir de (min)'],
  ['geofenceRadiusM', 'Raio do geofencing (m)'],
  ['defaultWindowStart', 'Janela horária por omissão — de', 'time'],
  ['defaultWindowEnd', 'Janela horária por omissão — até', 'time'],
  ['docExpiryAlertDays', 'Avisar documentos a expirar com (dias)'],
];
const COSTS: Array<[string, string]> = [
  ['fuelPricePerL', 'Preço do gasóleo (€/L)'],
  ['electricityPerKwh', 'Preço da eletricidade (€/kWh)'],
  ['co2PerLDiesel', 'kg CO₂ por litro de gasóleo'],
  ['co2PerLPetrol', 'kg CO₂ por litro de gasolina'],
  ['co2PerKwh', 'kg CO₂ por kWh'],
  ['driverCostPerHour', 'Custo do motorista por hora (€)'],
  ['vehicleFixedPerDay', 'Custo fixo da viatura por dia (€)'],
  ['tollsPerKm', 'Portagens estimadas por km (€)'],
  ['maintenancePerKm', 'Manutenção e pneus por km (€)'],
];
const AUTOS: Array<[string, string]> = [
  ['ordersFromDocuments', 'Criar ordens de transporte a partir das guias e faturas emitidas'],
  ['autoZone', 'Atribuir a zona de distribuição pelo código postal'],
  ['autoAssignDriver', 'Atribuir o motorista habitual da viatura'],
  ['etaRecalc', 'Recalcular as ETA com cada posição recebida'],
  ['delayAlerts', 'Alertar atrasos e desvios'],
  ['reattemptFailed', 'Criar reentrega para entregas falhadas'],
  ['podSignatureRequired', 'Assinatura obrigatória no ePOD'],
  ['podPhotoRequired', 'Fotografia obrigatória no ePOD'],
  ['syncGuides', 'Marcar as guias como entregues / não entregues com o ePOD'],
];

const TITLES: Record<S, [string, string]> = {
  rules: ['📐 Regras de transporte', 'Velocidades, paragens, capacidade, tempos de condução, alertas e geofencing usados no planeamento'],
  calendar: ['📅 Calendários e restrições', 'Dias de distribuição, feriados e restrições de circulação'],
  costs: ['💶 Tarifários e custos', 'Parâmetros de custo da frota própria e das emissões. As tarifas de transportadores e de portes estão em Contratos e tarifas.'],
  automations: ['⚙️ Automatismos', 'O que o TMS faz sozinho'],
  audit: ['🔐 Permissões e auditoria', 'Quem pode fazer o quê e o registo das alterações feitas no TMS'],
};

export function TmsSettings({ section }: { section: S }) {
  const { can } = useAuth();
  const ro = !can('MANAGER');
  const { data } = useTms('/tms/settings');
  const [f, setF] = useState<any>(null);
  const [hol, setHol] = useState('');
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  useEffect(() => {
    if (data) setF(structuredClone({ rules: data.rules, calendar: data.calendar, automations: data.automations, costs: data.costs }));
  }, [data]);
  if (!data || !f) return <Loading />;
  const [title, sub] = TITLES[section];
  const save = () => run(async () => (await put('/tms/settings', f), refresh()), 'Configuração guardada');
  const num = (grp: string, k: string) => (e: any) => setF({ ...f, [grp]: { ...f[grp], [k]: e.target.type === 'time' ? e.target.value : Number(e.target.value) } });
  return (
    <>
      <PageHead title={title} sub={sub}>
        {!ro && section !== 'audit' && (
          <>
            <button
              className="btn"
              disabled={busy}
              onClick={() =>
                confirm('Repor os valores por omissão de todas as configurações do TMS (regras, calendário, custos e automatismos)?') &&
                run(async () => (await put('/tms/settings', { reset: true }), refresh()), 'Valores por omissão repostos')
              }
            >
              Repor
            </button>
            <button className="btn primary" disabled={busy} onClick={save}>
              Guardar
            </button>
          </>
        )}
      </PageHead>
      {section === 'rules' && (
        <div className="card form-grid">
          {RULES.map(([k, l, t]) => (
            <Field key={k} label={l}>
              <input type={t ?? 'number'} step="any" disabled={ro} value={f.rules[k] ?? ''} onChange={num('rules', k)} />
            </Field>
          ))}
        </div>
      )}
      {section === 'costs' && (
        <>
          <div className="card form-grid">
            {COSTS.map(([k, l]) => (
              <Field key={k} label={l}>
                <input type="number" step="any" disabled={ro} value={f.costs[k] ?? ''} onChange={num('costs', k)} />
              </Field>
            ))}
          </div>
          <p className="mt">
            <Link to="/logistica/tms/tarifas">📑 Contratos e tarifas de transportadores e portes a clientes ›</Link>
          </p>
        </>
      )}
      {section === 'automations' && (
        <div className="card" style={{ display: 'grid', gap: 10 }}>
          {AUTOS.map(([k, l]) => (
            <label key={k} className="check">
              <input type="checkbox" disabled={ro} checked={!!f.automations[k]} onChange={(e) => setF({ ...f, automations: { ...f.automations, [k]: e.target.checked } })} /> {l}
            </label>
          ))}
        </div>
      )}
      {section === 'calendar' && (
        <>
          <Section title="Dias de distribuição">
            <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
              {WEEKDAYS.map((w, i) => (
                <label key={w} className="check">
                  <input
                    type="checkbox"
                    disabled={ro}
                    checked={f.calendar.workdays.includes(i)}
                    onChange={(e) =>
                      setF({
                        ...f,
                        calendar: { ...f.calendar, workdays: e.target.checked ? [...f.calendar.workdays, i].sort() : f.calendar.workdays.filter((x: number) => x !== i) },
                      })
                    }
                  />{' '}
                  {w}
                </label>
              ))}
            </div>
          </Section>
          <Section title="Feriados">
            <p className="muted small">
              Feriados nacionais fixos (sempre considerados): {data.fixedHolidays.map((h: string) => `${h.slice(3)}/${h.slice(0, 2)}`).join(', ')}. Acrescente os móveis (Carnaval,
              Sexta-feira Santa, Páscoa, Corpo de Deus) e os municipais.
            </p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              {f.calendar.holidays.map((h: string) => (
                <span key={h} className="badge">
                  {dd(h)}{' '}
                  {!ro && (
                    <a style={{ cursor: 'pointer' }} onClick={() => setF({ ...f, calendar: { ...f.calendar, holidays: f.calendar.holidays.filter((x: string) => x !== h) } })}>
                      ✕
                    </a>
                  )}
                </span>
              ))}
            </div>
            {!ro && (
              <div className="row" style={{ gap: 8 }}>
                <input type="date" value={hol} onChange={(e) => setHol(e.target.value)} />
                <button
                  className="btn small"
                  disabled={!hol}
                  onClick={() => (setF({ ...f, calendar: { ...f.calendar, holidays: [...new Set([...f.calendar.holidays, hol])].sort() } }), setHol(''))}
                >
                  + Feriado
                </button>
              </div>
            )}
          </Section>
          <Section title="Restrições de circulação">
            <textarea
              rows={4}
              disabled={ro}
              style={{ width: '100%' }}
              value={f.calendar.restrictions ?? ''}
              onChange={(e) => setF({ ...f, calendar: { ...f.calendar, restrictions: e.target.value } })}
              placeholder="Ex.: Baixa de Lisboa — cargas e descargas só até às 10h30; pesados proibidos na Ponte 25 de Abril…"
            />
          </Section>
          <p className="muted small">Os dias de entrega de cada zona definem-se em Zonas de distribuição.</p>
        </>
      )}
      {section === 'audit' && (
        <>
          <Section title="Permissões">
            <p>
              Planeamento, dispatch, ePOD e consultas: todos os utilizadores. Tarifas, configurações, zonas, apagar registos e liquidar faturas de transportadores: gestores e
              administradores. <Link to="/logistica/configuracoes/perfis">Perfis de permissões ›</Link>
            </p>
          </Section>
          <Section title="Registo de alterações">
            <DataTable
              rows={data.audit}
              exportTitle="Auditoria do TMS"
              empty="Sem alterações registadas."
              columns={[
                { h: 'Quando', r: (a: any) => dhm(a.createdAt) },
                { h: 'Utilizador', r: (a: any) => a.user ?? '—' },
                { h: 'Ação', r: (a: any) => a.action },
                { h: 'Objeto', r: (a: any) => a.entity.replace('tms.', '') },
              ]}
            />
          </Section>
        </>
      )}
    </>
  );
}

/** Zonas de distribuição */
export function Zones() {
  const { can } = useAuth();
  const { data } = useTms<any[]>('/tms/settings/zones');
  const [edit, setEdit] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const save = () =>
    run(async () => {
      const b = {
        code: edit.code,
        name: edit.name,
        postalRanges: String(edit.ranges ?? '')
          .split(/[,;\s]+/)
          .map((x) => x.trim())
          .filter(Boolean),
        weekdays: edit.weekdays,
        cutoff: edit.cutoff,
        leadDays: Number(edit.leadDays) || 0,
        color: edit.color,
        active: edit.active !== false,
      };
      await (edit.id ? put(`/tms/settings/zones/${edit.id}`, b) : post('/tms/settings/zones', b));
      setEdit(null);
      refresh();
    }, 'Zona guardada');
  return (
    <>
      <PageHead title="🗺️ Zonas de distribuição" sub="Cada zona junta códigos postais (ex.: 1000-1999), com dias de entrega, hora limite de encomenda e prazo">
        {can('MANAGER') && (
          <>
            <button
              className="btn"
              disabled={busy}
              onClick={() =>
                run(
                  async () => (await post('/tms/settings/zones/rezone'), refresh()),
                  (r: any) => `${r?.updated ?? 0} ordem(ns) com zona atualizada`,
                )
              }
            >
              🔁 Reatribuir zonas
            </button>
            <button
              className="btn primary"
              onClick={() => setEdit({ code: '', name: '', ranges: '', weekdays: [1, 2, 3, 4, 5], cutoff: '16:00', leadDays: 1, color: '#6a7d1e', active: true })}
            >
              + Zona
            </button>
          </>
        )}
      </PageHead>
      <DataTable
        rows={data}
        exportTitle="Zonas de distribuição"
        empty="Sem zonas."
        onRow={can('MANAGER') ? (z: any) => setEdit({ ...z, ranges: (z.postalRanges ?? []).join(', ') }) : undefined}
        columns={[
          { h: '', r: (z: any) => <span style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 3, background: z.color }} />, w: 24 },
          { h: 'Código', r: (z: any) => <strong>{z.code}</strong> },
          { h: 'Zona', r: (z: any) => z.name },
          { h: 'Códigos postais', r: (z: any) => (z.postalRanges ?? []).join(', ') },
          { h: 'Dias', r: (z: any) => (z.weekdays ?? []).map((d: number) => WEEKDAYS[d]).join(', ') },
          { h: 'Hora limite', r: (z: any) => z.cutoff },
          { h: 'Prazo', r: (z: any) => `${z.leadDays} d`, num: true },
          { h: 'Ordens 90 d', r: (z: any) => z.orders90, num: true },
          { h: 'Ativa', r: (z: any) => (z.active ? '✓' : '—') },
        ]}
      />
      {edit && (
        <Modal
          title={edit.id ? `Zona ${edit.code}` : 'Nova zona'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() => confirm('Apagar esta zona?') && run(async () => (await del(`/tms/settings/zones/${edit.id}`), setEdit(null), refresh()), 'Zona apagada')}
                >
                  Apagar
                </button>
              )}
              <button className="btn primary" disabled={busy || !edit.code || !edit.name} onClick={save}>
                Guardar
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Código">
              <input value={edit.code} maxLength={20} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Nome">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Códigos postais (intervalos)" className="span-2">
              <input value={edit.ranges} onChange={(e) => setEdit({ ...edit, ranges: e.target.value })} placeholder="1000-1999, 2600-2799" />
            </Field>
            <Field label="Hora limite de encomenda">
              <input type="time" value={edit.cutoff} onChange={(e) => setEdit({ ...edit, cutoff: e.target.value })} />
            </Field>
            <Field label="Prazo de entrega (dias)">
              <input type="number" min={0} value={edit.leadDays} onChange={(e) => setEdit({ ...edit, leadDays: e.target.value })} />
            </Field>
            <Field label="Cor">
              <input type="color" value={edit.color} onChange={(e) => setEdit({ ...edit, color: e.target.value })} />
            </Field>
            <label className="check">
              <input type="checkbox" checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa
            </label>
          </div>
          <h4>Dias de entrega</h4>
          <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
            {WEEKDAYS.map((w, i) => (
              <label key={w} className="check">
                <input
                  type="checkbox"
                  checked={(edit.weekdays ?? []).includes(i)}
                  onChange={(e) => setEdit({ ...edit, weekdays: e.target.checked ? [...(edit.weekdays ?? []), i].sort() : edit.weekdays.filter((x: number) => x !== i) })}
                />{' '}
                {w}
              </label>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
