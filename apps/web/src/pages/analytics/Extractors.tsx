import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Empty, Field, Modal, PageHead, useAction } from '../../components/ui';
import { del, get, openFile, post, put } from '../../lib/api';

const DAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const fmtD = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const fmtDT = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : '');
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

function schedule(e: any) {
  if (e.frequency === 'daily') return `Todos os dias às ${hh(e.hour)}`;
  if (e.frequency === 'monthly') return `Dia ${e.weekday || 1} de cada mês às ${hh(e.hour)}`;
  return `${DAYS[e.weekday] ?? ''} às ${hh(e.hour)}`;
}
const STATUS: Record<string, [string, string]> = {
  enviado: ['Enviado', 'green'],
  gerado: ['Gerado', 'amber'],
  erro: ['Erro', 'red'],
};

/**
 * Extratores: ficheiros de dados enviados automaticamente aos parceiros (vendas, stocks, ...).
 * Cada extrator usa um modelo de ficheiro, um parceiro (só os artigos desse parceiro), uma periodicidade e destinatários.
 */
export function Extractors() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['extractors'], queryFn: () => get('/extractors') });
  const [edit, setEdit] = useState<any | null>(null);
  const [hist, setHist] = useState<any | null>(null);
  const [gen, setGen] = useState<any | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['extractors'] });
  const items: any[] = data?.items ?? [];

  return (
    <div className="page">
      <PageHead title="📤 Extratores" sub="Ficheiros enviados automaticamente aos parceiros">
        <button className="btn primary" onClick={() => setEdit({ frequency: 'weekly', weekday: 0, hour: 22, periodDays: 7, active: true, format: 'vendas_sogrape' })}>
          + Novo extrator
        </button>
      </PageHead>
      {data && !data.emailConfigured && (
        <div className="card" style={{ borderLeft: '4px solid #d9a400' }}>
          <strong>Envio por email ainda não ativo no servidor.</strong>
          <div className="muted">
            Os ficheiros são gerados à hora marcada e ficam no histórico para descarregar. O envio automático por email começa quando o servidor de correio for configurado.
          </div>
        </div>
      )}
      <div className="card">
        {!items.length ? (
          <Empty>Ainda não há extratores. Crie o primeiro com «+ Novo extrator».</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Extrator</th>
                  <th>Parceiro</th>
                  <th>Quando</th>
                  <th>Período</th>
                  <th>Destinatários</th>
                  <th>Último</th>
                  <th>Próximo</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.id} style={{ opacity: e.active ? 1 : 0.55 }}>
                    <td>
                      <strong>{e.name}</strong>
                      <div className="muted small">{data.formats.find((f: any) => f.id === e.format)?.label ?? e.format}</div>
                    </td>
                    <td>{e.partnerName ?? <span className="muted">Todos os artigos</span>}</td>
                    <td>{e.active ? schedule(e) : 'Parado'}</td>
                    <td>{e.periodDays === 1 ? 'Último dia' : `Últimos ${e.periodDays} dias`}</td>
                    <td className="small">{e.recipients || <span className="muted">—</span>}</td>
                    <td className="small">
                      {e.lastRun ? (
                        <>
                          <Badge label={STATUS[e.lastRun.status]?.[0] ?? e.lastRun.status} color={STATUS[e.lastRun.status]?.[1]} /> {fmtDT(e.lastRun.createdAt)}
                          <div className="muted">{e.lastRun.rows} linhas</div>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="small">{e.nextRun ? fmtDT(e.nextRun) : '—'}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="btn small" onClick={() => setGen(e)}>
                        ▶ Gerar
                      </button>{' '}
                      <button className="btn small" onClick={() => setHist(e)}>
                        Histórico
                      </button>{' '}
                      <button className="btn small" onClick={() => setEdit(e)}>
                        Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {edit && <EditModal value={edit} formats={data?.formats ?? []} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), refresh())} />}
      {gen && <GenerateModal ex={gen} emailOn={!!data?.emailConfigured} onClose={() => setGen(null)} onDone={() => (setGen(null), refresh())} />}
      {hist && <HistoryModal ex={hist} onClose={() => setHist(null)} />}
    </div>
  );
}

function EditModal({ value, formats, onClose, onSaved }: { value: any; formats: any[]; onClose: () => void; onSaved: () => void }) {
  const { run, busy } = useAction();
  const { data: partners = [] } = useQuery({ queryKey: ['/partners'], queryFn: () => get<any[]>('/partners') });
  const [f, setF] = useState<any>({ ...value });
  const set = (k: string, v: unknown) => setF((o: any) => ({ ...o, [k]: v }));
  const body = {
    name: f.name ?? '',
    partnerId: f.partnerId || null,
    format: f.format,
    frequency: f.frequency,
    weekday: Number(f.weekday ?? 0),
    hour: Number(f.hour ?? 22),
    periodDays: Number(f.periodDays ?? 7),
    recipients: f.recipients ?? '',
    active: !!f.active,
  };
  const save = () => run(() => (value.id ? put(`/extractors/${value.id}`, body) : post('/extractors', body)), 'Extrator gravado').then((r) => r && onSaved());
  const remove = () => confirm('Apagar este extrator e o histórico de envios?') && run(() => del(`/extractors/${value.id}`), 'Extrator apagado').then((r) => r && onSaved());
  return (
    <Modal
      title={value.id ? 'Editar extrator' : 'Novo extrator'}
      onClose={onClose}
      footer={
        <>
          {value.id && (
            <button className="btn danger" onClick={remove} disabled={busy} style={{ marginRight: 'auto' }}>
              Apagar
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" onClick={save} disabled={busy || !body.name.trim()}>
            Gravar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Nome">
          <input value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder="Ex.: Vendas semanais Sogrape" autoFocus />
        </Field>
        <Field label="Parceiro (só os artigos deste parceiro)">
          <select value={f.partnerId ?? ''} onChange={(e) => set('partnerId', e.target.value)}>
            <option value="">Todos os artigos</option>
            {partners.map((p: any) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Modelo do ficheiro">
          <select value={f.format} onChange={(e) => set('format', e.target.value)}>
            {formats.map((x: any) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Periodicidade">
          <select value={f.frequency} onChange={(e) => set('frequency', e.target.value)}>
            <option value="daily">Diária</option>
            <option value="weekly">Semanal</option>
            <option value="monthly">Mensal</option>
          </select>
        </Field>
        {f.frequency === 'weekly' && (
          <Field label="Dia da semana">
            <select value={f.weekday} onChange={(e) => set('weekday', e.target.value)}>
              {DAYS.map((d, i) => (
                <option key={i} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </Field>
        )}
        {f.frequency === 'monthly' && (
          <Field label="Dia do mês">
            <input type="number" min={1} max={28} value={f.weekday || 1} onChange={(e) => set('weekday', e.target.value)} />
          </Field>
        )}
        <Field label="Hora do envio">
          <select value={f.hour} onChange={(e) => set('hour', e.target.value)}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {hh(h)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Período (dias até ao dia do envio)">
          <input type="number" min={1} max={366} value={f.periodDays} onChange={(e) => set('periodDays', e.target.value)} />
        </Field>
        <Field label="Destinatários (emails separados por vírgula)" className="span-2">
          <input value={f.recipients ?? ''} onChange={(e) => set('recipients', e.target.value)} placeholder="vendas@parceiro.pt, outro@parceiro.pt" />
        </Field>
        <label className="check span-2">
          <input type="checkbox" checked={!!f.active} onChange={(e) => set('active', e.target.checked)} /> Ativo (envio automático)
        </label>
      </div>
    </Modal>
  );
}

function GenerateModal({ ex, emailOn, onClose, onDone }: { ex: any; emailOn: boolean; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const today = new Date();
  const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [to, setTo] = useState(iso(today));
  const [from, setFrom] = useState(iso(new Date(today.getTime() - (ex.periodDays - 1) * 86400000)));
  const days = (n: number) => iso(new Date(today.getTime() - (n - 1) * 86400000));
  const y = today.getFullYear();
  const m = today.getMonth();
  const presets: Array<[string, string, string]> = [
    ['Últimos 7 dias', days(7), iso(today)],
    ['Últimos 15 dias', days(15), iso(today)],
    ['Últimos 30 dias', days(30), iso(today)],
    ['Este mês', iso(new Date(y, m, 1)), iso(today)],
    ['Mês anterior', iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))],
  ];
  const go = (send: boolean) =>
    run(
      async () => {
        const r = await post(`/extractors/${ex.id}/run`, { from, to, send });
        if (!send) await openFile(`/extractors/runs/${r.id}/file`, r.fileName);
        return r;
      },
      (r: any) => (send ? r.message || `Enviado (${r.rows} linhas)` : `${r.fileName}: ${r.rows} linhas`),
    ).then((r) => r && onDone());
  return (
    <Modal
      title={`Gerar agora · ${ex.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn" onClick={() => go(false)} disabled={busy}>
            ⤓ Descarregar
          </button>
          <button className="btn primary" onClick={() => go(true)} disabled={busy || !ex.recipients} title={!ex.recipients ? 'Sem destinatários' : undefined}>
            ✉ Enviar ao parceiro
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
        {presets.map(([l, f, t]) => (
          <button key={l} type="button" className={`btn small${from === f && to === t ? ' primary' : ''}`} onClick={() => (setFrom(f), setTo(t))}>
            {l}
          </button>
        ))}
      </div>
      <div className="form-grid">
        <Field label="De">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Até">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      {!emailOn && <p className="muted small">O envio por email ainda não está ativo no servidor: «Enviar» gera o ficheiro e guarda-o no histórico.</p>}
    </Modal>
  );
}

function HistoryModal({ ex, onClose }: { ex: any; onClose: () => void }) {
  const { run } = useAction();
  const { data = [] } = useQuery({ queryKey: ['extractor-runs', ex.id], queryFn: () => get<any[]>(`/extractors/${ex.id}/runs`) });
  return (
    <Modal title={`Histórico · ${ex.name}`} onClose={onClose} wide>
      {!data.length ? (
        <Empty>Ainda não houve envios.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Período</th>
                <th>Ficheiro</th>
                <th className="num">Linhas</th>
                <th>Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id}>
                  <td>
                    {fmtDT(r.createdAt)}
                    <div className="muted small">{r.automatic ? 'Automático' : 'Manual'}</div>
                  </td>
                  <td>
                    {fmtD(r.periodFrom)} a {fmtD(r.periodTo)}
                  </td>
                  <td className="small">{r.fileName}</td>
                  <td className="num">{r.rows}</td>
                  <td className="small">
                    <Badge label={STATUS[r.status]?.[0] ?? r.status} color={STATUS[r.status]?.[1]} />
                    {r.message && <div className="muted">{r.message}</div>}
                  </td>
                  <td>
                    <button className="btn small" onClick={() => run(() => openFile(`/extractors/runs/${r.id}/file`, r.fileName))}>
                      ⤓
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
