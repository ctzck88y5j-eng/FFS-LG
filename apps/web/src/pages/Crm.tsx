import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { del, get, post, put, qs } from '../lib/api';
import { dmy, eur, SEGMENTS, today, WEEK_DAYS } from '../lib/format';
import { Badge, DataTable, Field, Modal, PageHead, useAction, useForm } from '../components/ui';
import { TaskList } from './Customers';
import { Attachments, Proposals } from '../components/ClientFiles';

const LEAD_STATUS = ['Novo', 'Contactado', 'Em negociação', 'Convertido', 'Perdido'];
const todayName = () => WEEK_DAYS[(new Date().getDay() + 6) % 7] ?? 'Segunda';

export function Agenda() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { run } = useAction();
  const [day, setDay] = useState(todayName());
  const [sp, setSp] = useState('');
  const { data: salespeople = [] } = useQuery({ queryKey: ['salespeople'], queryFn: () => get('/salespeople') });
  const { data } = useQuery({ queryKey: ['agenda', day, sp], queryFn: () => get('/crm/agenda' + qs({ day, salespersonId: sp })) });
  const { data: visitsToday = [] } = useQuery({ queryKey: ['visits', 'today'], queryFn: () => get('/crm/visits' + qs({ from: today(), to: today() })) });
  const visited = new Set(visitsToday.map((v: any) => v.customerId ?? v.leadId));
  const { data: liveActions } = useQuery({ queryKey: ['partner-actions', 'today'], queryFn: () => get('/partner-actions' + qs({ activeOn: today() })) });
  const quickVisit = (r: any, ordered: boolean) =>
    run(async () => {
      const reason = ordered ? '' : (prompt('Motivo de não haver encomenda', 'Tem stock') ?? '');
      if (!ordered && !reason) return;
      await post('/crm/visits', { [r.kind === 'customer' ? 'customerId' : 'leadId']: r.id, date: today(), ordered, reason });
      qc.invalidateQueries({ queryKey: ['visits'] });
      qc.invalidateQueries({ queryKey: ['agenda'] });
    }, 'Visita registada');
  return (
    <>
      <PageHead title="Agenda de visitas" sub="Clientes e prospetos do dia, pela ordem da rota">
        <select value={sp} onChange={(e) => setSp(e.target.value)} style={{ width: 'auto' }} aria-label="Vendedor">
          <option value="">Todos os vendedores</option>
          {salespeople.map((s: any) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </PageHead>
      {!!liveActions?.items?.length && (
        <div className="card" style={{ borderLeft: '4px solid #f47230' }}>
          <strong>📣 Ações dos parceiros a decorrer — leve-as aos clientes</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {liveActions.items.map((a: any) => (
              <li key={a.id}>
                <strong>{a.partnerName}</strong> · {a.title}
                {a.endDate ? <span className="muted"> · até {dmy(a.endDate)}</span> : null}
                {a.products ? <span className="muted"> · {a.products}</span> : null}
              </li>
            ))}
          </ul>
          <Link to="/vendas/precos/acoes-parceiros" className="small">
            Ver todas as ações
          </Link>
        </div>
      )}
      <div className="tabs">
        {WEEK_DAYS.map((d) => (
          <button key={d} className={d === day ? 'active' : ''} onClick={() => setDay(d)}>
            {d}
          </button>
        ))}
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          empty="Ninguém com visita marcada para este dia. Defina o dia de visita na ficha do cliente ou do prospeto."
          columns={[
            { h: '#', r: (r: any) => r.order ?? '' },
            {
              h: 'Nome',
              r: (r: any) =>
                r.kind === 'customer' ? (
                  <Link to={`/clientes/${r.id}`}>
                    <strong>{r.name}</strong>
                  </Link>
                ) : (
                  <span>
                    <strong>{r.name}</strong> <Badge color="purple" label="Prospeto" />
                  </span>
                ),
            },
            { h: 'Localidade', r: (r: any) => r.city },
            { h: 'Tipo', r: (r: any) => r.segment },
            { h: 'Última visita', r: (r: any) => dmy(r.last_visit) },
            { h: 'Última compra', r: (r: any) => dmy(r.last_purchase) },
            { h: 'Vencido', num: true, r: (r: any) => (Number(r.overdue) > 0 ? <span style={{ color: 'var(--red)' }}>{eur(r.overdue)}</span> : '') },
            { h: 'Pendentes', num: true, r: (r: any) => (Number(r.open_tasks) ? <Badge color="orange" label={r.open_tasks} /> : '') },
            {
              h: 'Hoje',
              r: (r: any) =>
                visited.has(r.id) ? (
                  <Badge color="green" label="Visitado" />
                ) : (
                  <span className="row" style={{ flexWrap: 'nowrap' }}>
                    {r.kind === 'customer' && (
                      <button className="btn small primary" onClick={() => nav(`/vendas/novo?type=NE&customer=${r.id}`)}>
                        Encomenda
                      </button>
                    )}
                    <button className="btn small" onClick={() => quickVisit(r, false)}>
                      Sem encomenda
                    </button>
                  </span>
                ),
            },
          ]}
        />
      </div>
    </>
  );
}

function LeadForm({ initial, onClose }: { initial?: any; onClose: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { run, busy } = useAction();
  const { data: salespeople = [] } = useQuery({ queryKey: ['salespeople'], queryFn: () => get('/salespeople') });
  const base = {
    name: '',
    taxId: '',
    segment: '',
    subsegment: '',
    city: '',
    address: '',
    phone: '',
    email: '',
    salespersonId: '',
    visitDay: '',
    status: 'Novo',
    potential: '0',
    nextAction: '',
    nextActionDate: '',
    notes: '',
  };
  const f = useForm({
    ...base,
    ...(initial ?? {}),
    salespersonId: initial?.salespersonId ?? '',
    nextActionDate: initial?.nextActionDate ?? '',
    potential: initial?.potential ? String(Number(initial.potential)) : '0',
  });
  const save = () =>
    run(async () => {
      const v = f.values;
      const body = {
        name: v.name,
        taxId: v.taxId,
        segment: v.segment,
        subsegment: v.subsegment,
        city: v.city,
        address: v.address,
        phone: v.phone,
        email: v.email,
        salespersonId: v.salespersonId || null,
        visitDay: v.visitDay,
        status: v.status,
        potential: String(v.potential || 0).replace(',', '.'),
        nextAction: v.nextAction,
        nextActionDate: v.nextActionDate || null,
        notes: v.notes,
      };
      if (initial?.id) await put(`/crm/leads/${initial.id}`, body);
      else await post('/crm/leads', body);
      qc.invalidateQueries({ queryKey: ['leads'] });
      onClose();
    }, 'Prospeto guardado');
  return (
    <Modal
      wide
      title={initial?.id ? initial.name : 'Novo prospeto'}
      onClose={onClose}
      footer={
        <>
          {initial?.id && !initial.convertedCustomerId && (
            <button
              className="btn"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const c = await post(`/crm/leads/${initial.id}/convert`);
                  qc.invalidateQueries();
                  nav(`/clientes/${c.id}`);
                }, 'Convertido em cliente')
              }
            >
              Converter em cliente
            </button>
          )}
          {initial?.id && (
            <button
              className="btn danger"
              onClick={() =>
                confirm('Apagar este prospeto?') &&
                run(async () => {
                  await del(`/crm/leads/${initial.id}`);
                  qc.invalidateQueries({ queryKey: ['leads'] });
                  onClose();
                })
              }
            >
              Apagar
            </button>
          )}
          <button className="btn primary" disabled={busy || !f.values.name} onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Nome" className="span-2">
          <input autoFocus {...f.bind('name')} />
        </Field>
        <Field label="NIF">
          <input {...f.bind('taxId')} />
        </Field>
        <Field label="Estado">
          <select {...f.bind('status')}>
            {LEAD_STATUS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field label="Tipo de espaço">
          <select {...f.bind('segment')}>
            <option value="">—</option>
            {SEGMENTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field label="Subtipo">
          <input {...f.bind('subsegment')} />
        </Field>
        <Field label="Localidade">
          <input {...f.bind('city')} />
        </Field>
        <Field label="Morada">
          <input {...f.bind('address')} />
        </Field>
        <Field label="Telefone">
          <input {...f.bind('phone')} />
        </Field>
        <Field label="Email">
          <input {...f.bind('email')} />
        </Field>
        <Field label="Vendedor">
          <select {...f.bind('salespersonId')}>
            <option value="">—</option>
            {salespeople.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Dia de visita">
          <select {...f.bind('visitDay')}>
            <option value="">—</option>
            {WEEK_DAYS.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </Field>
        <Field label="Potencial mensal €">
          <input inputMode="decimal" {...f.bind('potential')} />
        </Field>
        <Field label="Próxima ação">
          <input {...f.bind('nextAction')} />
        </Field>
        <Field label="Data da próxima ação">
          <input type="date" {...f.bind('nextActionDate')} />
        </Field>
        <Field label="Notas" className="span-2">
          <textarea {...f.bind('notes')} />
        </Field>
      </div>
      {initial?.id && (
        <div className="mt">
          <h3>Pendentes</h3>
          <TaskList leadId={initial.id} />
        </div>
      )}
      {initial?.id && <LeadFolders leadId={initial.id} />}
    </Modal>
  );
}

/** Pastas do prospeto: documentos e propostas (passam para o cliente quando é convertido) */
function LeadFolders({ leadId }: { leadId: string }) {
  const [tab, setTab] = useState<'documentos' | 'propostas'>('propostas');
  return (
    <div className="mt">
      <div className="folder-tabs">
        <button className={`btn${tab === 'propostas' ? ' primary' : ''}`} onClick={() => setTab('propostas')}>
          📁 Propostas
        </button>
        <button className={`btn${tab === 'documentos' ? ' primary' : ''}`} onClick={() => setTab('documentos')}>
          📁 Documentos
        </button>
      </div>
      {tab === 'propostas' ? <Proposals owner={{ leadId }} /> : <Attachments owner={{ leadId }} folder="documentos" title="Documentos do prospeto" />}
    </div>
  );
}

export function Leads() {
  const [status, setStatus] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const { data } = useQuery({ queryKey: ['leads', status], queryFn: () => get('/crm/leads' + qs({ status })) });
  const { data: all = [] } = useQuery({ queryKey: ['leads', ''], queryFn: () => get('/crm/leads') });
  const open = all.filter((l: any) => !['Convertido', 'Perdido'].includes(l.status));
  const won = all.filter((l: any) => l.status === 'Convertido').length;
  const lost = all.filter((l: any) => l.status === 'Perdido').length;
  return (
    <>
      <PageHead title="Prospetos" sub="Potenciais clientes, do primeiro contacto à conversão">
        <button className="btn primary" onClick={() => setEdit({})}>
          + Novo prospeto
        </button>
      </PageHead>
      <div className="grid grid-kpi" style={{ marginBottom: 16 }}>
        <div className="card kpi">
          <div className="label">Em aberto</div>
          <div className="value">{open.length}</div>
        </div>
        <div className="card kpi">
          <div className="label">Potencial mensal em aberto</div>
          <div className="value">{eur(open.reduce((s: number, l: any) => s + Number(l.potential), 0))}</div>
        </div>
        <div className="card kpi">
          <div className="label">Taxa de conversão</div>
          <div className="value">{won + lost ? `${Math.round((100 * won) / (won + lost))}%` : '—'}</div>
          <div className="delta">
            {won} convertidos · {lost} perdidos
          </div>
        </div>
      </div>
      <div className="row" style={{ marginBottom: 12 }}>
        {['', ...LEAD_STATUS].map((s) => (
          <button key={s} className={`btn small ${status === s ? 'primary' : ''}`} onClick={() => setStatus(s)}>
            {s || 'Todos'}
          </button>
        ))}
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={setEdit}
          columns={[
            { h: 'Nome', r: (l: any) => <strong>{l.name}</strong> },
            { h: 'Tipo', r: (l: any) => l.segment },
            { h: 'Localidade', r: (l: any) => l.city },
            { h: 'Estado', r: (l: any) => <Badge value={l.status} /> },
            { h: 'Potencial', num: true, r: (l: any) => eur(l.potential) },
            { h: 'Próxima ação', r: (l: any) => [l.nextAction, dmy(l.nextActionDate)].filter(Boolean).join(' · ') },
            { h: 'Última visita', r: (l: any) => dmy(l.lastVisit) },
          ]}
        />
      </div>
      {edit && <LeadForm initial={edit.id ? edit : undefined} onClose={() => setEdit(null)} />}
    </>
  );
}

export function Tasks() {
  return (
    <>
      <PageHead title="Pendentes" sub="Assuntos por resolver de clientes e prospetos" />
      <TaskList showWho />
    </>
  );
}
