import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, post, qs } from '../../lib/api';
import { Badge, Empty, Field, Modal, useAction } from '../../components/ui';
import { readBase64 } from '../../components/ClientFiles';
import { toExcel } from '../../lib/exportTable';
import { dmy as fmtDate } from '../../lib/format';
import { KIND_ICON, monthName, period } from './PartnerActions';

const MAX_MB = 8;
const waLink = (text: string, phone?: string) => {
  const p = String(phone ?? '').replace(/\D/g, '');
  const n = p.length === 9 ? `351${p}` : p;
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
};

/** Texto completo da apresentação (para copiar ou partilhar com a equipa) */
function presentationText(a: any) {
  const p = a.presentation;
  const L = [`${KIND_ICON[a.kind] ?? '📣'} ${a.partnerName ?? ''} — ${a.title}`, p.headline, '', p.pitch, ''];
  p.highlights?.forEach((h: string) => L.push(`• ${h}`));
  L.push('', `Período: ${period(a)}`, `Condições: ${p.conditions}`);
  if (p.urgency) L.push(`⏰ ${p.urgency}`);
  for (const s of p.segments ?? []) L.push('', `▸ ${s.segment}: ${s.argument}`, `  Artigos: ${s.suggestedProducts}`, `  Encomenda sugerida: ${s.suggestedOrder}`);
  return L.join('\n');
}

/**
 * Ler o PDF do parceiro: o Claude separa as ações e prepara a apresentação de venda e as sugestões
 * por segmento. O utilizador revê, corrige e grava (o PDF fica anexado a cada ação).
 */
export function PdfImport({ partners, month, onClose, onSaved }: { partners: any[]; month: string; onClose: () => void; onSaved: () => void }) {
  const { run, busy } = useAction();
  const [file, setFile] = useState<File | null>(null);
  const [partnerId, setPartnerId] = useState('');
  const [mon, setMon] = useState(month);
  const [res, setRes] = useState<any | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const read = () =>
    run(
      async () => {
        if (!file) return;
        if (file.size > MAX_MB * 1048576) throw new Error(`O ficheiro tem mais de ${MAX_MB} MB`);
        const r = await post<any>('/partner-actions/read', {
          mediaType: file.type || 'application/pdf',
          data: await readBase64(file),
          name: file.name,
          partnerId: partnerId || null,
          month: mon,
        });
        setRes(r);
        setPartnerId(r.partnerId ?? partnerId);
        setSel(new Set(r.actions.map((_: any, i: number) => i)));
        return r;
      },
      (r: any) => (r?.actions?.length ? `${r.actions.length} ${r.actions.length === 1 ? 'ação lida' : 'ações lidas'}` : 'Não foram encontradas ações no documento'),
    );
  const setAction = (i: number, k: string, v: any) => setRes((o: any) => ({ ...o, actions: o.actions.map((a: any, j: number) => (j === i ? { ...a, [k]: v } : a)) }));
  const save = async () => {
    if (!file || !res || !partnerId) return;
    setSaving(true);
    const data = await readBase64(file);
    const chosen = res.actions.filter((_: any, i: number) => sel.has(i));
    const ok = await run(
      async () => {
        for (const a of chosen)
          await post('/partner-actions', {
            partnerId,
            month: a.month,
            kind: a.kind,
            title: a.title,
            description: a.description,
            products: a.products,
            startDate: a.startDate || null,
            endDate: a.endDate || null,
            attachmentName: file.name,
            attachmentMime: file.type || 'application/pdf',
            attachmentData: data,
            presentation: a.presentation,
            source: 'pdf',
          });
        return true;
      },
      `${chosen.length} ${chosen.length === 1 ? 'ação gravada' : 'ações gravadas'}`,
    );
    setSaving(false);
    if (ok) {
      onSaved();
      onClose();
    }
  };
  return (
    <Modal
      title="📄 Ler PDF do parceiro"
      onClose={onClose}
      wide
      footer={
        res ? (
          <>
            <button className="btn" onClick={() => setRes(null)} disabled={saving}>
              Ler outro
            </button>
            <button className="btn primary" onClick={save} disabled={saving || !sel.size || !partnerId}>
              {saving ? 'A gravar…' : `Gravar ${sel.size} ${sel.size === 1 ? 'ação' : 'ações'}`}
            </button>
          </>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn primary" onClick={read} disabled={busy || !file}>
              {busy ? 'A ler o PDF… (pode demorar 1 minuto)' : 'Ler e preparar apresentação'}
            </button>
          </>
        )
      }
    >
      <div className="form-grid">
        <Field label="Parceiro">
          <select value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
            <option value="">{res ? '— escolha o parceiro —' : 'Detetar pelo documento'}</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        {!res && (
          <>
            <Field label="Mês (se o PDF não tiver datas)">
              <input type="month" value={mon} onChange={(e) => e.target.value && setMon(e.target.value)} />
            </Field>
            <Field label="PDF ou fotografia do folheto" className="span-full">
              <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </Field>
          </>
        )}
      </div>
      {!res && (
        <p className="muted">
          O documento é lido automaticamente: cada ação é separada (tipo, condições, artigos e datas) e transformada numa apresentação de venda, com argumentos, artigos e encomenda
          sugerida para cada segmento de cliente. Revê tudo antes de gravar.
        </p>
      )}
      {res && !partnerId && (
        <div className="card" style={{ borderLeft: '4px solid #d9a400' }}>
          O documento é de <strong>{res.partnerName ?? 'parceiro desconhecido'}</strong>
          {res.partnerTaxId ? ` (NIF ${res.partnerTaxId})` : ''}, que não foi encontrado nos parceiros. Escolha o parceiro acima.
        </div>
      )}
      {res &&
        (res.actions.length ? (
          res.actions.map((a: any, i: number) => (
            <div key={i} className="card" style={{ opacity: sel.has(i) ? 1 : 0.55 }}>
              <label className="row" style={{ gap: 8 }}>
                <input
                  type="checkbox"
                  style={{ width: 'auto' }}
                  checked={sel.has(i)}
                  onChange={() => setSel((s) => (s.has(i) ? new Set([...s].filter((x) => x !== i)) : new Set([...s, i])))}
                />
                <strong>
                  {KIND_ICON[a.kind] ?? '📣'} {a.presentation?.headline || a.title}
                </strong>
              </label>
              <div className="form-grid" style={{ marginTop: 8 }}>
                <Field label="Título" className="span-2">
                  <input value={a.title} onChange={(e) => setAction(i, 'title', e.target.value)} maxLength={200} />
                </Field>
                <Field label="Tipo">
                  <select value={a.kind} onChange={(e) => setAction(i, 'kind', e.target.value)}>
                    {Object.keys(KIND_ICON).map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Início">
                  <input type="date" value={a.startDate ?? ''} onChange={(e) => setAction(i, 'startDate', e.target.value)} />
                </Field>
                <Field label="Fim">
                  <input type="date" value={a.endDate ?? ''} onChange={(e) => setAction(i, 'endDate', e.target.value)} />
                </Field>
                <Field label="Mês">
                  <input type="month" value={a.month} onChange={(e) => setAction(i, 'month', e.target.value)} />
                </Field>
                <Field label="Artigos" className="span-full">
                  <input value={a.products} onChange={(e) => setAction(i, 'products', e.target.value)} />
                </Field>
                <Field label="Condições" className="span-full">
                  <textarea rows={3} value={a.description} onChange={(e) => setAction(i, 'description', e.target.value)} />
                </Field>
              </div>
              {a.presentation && <PresentationBody a={{ ...a, partnerName: partners.find((p) => p.id === partnerId)?.name ?? res.partnerName }} compact />}
            </div>
          ))
        ) : (
          <Empty>Não foram encontradas ações comerciais neste documento.</Empty>
        ))}
    </Modal>
  );
}

/** Apresentação de venda: frase de abertura, argumento, destaques, condições e sugestões por segmento */
function PresentationBody({ a, compact, actionId }: { a: any; compact?: boolean; actionId?: string }) {
  const p = a.presentation;
  const [seg, setSeg] = useState<string>(p.segments?.[0]?.segment ?? '');
  const s = p.segments?.find((x: any) => x.segment === seg);
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ background: 'linear-gradient(135deg, #2f3a1a, #6a7d1e)', color: '#fff', borderRadius: 10, padding: compact ? '12px 14px' : '18px 20px' }}>
        <div style={{ fontSize: compact ? 18 : 24, fontWeight: 700, lineHeight: 1.2 }}>{p.headline}</div>
        <div style={{ marginTop: 8, opacity: 0.95 }}>{p.pitch}</div>
        {p.urgency && (
          <div style={{ marginTop: 10, display: 'inline-block', background: '#f47230', borderRadius: 999, padding: '3px 10px', fontSize: 13, fontWeight: 600 }}>⏰ {p.urgency}</div>
        )}
      </div>
      <div className="row" style={{ gap: 6, marginTop: 10 }}>
        {p.pay && p.get && <Badge color="green" label={`Pague ${p.pay}, leve ${p.get} · ${p.get - p.pay} oferta por cada ${p.get}`} />}
        {p.channels?.map((c: string) => (
          <Badge key={c} label={c} />
        ))}
        {p.limitPerCustomer && <Badge color="orange" label={`Máx. ${p.limitPerCustomer} un. por referência e NIF`} />}
      </div>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', marginTop: 12 }}>
        <div>
          <strong>Destaques</strong>
          <ul style={{ margin: '6px 0', paddingLeft: 18 }}>
            {p.highlights?.map((h: string, i: number) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
        <div>
          <strong>Condições</strong>
          <div style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{p.conditions}</div>
          <div className="muted small" style={{ marginTop: 6 }}>
            📅 {period(a)}
          </div>
          {!!p.excluded?.length && (
            <div className="small" style={{ marginTop: 6 }}>
              🚫 <strong>Excluídos:</strong> {p.excluded.join(', ')}
            </div>
          )}
          {p.claim && (
            <div className="small" style={{ marginTop: 6 }}>
              🧾 <strong>Regularização:</strong> {p.claim}
            </div>
          )}
        </div>
      </div>
      {!!p.segments?.length && (
        <>
          <strong style={{ display: 'block', marginTop: 12 }}>🎯 Sugestão por tipo de cliente</strong>
          <div className="tabs" style={{ marginTop: 6 }}>
            {p.segments.map((x: any) => (
              <button key={x.segment} className={x.segment === seg ? 'active' : ''} onClick={() => setSeg(x.segment)}>
                {x.segment}
              </button>
            ))}
          </div>
          {s && <SegmentCard s={s} actionId={actionId} />}
        </>
      )}
    </div>
  );
}

function SegmentCard({ s, actionId }: { s: any; actionId?: string }) {
  const { run } = useAction();
  const [show, setShow] = useState(false);
  const { data: targets } = useQuery({
    queryKey: ['pa-targets', actionId, s.segment],
    queryFn: () => get<any[]>(`/partner-actions/${actionId}/targets` + qs({ segment: s.segment })),
    enabled: !!actionId,
  });
  const buyers = targets?.filter((t) => t.buysPartner).length ?? 0;
  return (
    <div className="card" style={{ margin: '8px 0 0' }}>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        <div>
          <div className="muted small">Porque interessa</div>
          <div>{s.why}</div>
          <div className="muted small" style={{ marginTop: 8 }}>
            Argumento de venda
          </div>
          <div>
            <strong>{s.argument}</strong>
          </div>
        </div>
        <div>
          <div className="muted small">Artigos a propor</div>
          <div>🍷 {s.suggestedProducts}</div>
          <div className="muted small" style={{ marginTop: 8 }}>
            Encomenda sugerida
          </div>
          <div>📦 {s.suggestedOrder}</div>
        </div>
      </div>
      <div className="muted small" style={{ marginTop: 10 }}>
        Mensagem para enviar
      </div>
      <div style={{ background: '#f3f5ec', borderRadius: 8, padding: '8px 10px', whiteSpace: 'pre-wrap' }}>{s.message}</div>
      <div className="row" style={{ marginTop: 8, gap: 6 }}>
        <button className="btn small" onClick={() => run(() => navigator.clipboard.writeText(s.message), 'Mensagem copiada')}>
          Copiar mensagem
        </button>
        <a className="btn small" href={waLink(s.message)} target="_blank" rel="noreferrer">
          💬 WhatsApp
        </a>
        {actionId && targets && (
          <button className="btn small" onClick={() => setShow(!show)}>
            👥 {targets.length} clientes {s.segment} · {buyers} já compram o parceiro
          </button>
        )}
      </div>
      {show && targets && (
        <div className="table-wrap" style={{ marginTop: 8, maxHeight: 320, overflow: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Localidade</th>
                <th>Parceiro</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {targets.map((t) => (
                <tr key={t.id}>
                  <td>
                    <a href={`/clientes/${t.id}`}>{t.name}</a>
                  </td>
                  <td>{t.city}</td>
                  <td>
                    {t.excluded ? (
                      <Badge color="red" label={`Excluído (${t.excluded})`} />
                    ) : t.buysPartner ? (
                      <Badge color="green" label="Já compra" />
                    ) : (
                      <Badge color="orange" label="Oportunidade" />
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {t.phone && (
                      <a className="btn small" href={waLink(s.message, t.phone)} target="_blank" rel="noreferrer">
                        💬
                      </a>
                    )}
                    {t.email && (
                      <a className="btn small" href={`mailto:${t.email}?body=${encodeURIComponent(s.message)}`}>
                        ✉️
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Janela da apresentação de uma ação gravada */
export function PresentationModal({ a, onClose, onRegenerated, aiAvailable }: { a: any; onClose: () => void; onRegenerated: () => void; aiAvailable: boolean }) {
  const { run, busy } = useAction();
  const [tab, setTab] = useState<'pres' | 'sell'>('pres');
  return (
    <Modal
      title={`🎯 ${a.partnerName} — ${a.title}`}
      onClose={onClose}
      wide
      footer={
        <>
          {aiAvailable && (
            <button className="btn" disabled={busy} onClick={() => run(() => post(`/partner-actions/${a.id}/presentation`, {}).then(onRegenerated), 'Apresentação refeita')}>
              {busy ? 'A preparar…' : '↻ Refazer apresentação'}
            </button>
          )}
          <button className="btn primary" onClick={() => run(() => navigator.clipboard.writeText(presentationText(a)), 'Apresentação copiada')}>
            Copiar apresentação
          </button>
        </>
      }
    >
      <div className="tabs">
        <button className={tab === 'pres' ? 'active' : ''} onClick={() => setTab('pres')}>
          🎯 Apresentação e segmentos
        </button>
        <button className={tab === 'sell' ? 'active' : ''} onClick={() => setTab('sell')}>
          🧾 Sell-out para regularização
        </button>
      </div>
      {tab === 'pres' ? <PresentationBody a={a} actionId={a.id} /> : <Sellout a={a} />}
      <div className="muted small" style={{ marginTop: 10 }}>
        Mês: {monthName(a.month)}
      </div>
    </Modal>
  );
}

/** Listagem de sell-out da ação (vendas com cliente e data), para enviar ao parceiro e regularizar as ofertas */
function Sellout({ a }: { a: any }) {
  const { run } = useAction();
  const { data: d } = useQuery({ queryKey: ['pa-sellout', a.id], queryFn: () => get<any>(`/partner-actions/${a.id}/sellout`) });
  if (!d) return <div className="muted">A carregar…</div>;
  const n = (v: number) => v.toLocaleString('pt-PT', { maximumFractionDigits: 2 });
  const warn = d.lines.filter((l: any) => l.excluded || l.overLimit || l.noNif).length;
  const exportXlsx = () =>
    run(
      () =>
        toExcel({
          title: `Sell-out ${a.partnerName} — ${a.title}`,
          subtitle: `${fmtDate(d.from)} a ${fmtDate(d.to)}`,
          headers: [
            'Data',
            'Documento',
            'NIF',
            'Cliente',
            'Estabelecimento',
            'Segmento',
            'Código',
            'Artigo',
            'Unid. pagas',
            'Unid. oferecidas',
            ...(d.pay ? ['Oferta pela mecânica'] : []),
            'Observações',
          ],
          numeric: [false, false, false, false, false, false, false, false, true, true, ...(d.pay ? [true] : []), false],
          rows: d.lines.map((l: any) => [
            fmtDate(l.date),
            l.document,
            l.nif,
            l.customer,
            l.site,
            l.segment,
            l.code,
            l.product,
            n(l.paid),
            n(l.offered),
            ...(d.pay ? [l.due === null ? '' : n(l.due)] : []),
            [l.excluded && `Possível excluído (${l.excluded})`, l.overLimit && `Acima do limite de ${d.limit} por NIF`, l.noNif && 'Sem NIF'].filter(Boolean).join('; '),
          ]),
        } as any),
      'Excel gerado',
    );
  return (
    <div>
      <div className="row" style={{ gap: 16, flexWrap: 'wrap', margin: '6px 0 10px' }}>
        <div>
          <div className="muted small">Período</div>
          <strong>
            {fmtDate(d.from)} a {fmtDate(d.to)}
          </strong>
        </div>
        <div>
          <div className="muted small">Clientes</div>
          <strong>{d.totals.customers}</strong>
        </div>
        <div>
          <div className="muted small">Unid. pagas</div>
          <strong>{n(d.totals.paid)}</strong>
        </div>
        <div>
          <div className="muted small">Unid. oferecidas</div>
          <strong>{n(d.totals.offered)}</strong>
        </div>
        {d.pay && (
          <div>
            <div className="muted small">Oferta pela mecânica ({`P${d.pay}L${d.get}`})</div>
            <strong>{n(d.totals.due)}</strong>
          </div>
        )}
        <button className="btn primary" style={{ marginLeft: 'auto' }} onClick={exportXlsx} disabled={!d.lines.length}>
          ⬇️ Excel para o parceiro
        </button>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {d.byCodes ? `Artigos da ação: ${d.codes.join(', ')}.` : 'Os artigos da ação não foram associados ao catálogo: mostra todos os artigos deste parceiro.'} {d.claim ?? ''}
        {warn > 0 && ` ⚠️ ${warn} linha(s) a rever antes de enviar.`}
      </p>
      {d.lines.length ? (
        <div className="table-wrap" style={{ maxHeight: 380, overflow: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Documento</th>
                <th>Cliente</th>
                <th>Artigo</th>
                <th className="num">Pagas</th>
                <th className="num">Oferta</th>
                {d.pay && <th className="num">Devida</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l: any, i: number) => (
                <tr key={i} className={l.excluded || l.overLimit ? 'row-warn' : ''}>
                  <td>{fmtDate(l.date)}</td>
                  <td>{l.document}</td>
                  <td>
                    {l.customer}
                    <div className="muted small">
                      {l.nif || 'sem NIF'}
                      {l.site ? ` · ${l.site}` : ''}
                    </div>
                  </td>
                  <td>
                    {l.product}
                    <div className="muted small">{l.code}</div>
                  </td>
                  <td className="num">{n(l.paid)}</td>
                  <td className="num">{n(l.offered)}</td>
                  {d.pay && (
                    <td className="num" style={{ color: l.due !== null && l.offered > l.due ? '#b42318' : undefined }}>
                      {l.due === null ? '' : n(l.due)}
                    </td>
                  )}
                  <td>
                    {l.excluded && <Badge color="red" label="Excluído?" />}
                    {l.overLimit && <Badge color="orange" label="Acima do limite" />}
                    {l.noNif && <Badge color="orange" label="Sem NIF" />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Ainda não há vendas dos artigos desta ação no período.</Empty>
      )}
    </div>
  );
}
