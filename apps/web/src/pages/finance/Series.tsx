import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Badge, DataTable, Field, Modal, useAction } from '../../components/ui';
import { get, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { DOC_NAMES, today } from '../../lib/format';
import { FinHead } from './common';

/** Séries documentais e ATCUD: gestão, comunicação à AT, códigos, numeração, finalização e histórico */

type S = Record<string, any>;
const ALL_TYPES: Record<string, string> = { ...DOC_NAMES, RC: 'Recibo' };
const KINDS: Record<string, string> = { N: 'Normal', F: 'Formação', R: 'Recuperação' };
const ST: Record<string, [string, string]> = {
  POR_COMUNICAR: ['Por comunicar', 'orange'],
  ATIVA: ['Ativa', 'green'],
  FINALIZADA: ['Finalizada', 'grey'],
  ANULADA: ['Anulada', 'red'],
  EXTERNA: ['Outro programa', 'blue'],
};
const VIA: Record<string, string> = { WS: 'Webservice da AT', PORTAL: 'Portal das Finanças (manual)', SIMULACAO: 'Simulação' };
const ACTIONS: Record<string, string> = { REGISTAR: 'Comunicação', FINALIZAR: 'Finalização', ANULAR: 'Anulação', CONSULTAR: 'Consulta', MANUAL: 'Código manual' };
const ENVS: Record<string, string> = { SIMULATION: 'Simulação', TEST: 'Testes AT', PRODUCTION: 'Produção' };
export const SeriesStatus = ({ s }: { s: string }) => <Badge color={ST[s]?.[1] ?? ''} label={ST[s]?.[0] ?? s} />;
const dt = (v?: string | null) => (v ? new Date(v).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : '');
const typeLabel = (s: S) => `${s.documentType} · ${ALL_TYPES[s.documentType] ?? ''}`;

function useSeries() {
  return useQuery<S[]>({ queryKey: ['series', 'overview'], queryFn: () => get('/series/overview') });
}
function useRefresh() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['series'] });
    qc.invalidateQueries({ queryKey: ['series-events'] });
  };
}
/** Ambiente da comunicação com a AT (simulação, testes ou produção) */
function EnvNote() {
  const { data } = useQuery<S>({ queryKey: ['at-settings'], queryFn: () => get('/at/settings') });
  if (!data) return null;
  return data.environment === 'SIMULATION' ? (
    <div className="alert warn">
      🧪 Ambiente de <strong>simulação</strong>: nada é enviado à AT e os códigos de validação são fictícios.
      {data.forcedSimulation ? ' A empresa de testes trabalha sempre em simulação.' : ' Configure a ligação em Configuração › Comunicação AT.'}
    </div>
  ) : (
    <div className="alert info">
      Ligação ao webservice de séries da AT — ambiente <strong>{ENVS[data.environment]}</strong>.
    </div>
  );
}

// ───────────── Gestão de séries ─────────────
export function SeriesManagement() {
  const { can } = useAuth();
  const { run, busy } = useAction();
  const refresh = useRefresh();
  const { data } = useSeries();
  const [edit, setEdit] = useState<S | null>(null);
  const [rollover, setRollover] = useState(false);
  const year = new Date().getFullYear();
  const used = (e: S) => e.id && e.nextNumber > e.startNumber;
  const locked = (e: S) => e.id && e.atStatus !== 'POR_COMUNICAR';
  return (
    <>
      <FinHead title="🔢 Gestão de séries" sub="Séries de numeração de cada tipo de documento. Cada série é comunicada à AT antes do primeiro documento.">
        {can('ADMIN') && (
          <>
            <button className="btn" onClick={() => setRollover(true)}>
              📅 Séries do novo ano
            </button>
            <button
              className="btn primary"
              onClick={() =>
                setEdit({ documentType: 'FT', code: `${year}B`, description: '', seriesKind: 'N', startNumber: 1, startDate: today(), isDefault: false, active: true })
              }
            >
              + Nova série
            </button>
          </>
        )}
      </FinHead>
      <DataTable
        rows={data}
        exportTitle="Séries documentais"
        onRow={can('ADMIN') ? (s: S) => setEdit({ ...s }) : undefined}
        columns={[
          { h: 'Tipo', r: typeLabel },
          { h: 'Série', r: (s: S) => <strong>{s.code}</strong> },
          { h: 'Descrição', r: (s: S) => s.description },
          { h: 'Tipo de série', r: (s: S) => KINDS[s.seriesKind] ?? s.seriesKind },
          { h: 'Início', r: (s: S) => s.startDate ?? '' },
          { h: 'N.º inicial', r: (s: S) => s.startNumber, num: true },
          { h: 'Próximo n.º', r: (s: S) => s.nextNumber, num: true },
          { h: 'Estado AT', r: (s: S) => <SeriesStatus s={s.atStatus} /> },
          {
            h: '',
            r: (s: S) => (
              <>
                {s.isDefault && <Badge color="blue" label="Por omissão" />} {!s.active && s.atStatus === 'ATIVA' && <Badge label="Inativa" />}
              </>
            ),
          },
        ]}
      />
      {edit && (
        <Modal
          title={edit.id ? `Série ${edit.documentType} ${edit.code}` : 'Nova série'}
          onClose={() => setEdit(null)}
          footer={
            ['FINALIZADA', 'ANULADA', 'EXTERNA'].includes(edit.atStatus) ? null : (
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const body = {
                      documentType: edit.documentType,
                      code: edit.code,
                      description: edit.description,
                      validationCode: edit.validationCode || null,
                      isDefault: edit.isDefault,
                      active: edit.active,
                      seriesKind: edit.seriesKind,
                      startNumber: Number(edit.startNumber) || 1,
                      startDate: edit.startDate || null,
                    };
                    if (edit.id) await put(`/series/${edit.id}`, body);
                    else await post('/series', body);
                    refresh();
                    setEdit(null);
                  }, 'Série guardada')
                }
              >
                Guardar
              </button>
            )
          }
        >
          <div className="form-grid">
            <Field label="Tipo de documento">
              <select disabled={!!locked(edit) || !!used(edit)} value={edit.documentType} onChange={(e) => setEdit({ ...edit, documentType: e.target.value })}>
                {Object.entries(ALL_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {k} · {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Identificador da série">
              <input disabled={!!locked(edit) || !!used(edit)} value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Tipo de série">
              <select disabled={!!locked(edit)} value={edit.seriesKind} onChange={(e) => setEdit({ ...edit, seriesKind: e.target.value })}>
                {Object.entries(KINDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Número inicial">
              <input type="number" min={1} disabled={!!locked(edit) || !!used(edit)} value={edit.startNumber} onChange={(e) => setEdit({ ...edit, startNumber: e.target.value })} />
            </Field>
            <Field label="Início previsto de utilização">
              <input type="date" disabled={!!locked(edit)} value={edit.startDate ?? ''} onChange={(e) => setEdit({ ...edit, startDate: e.target.value })} />
            </Field>
            <Field label="Descrição">
              <input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
          </div>
          <div className="row mt">
            <label className="field check">
              <input type="checkbox" checked={edit.isDefault} onChange={(e) => setEdit({ ...edit, isDefault: e.target.checked })} /> Série por omissão
            </label>
            <label className="field check">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa
            </label>
          </div>
          <p className="muted small mt">
            Tipo de série: <strong>normal</strong> para os documentos do dia a dia, <strong>formação</strong> para treino (sem valor fiscal), <strong>recuperação</strong> para
            reintroduzir documentos emitidos à mão em caso de inoperacionalidade do programa. Depois de comunicada à AT, só a descrição e a série por omissão podem ser alteradas.
          </p>
          {edit.atStatus === 'FINALIZADA' && (
            <p className="alert">
              Série finalizada em {dt(edit.finalizedAt)}: último número {edit.finalLastNumber}.
            </p>
          )}
        </Modal>
      )}
      {rollover && (
        <Modal
          title="Séries do novo ano"
          onClose={() => setRollover(false)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const r: S = await post('/series/rollover', { year: year + (new Date().getMonth() >= 9 ? 1 : 0) });
                  refresh();
                  setRollover(false);
                  alert(r.created.length ? `Séries criadas: ${r.created.join(', ')}. Comunique-as à AT antes do primeiro documento.` : 'As séries desse ano já existem.');
                }, 'Feito')
              }
            >
              Criar séries de {year + (new Date().getMonth() >= 9 ? 1 : 0)}
            </button>
          }
        >
          <p>
            Cria uma série nova para cada série ativa, com o ano no código (ex.: <code>{year - 1}A</code> → <code>{year}A</code>), a começar no n.º 1 a 1 de janeiro. Depois:
          </p>
          <ol>
            <li>comunique as séries novas à AT (Comunicação de séries à AT);</li>
            <li>marque-as como séries por omissão;</li>
            <li>finalize as séries do ano anterior depois do último documento (Finalização de séries).</li>
          </ol>
        </Modal>
      )}
    </>
  );
}

// ───────────── Comunicação de séries à AT ─────────────
export function SeriesCommunication() {
  const { can } = useAuth();
  const { run, busy } = useAction();
  const refresh = useRefresh();
  const { data } = useSeries();
  const pending = (data ?? []).filter((s) => s.atStatus === 'POR_COMUNICAR');
  const active = (data ?? []).filter((s) => s.atStatus === 'ATIVA');
  const [manual, setManual] = useState<S | null>(null);
  const communicate = (ids: string[]) =>
    run(
      async () => {
        const errors: string[] = [];
        for (const id of ids)
          try {
            await post(`/series/${id}/register`, {});
          } catch (e) {
            errors.push((e as Error).message);
          }
        refresh();
        if (errors.length) throw new Error(errors.join(' · '));
      },
      ids.length > 1 ? 'Séries comunicadas' : 'Série comunicada',
    );
  return (
    <>
      <FinHead
        title="📡 Comunicação de séries à AT"
        sub="Registo das séries no webservice da AT, que devolve o código de validação usado no ATCUD (Decreto-Lei n.º 28/2019 e Portaria n.º 195/2020)"
      >
        {can('ADMIN') && pending.filter((s) => s.nextNumber === s.startNumber).length > 0 && (
          <button className="btn primary" disabled={busy} onClick={() => communicate(pending.filter((s) => s.nextNumber === s.startNumber).map((s) => s.id))}>
            📡 Comunicar todas ({pending.filter((s) => s.nextNumber === s.startNumber).length})
          </button>
        )}
      </FinHead>
      <EnvNote />
      <h3>Por comunicar</h3>
      <DataTable
        rows={data ? pending : undefined}
        empty="Todas as séries estão comunicadas. ✅"
        columns={[
          { h: 'Tipo', r: typeLabel },
          { h: 'Série', r: (s: S) => <strong>{s.code}</strong> },
          { h: 'Classe AT', r: (s: S) => `${s.docClass} · ${s.docClassLabel}` },
          { h: 'Tipo de série', r: (s: S) => s.seriesKindLabel },
          { h: 'N.º inicial', r: (s: S) => s.startNumber, num: true },
          { h: 'Início', r: (s: S) => s.startDate ?? '' },
          {
            h: '',
            r: (s: S) =>
              !can('ADMIN') ? null : s.nextNumber > s.startNumber ? (
                <span className="badge red" title="Já tem documentos emitidos sem ATCUD">
                  Já usada
                </span>
              ) : (
                <span className="row" style={{ gap: 6 }}>
                  <button className="btn small primary" disabled={busy} onClick={() => communicate([s.id])}>
                    📡 Comunicar
                  </button>
                  <button className="btn small" onClick={() => setManual({ ...s, validationCode: '' })}>
                    ⌨️ Código do Portal
                  </button>
                </span>
              ),
          },
        ]}
      />
      <h3 className="mt">Comunicadas e ativas</h3>
      <DataTable
        rows={data ? active : undefined}
        empty="Ainda não há séries comunicadas."
        columns={[
          { h: 'Tipo', r: typeLabel },
          { h: 'Série', r: (s: S) => <strong>{s.code}</strong> },
          { h: 'Código de validação', r: (s: S) => <code>{s.validationCode}</code> },
          { h: 'Via', r: (s: S) => VIA[s.communicatedVia] ?? '—' },
          { h: 'Comunicada em', r: (s: S) => dt(s.communicatedAt) },
          {
            h: '',
            r: (s: S) =>
              can('ADMIN') && s.nextNumber === s.startNumber ? (
                <button
                  className="btn small ghost"
                  disabled={busy}
                  onClick={() =>
                    confirm(`Anular a comunicação da série ${s.code}? Só se faz quando a série foi registada por erro e não tem documentos.`) &&
                    run(async () => {
                      await post(`/series/${s.id}/cancel`, {});
                      refresh();
                    }, 'Comunicação anulada')
                  }
                >
                  ✖️ Anular
                </button>
              ) : null,
          },
        ]}
      />
      <p className="muted small mt">
        A comunicação também pode ser feita no Portal das Finanças (Faturas e Recibos › Séries › Comunicar série); nesse caso introduza aqui o código de validação devolvido. Uma
        série que já emitiu documentos sem ATCUD não pode ser comunicada: crie uma série nova.
      </p>
      {manual && (
        <Modal
          title={`Código de validação · ${manual.documentType} ${manual.code}`}
          onClose={() => setManual(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || String(manual.validationCode).length < 8}
              onClick={() =>
                run(async () => {
                  await post(`/series/${manual.id}/code`, { validationCode: manual.validationCode });
                  refresh();
                  setManual(null);
                }, 'Código guardado')
              }
            >
              Guardar
            </button>
          }
        >
          <Field label="Código de validação devolvido pela AT">
            <input value={manual.validationCode} onChange={(e) => setManual({ ...manual, validationCode: e.target.value.toUpperCase().replace(/\s/g, '') })} autoFocus />
          </Field>
          <p className="muted small">Mínimo de 8 carateres alfanuméricos. Depois de guardado, o ATCUD dos documentos desta série fica «código-número».</p>
        </Modal>
      )}
    </>
  );
}

// ───────────── Códigos de validação ─────────────
export function ValidationCodes() {
  const { data } = useSeries();
  const rows = (data ?? []).filter((s) => s.atStatus !== 'EXTERNA');
  return (
    <>
      <FinHead title="🔐 Códigos de validação" sub="Código de validação de cada série e o ATCUD do próximo documento (código de validação-número sequencial)" />
      {data && (
        <KpiGrid>
          <Kpi label="Séries com código" value={rows.filter((s) => s.validationCode).length} fmt={fmtInt} />
          <Kpi
            label="Por comunicar"
            value={rows.filter((s) => s.atStatus === 'POR_COMUNICAR').length}
            fmt={fmtInt}
            tone={rows.some((s) => s.atStatus === 'POR_COMUNICAR') ? 'warn' : undefined}
          />
          <Kpi label="Ativas" value={rows.filter((s) => s.atStatus === 'ATIVA' && s.active).length} fmt={fmtInt} />
        </KpiGrid>
      )}
      <DataTable
        rows={data ? rows : undefined}
        exportTitle="Códigos de validação"
        columns={[
          { h: 'Tipo', r: typeLabel },
          { h: 'Série', r: (s: S) => <strong>{s.code}</strong> },
          { h: 'Código de validação', r: (s: S) => (s.validationCode ? <code>{s.validationCode}</code> : <SeriesStatus s="POR_COMUNICAR" />) },
          { h: 'Próximo ATCUD', r: (s: S) => (s.nextAtcud && s.atStatus === 'ATIVA' ? <code>ATCUD:{s.nextAtcud}</code> : '—') },
          { h: 'Via', r: (s: S) => VIA[s.communicatedVia] ?? '—' },
          { h: 'Estado', r: (s: S) => <SeriesStatus s={s.atStatus} /> },
        ]}
      />
      <p className="muted small mt">
        O ATCUD (código único do documento) é impresso em todos os documentos fiscalmente relevantes, por cima do código QR, na forma <code>ATCUD:código de validação-número</code>{' '}
        (ex.: <code>ATCUD:CSDF7T5H-1</code>). Sem código de validação a série não pode emitir documentos.
      </p>
    </>
  );
}

// ───────────── Numeração documental ─────────────
export function DocumentNumbering() {
  const { data } = useSeries();
  const [gaps, setGaps] = useState<{ s: S; list: number[] } | null>(null);
  const rows = data ?? [];
  return (
    <>
      <FinHead title="#️⃣ Numeração documental" sub="Sequência de cada série: documentos emitidos, último número e data, e verificação de números em falta" />
      {data && (
        <KpiGrid>
          <Kpi label="Documentos emitidos" value={rows.reduce((a, s) => a + s.issued, 0)} fmt={fmtInt} />
          <Kpi label="Anulados" value={rows.reduce((a, s) => a + s.voided, 0)} fmt={fmtInt} />
          <Kpi label="Séries com falhas" value={rows.filter((s) => s.gaps > 0).length} fmt={fmtInt} tone={rows.some((s) => s.gaps > 0) ? 'bad' : 'good'} />
        </KpiGrid>
      )}
      <DataTable
        rows={data}
        exportTitle="Numeração documental"
        columns={[
          { h: 'Tipo', r: typeLabel },
          { h: 'Série', r: (s: S) => <strong>{s.code}</strong> },
          { h: 'N.º inicial', r: (s: S) => s.startNumber, num: true },
          { h: 'Emitidos', r: (s: S) => s.issued, num: true },
          { h: 'Anulados', r: (s: S) => s.voided || '', num: true },
          { h: 'Último n.º', r: (s: S) => s.lastNumber ?? '—', num: true },
          { h: 'Último documento', r: (s: S) => s.lastDocDate ?? '' },
          { h: 'Próximo n.º', r: (s: S) => s.nextNumber, num: true },
          {
            h: 'Sequência',
            r: (s: S) =>
              !s.issued ? (
                '—'
              ) : s.gaps ? (
                <button className="btn small danger" onClick={async () => setGaps({ s, list: await get(`/series/${s.id}/gaps`) })}>
                  {s.gaps} em falta
                </button>
              ) : (
                <Badge color="green" label="Sem falhas" />
              ),
          },
          { h: 'Estado', r: (s: S) => <SeriesStatus s={s.atStatus} /> },
        ]}
      />
      <p className="muted small mt">
        A numeração de cada série é sequencial e contínua, sem saltos (art. 36.º do CIVA e Portaria n.º 363/2010). Os documentos anulados mantêm o número. Séries de outro programa
        (documentos importados) podem ter falhas se nem todos os documentos foram importados.
      </p>
      {gaps && (
        <Modal title={`Números em falta · ${gaps.s.documentType} ${gaps.s.code}`} onClose={() => setGaps(null)}>
          <p>{gaps.list.length ? gaps.list.join(', ') : 'Nenhum.'}</p>
        </Modal>
      )}
    </>
  );
}

// ───────────── Finalização de séries ─────────────
export function SeriesFinalization() {
  const { can } = useAuth();
  const { run, busy } = useAction();
  const refresh = useRefresh();
  const { data } = useSeries();
  const [fin, setFin] = useState<S | null>(null);
  const year = String(new Date().getFullYear());
  const active = (data ?? []).filter((s) => s.atStatus === 'ATIVA');
  const done = (data ?? []).filter((s) => s.atStatus === 'FINALIZADA');
  const old = active.filter((s) => s.lastDocDate && s.lastDocDate.slice(0, 4) < year);
  return (
    <>
      <FinHead title="🏁 Finalização de séries" sub="Comunica à AT o último número emitido; a série deixa de poder emitir documentos" />
      <EnvNote />
      {old.length > 0 && (
        <div className="alert warn">
          {old.length} série(s) sem documentos este ano: {old.map((s) => `${s.documentType} ${s.code}`).join(', ')}. Se já não vão ser usadas, finalize-as.
        </div>
      )}
      <h3>Séries ativas</h3>
      <DataTable
        rows={data ? active : undefined}
        empty="Não há séries ativas."
        columns={[
          { h: 'Tipo', r: typeLabel },
          { h: 'Série', r: (s: S) => <strong>{s.code}</strong> },
          { h: 'Código de validação', r: (s: S) => <code>{s.validationCode}</code> },
          { h: 'Último n.º emitido', r: (s: S) => (s.nextNumber > s.startNumber ? s.nextNumber - 1 : '—'), num: true },
          { h: 'Último documento', r: (s: S) => s.lastDocDate ?? '' },
          {
            h: '',
            r: (s: S) =>
              can('ADMIN') ? (
                <button className="btn small" onClick={() => setFin({ ...s, justification: '' })}>
                  🏁 Finalizar
                </button>
              ) : null,
          },
        ]}
      />
      <h3 className="mt">Finalizadas</h3>
      <DataTable
        rows={data ? done : undefined}
        empty="Ainda não há séries finalizadas."
        columns={[
          { h: 'Tipo', r: typeLabel },
          { h: 'Série', r: (s: S) => <strong>{s.code}</strong> },
          { h: 'Código de validação', r: (s: S) => <code>{s.validationCode}</code> },
          { h: 'Último n.º', r: (s: S) => s.finalLastNumber, num: true },
          { h: 'Finalizada em', r: (s: S) => dt(s.finalizedAt) },
          { h: 'Justificação', r: (s: S) => s.finalJustification ?? '' },
        ]}
      />
      {fin && (
        <Modal
          title={`Finalizar a série ${fin.documentType} ${fin.code}`}
          onClose={() => setFin(null)}
          footer={
            <button
              className="btn danger"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await post(`/series/${fin.id}/finalize`, { justification: fin.justification });
                  refresh();
                  setFin(null);
                }, 'Série finalizada')
              }
            >
              Finalizar
            </button>
          }
        >
          <p>
            Último número emitido: <strong>{fin.nextNumber > fin.startNumber ? fin.nextNumber - 1 : 'nenhum'}</strong>. Depois de finalizada, a série não emite mais documentos e
            não pode ser reaberta. Confirme que existe outra série ativa para o tipo {fin.documentType}.
          </p>
          <Field label={fin.nextNumber > fin.startNumber ? 'Justificação (opcional)' : 'Justificação (obrigatória: a série não tem documentos)'}>
            <textarea rows={2} value={fin.justification} onChange={(e) => setFin({ ...fin, justification: e.target.value })} />
          </Field>
        </Modal>
      )}
    </>
  );
}

// ───────────── Histórico de comunicações ─────────────
export function SeriesHistory() {
  const nav = useNavigate();
  const { data } = useQuery<S[]>({ queryKey: ['series-events'], queryFn: () => get('/series/events') });
  const [open, setOpen] = useState<S | null>(null);
  const show = async (e: S) => setOpen(await get(`/series/events/${e.id}`));
  return (
    <>
      <FinHead title="🗂️ Histórico de comunicações" sub="Todos os pedidos ao webservice de séries da AT, com a resposta recebida">
        <button className="btn" onClick={() => nav('/configuracao?tab=at')}>
          ⚙️ Ligação à AT
        </button>
      </FinHead>
      <DataTable
        rows={data}
        exportTitle="Histórico de comunicações de séries"
        empty="Ainda não houve comunicações."
        onRow={show}
        columns={[
          { h: 'Data', r: (e: S) => dt(e.createdAt) },
          { h: 'Operação', r: (e: S) => ACTIONS[e.action] ?? e.action },
          { h: 'Série', r: (e: S) => (e.series ? `${e.documentType} ${e.series}` : '—') },
          { h: 'Ambiente', r: (e: S) => ENVS[e.environment] ?? e.environment },
          {
            h: 'Resultado',
            r: (e: S) => (
              <Badge color={e.status === 'OK' ? 'green' : e.status === 'ERRO' ? 'red' : 'blue'} label={e.status === 'SIMULADO' ? 'Simulado' : e.status === 'OK' ? 'OK' : 'Erro'} />
            ),
          },
          { h: 'Código', r: (e: S) => e.code },
          { h: 'Mensagem', r: (e: S) => e.message },
        ]}
      />
      {open && (
        <Modal wide title={`${ACTIONS[open.action] ?? open.action} · ${dt(open.createdAt)}`} onClose={() => setOpen(null)}>
          <p>
            <strong>{open.message}</strong>
          </p>
          {open.request && (
            <>
              <h4>Pedido enviado</h4>
              <pre className="xml">{open.request}</pre>
            </>
          )}
          {open.response && (
            <>
              <h4>Resposta da AT</h4>
              <pre className="xml">{open.response}</pre>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
