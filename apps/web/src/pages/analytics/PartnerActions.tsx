import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, openFile, post, put, qs } from '../../lib/api';
import { dmy } from '../../lib/format';
import { Badge, Empty, Field, Modal, PageHead, useAction } from '../../components/ui';
import { readBase64 } from '../../components/ClientFiles';
import { PdfImport, PresentationModal } from './PartnerPdf';

export const KIND_ICON: Record<string, string> = {
  Promoção: '🏷️',
  Oferta: '🎁',
  Desconto: '💸',
  Ativação: '⚡',
  Lançamento: '🚀',
  Incentivo: '🏆',
  Evento: '🎉',
  Outro: '📣',
};
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const thisMonth = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Lisbon' }).slice(0, 7);
export const monthName = (ym: string) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} de ${ym.slice(0, 4)}` : '');
export const shiftMonth = (ym: string, k: number) => {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + k, 1));
  return d.toISOString().slice(0, 7);
};
export const period = (a: any) =>
  a.startDate || a.endDate ? `${a.startDate ? dmy(a.startDate) : '…'} a ${a.endDate ? dmy(a.endDate) : '…'}` : `Todo o mês de ${monthName(a.month)}`;

/** Escolha do mês: ◀ mês ▶, com a mesma altura nos três (iPad incluído) */
export function MonthNav({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  return (
    <div className="fb-item">
      Mês
      <div className="month-nav">
        <button type="button" onClick={() => onChange(shiftMonth(value, -1))} aria-label="Mês anterior">
          ◀
        </button>
        <input type="month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} aria-label="Mês" />
        <button type="button" onClick={() => onChange(shiftMonth(value, 1))} aria-label="Mês seguinte">
          ▶
        </button>
      </div>
    </div>
  );
}

/** Texto pronto a enviar aos clientes (WhatsApp, email) com as ações escolhidas */
function clientText(items: any[], month: string) {
  const lines = [`Novidades de ${monthName(month)}:`, ''];
  for (const a of items) {
    lines.push(`${KIND_ICON[a.kind] ?? '📣'} ${a.partnerName} — ${a.title}`);
    if (a.presentation?.headline) lines.push(`   ${a.presentation.headline}`);
    lines.push(`   ${period(a)}`);
    if (a.products) lines.push(`   Artigos: ${a.products}`);
    if (a.description) lines.push(`   ${a.description}`);
    lines.push('');
  }
  lines.push('Fale connosco para encomendar.');
  return lines.join('\n');
}

/** Ações comerciais dos parceiros: promoções, ofertas, lançamentos, incentivos e eventos de cada mês. */
export function PartnerActions() {
  const qc = useQueryClient();
  const { run } = useAction();
  const [month, setMonth] = useState(() => new URLSearchParams(location.search).get('month') || thisMonth());
  const [partnerId, setPartnerId] = useState('');
  const [edit, setEdit] = useState<any | null>(null);
  const [share, setShare] = useState(false);
  const [pdf, setPdf] = useState(false);
  const [show, setShow] = useState<string | null>(null);
  const [gen, setGen] = useState<string | null>(null);
  const { data: opts } = useQuery({ queryKey: ['an-options'], queryFn: () => get('/analytics/options') });
  const { data } = useQuery({ queryKey: ['partner-actions', month, partnerId], queryFn: () => get('/partner-actions' + qs({ month, partnerId })) });
  const items: any[] = data?.items ?? [];
  const partners: any[] = opts?.partners ?? [];
  const refresh = () => qc.invalidateQueries({ queryKey: ['partner-actions'] });
  const groups = [...new Set(items.map((a) => a.partnerName))];
  return (
    <>
      <PageHead title="📣 Ações dos parceiros" sub="Promoções, ofertas, ativações, lançamentos, incentivos e eventos de cada parceiro, mês a mês">
        <button className="btn" onClick={() => setShare(true)} disabled={!items.length}>
          📋 Enviar a clientes
        </button>
        <button className="btn" onClick={() => setEdit({ month, partnerId: partnerId || partners[0]?.id || '', kind: 'Promoção' })} disabled={!partners.length}>
          + Nova ação
        </button>
        <button
          className="btn primary"
          onClick={() => setPdf(true)}
          disabled={!partners.length || data?.aiAvailable === false}
          title={data?.aiAvailable === false ? 'Precisa da chave da API Claude (ANTHROPIC_API_KEY) no servidor' : undefined}
        >
          📄 Ler PDF do parceiro
        </button>
      </PageHead>
      <div className="card filter-bar">
        <MonthNav value={month} onChange={setMonth} />
        <label className="fb-item">
          Parceiro
          <select value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
            <option value="">Todos os parceiros</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!partners.length ? (
        <div className="card">
          <Empty>Ainda não há parceiros. Marque um fornecedor como parceiro (Compras › Fornecedores) para registar as suas ações.</Empty>
        </div>
      ) : !items.length ? (
        <div className="card">
          <Empty>Sem ações registadas para {monthName(month)}. Registe-as com «+ Nova ação».</Empty>
        </div>
      ) : (
        groups.map((g) => (
          <div className="card" key={g}>
            <h3 style={{ marginTop: 0 }}>{g}</h3>
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
              {items
                .filter((a) => a.partnerName === g)
                .map((a) => (
                  <div key={a.id} className="card" style={{ margin: 0, borderLeft: '4px solid var(--accent, #6a7d1e)' }}>
                    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'start' }}>
                      <strong>
                        {KIND_ICON[a.kind] ?? '📣'} {a.title}
                      </strong>
                      <Badge label={a.kind} />
                    </div>
                    <div className="muted" style={{ marginTop: 4 }}>
                      📅 {period(a)}
                    </div>
                    {a.presentation?.headline && (
                      <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: 'linear-gradient(135deg, #2f3a1a, #6a7d1e)', color: '#fff', fontWeight: 600 }}>
                        {a.presentation.headline}
                      </div>
                    )}
                    {a.products && <div style={{ marginTop: 6 }}>🍷 {a.products}</div>}
                    {a.description && <div style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{a.description}</div>}
                    <div className="row" style={{ marginTop: 10, gap: 6 }}>
                      {a.presentation ? (
                        <button className="btn small primary" onClick={() => setShow(a.id)}>
                          🎯 Apresentação e segmentos
                        </button>
                      ) : (
                        data?.aiAvailable && (
                          <button
                            className="btn small"
                            disabled={gen === a.id}
                            onClick={() => {
                              setGen(a.id);
                              run(() => post(`/partner-actions/${a.id}/presentation`, {}).then(refresh), 'Apresentação preparada').finally(() => setGen(null));
                            }}
                          >
                            {gen === a.id ? 'A preparar…' : '✨ Preparar apresentação'}
                          </button>
                        )
                      )}
                      {a.hasAttachment && (
                        <button className="btn small" onClick={() => run(() => openFile(`/partner-actions/${a.id}/file`))}>
                          📎 {a.attachmentName}
                        </button>
                      )}
                      <button className="btn small" onClick={() => setEdit(a)}>
                        Editar
                      </button>
                      <button
                        className="btn small danger"
                        onClick={() => confirm(`Apagar a ação «${a.title}»?`) && run(() => del(`/partner-actions/${a.id}`).then(refresh), 'Ação apagada')}
                      >
                        Apagar
                      </button>
                    </div>
                    {a.createdByName && (
                      <div className="muted small" style={{ marginTop: 6 }}>
                        Registada por {a.createdByName}
                      </div>
                    )}
                  </div>
                ))}
            </div>
          </div>
        ))
      )}
      {edit && <ActionForm initial={edit} partners={partners} kinds={data?.kinds ?? Object.keys(KIND_ICON)} onClose={() => setEdit(null)} onSaved={refresh} />}
      {pdf && <PdfImport partners={partners} month={month} onClose={() => setPdf(false)} onSaved={refresh} />}
      {show && items.find((x) => x.id === show) && (
        <PresentationModal a={items.find((x) => x.id === show)} aiAvailable={!!data?.aiAvailable} onClose={() => setShow(null)} onRegenerated={refresh} />
      )}
      {share && <ShareModal items={items} month={month} onClose={() => setShare(false)} />}
    </>
  );
}

function ActionForm({ initial, partners, kinds, onClose, onSaved }: { initial: any; partners: any[]; kinds: string[]; onClose: () => void; onSaved: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState<any>({ title: '', description: '', products: '', startDate: '', endDate: '', ...initial });
  const [file, setFile] = useState<File | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const set = (k: string, v: any) => setF((o: any) => ({ ...o, [k]: v }));
  const save = () =>
    run(async () => {
      const body: any = {
        partnerId: f.partnerId,
        month: f.month,
        kind: f.kind,
        title: f.title,
        description: f.description,
        products: f.products,
        startDate: f.startDate || null,
        endDate: f.endDate || null,
      };
      if (file) Object.assign(body, { attachmentName: file.name, attachmentMime: file.type || 'application/octet-stream', attachmentData: await readBase64(file) });
      else if (removeFile) body.attachmentData = '';
      if (f.id) await put(`/partner-actions/${f.id}`, body);
      else await post('/partner-actions', body);
      onSaved();
      onClose();
    }, 'Ação guardada');
  return (
    <Modal
      title={f.id ? 'Editar ação do parceiro' : 'Nova ação do parceiro'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" onClick={save} disabled={busy || !f.title?.trim() || !f.partnerId || !f.month}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Parceiro" className="span-2">
          <select value={f.partnerId} onChange={(e) => set('partnerId', e.target.value)}>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tipo">
          <select value={f.kind} onChange={(e) => set('kind', e.target.value)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {KIND_ICON[k] ?? ''} {k}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Título" className="span-full">
          <input value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Ex.: Leve 6 pague 5 no Reserva tinto" maxLength={200} />
        </Field>
        <Field label="Mês">
          <input type="month" value={f.month} onChange={(e) => set('month', e.target.value)} />
        </Field>
        <Field label="Início">
          <input type="date" value={f.startDate ?? ''} onChange={(e) => set('startDate', e.target.value)} />
        </Field>
        <Field label="Fim">
          <input type="date" value={f.endDate ?? ''} onChange={(e) => set('endDate', e.target.value)} />
        </Field>
        <Field label="Artigos abrangidos" className="span-full">
          <input value={f.products} onChange={(e) => set('products', e.target.value)} placeholder="Ex.: Gama Reserva 75cl, Espumante Bruto" />
        </Field>
        <Field label="Condições e descrição" className="span-full">
          <textarea
            rows={4}
            value={f.description}
            onChange={(e) => set('description', e.target.value)}
            placeholder="Mecânica da ação, mínimos, clientes abrangidos, como se reporta ao parceiro…"
          />
        </Field>
        <Field label="Anexo (folheto, tabela, regulamento)" className="span-full">
          <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          {f.hasAttachment && !file && (
            <label className="row" style={{ gap: 6, marginTop: 4 }}>
              <input type="checkbox" checked={removeFile} onChange={(e) => setRemoveFile(e.target.checked)} style={{ width: 'auto' }} /> Retirar o anexo atual ({f.attachmentName})
            </label>
          )}
        </Field>
      </div>
    </Modal>
  );
}

function ShareModal({ items, month, onClose }: { items: any[]; month: string; onClose: () => void }) {
  const { run } = useAction();
  const [sel, setSel] = useState<Set<string>>(new Set(items.map((a) => a.id)));
  const text = clientText(
    items.filter((a) => sel.has(a.id)),
    month,
  );
  const toggle = (id: string) => setSel((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  return (
    <Modal
      title={`📋 Enviar a clientes · ${monthName(month)}`}
      onClose={onClose}
      wide
      footer={
        <>
          <a className="btn" href={`mailto:?subject=${encodeURIComponent(`Novidades de ${monthName(month)}`)}&body=${encodeURIComponent(text)}`}>
            ✉️ Email
          </a>
          <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
            💬 WhatsApp
          </a>
          <button className="btn primary" onClick={() => run(() => navigator.clipboard.writeText(text), 'Texto copiado')} disabled={!sel.size}>
            Copiar texto
          </button>
        </>
      }
    >
      <div className="muted">Escolha as ações a incluir. O texto fica pronto a colar numa mensagem ou email aos clientes.</div>
      <div style={{ margin: '10px 0', display: 'grid', gap: 4 }}>
        {items.map((a) => (
          <label key={a.id} className="row" style={{ gap: 6 }}>
            <input type="checkbox" checked={sel.has(a.id)} onChange={() => toggle(a.id)} style={{ width: 'auto' }} />
            {KIND_ICON[a.kind] ?? '📣'} {a.partnerName} — {a.title}
          </label>
        ))}
      </div>
      <textarea readOnly rows={12} value={text} style={{ width: '100%', fontFamily: 'inherit' }} />
    </Modal>
  );
}
