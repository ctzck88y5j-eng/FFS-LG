import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChartCard, ChartGrid, ColumnChart, fmtEur, fmtInt, fmtQty, Kpi, KpiGrid } from '../../../components/charts';
import { DataTable, Field, Loading, Modal, PageHead, useAction } from '../../../components/ui';
import { del, get, post, put } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { eur, monthName, today } from '../../../lib/format';
import { usePeriod } from '../../finance/common';
import { Bar, PctBar } from '../common';
import {
  ALLOCATIONS,
  BODIES,
  dd,
  EVENT_KINDS,
  FUELS,
  LEGAL_CATEGORIES,
  OWNERSHIPS,
  suggestCategory,
  USAGE_REGIMES,
  USAGES,
  VEHICLE_STATUS,
  kgf,
  kmf,
  LOG_KINDS,
  minf,
  n1,
  Section,
  tLabel,
  TripLink,
  TSt,
  useTms,
  useTmsRefresh,
  useVehicles,
  VEHICLE_TYPES,
  WEEKDAYS,
} from './common';

const docBadge = (days: number | null | undefined) =>
  days == null ? (
    <span className="muted">—</span>
  ) : days < 0 ? (
    <span className="badge red">Expirado</span>
  ) : days <= 30 ? (
    <span className="badge orange">{days} dias</span>
  ) : (
    <span className="badge green">{days} dias</span>
  );

/** Opções de uma lista de códigos → rótulos */
const Opts = ({ m }: { m: Record<string, string> }) => (
  <>
    {Object.entries(m).map(([k, l]) => (
      <option key={k} value={k}>
        {l}
      </option>
    ))}
  </>
);

const NEW_VEHICLE = {
  plate: '',
  description: '',
  driver: '',
  type: 'COMERCIAL',
  legalCategory: 'N1',
  usage: 'DISTRIBUICAO',
  ownership: 'PROPRIA',
  fuel: 'GASOLEO',
  body: 'FURGAO',
  status: 'DISPONIVEL',
  allocation: 'EMPRESA',
  allocationRef: '',
  usageRegime: 'FROTA_COMUM',
  tareKg: '',
  grossKg: '',
  payloadKg: '',
  volumeM3: '',
  pallets: 0,
  odometer: 0,
  consumption: '',
  costPerKm: '',
  serviceEveryKm: 30000,
  tyres: [],
  notes: '',
};

/** Ficha da viatura: identificação, classificação, pesos, frota, documentação e pneus */
export function VehicleForm({ v, onClose }: { v: any; onClose: () => void }) {
  const isNew = !v.id;
  const [f, setF] = useState<any>({ ...NEW_VEHICLE, ...v, tyres: v.tyres ?? [] });
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const qc = useQueryClient();
  const nav = useNavigate();
  const { data: depts = [] } = useQuery<any[]>({ queryKey: ['fleet-depts'], queryFn: () => get('/hr/p/departments'), retry: false });
  const { data: centers = [] } = useQuery<any[]>({ queryKey: ['fleet-centers'], queryFn: () => get('/finance/cost-centers'), retry: false });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const cat = LEGAL_CATEGORIES[f.legalCategory];
  const catsForType = Object.entries(LEGAL_CATEGORIES).filter(([, c]) => c.types.includes(f.type));
  const gross = Number(String(f.grossKg ?? '').replace(',', '.')) || 0;
  const catWarn =
    cat && gross > 0 && ((cat.min != null && gross <= cat.min) || (cat.max != null && gross > cat.max))
      ? `Com ${gross.toLocaleString('pt-PT')} kg de peso bruto a categoria deve ser ${suggestCategory(f.type, gross)}`
      : '';
  const setType = (e: any) => {
    const type = e.target.value;
    const body = type === 'LIGEIRO' ? 'PASSAGEIROS' : type === 'REBOQUE' ? 'CAIXA_ABERTA' : f.body === 'PASSAGEIROS' ? 'FURGAO' : f.body;
    setF({ ...f, type, legalCategory: suggestCategory(type, gross), body });
  };
  const save = () =>
    run(
      async () => {
        const s = (x: any) => (x === '' || x == null ? undefined : String(x).replace(',', '.'));
        const i = (x: any) => (x === '' || x == null ? null : Number(x));
        const dt = (x: any) => (x ? String(x).slice(0, 10) : null);
        const body: any = {
          plate: f.plate,
          description: f.description ?? '',
          driver: f.driver ?? '',
          tareKg: s(f.tareKg),
          grossKg: s(f.grossKg),
          payloadKg: s(f.payloadKg),
          volumeM3: s(f.volumeM3),
          type: f.type,
          legalCategory: f.legalCategory,
          usage: f.usage,
          ownership: f.ownership,
          fuel: f.fuel,
          body: f.body,
          status: f.status,
          allocation: f.allocation,
          allocationRef: f.allocation === 'EMPRESA' ? '' : (f.allocationRef ?? ''),
          usageRegime: f.usageRegime,
          consumption: s(f.consumption),
          pallets: Number(f.pallets) || 0,
          odometer: Number(f.odometer) || 0,
          costPerKm: s(f.costPerKm),
          insuranceExpiry: dt(f.insuranceExpiry),
          inspectionExpiry: dt(f.inspectionExpiry),
          taxExpiry: dt(f.taxExpiry),
          tachographExpiry: dt(f.tachographExpiry),
          licenseExpiry: dt(f.licenseExpiry),
          nextServiceKm: i(f.nextServiceKm),
          nextServiceDate: dt(f.nextServiceDate),
          serviceEveryKm: Number(f.serviceEveryKm) || 30000,
          tyres: f.tyres,
          notes: f.notes ?? '',
        };
        if (isNew) {
          const r: any = await post('/tms/fleet/vehicles', body);
          nav(`/logistica/tms/viatura-360?id=${r.id}`);
        } else await put(`/tms/fleet/vehicles/${v.id}`, body);
        refresh();
        qc.invalidateQueries({ queryKey: ['vehicles'] });
        onClose();
      },
      isNew ? 'Viatura criada' : 'Viatura guardada',
    );
  const remove = () =>
    run(async () => {
      if (!confirm(`Apagar a viatura ${v.plate}? Se já tiver sido usada (guias, viagens ou registos) fica abatida e mantém o histórico.`)) return;
      const r: any = await del(`/tms/fleet/vehicles/${v.id}`);
      refresh();
      qc.invalidateQueries({ queryKey: ['vehicles'] });
      onClose();
      if (!r?.deleted) nav('/logistica/tms/frota');
    }, 'Feito');
  const refList = f.allocation === 'DEPARTAMENTO' ? depts.map((d: any) => d.name) : f.allocation === 'CENTRO_CUSTO' ? centers.map((c: any) => `${c.code} · ${c.name}`) : [];
  return (
    <Modal
      wide
      title={isNew ? 'Nova viatura' : `${v.plate} · ${v.description}`}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button className="btn danger ghost" disabled={busy} onClick={remove} style={{ marginRight: 'auto' }}>
              🗑️ Apagar / abater
            </button>
          )}
          <button className="btn primary" disabled={busy || !String(f.plate ?? '').trim()} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <h4>🪪 Identificação</h4>
      <div className="form-grid">
        <Field label="Matrícula">
          <input value={f.plate ?? ''} onChange={(e) => setF({ ...f, plate: e.target.value.toUpperCase() })} placeholder="AA-00-AA" autoFocus={isNew} />
        </Field>
        <Field label="Descrição (marca e modelo)">
          <input value={f.description ?? ''} onChange={set('description')} placeholder="ex.: Renault Master 2.3 dCi" />
        </Field>
        <Field label={f.usageRegime === 'EXCLUSIVA' ? 'Utilizador / condutor (exclusiva)' : 'Condutor habitual'}>
          <input value={f.driver ?? ''} onChange={set('driver')} />
        </Field>
      </div>

      <h4>🏷️ Classificação</h4>
      <div className="form-grid">
        <Field label="Tipo de viatura">
          <select value={f.type} onChange={setType}>
            <Opts m={VEHICLE_TYPES} />
          </select>
        </Field>
        <Field label="Categoria legal">
          <select value={f.legalCategory} onChange={set('legalCategory')}>
            {catsForType.map(([k, c]) => (
              <option key={k} value={k}>
                {k} — {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Utilização">
          <select value={f.usage} onChange={set('usage')}>
            <Opts m={USAGES} />
          </select>
        </Field>
        <Field label="Propriedade">
          <select value={f.ownership} onChange={set('ownership')}>
            <Opts m={OWNERSHIPS} />
          </select>
        </Field>
        <Field label="Motorização">
          <select value={f.fuel} onChange={set('fuel')}>
            <Opts m={FUELS} />
          </select>
        </Field>
        <Field label="Carroçaria">
          <select value={f.body} onChange={set('body')}>
            <Opts m={BODIES} />
          </select>
        </Field>
        <Field label="Estado">
          <select value={f.status} onChange={set('status')}>
            <Opts m={VEHICLE_STATUS} />
          </select>
        </Field>
        <Field label="Afetação">
          <select value={f.allocation} onChange={(e) => setF({ ...f, allocation: e.target.value, allocationRef: '' })}>
            <Opts m={ALLOCATIONS} />
          </select>
        </Field>
        {f.allocation !== 'EMPRESA' && (
          <Field label={f.allocation === 'DEPARTAMENTO' ? 'Departamento' : 'Centro de custo'}>
            {refList.length ? (
              <select value={f.allocationRef ?? ''} onChange={set('allocationRef')}>
                <option value="">—</option>
                {[...new Set([...(f.allocationRef ? [f.allocationRef] : []), ...refList])].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            ) : (
              <input value={f.allocationRef ?? ''} onChange={set('allocationRef')} />
            )}
          </Field>
        )}
        <Field label="Regime de utilização">
          <select value={f.usageRegime} onChange={set('usageRegime')}>
            <Opts m={USAGE_REGIMES} />
          </select>
        </Field>
      </div>
      {cat && (
        <p className="muted small">
          <strong>{f.legalCategory}</strong> — {cat.label}
        </p>
      )}
      <CategoryLegend />
      {catWarn && <p className="alert warn">{catWarn}.</p>}
      {f.status === 'ABATIDA' && <p className="alert warn">Uma viatura abatida deixa de aparecer no planeamento, no picking e nas guias; o histórico mantém-se.</p>}
      {['LEASING', 'RENTING'].includes(f.ownership) && (
        <p className="muted small">O contrato (rendas, prazo e valor residual) regista-se em Financeiro › Ativos › Leasing e renting.</p>
      )}

      <h4>⚖️ Pesos e capacidade</h4>
      <div className="form-grid">
        <Field label="Tara (kg, em vazio)">
          <input value={f.tareKg ?? ''} onChange={set('tareKg')} inputMode="decimal" />
        </Field>
        <Field label="Peso bruto (kg, livrete)">
          <input value={f.grossKg ?? ''} onChange={set('grossKg')} inputMode="decimal" />
        </Field>
        <Field label="Carga útil (kg; vazio = bruto − tara)">
          <input value={f.payloadKg && Number(f.payloadKg) ? f.payloadKg : ''} onChange={set('payloadKg')} inputMode="decimal" />
        </Field>
        <Field label="Volume (m³)">
          <input value={f.volumeM3 ?? ''} onChange={set('volumeM3')} inputMode="decimal" />
        </Field>
        <Field label="Paletes">
          <input type="number" min={0} value={f.pallets ?? 0} onChange={set('pallets')} />
        </Field>
      </div>

      <h4>🚛 Frota</h4>
      <div className="form-grid">
        <Field label={f.fuel === 'ELETRICO' ? 'Consumo (kWh/100 km)' : 'Consumo (L/100 km)'}>
          <input value={f.consumption ?? ''} onChange={set('consumption')} inputMode="decimal" />
        </Field>
        <Field label="Conta-quilómetros">
          <input type="number" min={0} value={f.odometer ?? 0} onChange={set('odometer')} />
        </Field>
        <Field label="Custo por km (€, manutenção/desgaste)">
          <input value={f.costPerKm ?? ''} onChange={set('costPerKm')} inputMode="decimal" />
        </Field>
        <Field label="Revisão a cada (km)">
          <input type="number" value={f.serviceEveryKm ?? 30000} onChange={set('serviceEveryKm')} />
        </Field>
        <Field label="Próxima revisão (km)">
          <input type="number" value={f.nextServiceKm ?? ''} onChange={set('nextServiceKm')} />
        </Field>
        <Field label="Próxima revisão (data)">
          <input type="date" value={f.nextServiceDate ?? ''} onChange={set('nextServiceDate')} />
        </Field>
      </div>

      <h4>📋 Documentação</h4>
      <div className="form-grid">
        <Field label="Seguro válido até">
          <input type="date" value={f.insuranceExpiry ?? ''} onChange={set('insuranceExpiry')} />
        </Field>
        <Field label="Inspeção válida até">
          <input type="date" value={f.inspectionExpiry ?? ''} onChange={set('inspectionExpiry')} />
        </Field>
        <Field label="IUC até">
          <input type="date" value={f.taxExpiry ?? ''} onChange={set('taxExpiry')} />
        </Field>
        <Field label="Tacógrafo (calibração) até">
          <input type="date" value={f.tachographExpiry ?? ''} onChange={set('tachographExpiry')} />
        </Field>
        <Field label="Licença / alvará até">
          <input type="date" value={f.licenseExpiry ?? ''} onChange={set('licenseExpiry')} />
        </Field>
        <Field label="Notas" className="span-2">
          <textarea rows={2} value={f.notes ?? ''} onChange={set('notes')} />
        </Field>
      </div>
      <h4>🛞 Pneus</h4>
      <DataTable
        rows={f.tyres.map((t: any, i: number) => ({ ...t, id: String(i) }))}
        noExport
        empty="Sem pneus registados."
        columns={(['position', 'brand', 'mountedAt', 'mountedKm', 'treadMm'] as const).map((k) => ({
          h: { position: 'Posição', brand: 'Marca', mountedAt: 'Montado em', mountedKm: 'Km montagem', treadMm: 'Piso (mm)' }[k],
          r: (t: any) => (
            <input
              type={k === 'mountedAt' ? 'date' : k === 'mountedKm' || k === 'treadMm' ? 'number' : 'text'}
              value={t[k] ?? ''}
              onChange={(e) => {
                const ty = [...f.tyres];
                ty[Number(t.id)] = { ...ty[Number(t.id)], [k]: k === 'mountedKm' || k === 'treadMm' ? Number(e.target.value) : e.target.value };
                setF({ ...f, tyres: ty });
              }}
              style={{ width: '100%' }}
            />
          ),
        }))}
      />
      <button
        className="btn small mt"
        onClick={() => setF({ ...f, tyres: [...f.tyres, { position: '', brand: '', mountedAt: today(), mountedKm: Number(f.odometer) || 0, treadMm: 8 }] })}
      >
        + Pneu
      </button>
    </Modal>
  );
}

/** Registo de abastecimento, manutenção, inspeção, seguro, pneus, avaria, portagem */
export function EventForm({ vehicleId, kind = 'ABASTECIMENTO', onClose }: { vehicleId: string; kind?: string; onClose: () => void }) {
  const vs = useVehicles();
  const [f, setF] = useState<any>({ vehicleId, date: today(), kind, odometer: '', liters: '', amount: '', description: '', nextDate: '', nextKm: '' });
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = () =>
    run(async () => {
      const b: any = { date: f.date, kind: f.kind, description: f.description };
      if (f.odometer) b.odometer = Number(f.odometer);
      if (f.liters) b.liters = String(f.liters).replace(',', '.');
      if (f.amount) b.amount = String(f.amount).replace(',', '.');
      if (f.nextDate) b.nextDate = f.nextDate;
      if (f.nextKm) b.nextKm = Number(f.nextKm);
      await post(`/tms/fleet/vehicles/${f.vehicleId}/events`, b);
      refresh();
      onClose();
    }, 'Registo guardado');
  return (
    <Modal
      title="Novo registo da viatura"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !f.vehicleId} onClick={save}>
          Guardar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Viatura">
          <select value={f.vehicleId} onChange={set('vehicleId')}>
            <option value="">—</option>
            {vs.map((v) => (
              <option key={v.id} value={v.id}>
                {v.plate}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tipo">
          <select value={f.kind} onChange={set('kind')}>
            {Object.entries(EVENT_KINDS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Data">
          <input type="date" value={f.date} onChange={set('date')} />
        </Field>
        <Field label="Conta-quilómetros">
          <input type="number" value={f.odometer} onChange={set('odometer')} />
        </Field>
        {f.kind === 'ABASTECIMENTO' && (
          <Field label="Litros / kWh">
            <input value={f.liters} onChange={set('liters')} inputMode="decimal" />
          </Field>
        )}
        <Field label="Valor (€)">
          <input value={f.amount} onChange={set('amount')} inputMode="decimal" />
        </Field>
        {['MANUTENCAO', 'INSPECAO', 'SEGURO'].includes(f.kind) && (
          <Field label={f.kind === 'MANUTENCAO' ? 'Próxima revisão (data)' : 'Válido até'}>
            <input type="date" value={f.nextDate} onChange={set('nextDate')} />
          </Field>
        )}
        {f.kind === 'MANUTENCAO' && (
          <Field label="Próxima revisão (km)">
            <input type="number" value={f.nextKm} onChange={set('nextKm')} />
          </Field>
        )}
        <Field label="Descrição" className="span-2">
          <input value={f.description} onChange={set('description')} />
        </Field>
      </div>
      {f.kind === 'AVARIA' && <p className="alert warn">A viatura fica «Na oficina» até a pôr de novo como disponível.</p>}
    </Modal>
  );
}

/** Lista da frota: todas as viaturas da empresa (criam-se aqui) */
export function Vehicles() {
  const nav = useNavigate();
  const { can } = useAuth();
  const { data } = useTms<any[]>('/tms/fleet/vehicles');
  const [edit, setEdit] = useState<any>(null);
  const [fl, setFl] = useState({ type: '', status: '', ownership: '', usage: '' });
  const rows = (data ?? []).filter(
    (v) => (!fl.type || v.type === fl.type) && (!fl.status || v.status === fl.status) && (!fl.ownership || v.ownership === fl.ownership) && (!fl.usage || v.usage === fl.usage),
  );
  const active = (data ?? []).filter((v) => v.status !== 'ABATIDA');
  const by = (k: string, m: Record<string, string>) =>
    Object.entries(m)
      .map(([c, l]) => [l, active.filter((v) => v[k] === c).length] as const)
      .filter(([, n]) => n)
      .map(([l, n]) => `${l} ${n}`)
      .join(' · ');
  const filt = (k: keyof typeof fl, label: string, m: Record<string, string>) => (
    <Field label={label}>
      <select value={fl[k]} onChange={(e) => setFl({ ...fl, [k]: e.target.value })}>
        <option value="">Todos</option>
        <Opts m={m} />
      </select>
    </Field>
  );
  return (
    <>
      <PageHead title="🚛 Frota" sub="Ficha de todas as viaturas da empresa: classificação, pesos e capacidade, quilometragem, consumo e documentação">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({})}>
            + Nova viatura
          </button>
        )}
      </PageHead>
      {data && (
        <KpiGrid>
          <Kpi label="Viaturas ativas" value={active.length} fmt={fmtInt} sub={by('type', VEHICLE_TYPES)} />
          <Kpi label="Disponíveis" value={active.filter((v) => ['ATIVA', 'DISPONIVEL'].includes(v.status)).length} fmt={fmtInt} sub={by('status', VEHICLE_STATUS)} />
          <Kpi label="Propriedade" value={active.filter((v) => v.ownership === 'PROPRIA').length} fmt={fmtInt} sub={by('ownership', OWNERSHIPS)} />
          <Kpi label="Com alertas" value={active.filter((v) => v.alerts?.length).length} fmt={fmtInt} tone={active.some((v) => v.alerts?.length) ? 'warn' : undefined} />
        </KpiGrid>
      )}
      <Bar>
        {filt('type', 'Tipo', VEHICLE_TYPES)}
        {filt('status', 'Estado', VEHICLE_STATUS)}
        {filt('ownership', 'Propriedade', OWNERSHIPS)}
        {filt('usage', 'Utilização', USAGES)}
      </Bar>
      <DataTable
        rows={data ? rows : undefined}
        exportTitle="Frota"
        empty={can('MANAGER') ? 'Ainda não há viaturas. Use «+ Nova viatura».' : 'Ainda não há viaturas.'}
        onRow={(v: any) => nav(`/logistica/tms/viatura-360?id=${v.id}`)}
        columns={[
          { h: 'Matrícula', r: (v: any) => <strong>{v.plate}</strong> },
          { h: 'Viatura', r: (v: any) => v.description },
          { h: 'Tipo', r: (v: any) => VEHICLE_TYPES[v.type] ?? v.type },
          { h: 'Cat.', r: (v: any) => <span title={LEGAL_CATEGORIES[v.legalCategory]?.label}>{v.legalCategory}</span> },
          { h: 'Utilização', r: (v: any) => USAGES[v.usage] ?? v.usage },
          { h: 'Propriedade', r: (v: any) => OWNERSHIPS[v.ownership] ?? v.ownership },
          { h: 'Motorização', r: (v: any) => FUELS[v.fuel] ?? v.fuel },
          { h: 'Carroçaria', r: (v: any) => BODIES[v.body] ?? v.body },
          { h: 'Estado', r: (v: any) => <TSt s={v.status} /> },
          {
            h: 'Afetação',
            r: (v: any) => (v.allocation === 'EMPRESA' ? 'Empresa' : `${ALLOCATIONS[v.allocation] ?? v.allocation}: ${v.allocationRef}`),
          },
          { h: 'Regime', r: (v: any) => USAGE_REGIMES[v.usageRegime] ?? v.usageRegime },
          { h: 'Carga útil', r: (v: any) => kgf(v.payloadKg || Math.max(0, (v.grossKg || 0) - (v.tareKg || 0))), num: true },
          { h: 'Km', r: (v: any) => kmf(v.odometer), num: true },
          {
            h: 'Alertas',
            r: (v: any) =>
              v.alerts?.length ? (
                <span className="badge orange" title={v.alerts.join('\n')}>
                  {v.alerts.length}
                </span>
              ) : (
                '—'
              ),
          },
          {
            h: '',
            r: (v: any) =>
              can('MANAGER') ? (
                <button
                  className="btn small ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEdit(v);
                  }}
                >
                  ✏️
                </button>
              ) : null,
          },
        ]}
      />
      <CategoryLegend />
      {edit && <VehicleForm v={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

/** Legenda das categorias legais (Regulamento (UE) 2018/858) */
function CategoryLegend({ open = false }: { open?: boolean }) {
  return (
    <details className="mt" open={open}>
      <summary className="muted small">📖 Legenda das categorias legais (Regulamento (UE) 2018/858)</summary>
      <table className="kv mt">
        <tbody>
          {Object.entries(LEGAL_CATEGORIES).map(([k, c]) => (
            <tr key={k}>
              <th style={{ width: 60 }}>{k}</th>
              <td>{c.label}</td>
              <td className="muted small">{c.types.map((t) => VEHICLE_TYPES[t]).join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** Vehicle 360° */
export function Vehicle360() {
  const [sp, setSp] = useSearchParams();
  const vs = useVehicles();
  const id = sp.get('id') || vs[0]?.id;
  const { data: v } = useTms(`/tms/fleet/vehicles/${id}`, {}, !!id);
  const [edit, setEdit] = useState(false);
  const [ev, setEv] = useState<string | null>(null);
  const { can } = useAuth();
  const { run } = useAction();
  const refresh = useTmsRefresh();
  return (
    <>
      <PageHead title="🔭 Vehicle 360°" sub="Tudo sobre uma viatura: estado, utilização, custos, consumo, manutenção, documentos, pneus e viagens">
        {v && (
          <>
            <button className="btn" onClick={() => setEv('ABASTECIMENTO')}>
              ⛽ Abastecimento
            </button>
            <button className="btn" onClick={() => setEv('MANUTENCAO')}>
              🔧 Manutenção
            </button>
            <button className="btn primary" onClick={() => setEdit(true)}>
              ✏️ Ficha
            </button>
          </>
        )}
      </PageHead>
      <Bar>
        <Field label="Viatura">
          <select value={id ?? ''} onChange={(e) => setSp({ id: e.target.value })}>
            {vs.map((x) => (
              <option key={x.id} value={x.id}>
                {x.plate} · {x.description}
              </option>
            ))}
          </select>
        </Field>
      </Bar>
      {!v ? (
        <Loading />
      ) : (
        <>
          <p className="muted">
            {VEHICLE_TYPES[v.type] ?? v.type} ·{' '}
            <span title={LEGAL_CATEGORIES[v.legalCategory]?.label}>
              categoria {v.legalCategory} ({LEGAL_CATEGORIES[v.legalCategory]?.label.toLowerCase()})
            </span>{' '}
            · {BODIES[v.body] ?? v.body} · {FUELS[v.fuel] ?? v.fuel} · {USAGES[v.usage] ?? v.usage} · {OWNERSHIPS[v.ownership] ?? v.ownership} · afeta a{' '}
            {v.allocation === 'EMPRESA' ? 'empresa' : `${(ALLOCATIONS[v.allocation] ?? '').toLowerCase()} ${v.allocationRef}`} · utilização{' '}
            {(USAGE_REGIMES[v.usageRegime] ?? '').toLowerCase()}
            {v.driver ? ` · ${v.driver}` : ''}
          </p>
          <KpiGrid>
            <Kpi label="Estado" value={null} sub={<TSt s={v.status} />} />
            <Kpi
              label="Conta-quilómetros"
              value={v.odometer}
              fmt={fmtInt}
              sub={`revisão em ${kmf(v.serviceKmLeft)}`}
              tone={v.serviceKmLeft != null && v.serviceKmLeft < 1000 ? 'warn' : undefined}
            />
            <Kpi label="Km 12 meses" value={v.kpis.km12} fmt={fmtInt} />
            <Kpi label="Custo 12 meses" value={v.kpis.cost12} fmt={fmtEur} sub={`${eur(v.kpis.costPerKm)}/km`} />
            <Kpi label="Consumo real" value={v.realConsumption} fmt={fmtQty} sub={`nominal ${n1(v.consumption)} ${v.fuel === 'ELETRICO' ? 'kWh' : 'L'}/100 km`} />
            <Kpi label="Ocupação 30 d" value={v.loadPct30} fmt={(x) => `${n1(x)}%`} />
          </KpiGrid>
          {v.alerts?.length > 0 && (
            <div className="alert warn">
              {v.alerts.map((a: string) => (
                <div key={a}>⚠️ {a}</div>
              ))}
            </div>
          )}
          <ChartGrid>
            <ChartCard
              title="Custos por mês"
              table={{
                rows: v.monthly,
                columns: [
                  { h: 'Mês', r: (m: any) => m.ym },
                  { h: 'Km', r: (m: any) => m.km, num: true },
                  { h: 'Combustível', r: (m: any) => eur(m.fuel), num: true },
                  { h: 'Manutenção', r: (m: any) => eur(m.maintenance), num: true },
                  { h: 'Portagens', r: (m: any) => eur(m.tolls), num: true },
                ],
              }}
            >
              <ColumnChart
                labels={(v.monthly as any[]).map((m) => monthName(m.ym))}
                stacked
                series={[
                  { name: 'Combustível', values: v.monthly.map((m: any) => m.fuel), color: '#6a7d1e' },
                  { name: 'Manutenção', values: v.monthly.map((m: any) => m.maintenance), color: '#f47230' },
                  { name: 'Portagens', values: v.monthly.map((m: any) => m.tolls), color: '#257de0' },
                ]}
              />
            </ChartCard>
            <ChartCard title="Quilómetros por mês">
              <ColumnChart labels={(v.monthly as any[]).map((m) => monthName(m.ym))} series={[{ name: 'Km', values: v.monthly.map((m: any) => m.km) }]} fmt={fmtInt} />
            </ChartCard>
          </ChartGrid>
          <div className="grid-2">
            <Section title="📋 Documentação">
              <DataTable
                rows={v.docs.map((d: any) => ({ ...d, id: d.label }))}
                noExport
                columns={[
                  { h: 'Documento', r: (d: any) => d.label },
                  { h: 'Validade', r: (d: any) => dd(d.date) },
                  { h: 'Faltam', r: (d: any) => docBadge(d.days) },
                ]}
              />
            </Section>
            <Section title="🛞 Pneus">
              <DataTable
                rows={(v.tyres ?? []).map((t: any, i: number) => ({ ...t, id: String(i) }))}
                noExport
                empty="Sem pneus registados."
                columns={[
                  { h: 'Posição', r: (t: any) => t.position },
                  { h: 'Marca', r: (t: any) => t.brand },
                  { h: 'Km feitos', r: (t: any) => kmf((v.odometer ?? 0) - (t.mountedKm ?? 0)), num: true },
                  { h: 'Piso', r: (t: any) => <span className={t.treadMm < 3 ? 'neg' : ''}>{t.treadMm} mm</span>, num: true },
                ]}
              />
            </Section>
          </div>
          <Section title="🔧 Abastecimentos, manutenção e outros registos">
            <DataTable
              rows={v.events}
              empty="Sem registos."
              exportTitle={`Registos ${v.plate}`}
              columns={[
                { h: 'Data', r: (e: any) => dd(e.date) },
                { h: 'Tipo', r: (e: any) => EVENT_KINDS[e.kind] ?? e.kind },
                { h: 'Km', r: (e: any) => (e.odometer ? kmf(e.odometer) : '—'), num: true },
                { h: 'L / kWh', r: (e: any) => (e.liters ? n1(e.liters) : '—'), num: true },
                { h: 'Valor', r: (e: any) => eur(e.amount), num: true },
                { h: 'Descrição', r: (e: any) => e.description },
                {
                  h: '',
                  r: (e: any) =>
                    can('MANAGER') ? (
                      <button
                        className="btn small ghost"
                        onClick={() => confirm('Apagar este registo?') && run(async () => (await del(`/tms/fleet/events/${e.id}`), refresh()), 'Registo apagado')}
                      >
                        🗑
                      </button>
                    ) : null,
                },
              ]}
            />
          </Section>
          <Section title="🚚 Últimas viagens">
            <DataTable
              rows={v.trips}
              empty="Sem viagens."
              noExport
              columns={[
                { h: 'Viagem', r: (t: any) => <TripLink id={t.id} number={t.number} /> },
                { h: 'Dia', r: (t: any) => dd(t.date) },
                { h: 'Estado', r: (t: any) => <TSt s={t.status} /> },
                { h: 'Motorista', r: (t: any) => t.driver ?? '—' },
                { h: 'Paragens', r: (t: any) => t.stops, num: true },
                { h: 'Km', r: (t: any) => n1(t.km), num: true },
                { h: 'Peso', r: (t: any) => kgf(t.weightKg), num: true },
                { h: 'Custo', r: (t: any) => eur(t.cost), num: true },
              ]}
            />
          </Section>
          {edit && <VehicleForm v={v} onClose={() => setEdit(false)} />}
          {ev && <EventForm vehicleId={v.id} kind={ev} onClose={() => setEv(null)} />}
        </>
      )}
    </>
  );
}

/** Disponibilidade de viaturas e motoristas num dia */
export function Availability() {
  const [date, setDate] = useState(today());
  const { data } = useTms('/tms/fleet/availability', { date });
  return (
    <>
      <PageHead title="📆 Disponibilidade" sub="Viaturas e motoristas livres, em rota, na oficina, de folga ou de férias, e as viagens já marcadas" />
      <Bar>
        <Field label="Dia">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </Bar>
      {!data ? (
        <Loading />
      ) : (
        <div className="grid-2">
          <Section title="🚛 Viaturas">
            <DataTable
              rows={data.vehicles}
              noExport
              columns={[
                { h: 'Matrícula', r: (v: any) => <strong>{v.plate}</strong> },
                { h: 'Viatura', r: (v: any) => v.description },
                { h: 'Estado', r: (v: any) => <TSt s={v.status} /> },
                {
                  h: 'Viagens',
                  r: (v: any) => (v.trips.length ? v.trips.map((t: any) => <TripLink key={t.id} id={t.id} number={t.number} />) : <span className="badge green">Livre</span>),
                },
              ]}
            />
          </Section>
          <Section title="🧑‍✈️ Motoristas">
            <DataTable
              rows={data.drivers}
              noExport
              columns={[
                { h: 'Motorista', r: (d: any) => <strong>{d.name}</strong> },
                { h: 'Horário', r: (d: any) => `${d.shiftStart}–${d.shiftEnd}` },
                { h: 'Cartas', r: (d: any) => d.licenseCategories },
                { h: 'Estado', r: (d: any) => <TSt s={d.status} /> },
                {
                  h: 'Viagens',
                  r: (d: any) => (d.trips.length ? d.trips.map((t: any) => <TripLink key={t.id} id={t.id} number={t.number} />) : <span className="badge green">Livre</span>),
                },
              ]}
            />
          </Section>
        </div>
      )}
    </>
  );
}

/** Capacidade da frota */
export function FleetCapacity() {
  const { data } = useTms<any[]>('/tms/fleet/vehicles');
  const tot = (data ?? []).reduce((a, v) => ({ kg: a.kg + (v.payloadKg ?? 0), m3: a.m3 + (v.volumeM3 ?? 0), pal: a.pal + (v.pallets ?? 0) }), { kg: 0, m3: 0, pal: 0 });
  return (
    <>
      <PageHead title="📐 Capacidade da frota" sub="Carga útil, volume e paletes de cada viatura e ocupação média nos últimos 30 dias" />
      <KpiGrid>
        <Kpi label="Viaturas" value={data?.length ?? null} fmt={fmtInt} />
        <Kpi label="Carga útil total" value={tot.kg} fmt={(v) => kgf(v)} />
        <Kpi label="Volume total" value={tot.m3} fmt={(v) => `${n1(v)} m³`} />
        <Kpi label="Paletes" value={tot.pal} fmt={fmtInt} />
      </KpiGrid>
      <DataTable
        rows={data}
        exportTitle="Capacidade da frota"
        columns={[
          { h: 'Matrícula', r: (v: any) => <strong>{v.plate}</strong> },
          { h: 'Tipo', r: (v: any) => VEHICLE_TYPES[v.type] ?? v.type },
          { h: 'Tara', r: (v: any) => kgf(v.tareKg), num: true },
          { h: 'Peso bruto', r: (v: any) => kgf(v.grossKg), num: true },
          { h: 'Carga útil', r: (v: any) => kgf(v.payloadKg), num: true },
          { h: 'Volume', r: (v: any) => `${n1(v.volumeM3)} m³`, num: true },
          { h: 'Paletes', r: (v: any) => v.pallets, num: true },
          { h: 'Ocupação 30 d', r: (v: any) => <PctBar value={v.loadPct30} warn={95} bad={101} />, w: 130 },
        ]}
      />
    </>
  );
}

/** Quilometragem */
export function Mileage() {
  const { data } = useTms<any[]>('/tms/fleet/vehicles');
  return (
    <>
      <PageHead title="🛣️ Quilometragem" sub="Conta-quilómetros, quilómetros dos últimos 30 dias e quilómetros até à próxima revisão" />
      <DataTable
        rows={data}
        exportTitle="Quilometragem"
        columns={[
          { h: 'Matrícula', r: (v: any) => <strong>{v.plate}</strong> },
          { h: 'Viatura', r: (v: any) => v.description },
          { h: 'Conta-km', r: (v: any) => kmf(v.odometer), num: true },
          { h: 'Km 30 dias', r: (v: any) => kmf(v.km30), num: true },
          { h: 'Média/dia', r: (v: any) => kmf((v.km30 ?? 0) / 30), num: true },
          { h: 'Próx. revisão', r: (v: any) => kmf(v.nextServiceKm), num: true },
          {
            h: 'Faltam',
            r: (v: any) => (v.serviceKmLeft == null ? '—' : v.serviceKmLeft < 0 ? <span className="badge red">{kmf(v.serviceKmLeft)}</span> : kmf(v.serviceKmLeft)),
            num: true,
          },
          { h: 'Viagens hoje', r: (v: any) => v.tripsToday, num: true },
        ]}
      />
    </>
  );
}

/** Combustível / energia */
export function FuelEnergy() {
  const { from, to, bar } = usePeriod(new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
  const { data } = useTms('/tms/fleet/fuel', { from, to });
  const [ev, setEv] = useState(false);
  return (
    <>
      <PageHead title="⛽ Combustível e energia" sub="Abastecimentos e carregamentos, consumo real face ao nominal e preço médio por litro">
        <button className="btn primary" onClick={() => setEv(true)}>
          + Abastecimento
        </button>
      </PageHead>
      {bar}
      {!data ? (
        <Loading />
      ) : (
        <>
          <Section title="Por viatura">
            <DataTable
              rows={data.byVehicle}
              exportTitle="Consumo por viatura"
              columns={[
                { h: 'Matrícula', r: (v: any) => <strong>{v.plate}</strong> },
                { h: 'Energia', r: (v: any) => FUELS[v.fuel] ?? v.fuel },
                { h: 'Abastecido', r: (v: any) => `${n1(v.liters)} ${v.fuel === 'ELETRICO' ? 'kWh' : 'L'}`, num: true },
                { h: 'Valor', r: (v: any) => eur(v.amount), num: true },
                { h: 'Km', r: (v: any) => kmf(v.km), num: true },
                { h: 'Nominal /100', r: (v: any) => n1(v.nominal), num: true },
                { h: 'Real /100', r: (v: any) => n1(v.real), num: true },
                { h: 'Desvio', r: (v: any) => (v.deviationPct == null ? '—' : <span className={v.deviationPct > 10 ? 'neg' : ''}>{n1(v.deviationPct)}%</span>), num: true },
              ]}
            />
          </Section>
          <Section title="Registos">
            <DataTable
              rows={data.events}
              exportTitle="Abastecimentos"
              empty="Sem abastecimentos no período."
              columns={[
                { h: 'Data', r: (e: any) => dd(e.date) },
                { h: 'Viatura', r: (e: any) => e.plate },
                { h: 'Km', r: (e: any) => kmf(e.odometer), num: true },
                { h: 'Quantidade', r: (e: any) => n1(e.liters), num: true },
                { h: 'Valor', r: (e: any) => eur(e.amount), num: true },
                { h: '€/L', r: (e: any) => (e.pricePerL ? e.pricePerL.toLocaleString('pt-PT', { maximumFractionDigits: 3 }) : '—'), num: true },
                { h: 'Descrição', r: (e: any) => e.description },
              ]}
            />
          </Section>
        </>
      )}
      {ev && <EventForm vehicleId="" onClose={() => setEv(false)} />}
    </>
  );
}

/** Manutenção preventiva */
export function Maintenance() {
  const { data } = useTms<any[]>('/tms/fleet/vehicles');
  const { data: pred } = useTms<any[]>('/tms/intel/ai/maintenance');
  const [ev, setEv] = useState<any>(null);
  return (
    <>
      <PageHead title="🔧 Manutenção preventiva" sub="Revisões por quilómetros e por data, com a previsão do dia da próxima revisão ao ritmo atual">
        <button className="btn primary" onClick={() => setEv({ vehicleId: '' })}>
          + Manutenção
        </button>
      </PageHead>
      <DataTable
        rows={data}
        exportTitle="Manutenção preventiva"
        columns={[
          { h: 'Matrícula', r: (v: any) => <strong>{v.plate}</strong> },
          { h: 'Viatura', r: (v: any) => v.description },
          { h: 'Conta-km', r: (v: any) => kmf(v.odometer), num: true },
          { h: 'Revisão a cada', r: (v: any) => kmf(v.serviceEveryKm), num: true },
          { h: 'Próxima (km)', r: (v: any) => kmf(v.nextServiceKm), num: true },
          {
            h: 'Faltam',
            r: (v: any) => (v.serviceKmLeft == null ? '—' : v.serviceKmLeft < 0 ? <span className="badge red">{kmf(v.serviceKmLeft)}</span> : kmf(v.serviceKmLeft)),
            num: true,
          },
          { h: 'Próxima (data)', r: (v: any) => dd(v.nextServiceDate) },
          { h: 'Previsão', r: (v: any) => dd(pred?.find((p) => p.id === v.id)?.predictedServiceDate) },
          {
            h: '',
            r: (v: any) => (
              <button className="btn small" onClick={() => setEv({ vehicleId: v.id })}>
                Registar revisão
              </button>
            ),
          },
        ]}
      />
      {ev && <EventForm vehicleId={ev.vehicleId} kind="MANUTENCAO" onClose={() => setEv(null)} />}
    </>
  );
}

/** Inspeções, seguros e documentação (viaturas e motoristas) */
export function Compliance() {
  const nav = useNavigate();
  const { data } = useTms<any[]>('/tms/fleet/compliance');
  const { data: vs } = useTms<any[]>('/tms/fleet/vehicles');
  return (
    <>
      <PageHead
        title="📋 Inspeções, seguros e documentação"
        sub="Validades a expirar de viaturas (seguro, inspeção, IUC, tacógrafo) e de motoristas (carta, cartão, CAM, exame médico, ADR)"
      />
      <Section title="⚠️ A tratar">
        <DataTable
          rows={data}
          empty="Nada a expirar nos próximos dias. 👍"
          exportTitle="Documentação a expirar"
          onRow={(d: any) => nav(d.kind === 'Viatura' ? `/logistica/tms/viatura-360?id=${d.id}` : `/logistica/tms/motoristas?id=${d.id}`)}
          columns={[
            { h: 'Quem', r: (d: any) => <strong>{d.who}</strong> },
            { h: 'Tipo', r: (d: any) => d.kind },
            { h: 'Documento', r: (d: any) => d.doc },
            { h: 'Validade', r: (d: any) => (d.date ? dd(d.date) : d.kmLeft != null ? `faltam ${kmf(d.kmLeft)}` : '—') },
            { h: 'Faltam', r: (d: any) => docBadge(d.days) },
          ]}
        />
      </Section>
      <Section title="🚛 Viaturas">
        <DataTable
          rows={vs}
          exportTitle="Documentação das viaturas"
          columns={[
            { h: 'Matrícula', r: (v: any) => <strong>{v.plate}</strong> },
            ...(['insuranceExpiry', 'inspectionExpiry', 'taxExpiry', 'tachographExpiry', 'licenseExpiry'] as const).map((k) => ({
              h: { insuranceExpiry: 'Seguro', inspectionExpiry: 'Inspeção', taxExpiry: 'IUC', tachographExpiry: 'Tacógrafo', licenseExpiry: 'Licença' }[k],
              r: (v: any) => dd(v[k]),
            })),
          ]}
        />
      </Section>
    </>
  );
}

/** Pneus */
export function Tyres() {
  const { data } = useTms<any[]>('/tms/fleet/tyres');
  const nav = useNavigate();
  return (
    <>
      <PageHead title="🛞 Gestão de pneus" sub="Pneus montados, quilómetros feitos e piso. Abaixo de 3 mm, a troca deve ser marcada (o mínimo legal é 1,6 mm)." />
      <DataTable
        rows={data?.map((t, i) => ({ ...t, id: `${t.vehicleId}-${i}` }))}
        exportTitle="Pneus"
        empty="Sem pneus registados. Registe-os na ficha de cada viatura (Frota › ✏️)."
        onRow={(t: any) => nav(`/logistica/tms/viatura-360?id=${t.vehicleId}`)}
        rowClass={(t: any) => (t.warn ? 'warn' : '')}
        columns={[
          { h: 'Viatura', r: (t: any) => <strong>{t.plate}</strong> },
          { h: 'Posição', r: (t: any) => t.position },
          { h: 'Marca', r: (t: any) => t.brand },
          { h: 'Montado', r: (t: any) => dd(t.mountedAt) },
          { h: 'Km feitos', r: (t: any) => kmf(t.kmUsed), num: true },
          { h: 'Piso', r: (t: any) => `${n1(t.treadMm)} mm`, num: true },
          { h: '', r: (t: any) => (t.warn ? <span className="badge red">Trocar</span> : '') },
        ]}
      />
    </>
  );
}

// ───────────── Motoristas ─────────────

function DriverForm({ d, onClose }: { d: any; onClose: () => void }) {
  const vs = useVehicles();
  const [f, setF] = useState<any>({
    code: '',
    name: '',
    phone: '',
    licenseNumber: '',
    licenseCategories: 'B',
    status: 'DISPONIVEL',
    shiftStart: '08:00',
    shiftEnd: '17:00',
    costPerHour: '',
    vehicleId: '',
    trainings: [],
    notes: '',
    active: true,
    ...d,
  });
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = () =>
    run(async () => {
      const dt = (x: any) => (x ? String(x).slice(0, 10) : null);
      const body = {
        code: f.code,
        name: f.name,
        employeeId: f.employeeId || null,
        phone: f.phone ?? '',
        licenseNumber: f.licenseNumber ?? '',
        licenseCategories: f.licenseCategories ?? '',
        licenseExpiry: dt(f.licenseExpiry),
        cardExpiry: dt(f.cardExpiry),
        cqmExpiry: dt(f.cqmExpiry),
        medicalExpiry: dt(f.medicalExpiry),
        adrExpiry: dt(f.adrExpiry),
        status: f.status,
        shiftStart: f.shiftStart,
        shiftEnd: f.shiftEnd,
        costPerHour: f.costPerHour === '' || f.costPerHour == null ? undefined : String(f.costPerHour),
        vehicleId: f.vehicleId || null,
        trainings: f.trainings ?? [],
        notes: f.notes ?? '',
        active: f.active !== false,
      };
      await (f.id ? put(`/tms/fleet/drivers/${f.id}`, body) : post('/tms/fleet/drivers', body));
      refresh();
      onClose();
    }, 'Motorista guardado');
  return (
    <Modal
      wide
      title={f.id ? f.name : 'Novo motorista'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || !f.code || !f.name} onClick={save}>
          Guardar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Código">
          <input value={f.code} onChange={set('code')} />
        </Field>
        <Field label="Nome">
          <input value={f.name} onChange={set('name')} />
        </Field>
        <Field label="Telemóvel">
          <input value={f.phone ?? ''} onChange={set('phone')} inputMode="tel" />
        </Field>
        <Field label="Estado">
          <select value={f.status} onChange={set('status')}>
            {['DISPONIVEL', 'ROTA', 'FOLGA', 'FERIAS', 'BAIXA'].map((k) => (
              <option key={k} value={k}>
                {tLabel(k)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Entrada">
          <input type="time" value={f.shiftStart} onChange={set('shiftStart')} />
        </Field>
        <Field label="Saída">
          <input type="time" value={f.shiftEnd} onChange={set('shiftEnd')} />
        </Field>
        <Field label="Custo por hora (€)">
          <input value={f.costPerHour ?? ''} onChange={set('costPerHour')} inputMode="decimal" />
        </Field>
        <Field label="Viatura habitual">
          <select value={f.vehicleId ?? ''} onChange={set('vehicleId')}>
            <option value="">—</option>
            {vs.map((v) => (
              <option key={v.id} value={v.id}>
                {v.plate}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Carta nº">
          <input value={f.licenseNumber ?? ''} onChange={set('licenseNumber')} />
        </Field>
        <Field label="Categorias">
          <input value={f.licenseCategories ?? ''} onChange={set('licenseCategories')} placeholder="B, C1, C, CE" />
        </Field>
        <Field label="Carta válida até">
          <input type="date" value={f.licenseExpiry ?? ''} onChange={set('licenseExpiry')} />
        </Field>
        <Field label="Cartão de condutor (tacógrafo)">
          <input type="date" value={f.cardExpiry ?? ''} onChange={set('cardExpiry')} />
        </Field>
        <Field label="CAM (certificado de aptidão)">
          <input type="date" value={f.cqmExpiry ?? ''} onChange={set('cqmExpiry')} />
        </Field>
        <Field label="Exame médico">
          <input type="date" value={f.medicalExpiry ?? ''} onChange={set('medicalExpiry')} />
        </Field>
        <Field label="ADR (mercadorias perigosas)">
          <input type="date" value={f.adrExpiry ?? ''} onChange={set('adrExpiry')} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.active !== false} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Ativo
        </label>
        <Field label="Notas" className="span-2">
          <textarea rows={2} value={f.notes ?? ''} onChange={set('notes')} />
        </Field>
      </div>
      <h4>🎓 Formação</h4>
      {(f.trainings ?? []).map((t: any, i: number) => (
        <div key={i} className="row" style={{ gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
          <input
            placeholder="Formação"
            value={t.name ?? ''}
            onChange={(e) => setF({ ...f, trainings: f.trainings.map((x: any, j: number) => (j === i ? { ...x, name: e.target.value } : x)) })}
          />
          <input
            type="date"
            value={t.date ?? ''}
            onChange={(e) => setF({ ...f, trainings: f.trainings.map((x: any, j: number) => (j === i ? { ...x, date: e.target.value } : x)) })}
          />
          <input
            type="date"
            title="Válida até"
            value={t.expiry ?? ''}
            onChange={(e) => setF({ ...f, trainings: f.trainings.map((x: any, j: number) => (j === i ? { ...x, expiry: e.target.value } : x)) })}
          />
          <button className="btn small ghost" onClick={() => setF({ ...f, trainings: f.trainings.filter((_: any, j: number) => j !== i) })}>
            ✕
          </button>
        </div>
      ))}
      <button className="btn small" onClick={() => setF({ ...f, trainings: [...(f.trainings ?? []), { name: '', date: today(), expiry: '' }] })}>
        + Formação
      </button>
    </Modal>
  );
}

/** Ficha de motoristas */
export function Drivers() {
  const [sp, setSp] = useSearchParams();
  const { data } = useTms<any[]>('/tms/fleet/drivers');
  const [edit, setEdit] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  const id = sp.get('id');
  const { data: d } = useTms(`/tms/fleet/drivers/${id}`, {}, !!id);
  return (
    <>
      <PageHead title="🧑‍✈️ Motoristas" sub="Ficha, carta e categorias, documentos, formação, horário e viatura habitual">
        <button
          className="btn"
          disabled={busy}
          onClick={() =>
            run(
              async () => (await post('/tms/fleet/drivers/import'), refresh()),
              (r: any) => `${r?.created ?? 0} motorista(s) importado(s) dos colaboradores`,
            )
          }
        >
          👥 Dos colaboradores
        </button>
        <button className="btn primary" onClick={() => setEdit({})}>
          + Motorista
        </button>
      </PageHead>
      <DataTable
        rows={data}
        exportTitle="Motoristas"
        empty="Sem motoristas. Importe-os dos colaboradores com a função de motorista ou crie-os aqui."
        onRow={(x: any) => setSp({ id: x.id })}
        rowClass={(x: any) => (x.id === id ? 'selected' : '')}
        columns={[
          { h: 'Código', r: (x: any) => x.code },
          { h: 'Nome', r: (x: any) => <strong>{x.name}</strong> },
          { h: 'Estado', r: (x: any) => <TSt s={x.status} /> },
          { h: 'Horário', r: (x: any) => `${x.shiftStart}–${x.shiftEnd}` },
          { h: 'Cartas', r: (x: any) => x.licenseCategories },
          { h: 'Viatura', r: (x: any) => x.plate ?? '—' },
          { h: 'Condução hoje', r: (x: any) => minf(x.driveTodayMin), num: true },
          { h: 'Semana', r: (x: any) => minf(x.driveWeekMin), num: true },
          { h: 'Viagens 30 d', r: (x: any) => x.trips30, num: true },
          {
            h: 'Alertas',
            r: (x: any) =>
              x.alerts?.length ? (
                <span className="badge orange" title={x.alerts.join('\n')}>
                  {x.alerts.length}
                </span>
              ) : (
                '—'
              ),
          },
          {
            h: '',
            r: (x: any) => (
              <button
                className="btn small ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  setEdit(x);
                }}
              >
                ✏️
              </button>
            ),
          },
        ]}
      />
      {id && d && (
        <>
          <h2 className="mt">{d.name}</h2>
          {d.alerts?.length > 0 && (
            <div className="alert warn">
              {d.alerts.map((a: string) => (
                <div key={a}>⚠️ {a}</div>
              ))}
            </div>
          )}
          <div className="grid-2">
            <Section title="📋 Documentos e formação">
              <DataTable
                rows={[
                  ...d.docs,
                  ...(d.trainings ?? []).map((t: any) => ({
                    label: `🎓 ${t.name}`,
                    date: t.expiry,
                    days: t.expiry ? Math.round((new Date(t.expiry).getTime() - Date.now()) / 86400000) : null,
                  })),
                ].map((x: any, i: number) => ({ ...x, id: String(i) }))}
                noExport
                columns={[
                  { h: 'Documento', r: (x: any) => x.label },
                  { h: 'Validade', r: (x: any) => dd(x.date) },
                  { h: 'Faltam', r: (x: any) => docBadge(x.days) },
                ]}
              />
            </Section>
            <Section title="⏱️ Registos de tempo">
              <DriverLogs driverId={d.id} logs={d.logs} />
            </Section>
          </div>
          <Section title="🚚 Últimas viagens">
            <DataTable
              rows={d.trips}
              noExport
              empty="Sem viagens."
              columns={[
                { h: 'Viagem', r: (t: any) => <TripLink id={t.id} number={t.number} /> },
                { h: 'Dia', r: (t: any) => dd(t.date) },
                { h: 'Estado', r: (t: any) => <TSt s={t.status} /> },
                { h: 'Viatura', r: (t: any) => t.plate ?? '—' },
                { h: 'Paragens', r: (t: any) => t.stops, num: true },
                { h: 'Entregues', r: (t: any) => t.delivered, num: true },
                { h: 'A tempo', r: (t: any) => t.onTime, num: true },
                { h: 'Km', r: (t: any) => n1(t.km), num: true },
                { h: 'Duração', r: (t: any) => minf(t.minutes), num: true },
              ]}
            />
          </Section>
        </>
      )}
      {edit && <DriverForm d={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function DriverLogs({ driverId, logs }: { driverId: string; logs: any[] }) {
  const [f, setF] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useTmsRefresh();
  return (
    <>
      <DataTable
        rows={logs}
        noExport
        empty="Sem registos."
        columns={[
          { h: 'Tipo', r: (l: any) => LOG_KINDS[l.kind] ?? l.kind },
          { h: 'Início', r: (l: any) => dd(l.startAt) + ' ' + String(l.startAt).slice(11, 16) },
          { h: 'Duração', r: (l: any) => minf(l.minutes), num: true },
          { h: 'Notas', r: (l: any) => l.notes },
          {
            h: '',
            r: (l: any) => (
              <button
                className="btn small ghost"
                disabled={busy}
                onClick={() => confirm('Apagar este registo?') && run(async () => (await del(`/tms/fleet/logs/${l.id}`), refresh()), 'Apagado')}
              >
                🗑
              </button>
            ),
          },
        ]}
      />
      <button className="btn small mt" onClick={() => setF({ kind: 'DESCANSO', startAt: `${today()}T12:00`, endAt: `${today()}T12:45`, notes: '' })}>
        + Registo (pausa, descanso, trabalho)
      </button>
      {f && (
        <Modal
          title="Registo de tempo"
          onClose={() => setF(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await post('/tms/fleet/logs', { driverId, kind: f.kind, startAt: new Date(f.startAt).toISOString(), endAt: new Date(f.endAt).toISOString(), notes: f.notes });
                  setF(null);
                  refresh();
                }, 'Registo guardado')
              }
            >
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Tipo">
              <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
                {Object.entries(LOG_KINDS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Início">
              <input type="datetime-local" value={f.startAt} onChange={(e) => setF({ ...f, startAt: e.target.value })} />
            </Field>
            <Field label="Fim">
              <input type="datetime-local" value={f.endAt} onChange={(e) => setF({ ...f, endAt: e.target.value })} />
            </Field>
            <Field label="Notas">
              <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

/** Disponibilidade e horários dos motoristas */
export function DriverShifts() {
  const { data } = useTms<any[]>('/tms/fleet/drivers');
  return (
    <>
      <PageHead title="🗓️ Disponibilidade e horários" sub="Horário de trabalho, estado (folga, férias, baixa) e viagens de hoje de cada motorista" />
      <DataTable
        rows={data}
        exportTitle="Horários dos motoristas"
        columns={[
          { h: 'Motorista', r: (d: any) => <strong>{d.name}</strong> },
          { h: 'Estado', r: (d: any) => <TSt s={d.status} /> },
          { h: 'Entrada', r: (d: any) => d.shiftStart },
          { h: 'Saída', r: (d: any) => d.shiftEnd },
          { h: 'Viagens hoje', r: (d: any) => d.tripsToday, num: true },
          { h: 'Condução hoje', r: (d: any) => minf(d.driveTodayMin), num: true },
          { h: 'Viatura', r: (d: any) => d.plate ?? '—' },
        ]}
      />
      <p className="muted small mt">Para mudar o horário ou o estado, abra o motorista em «Motoristas» e use ✏️.</p>
    </>
  );
}

/** Tempos de condução e descanso (Reg. CE 561/2006) */
export function DrivingTimes() {
  const [week, setWeek] = useState(today());
  const { data } = useTms<any[]>('/tms/fleet/drivers/times', { week });
  const { data: s } = useTms('/tms/settings');
  const days = data?.[0] ? Object.keys(data[0].days) : [];
  return (
    <>
      <PageHead
        title="⏲️ Tempos de condução e descanso"
        sub={`Limites: ${minf(s?.rules.maxDriveDayMin ?? 540)} de condução por dia, ${minf(s?.rules.maxDriveContinuousMin ?? 270)} seguidas com pausa de ${s?.rules.breakMin ?? 45} min, 56 h por semana e 90 h em duas semanas (Reg. CE 561/2006)`}
      />
      <Bar>
        <Field label="Semana de">
          <input type="date" value={week} onChange={(e) => setWeek(e.target.value)} />
        </Field>
      </Bar>
      <DataTable
        rows={data}
        exportTitle="Tempos de condução"
        empty="Sem motoristas."
        columns={[
          { h: 'Motorista', r: (d: any) => <strong>{d.name}</strong> },
          ...days.map((k) => ({
            h: `${WEEKDAYS[new Date(k + 'T12:00').getDay()]} ${k.slice(8, 10)}`,
            r: (d: any) => {
              const x = d.days[k] ?? {};
              const bad = (x.drive ?? 0) > (s?.rules.maxDriveDayMin ?? 540);
              return x.drive ? <span className={bad ? 'neg' : ''}>{minf(x.drive)}</span> : <span className="muted">—</span>;
            },
            num: true,
          })),
          { h: 'Semana', r: (d: any) => <span className={d.weekDrive > 56 * 60 ? 'neg' : ''}>{minf(d.weekDrive)}</span>, num: true },
          { h: '2 semanas', r: (d: any) => <span className={d.weekDrive + d.prevWeekDrive > 90 * 60 ? 'neg' : ''}>{minf(d.weekDrive + d.prevWeekDrive)}</span>, num: true },
          {
            h: 'Infrações',
            r: (d: any) =>
              d.issues?.length ? (
                <span className="badge red" title={d.issues.join('\n')}>
                  {d.issues.length}
                </span>
              ) : (
                <span className="badge green">OK</span>
              ),
          },
        ]}
      />
      {data?.some((d) => d.issues?.length) && (
        <Section title="⚠️ Infrações">
          {data
            .filter((d) => d.issues?.length)
            .map((d) => (
              <p key={d.id}>
                <strong>{d.name}:</strong> {d.issues.join(' · ')}
              </p>
            ))}
        </Section>
      )}
    </>
  );
}

/** Desempenho dos motoristas */
export function DriverPerformance() {
  const { from, to, bar } = usePeriod(new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
  const { data } = useTms<any[]>('/tms/fleet/drivers/performance', { from, to });
  return (
    <>
      <PageHead title="🏅 Desempenho dos motoristas" sub="Entregas, pontualidade, falhas, danos, quilómetros e consumo" />
      {bar}
      <DataTable
        rows={data}
        exportTitle="Desempenho dos motoristas"
        columns={[
          { h: 'Motorista', r: (d: any) => <strong>{d.name}</strong> },
          { h: 'Viagens', r: (d: any) => d.trips, num: true },
          { h: 'Km', r: (d: any) => kmf(d.km), num: true },
          { h: 'Entregues', r: (d: any) => d.delivered, num: true },
          { h: 'A tempo', r: (d: any) => (d.delivered ? `${n1((d.onTime / d.delivered) * 100)}%` : '—'), num: true },
          { h: 'Falhadas', r: (d: any) => d.failed, num: true },
          { h: 'Danos', r: (d: any) => d.damages, num: true },
          { h: 'Duração média', r: (d: any) => minf(d.avgTripMin), num: true },
          { h: 'Consumo /100', r: (d: any) => n1(d.consumption), num: true },
        ]}
      />
    </>
  );
}

/** Documentação e formação dos motoristas */
export function DriverDocs() {
  const nav = useNavigate();
  const { data } = useTms<any[]>('/tms/fleet/drivers');
  return (
    <>
      <PageHead title="🎓 Documentação e formação" sub="Validade da carta, cartão de condutor, CAM, exame médico, ADR e formações de cada motorista" />
      <DataTable
        rows={data}
        exportTitle="Documentação dos motoristas"
        onRow={(d: any) => nav(`/logistica/tms/motoristas?id=${d.id}`)}
        columns={[
          { h: 'Motorista', r: (d: any) => <strong>{d.name}</strong> },
          { h: 'Carta', r: (d: any) => `${d.licenseCategories || '—'} · ${dd(d.licenseExpiry)}` },
          { h: 'Cartão', r: (d: any) => dd(d.cardExpiry) },
          { h: 'CAM', r: (d: any) => dd(d.cqmExpiry) },
          { h: 'Médico', r: (d: any) => dd(d.medicalExpiry) },
          { h: 'ADR', r: (d: any) => dd(d.adrExpiry) },
          { h: 'Formações', r: (d: any) => (d.trainings ?? []).map((t: any) => t.name).join(', ') || '—' },
          { h: 'Alertas', r: (d: any) => (d.alerts?.length ? d.alerts.join(' · ') : <span className="badge green">OK</span>) },
        ]}
      />
    </>
  );
}
