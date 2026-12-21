import { useState } from 'react';
import { ColumnChart, fmtInt, fmtPct, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Modal, PageHead, Tabs, useAction } from '../../components/ui';
import { del, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, localDateTime, today } from '../../lib/format';
import { usePeriod } from '../finance/common';
import { Bar, d2, hm, mins, q2, St, TASK_KINDS, useWarehouses, useWms, useWmsRefresh } from './common';

const ROLES: Record<string, string> = { OPERADOR: 'Operador', CHEFE_EQUIPA: 'Chefe de equipa', EMPILHADOR: 'Empilhador', CONFERENTE: 'Conferente', MOTORISTA: 'Motorista' };
const EQ_TYPES: Record<string, string> = {
  EMPILHADOR: 'Empilhador',
  PORTA_PALETES: 'Porta-paletes',
  STACKER: 'Stacker',
  TERMINAL: 'Terminal RF',
  BALANCA: 'Balança',
  IMPRESSORA: 'Impressora de etiquetas',
  OUTRO: 'Outro',
};

// ───────────── Operadores ─────────────

export function Operators() {
  const { can } = useAuth();
  const { data } = useWms<any[]>('/wms/resources/operators');
  const shifts = useWms<any[]>('/wms/resources/shifts').data ?? [];
  const whs = useWarehouses();
  const [edit, setEdit] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const save = () =>
    run(async () => {
      const { id, code, name, role, shift, warehouseId, costPerHour, active, skills } = edit;
      const b = { code, name, role, shift, warehouseId: warehouseId || null, costPerHour: String(costPerHour || '0').replace(',', '.'), active, skills };
      await (id ? put(`/wms/resources/operators/${id}`, b) : post('/wms/resources/operators', b));
      setEdit(null);
      refresh();
    }, 'Operador guardado');
  return (
    <>
      <PageHead title="👷 Operadores" sub="Equipa do armazém, com função, turno, competências, custo/hora e tarefas em curso">
        {can('MANAGER') && (
          <>
            <button
              className="btn"
              disabled={busy}
              onClick={() =>
                run(
                  async () => {
                    const r = await post<any>('/wms/resources/operators/import', {});
                    refresh();
                    return r;
                  },
                  (r: any) => `${r.created} operador(es) importado(s) dos colaboradores`,
                )
              }
            >
              Importar dos colaboradores
            </button>
            <button
              className="btn primary"
              onClick={() => setEdit({ code: '', name: '', role: 'OPERADOR', shift: shifts[0]?.code ?? '', costPerHour: '', active: true, skills: [] })}
            >
              + Operador
            </button>
          </>
        )}
      </PageHead>
      <DataTable
        rows={data}
        empty="Sem operadores. Importe-os dos colaboradores (RH) ou crie-os aqui."
        onRow={can('MANAGER') ? (o: any) => setEdit({ ...o }) : undefined}
        rowClass={(o: any) => (o.active ? '' : 'cancelled')}
        columns={[
          { h: 'Código', r: (o: any) => o.code },
          { h: 'Nome', r: (o: any) => <strong>{o.name}</strong> },
          { h: 'Função', r: (o: any) => ROLES[o.role] ?? o.role },
          { h: 'Turno', r: (o: any) => shifts.find((s) => s.code === o.shift)?.name ?? o.shift ?? '' },
          { h: 'Armazém', r: (o: any) => o.warehouse ?? 'Todos' },
          { h: 'Competências', r: (o: any) => <span className="small">{(o.skills ?? []).map((s: string) => TASK_KINDS[s] ?? s).join(', ')}</span> },
          { h: 'Custo/hora', r: (o: any) => eur(o.costPerHour), num: true },
          { h: 'Em curso', r: (o: any) => o.openTasks, num: true },
          { h: 'Feitas hoje', r: (o: any) => o.doneToday, num: true },
          { h: 'Colaborador', r: (o: any) => o.employee ?? '' },
        ]}
      />
      {edit && (
        <Modal
          title={edit.id ? edit.name : 'Novo operador'}
          onClose={() => setEdit(null)}
          footer={
            <button className="btn primary" disabled={busy || !edit.code || !edit.name} onClick={save}>
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Código">
              <input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
            </Field>
            <Field label="Nome">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Função">
              <select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>
                {Object.entries(ROLES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Turno">
              <select value={edit.shift ?? ''} onChange={(e) => setEdit({ ...edit, shift: e.target.value })}>
                <option value="">—</option>
                {shifts.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name} ({s.start}–{s.end})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Armazém">
              <select value={edit.warehouseId ?? ''} onChange={(e) => setEdit({ ...edit, warehouseId: e.target.value })}>
                <option value="">Todos</option>
                {whs.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Custo/hora (€)">
              <input inputMode="decimal" value={edit.costPerHour ?? ''} onChange={(e) => setEdit({ ...edit, costPerHour: e.target.value })} />
            </Field>
            <label className="field check">
              <input type="checkbox" checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativo
            </label>
          </div>
          <h4>Competências</h4>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            {Object.entries(TASK_KINDS).map(([k, v]) => (
              <label key={k} className="field check">
                <input
                  type="checkbox"
                  checked={(edit.skills ?? []).includes(k)}
                  onChange={(e) => setEdit({ ...edit, skills: e.target.checked ? [...(edit.skills ?? []), k] : (edit.skills ?? []).filter((s: string) => s !== k) })}
                />{' '}
                {v}
              </label>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

// ───────────── Tarefas ─────────────

export function Tasks() {
  const { can } = useAuth();
  const [st, setSt] = useState('OPEN');
  const [kind, setKind] = useState('');
  const [op, setOp] = useState('');
  const { data } = useWms<any[]>('/wms/resources/tasks', { status: st, kind, operatorId: op });
  const ops = useWms<any[]>('/wms/resources/operators').data ?? [];
  const [add, setAdd] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const act = (t: any, a: string, msg: string) =>
    run(async () => {
      await post(`/wms/resources/tasks/${t.id}/${a}`, {});
      refresh();
    }, msg);
  return (
    <>
      <PageHead title="📋 Distribuição de tarefas" sub="Arrumação, picking, reposição, contagem, carga e descarga — com prioridade, operador, tempo padrão e atrasos">
        {can('MANAGER') && (
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              run(
                async () => {
                  const r = await post<any>('/wms/resources/tasks/auto-assign', {});
                  refresh();
                  return r;
                },
                (r: any) => `${r.assigned} tarefa(s) distribuída(s)${r.shift ? ` (turno ${r.shift})` : ''}`,
              )
            }
          >
            ⚡ Distribuir automaticamente
          </button>
        )}
        <button className="btn primary" onClick={() => setAdd({ kind: 'OUTRA', title: '', priority: 2, operatorId: '', dueAt: '', notes: '' })}>
          + Tarefa
        </button>
      </PageHead>
      <Tabs
        tabs={[
          ['OPEN', 'Em aberto'],
          ['PENDENTE', 'Por atribuir'],
          ['CURSO', 'Em curso'],
          ['CONCLUIDA', 'Concluídas'],
          ['', 'Todas'],
        ]}
        value={st}
        onChange={setSt}
      />
      <Bar>
        <Field label="Tipo">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(TASK_KINDS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Operador">
          <select value={op} onChange={(e) => setOp(e.target.value)}>
            <option value="">Todos</option>
            {ops.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
      </Bar>
      <DataTable
        rows={data}
        empty="Sem tarefas."
        exportTitle="Tarefas do armazém"
        rowClass={(t: any) => (t.late ? 'warn' : t.status === 'ANULADA' ? 'cancelled' : '')}
        columns={[
          { h: 'P', r: (t: any) => (t.priority === 1 ? '🔴' : t.priority === 2 ? '🟠' : '⚪') },
          { h: 'Tipo', r: (t: any) => TASK_KINDS[t.kind] ?? t.kind },
          {
            h: 'Tarefa',
            r: (t: any) => (
              <span>
                {t.title}
                {t.fromBin || t.toBin ? (
                  <span className="muted small">
                    {' '}
                    · {t.fromBin ?? ''} → {t.toBin ?? ''}
                  </span>
                ) : (
                  ''
                )}
              </span>
            ),
          },
          { h: 'Estado', r: (t: any) => <St s={t.status} /> },
          {
            h: 'Operador',
            r: (t: any) =>
              ['PENDENTE', 'ATRIBUIDA'].includes(t.status) ? (
                <select
                  value={t.operatorId ?? ''}
                  onChange={(e) =>
                    run(async () => {
                      await put(`/wms/resources/tasks/${t.id}`, { operatorId: e.target.value || null });
                      refresh();
                    }, 'Tarefa atribuída')
                  }
                >
                  <option value="">—</option>
                  {ops
                    .filter((o) => o.active)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                </select>
              ) : (
                (t.operator ?? '')
              ),
          },
          { h: 'Padrão', r: (t: any) => mins(Math.round(t.stdMin)), num: true },
          { h: 'Há', r: (t: any) => (t.ageMin == null ? '' : mins(t.ageMin)), num: true },
          { h: 'Prazo', r: (t: any) => (t.dueAt ? `${hm(t.dueAt)}${t.late ? ' ⚠️' : ''}` : '') },
          {
            h: '',
            r: (t: any) => (
              <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                {['PENDENTE', 'ATRIBUIDA'].includes(t.status) && (
                  <button className="btn small" disabled={busy} onClick={() => act(t, 'start', 'Tarefa iniciada')}>
                    ▶
                  </button>
                )}
                {t.fromBinId && t.toBinId && !['CONCLUIDA', 'ANULADA'].includes(t.status) && (
                  <button
                    className="btn small primary"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await post(`/wms/tasks/${t.id}/execute`, {});
                        refresh();
                      }, 'Movimento feito e tarefa concluída')
                    }
                  >
                    Executar
                  </button>
                )}
                {t.status === 'CURSO' && !(t.fromBinId && t.toBinId) && (
                  <button className="btn small primary" disabled={busy} onClick={() => act(t, 'finish', 'Tarefa concluída')}>
                    ✓
                  </button>
                )}
                {!['CONCLUIDA', 'ANULADA'].includes(t.status) && can('MANAGER') && (
                  <button className="btn small" disabled={busy} onClick={() => act(t, 'cancel', 'Tarefa anulada')}>
                    ✕
                  </button>
                )}
              </span>
            ),
          },
        ]}
      />
      {add && (
        <Modal
          title="Nova tarefa"
          onClose={() => setAdd(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !add.title}
              onClick={() =>
                run(async () => {
                  await post('/wms/resources/tasks', {
                    kind: add.kind,
                    title: add.title,
                    priority: Number(add.priority) || 2,
                    operatorId: add.operatorId || null,
                    dueAt: add.dueAt ? new Date(add.dueAt).toISOString() : null,
                    notes: add.notes,
                  });
                  setAdd(null);
                  refresh();
                }, 'Tarefa criada')
              }
            >
              Criar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Tipo">
              <select value={add.kind} onChange={(e) => setAdd({ ...add, kind: e.target.value })}>
                {Object.entries(TASK_KINDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Prioridade">
              <select value={add.priority} onChange={(e) => setAdd({ ...add, priority: e.target.value })}>
                <option value={1}>Urgente</option>
                <option value={2}>Normal</option>
                <option value={3}>Baixa</option>
              </select>
            </Field>
            <Field label="Descrição" className="span-2">
              <input value={add.title} onChange={(e) => setAdd({ ...add, title: e.target.value })} />
            </Field>
            <Field label="Operador">
              <select value={add.operatorId} onChange={(e) => setAdd({ ...add, operatorId: e.target.value })}>
                <option value="">(por atribuir)</option>
                {ops.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Prazo">
              <input type="datetime-local" value={add.dueAt} onChange={(e) => setAdd({ ...add, dueAt: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

export function Shifts() {
  const { data } = useWms<any[]>('/wms/resources/shifts');
  return (
    <>
      <PageHead title="🕐 Turnos" sub="Turnos do armazém e os operadores de cada um (os horários definem-se nas Configurações do WMS)" />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
        {(data ?? []).map((s) => (
          <div key={s.code} className="card">
            <h3 style={{ marginTop: 0 }}>
              {s.name}{' '}
              <span className="muted small">
                {s.start}–{s.end}
              </span>
            </h3>
            {s.operators.length ? (
              s.operators.map((o: any) => (
                <div key={o.id}>
                  {o.name} <span className="muted small">{ROLES[o.role] ?? o.role}</span>
                </div>
              ))
            ) : (
              <div className="muted small">Sem operadores.</div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

export function Productivity() {
  const { from, to, bar } = usePeriod(new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const { data } = useWms('/wms/resources/productivity', { from, to });
  return (
    <>
      <PageHead title="🏅 Produtividade individual" sub="Tarefas e linhas por operador, tempo real face ao tempo padrão (100% = no padrão) e custo de mão de obra" />
      {bar}
      {data && (
        <>
          <KpiGrid>
            <Kpi label="Tarefas" value={data.total.tasks} fmt={fmtInt} />
            <Kpi label="Linhas" value={data.total.lines} fmt={fmtInt} />
            <Kpi label="Tempo" value={data.total.minutes} fmt={(v) => mins(Math.round(v))} />
            <Kpi
              label="Desempenho"
              value={data.total.performancePct}
              fmt={fmtPct}
              tone={data.total.performancePct != null && data.total.performancePct < 80 ? 'warn' : undefined}
            />
          </KpiGrid>
          {data.daily.length > 0 && (
            <div className="card" style={{ marginBottom: 16 }}>
              <ColumnChart
                labels={data.daily.map((d: any) => dmy(String(d.day).slice(0, 10)).slice(0, 5))}
                series={[{ name: 'Linhas', values: data.daily.map((d: any) => d.lines), color: '#6a7d1e' }]}
                fmt={fmtInt}
              />
            </div>
          )}
          <DataTable
            rows={data.operators}
            exportTitle="Produtividade"
            columns={[
              { h: 'Operador', r: (o: any) => <strong>{o.name}</strong> },
              { h: 'Função', r: (o: any) => ROLES[o.role] ?? o.role },
              { h: 'Tarefas', r: (o: any) => o.tasks, num: true },
              { h: 'Linhas', r: (o: any) => o.lines, num: true },
              { h: 'Movimentos', r: (o: any) => o.moves, num: true },
              { h: 'Tempo', r: (o: any) => mins(Math.round(o.minutes)), num: true },
              { h: 'Padrão', r: (o: any) => mins(Math.round(o.stdMinutes)), num: true },
              { h: 'Desempenho', r: (o: any) => (o.performancePct == null ? '—' : `${o.performancePct}%`), num: true },
              { h: 'Linhas/hora', r: (o: any) => (o.linesPerHour == null ? '—' : q2(o.linesPerHour)), num: true },
              { h: 'Custo', r: (o: any) => eur(o.laborCost), num: true },
              {
                h: 'Por tipo',
                r: (o: any) => (
                  <span className="small">
                    {Object.entries(o.byKind)
                      .map(([k, n]) => `${TASK_KINDS[k]?.split(' ')[0] ?? k}${n}`)
                      .join(' ')}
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

// ───────────── Equipamentos e manutenção ─────────────

export function Equipment() {
  const { can } = useAuth();
  const { data } = useWms<any[]>('/wms/resources/equipment');
  const ops = useWms<any[]>('/wms/resources/operators').data ?? [];
  const whs = useWarehouses();
  const [edit, setEdit] = useState<any>(null);
  const [mt, setMt] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const save = () =>
    run(async () => {
      const { id, code, name, type, warehouseId, operatorId, status, serial, hours, maintenanceEveryDays, lastMaintenance, notes } = edit;
      const b = {
        code,
        name,
        type,
        warehouseId: warehouseId || null,
        operatorId: operatorId || null,
        status,
        serial: serial ?? '',
        hours: String(hours || '0').replace(',', '.'),
        maintenanceEveryDays: Number(maintenanceEveryDays) || undefined,
        lastMaintenance: lastMaintenance ? String(lastMaintenance).slice(0, 10) : null,
        notes: notes ?? '',
      };
      await (id ? put(`/wms/resources/equipment/${id}`, b) : post('/wms/resources/equipment', b));
      setEdit(null);
      refresh();
    }, 'Equipamento guardado');
  return (
    <>
      <PageHead title="🚜 Equipamentos" sub="Empilhadores, porta-paletes, terminais, balanças e impressoras — estado, operador, horas e manutenção">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({ code: '', name: '', type: 'EMPILHADOR', status: 'DISPONIVEL', maintenanceEveryDays: 180 })}>
            + Equipamento
          </button>
        )}
      </PageHead>
      <DataTable
        rows={data}
        empty="Sem equipamentos."
        onRow={can('MANAGER') ? (e: any) => setEdit({ ...e }) : undefined}
        rowClass={(e: any) => (e.maintenanceLate || e.status === 'AVARIA' ? 'warn' : '')}
        columns={[
          { h: 'Código', r: (e: any) => <strong>{e.code}</strong> },
          { h: 'Nome', r: (e: any) => e.name },
          { h: 'Tipo', r: (e: any) => EQ_TYPES[e.type] ?? e.type },
          { h: 'Estado', r: (e: any) => <St s={e.status} /> },
          { h: 'Armazém', r: (e: any) => e.warehouse ?? '' },
          { h: 'Operador', r: (e: any) => e.operator ?? '' },
          { h: 'Horas', r: (e: any) => q2(e.hours), num: true },
          { h: 'Última manut.', r: (e: any) => d2(e.lastMaintenance) },
          {
            h: 'Próxima',
            r: (e: any) => (
              <span>
                {d2(e.nextMaintenance)}
                {e.maintenanceLate ? ' 🔴' : e.maintenanceDue ? ' 🟠' : ''}
              </span>
            ),
          },
          { h: 'Avarias (12 m)', r: (e: any) => e.breakdowns, num: true },
          { h: 'Custo (12 m)', r: (e: any) => eur(e.costYear), num: true },
          {
            h: '',
            r: (e: any) =>
              can('MANAGER') ? (
                <button
                  className="btn small"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setMt({ e, date: today(), kind: 'PREVENTIVA', description: '', cost: '', supplier: '', done: true });
                  }}
                >
                  🔧 Manutenção
                </button>
              ) : null,
          },
        ]}
      />
      <MaintenanceLog />
      {edit && (
        <Modal
          title={edit.id ? edit.name : 'Novo equipamento'}
          onClose={() => setEdit(null)}
          footer={
            <button className="btn primary" disabled={busy || !edit.code || !edit.name} onClick={save}>
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Código">
              <input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
            </Field>
            <Field label="Nome">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Tipo">
              <select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
                {Object.entries(EQ_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Estado">
              <select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
                {['DISPONIVEL', 'USO', 'AVARIA', 'MANUTENCAO', 'INATIVO'].map((s) => (
                  <option key={s} value={s}>
                    {s.charAt(0) + s.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Armazém">
              <select value={edit.warehouseId ?? ''} onChange={(e) => setEdit({ ...edit, warehouseId: e.target.value })}>
                <option value="">—</option>
                {whs.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Operador">
              <select value={edit.operatorId ?? ''} onChange={(e) => setEdit({ ...edit, operatorId: e.target.value })}>
                <option value="">—</option>
                {ops.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="N.º de série">
              <input value={edit.serial ?? ''} onChange={(e) => setEdit({ ...edit, serial: e.target.value })} />
            </Field>
            <Field label="Horas de uso">
              <input inputMode="decimal" value={edit.hours ?? ''} onChange={(e) => setEdit({ ...edit, hours: e.target.value })} />
            </Field>
            <Field label="Manutenção a cada (dias)">
              <input inputMode="numeric" value={edit.maintenanceEveryDays ?? ''} onChange={(e) => setEdit({ ...edit, maintenanceEveryDays: e.target.value })} />
            </Field>
            <Field label="Última manutenção">
              <input
                type="date"
                value={edit.lastMaintenance ? String(edit.lastMaintenance).slice(0, 10) : ''}
                onChange={(e) => setEdit({ ...edit, lastMaintenance: e.target.value })}
              />
            </Field>
          </div>
        </Modal>
      )}
      {mt && (
        <Modal
          title={`Manutenção · ${mt.e.code}`}
          onClose={() => setMt(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await post(`/wms/resources/equipment/${mt.e.id}/maintenance`, {
                    date: mt.date,
                    kind: mt.kind,
                    description: mt.description,
                    cost: String(mt.cost || '0').replace(',', '.'),
                    supplier: mt.supplier,
                    done: mt.done,
                  });
                  setMt(null);
                  refresh();
                }, 'Manutenção registada')
              }
            >
              Registar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Data">
              <input type="date" value={mt.date} onChange={(e) => setMt({ ...mt, date: e.target.value })} />
            </Field>
            <Field label="Tipo">
              <select value={mt.kind} onChange={(e) => setMt({ ...mt, kind: e.target.value })}>
                <option value="PREVENTIVA">Preventiva</option>
                <option value="CORRETIVA">Corretiva (avaria)</option>
                <option value="INSPECAO">Inspeção</option>
              </select>
            </Field>
            <Field label="Descrição" className="span-2">
              <input value={mt.description} onChange={(e) => setMt({ ...mt, description: e.target.value })} />
            </Field>
            <Field label="Custo (€)">
              <input inputMode="decimal" value={mt.cost} onChange={(e) => setMt({ ...mt, cost: e.target.value })} />
            </Field>
            <Field label="Fornecedor">
              <input value={mt.supplier} onChange={(e) => setMt({ ...mt, supplier: e.target.value })} />
            </Field>
            <label className="field check">
              <input type="checkbox" checked={mt.done} onChange={(e) => setMt({ ...mt, done: e.target.checked })} /> Feita (desmarque para agendar)
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}

function MaintenanceLog() {
  const { can } = useAuth();
  const { data } = useWms<any[]>('/wms/resources/maintenance');
  const { run } = useAction();
  const refresh = useWmsRefresh();
  return (
    <>
      <h3>Manutenções</h3>
      <DataTable
        rows={data}
        empty="Sem manutenções registadas."
        columns={[
          { h: 'Data', r: (m: any) => d2(m.date) },
          { h: 'Equipamento', r: (m: any) => `${m.code} ${m.name}` },
          { h: 'Tipo', r: (m: any) => m.kind },
          { h: 'Descrição', r: (m: any) => m.description },
          { h: 'Fornecedor', r: (m: any) => m.supplier ?? '' },
          { h: 'Custo', r: (m: any) => eur(m.cost), num: true },
          { h: 'Estado', r: (m: any) => (m.done ? 'Feita' : '📅 Agendada') },
          {
            h: '',
            r: (m: any) =>
              can('MANAGER') ? (
                <button
                  className="btn small"
                  onClick={() =>
                    confirm('Apagar?') &&
                    run(async () => {
                      await del(`/wms/resources/maintenance/${m.id}`);
                      refresh();
                    }, 'Apagada')
                  }
                >
                  ✕
                </button>
              ) : null,
          },
        ]}
      />
    </>
  );
}

// ───────────── YMS (parque) ─────────────

export function YardVisits() {
  const { can } = useAuth();
  const [st, setSt] = useState('');
  const { data } = useWms<any[]>('/wms/yard/visits', { status: st });
  const docks = (useWms<any[]>('/wms/docks').data ?? []).filter((d) => d.active);
  const whs = useWarehouses();
  const [add, setAdd] = useState<any>(null);
  const [dockOf, setDockOf] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const step = (v: any, a: string, msg: string, body: unknown = {}) =>
    run(async () => {
      await post(`/wms/yard/visits/${v.id}/${a}`, body);
      refresh();
    }, msg);
  return (
    <>
      <PageHead title="🅿️ Parque e viaturas (YMS)" sub="Agendamento de viaturas, entrada na portaria, cais, saída, tempos de espera e reboques/contentores">
        <button
          className="btn primary"
          onClick={() =>
            setAdd({
              warehouseId: whs[0]?.id,
              kind: 'DESCARGA',
              plate: '',
              trailer: '',
              container: '',
              carrier: '',
              driver: '',
              phone: '',
              scheduledAt: localDateTime(),
              durationMin: 60,
              dockId: '',
              notes: '',
            })
          }
        >
          + Agendar viatura
        </button>
      </PageHead>
      <Tabs
        tabs={[
          ['', 'Hoje e próximos dias'],
          ['AGENDADA', 'Agendadas'],
          ['PARQUE', 'No parque'],
          ['CAIS', 'No cais'],
          ['SAIU', 'Saíram'],
        ]}
        value={st}
        onChange={setSt}
      />
      <DataTable
        rows={data}
        empty="Sem viaturas."
        exportTitle="Parque"
        rowClass={(v: any) => (v.lateMin > 15 && v.status === 'AGENDADA' ? 'warn' : v.status === 'ANULADA' ? 'cancelled' : '')}
        columns={[
          { h: 'Agendada', r: (v: any) => hm(v.scheduledAt) },
          { h: 'Tipo', r: (v: any) => (v.kind === 'CARGA' ? '⬆️ Carga' : '⬇️ Descarga') },
          { h: 'Matrícula', r: (v: any) => <strong>{v.plate || '—'}</strong> },
          { h: 'Reboque / contentor', r: (v: any) => [v.trailer, v.container].filter(Boolean).join(' · ') },
          { h: 'Transportador', r: (v: any) => v.carrier ?? '' },
          { h: 'Motorista', r: (v: any) => v.driver ?? '' },
          { h: 'Cais', r: (v: any) => v.dock ?? '' },
          { h: 'Ligação', r: (v: any) => (v.receipt ? `Receção ${v.receipt}` : v.shipment ? `Carga ${v.shipment}` : '') },
          { h: 'Estado', r: (v: any) => <St s={v.status} /> },
          { h: 'Espera', r: (v: any) => (v.waitMin != null ? mins(v.waitMin) : ''), num: true },
          { h: 'No cais', r: (v: any) => (v.dockMin != null ? mins(v.dockMin) : ''), num: true },
          { h: 'Atraso', r: (v: any) => (v.lateMin > 0 ? mins(v.lateMin) : ''), num: true },
          {
            h: '',
            r: (v: any) => (
              <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                {v.status === 'AGENDADA' && (
                  <>
                    <button className="btn small primary" disabled={busy} onClick={() => step(v, 'gate-in', 'Entrada registada')}>
                      Entrou
                    </button>
                    <button className="btn small" disabled={busy} onClick={() => step(v, 'no-show', 'Marcada como falta')}>
                      Faltou
                    </button>
                  </>
                )}
                {['AGENDADA', 'PARQUE'].includes(v.status) && (
                  <button className="btn small" disabled={busy} onClick={() => setDockOf({ v, dockId: v.dockId ?? '' })}>
                    → Cais
                  </button>
                )}
                {['PARQUE', 'CAIS'].includes(v.status) && (
                  <button className="btn small primary" disabled={busy} onClick={() => step(v, 'gate-out', 'Saída registada')}>
                    Saiu
                  </button>
                )}
                {v.status === 'AGENDADA' && can('MANAGER') && (
                  <button className="btn small" disabled={busy} onClick={() => step(v, 'cancel', 'Anulada')}>
                    ✕
                  </button>
                )}
              </span>
            ),
          },
        ]}
      />
      {dockOf && (
        <Modal
          title={`Cais para ${dockOf.v.plate || 'a viatura'}`}
          onClose={() => setDockOf(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !dockOf.dockId}
              onClick={() => {
                step(dockOf.v, 'dock', 'Viatura no cais', { dockId: dockOf.dockId });
                setDockOf(null);
              }}
            >
              Encostar
            </button>
          }
        >
          <Field label="Cais">
            <select value={dockOf.dockId} onChange={(e) => setDockOf({ ...dockOf, dockId: e.target.value })}>
              <option value="">—</option>
              {docks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.warehouse} · {d.code} {d.name} {d.busy ? '(ocupado)' : ''}
                </option>
              ))}
            </select>
          </Field>
        </Modal>
      )}
      {add && (
        <Modal
          title="Agendar viatura"
          onClose={() => setAdd(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !add.warehouseId}
              onClick={() =>
                run(async () => {
                  await post('/wms/yard/visits', {
                    ...add,
                    scheduledAt: add.scheduledAt ? new Date(add.scheduledAt).toISOString() : null,
                    durationMin: Number(add.durationMin) || 60,
                    dockId: add.dockId || null,
                  });
                  setAdd(null);
                  refresh();
                }, 'Viatura agendada')
              }
            >
              Agendar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Armazém">
              <select value={add.warehouseId ?? ''} onChange={(e) => setAdd({ ...add, warehouseId: e.target.value })}>
                {whs.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tipo">
              <select value={add.kind} onChange={(e) => setAdd({ ...add, kind: e.target.value })}>
                <option value="DESCARGA">Descarga</option>
                <option value="CARGA">Carga</option>
              </select>
            </Field>
            <Field label="Data e hora">
              <input type="datetime-local" value={add.scheduledAt} onChange={(e) => setAdd({ ...add, scheduledAt: e.target.value })} />
            </Field>
            <Field label="Duração (min)">
              <input inputMode="numeric" value={add.durationMin} onChange={(e) => setAdd({ ...add, durationMin: e.target.value })} />
            </Field>
            <Field label="Cais">
              <select value={add.dockId} onChange={(e) => setAdd({ ...add, dockId: e.target.value })}>
                <option value="">(a definir)</option>
                {docks
                  .filter((d) => d.warehouseId === add.warehouseId)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} {d.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Matrícula">
              <input value={add.plate} onChange={(e) => setAdd({ ...add, plate: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Reboque">
              <input value={add.trailer} onChange={(e) => setAdd({ ...add, trailer: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Contentor">
              <input value={add.container} onChange={(e) => setAdd({ ...add, container: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Transportador">
              <input value={add.carrier} onChange={(e) => setAdd({ ...add, carrier: e.target.value })} />
            </Field>
            <Field label="Motorista">
              <input value={add.driver} onChange={(e) => setAdd({ ...add, driver: e.target.value })} />
            </Field>
            <Field label="Telefone">
              <input value={add.phone} onChange={(e) => setAdd({ ...add, phone: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

export function YardDocks() {
  const [date, setDate] = useState(today());
  const { data } = useWms<any[]>('/wms/yard/docks', { date });
  const units = useWms<any[]>('/wms/yard/units').data ?? [];
  return (
    <>
      <PageHead title="🚪 Ocupação de cais" sub="Quem está agora em cada cais, a próxima marcação e a ocupação do dia" />
      <Bar>
        <Field label="Dia">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </Bar>
      <DataTable
        rows={data}
        empty="Sem cais. Crie-os em Armazéns › Cais."
        columns={[
          {
            h: 'Cais',
            r: (d: any) => (
              <strong>
                {d.warehouse} · {d.code}
              </strong>
            ),
          },
          { h: 'Nome', r: (d: any) => d.name },
          { h: 'Agora', r: (d: any) => (d.current ? `🚛 ${d.current.plate || '—'} desde ${hm(d.current.dockedAt)}` : '🟢 Livre') },
          { h: 'Próxima', r: (d: any) => (d.next ? `${hm(d.next.scheduledAt)} · ${d.next.plate || d.next.carrier || ''}` : '') },
          { h: 'Marcações', r: (d: any) => d.bookings, num: true },
          {
            h: 'Ocupação',
            r: (d: any) => (
              <span>
                {mins(d.bookedMin)} · {d.occupancyPct}%
              </span>
            ),
            num: true,
          },
        ]}
      />
      <h3>Reboques e contentores no parque</h3>
      <DataTable
        rows={units}
        empty="Nenhum reboque ou contentor no parque."
        columns={[
          { h: 'Reboque', r: (v: any) => v.trailer ?? '' },
          { h: 'Contentor', r: (v: any) => v.container ?? '' },
          { h: 'Viatura', r: (v: any) => v.plate ?? '' },
          { h: 'Transportador', r: (v: any) => v.carrier ?? '' },
          { h: 'Estado', r: (v: any) => <St s={v.status} /> },
          { h: 'Cais', r: (v: any) => v.dock ?? '' },
          { h: 'Há', r: (v: any) => mins(v.totalMin), num: true },
        ]}
      />
    </>
  );
}

export function YardTimes() {
  const { from, to, bar } = usePeriod(new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const { data } = useWms('/wms/yard/times', { from, to });
  return (
    <>
      <PageHead title="⏱️ Tempos de espera" sub="Espera no parque e tempo no cais por transportador, atrasos e faltas" />
      {bar}
      {data && (
        <>
          <KpiGrid>
            <Kpi label="Visitas" value={data.visits} fmt={fmtInt} />
            <Kpi label="Espera média" value={data.avgWaitMin} fmt={(v) => mins(Math.round(v))} />
            <Kpi label="No cais (média)" value={data.avgDockMin} fmt={(v) => mins(Math.round(v))} sub={`máximo ${data.maxDockMinutes} min`} />
            <Kpi label="Acima do máximo" value={data.overDock} fmt={fmtInt} tone={data.overDock ? 'warn' : undefined} />
            <Kpi label="Faltas" value={data.noShows} fmt={fmtInt} tone={data.noShows ? 'warn' : undefined} />
          </KpiGrid>
          <DataTable
            rows={data.byCarrier}
            empty="Sem visitas no período."
            exportTitle="Tempos por transportador"
            columns={[
              { h: 'Transportador', r: (g: any) => <strong>{g.carrier}</strong> },
              { h: 'Visitas', r: (g: any) => g.visits, num: true },
              { h: 'Espera média', r: (g: any) => (g.avgWaitMin == null ? '—' : mins(Math.round(g.avgWaitMin))), num: true },
              { h: 'Cais médio', r: (g: any) => (g.avgDockMin == null ? '—' : mins(Math.round(g.avgDockMin))), num: true },
              { h: 'Atrasos', r: (g: any) => g.late, num: true },
            ]}
          />
        </>
      )}
    </>
  );
}
