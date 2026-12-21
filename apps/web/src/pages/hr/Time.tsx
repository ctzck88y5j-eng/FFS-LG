import { useMemo, useState } from 'react';
import { fmtEur0, fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Loading, Modal, PageHead, Tabs, useAction } from '../../components/ui';
import { post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { today } from '../../lib/format';
import { ABSENCE, CrudPage, dd, EmpLink, hmin, money, n1, nn, type Row, St, StatusBtn, Toolbar, useEmployees, useHr, useHrRefresh } from './common';

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const monday = (d: string) => {
  const w = new Date(`${d}T12:00:00Z`).getUTCDay() || 7;
  return addDays(d, 1 - w);
};
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/** Assiduidade: quem picou hoje, atrasos, faltas e registos */
export function Attendance() {
  const [date, setDate] = useState(today());
  const [view, setView] = useState<'dia' | 'registos'>('dia');
  const { data } = useHr<Row[]>('/hr/people/attendance/day', { date });
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const clock = (employeeId: string, kind: 'in' | 'out') =>
    run(
      async () => {
        await post('/hr/people/attendance/clock', { employeeId, kind, date });
        refresh();
      },
      kind === 'in' ? 'Entrada registada' : 'Saída registada',
    );
  const cnt = (s: string) => (data ?? []).filter((r) => r.situation === s).length;
  return (
    <>
      <PageHead title="🕘 Assiduidade" sub="Picagens de entrada e saída face à escala, atrasos e faltas" />
      <Toolbar>
        <Tabs
          tabs={[
            ['dia', 'Dia'],
            ['registos', 'Registos'],
          ]}
          value={view}
          onChange={setView}
        />
        {view === 'dia' && (
          <Field label="Data">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
      </Toolbar>
      {view === 'registos' ? (
        <AttendanceRecords />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Presentes" value={cnt('OK') + cnt('ATRASO') + cnt('INCOMPLETO')} fmt={fmtInt} />
            <Kpi label="Atrasos" value={cnt('ATRASO')} fmt={fmtInt} tone={cnt('ATRASO') ? 'warn' : undefined} />
            <Kpi label="Por picar" value={cnt('POR_PICAR') + cnt('SEM_REGISTO')} fmt={fmtInt} />
            <Kpi label="Ausentes" value={cnt('AUSENTE')} fmt={fmtInt} />
            <Kpi label="De folga" value={cnt('FOLGA')} fmt={fmtInt} />
          </KpiGrid>
          <DataTable
            rows={data}
            exportTitle={`Assiduidade ${date}`}
            columns={[
              { h: 'Colaborador', r: (r) => <EmpLink id={r.employeeId} name={r.name} /> },
              { h: 'Departamento', r: (r) => r.department },
              { h: 'Turno', r: (r) => (r.shiftCode ? `${r.shiftCode} · ${r.startTime}–${r.endTime}` : '—') },
              { h: 'Entrada', r: (r) => r.clockIn || '—' },
              { h: 'Saída', r: (r) => r.clockOut || '—' },
              { h: 'Trabalhado', r: (r) => (r.workedMin ? hmin(r.workedMin) : '—'), num: true },
              { h: 'Atraso', r: (r) => (r.lateMin ? `${r.lateMin} min` : ''), num: true },
              {
                h: 'Situação',
                r: (r) =>
                  r.situation === 'AUSENTE' ? (
                    <span className="badge blue">{ABSENCE[r.absence] ?? 'Ausente'}</span>
                  ) : r.situation === 'SEM_REGISTO' ? (
                    <span className="badge red">Sem registo</span>
                  ) : (
                    <St s={r.situation} />
                  ),
              },
              {
                h: '',
                r: (r) =>
                  can('MANAGER') &&
                  !['AUSENTE', 'FOLGA'].includes(r.situation) && (
                    <span className="row" style={{ gap: 4 }}>
                      {!r.clockIn && (
                        <button className="btn small" disabled={busy} onClick={() => clock(r.employeeId, 'in')}>
                          ▶ Entrada
                        </button>
                      )}
                      {r.clockIn && !r.clockOut && (
                        <button className="btn small" disabled={busy} onClick={() => clock(r.employeeId, 'out')}>
                          ■ Saída
                        </button>
                      )}
                    </span>
                  ),
              },
            ]}
          />
        </>
      )}
    </>
  );
}

function AttendanceRecords() {
  return (
    <CrudPage
      entity="attendance"
      title="Registos de assiduidade"
      sub="Corrigir picagens: as horas trabalhadas, o atraso e a situação calculam-se pela escala do dia"
      filters={['employee', { k: 'status', label: 'Situação', options: { OK: 'OK', ATRASO: 'Atraso', INCOMPLETO: 'Incompleto', FALTA: 'Falta' } }]}
      params={{ from: addDays(today(), -31) }}
      newLabel="➕ Registo manual"
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'date', label: 'Data', type: 'date', req: true, def: today() },
        { k: 'clockIn', label: 'Entrada', type: 'time' },
        { k: 'clockOut', label: 'Saída', type: 'time' },
        { k: 'breakMin', label: 'Pausa (min)', type: 'number' },
        { k: 'source', label: 'Origem', type: 'select', options: { MANUAL: 'Manual', PONTO: 'Relógio de ponto', APP: 'Aplicação' }, req: true },
        { k: 'notes', label: 'Notas', span: true },
      ]}
      columns={[
        { h: 'Data', r: (a) => dd(a.date) },
        { h: 'Colaborador', r: (a) => <EmpLink id={a.employeeId} name={a.employeeName} /> },
        { h: 'Entrada', r: (a) => a.clockIn || '—' },
        { h: 'Saída', r: (a) => a.clockOut || '—' },
        { h: 'Trabalhado', r: (a) => hmin(a.workedMin), num: true },
        { h: 'Previsto', r: (a) => hmin(a.expectedMin), num: true },
        { h: 'Atraso', r: (a) => (a.lateMin ? `${a.lateMin} min` : ''), num: true },
        { h: 'Situação', r: (a) => <St s={a.status} /> },
      ]}
    />
  );
}

export function Shifts() {
  return (
    <CrudPage
      entity="shifts"
      title="🔁 Turnos"
      sub="Horários de trabalho usados nas escalas (o intervalo de descanso não conta como tempo de trabalho)"
      newLabel="➕ Novo turno"
      fields={[
        { k: 'code', label: 'Código', req: true, hint: 'Letra curta para a escala, ex.: M' },
        { k: 'name', label: 'Nome', req: true },
        { k: 'startTime', label: 'Início', type: 'time', req: true },
        { k: 'endTime', label: 'Fim', type: 'time', req: true },
        { k: 'breakMin', label: 'Intervalo (min)', type: 'number', def: 60 },
        { k: 'color', label: 'Cor', hint: 'ex.: #a9c7e0' },
        { k: 'active', label: 'Ativo', type: 'bool', def: true },
      ]}
      columns={[
        {
          h: 'Código',
          r: (s) => (
            <span className="badge" style={{ background: s.color || undefined }}>
              {s.code}
            </span>
          ),
        },
        { h: 'Turno', r: (s) => s.name },
        { h: 'Horário', r: (s) => `${s.startTime}–${s.endTime}` },
        { h: 'Intervalo', r: (s) => `${s.breakMin} min`, num: true },
        {
          h: 'Duração',
          r: (s) => {
            const [a, b] = [s.startTime, s.endTime].map((t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)));
            return hmin(((b - a + 1440) % 1440) - s.breakMin);
          },
          num: true,
        },
        { h: 'Ativo', r: (s) => (s.active ? 'Sim' : 'Não') },
      ]}
    />
  );
}

function FillModal({ shifts, from, to, onClose }: { shifts: Row[]; from: string; to: string; onClose: () => void }) {
  const emps = useEmployees();
  const [f, setF] = useState({ from, to, ids: [] as string[], overwrite: true, pattern: { 1: '', 2: '', 3: '', 4: '', 5: '', 6: '', 7: '' } as Record<string, string> });
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  return (
    <Modal
      wide
      title="Preencher escala"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(
              async () => {
                const r = await post<{ cells: number }>('/hr/people/rosters/fill', {
                  from: f.from,
                  to: f.to,
                  employeeIds: f.ids,
                  overwrite: f.overwrite,
                  pattern: Object.fromEntries(Object.entries(f.pattern).map(([k, v]) => [k, v || null])),
                });
                refresh();
                onClose();
                return r;
              },
              (r) => `${r.cells} dias preenchidos`,
            )
          }
        >
          Preencher
        </button>
      }
    >
      <div className="form-grid">
        <Field label="De">
          <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        </Field>
        <Field label="Até">
          <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        </Field>
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <Field key={d} label={WD[d % 7]}>
            <select value={f.pattern[d]} onChange={(e) => setF({ ...f, pattern: { ...f.pattern, [d]: e.target.value } })}>
              <option value="">Folga</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
          </Field>
        ))}
        <Field label="Substituir o que já está marcado">
          <span className="row" style={{ gap: 6 }}>
            <input type="checkbox" checked={f.overwrite} onChange={(e) => setF({ ...f, overwrite: e.target.checked })} /> Sim
          </span>
        </Field>
        <Field label="Colaboradores" className="span-2">
          <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
            {emps.map((e) => (
              <label key={e.id} className="row" style={{ gap: 4 }}>
                <input
                  type="checkbox"
                  checked={f.ids.includes(e.id)}
                  onChange={(ev) => setF({ ...f, ids: ev.target.checked ? [...f.ids, e.id] : f.ids.filter((x) => x !== e.id) })}
                />
                {e.name}
              </label>
            ))}
          </div>
        </Field>
      </div>
      <p className="muted small">Os feriados ficam de folga.</p>
    </Modal>
  );
}

/** Escalas: grelha de turnos por pessoa e dia */
export function Rosters() {
  const [from, setFrom] = useState(monday(today()));
  const to = addDays(from, 13);
  const { data } = useHr('/hr/people/rosters', { from, to });
  const [fill, setFill] = useState(false);
  const { run } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const cell = useMemo(() => new Map<string, Row>((data?.cells ?? []).map((c: Row) => [`${c.employeeId}|${c.date}`, c])), [data]);
  const shift = useMemo(() => new Map<string, Row>((data?.shifts ?? []).map((s: Row) => [s.id, s])), [data]);
  const absent = (id: string, d: string) => (data?.absences ?? []).find((a: Row) => a.employeeId === id && a.from <= d && a.to >= d);
  const set = (employeeId: string, date: string, shiftId: string) =>
    run(async () => {
      await put('/hr/people/rosters', { employeeId, date, shiftId: shiftId || null });
      refresh();
    });
  return (
    <>
      <PageHead title="📅 Escalas" sub="Turno de cada pessoa em cada dia — as ausências aprovadas aparecem na grelha">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setFill(true)}>
            🪄 Preencher escala
          </button>
        )}
      </PageHead>
      <Toolbar>
        <button className="btn" onClick={() => setFrom(addDays(from, -14))}>
          ◀
        </button>
        <Field label="Semana de">
          <input type="date" value={from} onChange={(e) => e.target.value && setFrom(monday(e.target.value))} />
        </Field>
        <button className="btn" onClick={() => setFrom(addDays(from, 14))}>
          ▶
        </button>
        <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {(data?.shifts ?? []).map((s: Row) => (
            <span key={s.id} className="badge" style={{ background: s.color || undefined }}>
              {s.code} {s.name} {s.startTime}–{s.endTime}
            </span>
          ))}
        </span>
      </Toolbar>
      {!data ? (
        <Loading />
      ) : (
        <div className="table-wrap">
          <table className="roster">
            <thead>
              <tr>
                <th>Colaborador</th>
                {data.days.map((d: Row) => (
                  <th key={d.date} className={d.workday ? '' : 'muted'} title={d.holiday ? 'Feriado' : ''}>
                    {WD[new Date(`${d.date}T12:00:00Z`).getUTCDay()]}
                    <br />
                    {d.date.slice(8, 10)}
                    {d.holiday ? ' 🎉' : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.employees.map((e: Row) => (
                <tr key={e.id}>
                  <td>
                    <EmpLink id={e.id} name={e.name} />
                    <div className="muted small">{e.department}</div>
                  </td>
                  {data.days.map((d: Row) => {
                    const c = cell.get(`${e.id}|${d.date}`);
                    const s = c?.shiftId ? shift.get(c.shiftId) : null;
                    const a = absent(e.id, d.date);
                    return (
                      <td
                        key={d.date}
                        style={{ background: a ? '#dfe9f5' : (s?.color ?? undefined), textAlign: 'center', padding: 2 }}
                        title={a ? ABSENCE[a.type] : c?.note || s?.name || 'Folga'}
                      >
                        {a ? (
                          <span className="small">{a.type === 'FERIAS' ? '🏖️' : '🏥'}</span>
                        ) : can('MANAGER') ? (
                          <select className="roster-sel" value={c?.shiftId ?? ''} onChange={(ev) => set(e.id, d.date, ev.target.value)}>
                            <option value="">·</option>
                            {data.shifts.map((x: Row) => (
                              <option key={x.id} value={x.id}>
                                {x.code}
                              </option>
                            ))}
                          </select>
                        ) : (
                          (s?.code ?? '·')
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {fill && data && <FillModal shifts={data.shifts} from={from} to={to} onClose={() => setFill(false)} />}
    </>
  );
}

const OT_KIND = { DIA_UTIL: 'Dia útil', DESCANSO: 'Dia de descanso', FERIADO: 'Feriado' };
export function Overtime() {
  const { data: s } = useHr('/hr/intel/settings');
  const limit = s?.rules?.overtimeAnnualLimit ?? 175;
  return (
    <CrudPage
      entity="overtime"
      title="⏱️ Horas extraordinárias"
      sub={`Trabalho suplementar: valor calculado pelo art. 268.º CT (acréscimos maiores acima de 100 h/ano) · limite anual ${limit} h`}
      filters={['employee', 'year', { k: 'status', label: 'Estado', options: { PEDIDO: 'Pedido', APROVADO: 'Aprovado', REJEITADO: 'Rejeitado', PROCESSADO: 'No vencimento' } }]}
      newLabel="➕ Registar horas"
      editable={(o) => o.status === 'PEDIDO' || o.status === 'APROVADO'}
      summary={(rows) => {
        const valid = rows.filter((r) => r.status !== 'REJEITADO');
        return (
          <KpiGrid>
            <Kpi label="Horas" value={valid.reduce((t, r) => t + nn(r.hours), 0)} fmt={(v) => `${n1(v)} h`} />
            <Kpi label="Valor" value={valid.reduce((t, r) => t + nn(r.amount), 0)} fmt={fmtEur0} />
            <Kpi label="Por aprovar" value={rows.filter((r) => r.status === 'PEDIDO').length} fmt={fmtInt} />
          </KpiGrid>
        );
      }}
      rowActions={(o) =>
        o.status === 'PEDIDO' && (
          <span className="row" style={{ gap: 4 }}>
            <StatusBtn entity="overtime" id={o.id} to="APROVADO" label="✓ Aprovar" />
            <StatusBtn entity="overtime" id={o.id} to="REJEITADO" label="✕" cls="small ghost" />
          </span>
        )
      }
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'date', label: 'Data', type: 'date', req: true, def: today() },
        { k: 'hours', label: 'Horas', type: 'number', req: true },
        { k: 'kind', label: 'Tipo de dia', type: 'select', options: OT_KIND, req: true },
        { k: 'reason', label: 'Motivo', span: true },
      ]}
      columns={[
        { h: 'Data', r: (o) => dd(o.date) },
        { h: 'Colaborador', r: (o) => <EmpLink id={o.employeeId} name={o.employeeName} /> },
        { h: 'Tipo', r: (o) => OT_KIND[o.kind as keyof typeof OT_KIND] ?? o.kind },
        { h: 'Horas', r: (o) => n1(o.hours), num: true },
        { h: 'Valor', r: (o) => money(o.amount), num: true },
        { h: 'Motivo', r: (o) => o.reason },
        { h: 'Estado', r: (o) => <St s={o.status} /> },
      ]}
    />
  );
}

// ───────────── férias e ausências ─────────────

function decide(run: ReturnType<typeof useAction>['run'], refresh: () => void, id: string, action: string) {
  const notes = action === 'reject' ? (prompt('Motivo da recusa (opcional)') ?? '') : '';
  return run(
    async () => {
      await post(`/hr/people/leave/${id}/${action}`, { notes });
      refresh();
    },
    action === 'approve' ? 'Aprovado: ausência registada' : action === 'reject' ? 'Recusado' : 'Cancelado',
  );
}
function LeaveActions({ r }: { r: Row }) {
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  if (!can('MANAGER')) return null;
  return (
    <span className="row" style={{ gap: 4 }}>
      {r.status === 'PEDIDO' && (
        <>
          <button className="btn small" disabled={busy} onClick={() => decide(run, refresh, r.id, 'approve')}>
            ✓ Aprovar
          </button>
          <button className="btn small ghost" disabled={busy} onClick={() => decide(run, refresh, r.id, 'reject')}>
            ✕
          </button>
        </>
      )}
      {['PEDIDO', 'APROVADO'].includes(r.status) && (
        <button className="btn small ghost" disabled={busy} onClick={() => confirm('Cancelar este pedido?') && decide(run, refresh, r.id, 'cancel')}>
          Cancelar
        </button>
      )}
    </span>
  );
}

export function LeaveRequests() {
  return (
    <CrudPage
      entity="leaveRequests"
      title="📝 Pedidos de férias e ausências"
      sub="Ao aprovar, a ausência fica registada e entra no processamento salarial"
      filters={[
        'employee',
        'year',
        { k: 'status', label: 'Estado', options: { PEDIDO: 'Pedido', APROVADO: 'Aprovado', REJEITADO: 'Rejeitado', CANCELADO: 'Cancelado' } },
        { k: 'kind', label: 'Tipo', options: ABSENCE },
      ]}
      newLabel="➕ Novo pedido"
      editable={(r) => r.status === 'PEDIDO'}
      rowActions={(r) => <LeaveActions r={r} />}
      fields={[
        { k: 'employeeId', label: 'Colaborador', type: 'emp', req: true },
        { k: 'type', label: 'Tipo', type: 'select', options: ABSENCE, req: true },
        { k: 'startDate', label: 'De', type: 'date', req: true },
        { k: 'endDate', label: 'Até', type: 'date', req: true },
        { k: 'notes', label: 'Observações', type: 'textarea' },
      ]}
      columns={[
        { h: 'Pedido em', r: (r) => dd(r.createdAt) },
        { h: 'Colaborador', r: (r) => <EmpLink id={r.employeeId} name={r.employeeName} /> },
        { h: 'Tipo', r: (r) => ABSENCE[r.type] ?? r.type },
        { h: 'De', r: (r) => dd(r.startDate) },
        { h: 'Até', r: (r) => dd(r.endDate) },
        { h: 'Dias úteis', r: (r) => r.days, num: true },
        { h: 'Estado', r: (r) => <St s={r.status} /> },
        { h: 'Nota', r: (r) => r.decisionNotes || r.notes },
      ]}
    />
  );
}

/** Mapa de férias: um ano inteiro, uma linha por pessoa */
export function VacationMap() {
  const [year, setYear] = useState(Number(today().slice(0, 4)));
  const [month, setMonth] = useState(0);
  const { data } = useHr<Row[]>('/hr/absences', { from: `${year}-01-01`, to: `${year}-12-31` });
  const { data: reqs = [] } = useHr<Row[]>('/hr/p/leaveRequests', { year, status: 'PEDIDO' });
  const emps = useEmployees();
  const days = useMemo(() => {
    const out: string[] = [];
    const from = month ? `${year}-${String(month).padStart(2, '0')}-01` : `${year}-01-01`;
    const to = month ? addDays(`${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}-01`, -1) : `${year}-12-31`;
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  }, [year, month]);
  const abs: Row[] = data ?? [];
  const at = (id: string, d: string) => abs.find((a: Row) => a.employeeId === id && String(a.startDate).slice(0, 10) <= d && String(a.endDate).slice(0, 10) >= d);
  const req = (id: string, d: string) => reqs.find((a) => a.employeeId === id && String(a.startDate).slice(0, 10) <= d && String(a.endDate).slice(0, 10) >= d);
  const color: Record<string, string> = {
    FERIAS: '#8fc1e3',
    BAIXA: '#f2b8b5',
    LICENCA_PARENTAL: '#c7b8f2',
    FALTA_JUSTIFICADA: '#f5d48f',
    FALTA_INJUSTIFICADA: '#e08a8a',
    OUTRA: '#cfcfcf',
  };
  return (
    <>
      <PageHead title="🗓️ Mapa de férias" sub="Elaborado até 15 de abril e afixado até 31 de outubro (art. 241.º CT). Tracejado = pedido por aprovar." />
      <Toolbar>
        <Field label="Ano">
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[year - 1, year, year + 1].map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </Field>
        <Field label="Mês">
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
            <option value={0}>Ano inteiro</option>
            {['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'].map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <span className="row small" style={{ gap: 8, flexWrap: 'wrap' }}>
          {Object.entries(color).map(([k, c]) => (
            <span key={k} className="row" style={{ gap: 4 }}>
              <span style={{ width: 12, height: 12, background: c, display: 'inline-block', borderRadius: 2 }} /> {ABSENCE[k]}
            </span>
          ))}
        </span>
      </Toolbar>
      {!data ? (
        <Loading />
      ) : (
        <div className="table-wrap">
          <table className="vac-map">
            <thead>
              <tr>
                <th>Colaborador</th>
                {days.map((d) => (
                  <th key={d} className={[0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) ? 'we' : ''} title={d}>
                    {d.slice(8, 10) === '01'
                      ? ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(d.slice(5, 7)) - 1]
                      : month
                        ? d.slice(8, 10)
                        : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {emps.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap">{e.name}</td>
                  {days.map((d) => {
                    const a = at(e.id, d);
                    const p = !a && req(e.id, d);
                    const we = [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());
                    return (
                      <td
                        key={d}
                        className={we ? 'we' : ''}
                        title={a ? `${ABSENCE[a.type]} ${dd(a.startDate)}–${dd(a.endDate)}` : p ? `Pedido: ${ABSENCE[p.type]}` : d}
                        style={{ background: a ? color[a.type] : undefined, outline: p ? `1px dashed ${color[p.type]}` : undefined, outlineOffset: -2 }}
                      />
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function Balances() {
  const [year, setYear] = useState(Number(today().slice(0, 4)));
  const { data } = useHr<Row[]>('/hr/people/balances', { year });
  return (
    <>
      <PageHead title="⚖️ Saldos de férias" sub="22 dias úteis por ano; no ano da admissão, 2 dias por mês completo até 20 (art. 238.º e 239.º CT)" />
      <Toolbar>
        <Field label="Ano">
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[year + 1, year, year - 1, year - 2].map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </Field>
      </Toolbar>
      <DataTable
        rows={data}
        exportTitle={`Saldos de férias ${year}`}
        columns={[
          { h: 'Colaborador', r: (b) => <EmpLink id={b.employeeId} name={b.name} /> },
          { h: 'Departamento', r: (b) => b.department },
          { h: 'Direito', r: (b) => b.entitled, num: true },
          { h: 'Gozados', r: (b) => b.taken, num: true },
          { h: 'Marcados', r: (b) => b.planned, num: true },
          { h: 'Pedidos', r: (b) => b.pending, num: true },
          { h: 'Por marcar', r: (b) => <strong className={b.balance < 0 ? 'neg' : ''}>{b.balance}</strong>, num: true },
          {
            h: 'Outras ausências',
            r: (b) =>
              Object.entries(b.other ?? {})
                .map(([k, v]) => `${ABSENCE[k] ?? k}: ${v}`)
                .join(' · ') || '—',
          },
        ]}
      />
    </>
  );
}

/** Licenças e ausências prolongadas */
export function Leaves() {
  const [year, setYear] = useState(Number(today().slice(0, 4)));
  const { data } = useHr<{ types: Record<string, string>; rows: Row[] }>('/hr/people/leaves', { year });
  const rows = data?.rows;
  const tot = (t: string) => (rows ?? []).filter((r) => r.type === t).reduce((s, r) => s + r.days, 0);
  return (
    <>
      <PageHead title="🏥 Licenças e baixas" sub="Baixas médicas, licenças parentais, faltas justificadas e outras ausências do ano" />
      <Toolbar>
        <Field label="Ano">
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[year, year - 1, year - 2].map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </Field>
      </Toolbar>
      <KpiGrid>
        <Kpi label="Dias de baixa" value={tot('BAIXA')} fmt={fmtInt} />
        <Kpi label="Licenças parentais (dias)" value={tot('LICENCA_PARENTAL')} fmt={fmtInt} />
        <Kpi label="Faltas justificadas (dias)" value={tot('FALTA_JUSTIFICADA')} fmt={fmtInt} />
        <Kpi label="Faltas injustificadas (dias)" value={tot('FALTA_INJUSTIFICADA')} fmt={fmtInt} invert />
      </KpiGrid>
      <DataTable
        rows={rows}
        empty="Sem licenças nem baixas neste ano."
        columns={[
          { h: 'Colaborador', r: (r) => <EmpLink id={r.employeeId} name={r.employeeName} /> },
          { h: 'Departamento', r: (r) => r.department },
          { h: 'Tipo', r: (r) => ABSENCE[r.type] ?? r.type },
          { h: 'De', r: (r) => dd(r.startDate) },
          { h: 'Até', r: (r) => dd(r.endDate) },
          { h: 'Dias', r: (r) => r.days, num: true },
          { h: 'Notas', r: (r) => r.notes },
        ]}
      />
      <p className="muted small">Para registar uma baixa ou licença: Férias e ausências › Pedidos (ou diretamente em Processamento › Ausências).</p>
    </>
  );
}
