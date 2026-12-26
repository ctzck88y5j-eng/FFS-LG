import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, DataTable, Field, Modal, PageHead, useAction } from '../../components/ui';
import { del, get, post, put, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, today } from '../../lib/format';

export type Row = Record<string, any>;
export const nn = (v: unknown) => Number(v) || 0;
export const year0 = () => Number(today().slice(0, 4));
export const dd = (v?: string | null) => (v ? dmy(String(v).slice(0, 10)) : '—');
export const dhm = (v?: string | null) => {
  if (!v) return '—';
  const d = new Date(
    String(v)
      .replace(' ', 'T')
      .replace(/([+-]\d{2})$/, '$1:00'),
  );
  return isNaN(d.getTime()) ? String(v).slice(0, 16) : d.toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' });
};
export const n1 = (v: unknown) => (v == null ? '—' : Number(v).toLocaleString('pt-PT', { maximumFractionDigits: 1 }));
export const pctf = (v: unknown) => (v == null ? '—' : `${Number(v).toLocaleString('pt-PT', { maximumFractionDigits: 1 })}%`);
export const hmin = (m?: number | null) => (m == null ? '—' : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}`);
export const money = (v: unknown) => (v == null || v === '' ? '—' : eur(v));

/** Pedido GET às APIs de RH com cache */
export function useHr<T = any>(path: string, params: Record<string, string | number | boolean | undefined | null> = {}, enabled = true) {
  return useQuery<T>({ queryKey: ['hrp', path, params], queryFn: () => get<T>(path + qs(params)), enabled });
}
export function useHrRefresh() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['hrp'] });
    qc.invalidateQueries({ queryKey: ['/hr/employees'] });
  };
}
export const useEmployees = (all = false) => useQuery<Row[]>({ queryKey: ['/hr/employees', all], queryFn: () => get(`/hr/employees${all ? '?all=1' : ''}`) }).data ?? [];

// ───────────── estados e listas ─────────────
const L: Record<string, [string, string]> = {
  PEDIDO: ['Pedido', 'orange'],
  APROVADO: ['Aprovado', 'green'],
  APROVADA: ['Aprovada', 'green'],
  REJEITADO: ['Rejeitado', 'red'],
  REJEITADA: ['Rejeitada', 'red'],
  CANCELADO: ['Cancelado', 'grey'],
  PROCESSADO: ['No vencimento', 'blue'],
  PAGO: ['Pago', 'blue'],
  PAGA: ['Paga', 'blue'],
  SUBMETIDA: ['Por aprovar', 'orange'],
  PROPOSTO: ['Proposto', 'orange'],
  ATIVO: ['Ativo', 'green'],
  TERMINADO: ['Terminado', 'grey'],
  ABERTA: ['Aberta', 'blue'],
  EM_CURSO: ['Em curso', 'purple'],
  PREENCHIDA: ['Preenchida', 'green'],
  SUSPENSA: ['Suspensa', 'orange'],
  CANCELADA: ['Cancelada', 'grey'],
  NOVO: ['Novo', 'blue'],
  TRIAGEM: ['Triagem', 'teal'],
  ENTREVISTA: ['Entrevista', 'purple'],
  PROPOSTA: ['Proposta', 'orange'],
  CONTRATADO: ['Contratado', 'green'],
  DESISTIU: ['Desistiu', 'grey'],
  AGENDADA: ['Agendada', 'blue'],
  REALIZADA: ['Realizada', 'green'],
  OK: ['OK', 'green'],
  ATRASO: ['Atraso', 'orange'],
  FALTA: ['Falta', 'red'],
  INCOMPLETO: ['Incompleto', 'orange'],
  POR_PICAR: ['Por picar', 'grey'],
  SEM_REGISTO: ['Sem registo', 'red'],
  AUSENTE: ['Ausente', 'blue'],
  FOLGA: ['Folga', 'grey'],
  ABERTO: ['Aberto', 'orange'],
  FECHADO: ['Fechado', 'grey'],
  CUMPRIDO: ['Cumprido', 'green'],
  PARCIAL: ['Parcial', 'orange'],
  FALHADO: ['Falhado', 'red'],
  RASCUNHO: ['Rascunho', 'grey'],
  CONCLUIDA: ['Concluída', 'green'],
  PLANEADA: ['Planeada', 'blue'],
  INSCRITO: ['Inscrito', 'blue'],
  CONCLUIU: ['Concluiu', 'green'],
  FALTOU: ['Faltou', 'red'],
  DISPONIVEL: ['Disponível', 'green'],
  ATRIBUIDO: ['Atribuído', 'blue'],
  REPARACAO: ['Reparação', 'orange'],
  ABATIDO: ['Abatido', 'grey'],
  PRONTO: ['Pronto', 'green'],
  '1_2_ANOS': ['1–2 anos', 'orange'],
  '3_ANOS': ['3+ anos', 'grey'],
  BAIXO: ['Baixo', 'green'],
  MEDIO: ['Médio', 'orange'],
  ALTO: ['Alto', 'red'],
  FEITO: ['Feito', 'green'],
  BREVE: ['Brevemente', 'orange'],
  FUTURO: ['Previsto', 'grey'],
};
export const sLabel = (s?: string | null) => L[s ?? '']?.[0] ?? s ?? '';
export const St = ({ s }: { s?: string | null }) => (s ? <Badge value={s} label={sLabel(s)} color={L[s]?.[1] ?? ''} /> : null);
export const opts = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, sLabel(k)]));

export const ABSENCE: Record<string, string> = {
  FERIAS: 'Férias',
  FALTA_JUSTIFICADA: 'Falta justificada',
  FALTA_INJUSTIFICADA: 'Falta injustificada',
  BAIXA: 'Baixa médica',
  LICENCA_PARENTAL: 'Licença parental',
  OUTRA: 'Outra ausência',
};
export const CONTRACTS: Record<string, string> = {
  SEM_TERMO: 'Sem termo',
  TERMO_CERTO: 'Termo certo',
  TERMO_INCERTO: 'Termo incerto',
  ESTAGIO: 'Estágio',
  TEMPO_PARCIAL: 'Tempo parcial',
  OUTRO: 'Outro',
};
export const EXIT: Record<string, string> = {
  DENUNCIA: 'Denúncia pelo trabalhador',
  MUTUO_ACORDO: 'Revogação por mútuo acordo',
  FIM_CONTRATO: 'Caducidade (fim do contrato a termo)',
  DESPEDIMENTO: 'Despedimento',
  PERIODO_EXPERIMENTAL: 'Denúncia no período experimental',
  REFORMA: 'Reforma',
  OUTRO: 'Outro',
};

// ───────────── componentes ─────────────
export function Section({ title, children, actions, sub }: { title: ReactNode; children: ReactNode; actions?: ReactNode; sub?: ReactNode }) {
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0 }}>{title}</h3>
          {sub && <div className="muted small">{sub}</div>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
export function Toolbar({ children }: { children: ReactNode }) {
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
      {children}
    </div>
  );
}
export const EmpLink = ({ id, name }: { id?: string | null; name?: string | null }) =>
  id ? (
    <Link to={`/rh/colaboradores/360?id=${id}`} onClick={(e) => e.stopPropagation()}>
      {name ?? '—'}
    </Link>
  ) : (
    <span className="muted">{name || '—'}</span>
  );

export function EmpSelect({
  value,
  onChange,
  label = 'Colaborador',
  all,
  includeLeft,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  all?: string;
  includeLeft?: boolean;
}) {
  const emps = useEmployees(includeLeft);
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all ?? '—'}</option>
        {emps.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function YearPick({ value, onChange }: { value: number; onChange: (y: number) => void }) {
  const y = year0();
  return (
    <Field label="Ano">
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {[y + 1, y, y - 1, y - 2, y - 3].map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
    </Field>
  );
}

/** Lista de avisos com nível e ligação */
export function AlertList({
  items,
  empty = 'Sem alertas. 👍',
}: {
  items: Array<{ level: string; area?: string; title?: string; text?: string; sub?: string; link?: string }>;
  empty?: string;
}) {
  if (!items.length) return <div className="muted small">{empty}</div>;
  const ic: Record<string, string> = { bad: '🔴', warn: '🟠', info: '🔵' };
  return (
    <div className="stack" style={{ gap: 6 }}>
      {items.map((a, i) => (
        <div key={i} className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
          <span>{ic[a.level] ?? '•'}</span>
          <div style={{ flex: 1 }}>
            {a.area && <span className="muted small">{a.area} · </span>}
            {a.link ? <Link to={a.link}>{a.title ?? a.text}</Link> : (a.title ?? a.text)}
            {a.sub && <div className="muted small">{a.sub}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

// ───────────── página genérica de lista + formulário ─────────────
export type FieldSpec = {
  k: string;
  label: string;
  type?: 'text' | 'textarea' | 'number' | 'date' | 'time' | 'datetime' | 'select' | 'bool' | 'emp' | 'ref' | 'period' | 'json' | 'list';
  options?: Record<string, string>;
  /** entidade /hr/p/:ref para a lista de escolha */
  ref?: string;
  refLabel?: (r: Row) => string;
  req?: boolean;
  span?: boolean;
  def?: unknown;
  /** só ao criar */
  createOnly?: boolean;
  hint?: string;
};
export type ColSpec = { h: string; r: (row: Row) => ReactNode; num?: boolean };

function RefSelect({ f, value, onChange }: { f: FieldSpec; value: string; onChange: (v: string) => void }) {
  const { data = [] } = useHr<Row[]>(f.ref!.startsWith('/') ? f.ref! : `/hr/p/${f.ref}`);
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {data.map((r) => (
        <option key={r.id} value={r.id}>
          {f.refLabel ? f.refLabel(r) : (r.name ?? r.title ?? r.code)}
        </option>
      ))}
    </select>
  );
}
function EmpOptions({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const emps = useEmployees();
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {emps.map((e) => (
        <option key={e.id} value={e.id}>
          {e.name}
        </option>
      ))}
    </select>
  );
}

/** timestamp da BD → valor de <input type="datetime-local"> na hora local */
function localDt(v: unknown) {
  if (!v) return '';
  const d = new Date(
    String(v)
      .replace(' ', 'T')
      .replace(/([+-]\d{2})$/, '$1:00'),
  );
  if (isNaN(d.getTime())) return String(v).replace(' ', 'T').slice(0, 16);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function FieldInput({ f, value, onChange }: { f: FieldSpec; value: any; onChange: (v: any) => void }) {
  const t = f.type ?? 'text';
  if (t === 'textarea') return <textarea rows={3} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  if (t === 'bool')
    return (
      <span className="row" style={{ gap: 6 }}>
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> Sim
      </span>
    );
  if (t === 'select')
    return (
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {!f.req && <option value="">—</option>}
        {Object.entries(f.options ?? {}).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    );
  if (t === 'emp') return <EmpOptions value={value} onChange={onChange} />;
  if (t === 'ref') return <RefSelect f={f} value={value} onChange={onChange} />;
  if (t === 'json') return <textarea rows={4} value={typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 1)} onChange={(e) => onChange(e.target.value)} />;
  const type = t === 'number' ? 'number' : t === 'date' ? 'date' : t === 'time' ? 'time' : t === 'datetime' ? 'datetime-local' : t === 'period' ? 'month' : 'text';
  const v = t === 'date' ? String(value ?? '').slice(0, 10) : t === 'datetime' ? localDt(value) : (value ?? '');
  return <input type={type} step={t === 'number' ? 'any' : undefined} value={v} onChange={(e) => onChange(e.target.value)} />;
}

export function RecordForm({
  entity,
  fields,
  row,
  title,
  onClose,
  readOnly,
  extra,
  base = '/hr/p',
}: {
  entity: string;
  fields: FieldSpec[];
  row: Row | null;
  title: string;
  onClose: () => void;
  readOnly?: boolean;
  extra?: ReactNode;
  /** API das listas (por omissão as de RH) */
  base?: string;
}) {
  const init = useMemo(() => {
    const o: Row = {};
    for (const f of fields)
      o[f.k] = row
        ? f.type === 'list' && Array.isArray(row[f.k])
          ? row[f.k].join('; ')
          : row[f.k]
        : (f.def ?? (f.type === 'bool' ? false : f.type === 'select' && f.req ? Object.keys(f.options ?? {})[0] : ''));
    return o;
  }, [fields, row]);
  const [v, setV] = useState<Row>(init);
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  const ro = readOnly || !can('MANAGER');
  const save = () =>
    run(async () => {
      const body: Row = {};
      for (const f of fields) {
        if (row && f.createOnly) continue;
        let x = v[f.k];
        if (f.type === 'json' && typeof x === 'string') {
          try {
            x = x.trim() ? JSON.parse(x) : null;
          } catch {
            throw new Error(`${f.label}: formato inválido`);
          }
        }
        if (f.type === 'datetime' && x) x = new Date(x).toISOString();
        body[f.k] = x === '' ? null : x;
      }
      if (row) await put(`${base}/${entity}/${row.id}`, body);
      else await post(`${base}/${entity}`, body);
      refresh();
      onClose();
    }, 'Guardado');
  const remove = () =>
    run(async () => {
      if (!confirm('Apagar este registo?')) return;
      await del(`${base}/${entity}/${row!.id}`);
      refresh();
      onClose();
    }, 'Apagado');
  return (
    <Modal
      wide
      title={title}
      onClose={onClose}
      footer={
        !ro && (
          <>
            {row && (
              <button className="btn danger" disabled={busy} onClick={remove}>
                Apagar
              </button>
            )}
            <span style={{ flex: 1 }} />
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn primary" disabled={busy} onClick={save}>
              Guardar
            </button>
          </>
        )
      }
    >
      <div className="form-grid">
        {fields.map((f) => (
          <Field key={f.k} label={`${f.label}${f.req ? ' *' : ''}`} className={f.span || f.type === 'textarea' || f.type === 'json' ? 'span-2' : ''}>
            {ro ? <span>{String(v[f.k] ?? '—')}</span> : <FieldInput f={f} value={v[f.k]} onChange={(x) => setV((o) => ({ ...o, [f.k]: x }))} />}
            {f.hint && <span className="muted small">{f.hint}</span>}
          </Field>
        ))}
      </div>
      {extra}
    </Modal>
  );
}

export type Filter = 'employee' | 'year' | 'q' | 'period' | { k: string; label: string; options: Record<string, string> };

/** Lista de uma área (/hr/p/:entity) com filtros, totais, ações por linha e formulário de criação/edição */
export function CrudPage({
  entity,
  title,
  sub,
  columns,
  fields,
  filters = [],
  params = {},
  newLabel = '➕ Novo',
  head,
  rowActions,
  editable = () => true,
  itemTitle,
  summary,
  readOnly,
  noCreate,
  formExtra,
  children,
  base = '/hr/p',
  searchHint = 'nome…',
}: {
  base?: string;
  searchHint?: string;
  entity: string;
  title: string;
  sub?: ReactNode;
  columns: ColSpec[];
  fields: FieldSpec[];
  filters?: Filter[];
  params?: Record<string, string | number | undefined>;
  newLabel?: string;
  head?: ReactNode;
  rowActions?: (r: Row) => ReactNode;
  editable?: (r: Row) => boolean;
  itemTitle?: (r: Row | null) => string;
  summary?: (rows: Row[]) => ReactNode;
  readOnly?: boolean;
  noCreate?: boolean;
  formExtra?: (r: Row | null) => ReactNode;
  children?: ReactNode;
}) {
  const [f, setF] = useState<Record<string, string>>({ year: filters.includes('year') ? String(year0()) : '' });
  const q = { ...params, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) };
  const { data } = useHr<Row[]>(`${base}/${entity}`, q);
  const [edit, setEdit] = useState<Row | null | undefined>(undefined);
  const { can } = useAuth();
  const cols = rowActions ? [...columns, { h: '', r: (r: Row) => <span onClick={(e) => e.stopPropagation()}>{rowActions(r)}</span> }] : columns;
  return (
    <>
      <PageHead title={title} sub={sub}>
        {!readOnly && !noCreate && can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit(null)}>
            {newLabel}
          </button>
        )}
      </PageHead>
      {head}
      {filters.length > 0 && (
        <Toolbar>
          {filters.map((x) =>
            x === 'employee' ? (
              <EmpSelect key="e" value={f.employeeId ?? ''} onChange={(v) => setF({ ...f, employeeId: v })} all="Todos" includeLeft />
            ) : x === 'year' ? (
              <YearPick key="y" value={Number(f.year) || year0()} onChange={(y) => setF({ ...f, year: String(y) })} />
            ) : x === 'period' ? (
              <Field key="p" label="Mês">
                <input type="month" value={f.period ?? ''} onChange={(e) => setF({ ...f, period: e.target.value })} />
              </Field>
            ) : x === 'q' ? (
              <Field key="q" label="Procurar">
                <input value={f.q ?? ''} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder={searchHint} />
              </Field>
            ) : (
              <Field key={x.k} label={x.label}>
                <select value={f[x.k] ?? ''} onChange={(e) => setF({ ...f, [x.k]: e.target.value })}>
                  <option value="">Todos</option>
                  {Object.entries(x.options).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            ),
          )}
        </Toolbar>
      )}
      {data && summary?.(data)}
      {children}
      <DataTable rows={data} columns={cols} onRow={readOnly ? undefined : (r) => editable(r) && setEdit(r)} exportTitle={title} />
      {edit !== undefined && (
        <RecordForm
          entity={entity}
          fields={fields}
          row={edit}
          title={itemTitle?.(edit) ?? (edit ? 'Editar' : newLabel.replace(/^\S+\s/, ''))}
          onClose={() => setEdit(undefined)}
          extra={formExtra?.(edit)}
          base={base}
        />
      )}
    </>
  );
}

/** Botão de mudança de estado (/hr/people/status/:entity/:id) */
export function StatusBtn({ entity, id, to, label, cls = 'small' }: { entity: string; id: string; to: string; label: string; cls?: string }) {
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const { can } = useAuth();
  if (!can('MANAGER')) return null;
  return (
    <button
      className={`btn ${cls}`}
      disabled={busy}
      onClick={() =>
        run(async () => {
          await post(`/hr/people/status/${entity}/${id}`, { status: to });
          refresh();
        }, 'Feito')
      }
    >
      {label}
    </button>
  );
}

/** Enviar e abrir ficheiros (documentos, CV, recibos de despesas) */
export function FileBox({
  entity,
  id,
  name,
  accept = '.pdf,image/*,.doc,.docx',
  label = '📤 Anexar ficheiro',
  compact,
}: {
  entity: string;
  id: string;
  name?: string | null;
  accept?: string;
  label?: string;
  compact?: boolean;
}) {
  const { run, busy } = useAction();
  const refresh = useHrRefresh();
  const upload = (file: File) =>
    run(async () => {
      if (file.size > 8 * 1024 * 1024) throw new Error('Ficheiro demasiado grande (máximo 8 MB)');
      const data = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(',')[1] ?? '');
        r.onerror = () => rej(new Error('Não foi possível ler o ficheiro'));
        r.readAsDataURL(file);
      });
      await post(`/hr/people/files/${entity}/${id}`, { name: file.name, mime: file.type || 'application/octet-stream', data });
      refresh();
    }, 'Ficheiro guardado');
  const open = async () => {
    const { openFile } = await import('../../lib/api');
    await openFile(`/hr/people/files/${entity}/${id}`);
  };
  return (
    <div className="row" style={{ gap: 8, marginTop: compact ? 0 : 12, alignItems: 'center' }}>
      {name ? (
        <button className="btn small" onClick={open}>
          📎 {name}
        </button>
      ) : (
        !compact && <span className="muted small">Sem ficheiro.</span>
      )}
      <label className="btn small">
        {busy ? 'A enviar…' : name ? 'Substituir' : label}
        <input type="file" hidden accept={accept} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      </label>
    </div>
  );
}
