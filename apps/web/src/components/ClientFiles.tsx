import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { del, get, openFile, post, put, qs } from '../lib/api';
import { dmy, eur, today } from '../lib/format';
import { Badge, DataTable, Field, Modal, ProductPicker, type ProductRef, useAction } from './ui';

/** Dono da pasta: um cliente ou um prospeto */
export type Owner = { customerId?: string; leadId?: string };

const MAX_MB = 15;
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Lê o ficheiro escolhido como base64 (sem o prefixo data:) */
function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error('Não foi possível ler o ficheiro'));
    r.readAsDataURL(file);
  });
}

// ───────────── Pasta de documentos (anexos) ─────────────
export function Attachments({ owner, folder, title, hint }: { owner: Owner; folder: 'documentos' | 'propostas'; title?: string; hint?: string }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const key = ['attachments', owner.customerId ?? owner.leadId, folder];
  const { data } = useQuery({ queryKey: key, queryFn: () => get('/attachments' + qs({ ...owner, folder })) });
  const [description, setDescription] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['attachments'] });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const f of Array.from(files)) {
      if (f.size > MAX_MB * 1048576) {
        await run(() => Promise.reject(new Error(`${f.name}: ficheiro com mais de ${MAX_MB} MB`)));
        continue;
      }
      await run(
        async () =>
          post('/attachments', {
            ...owner,
            folder,
            name: f.name,
            mimeType: f.type || 'application/octet-stream',
            data: await readBase64(f),
            description,
            expiresAt: expiresAt || null,
          }),
        `${f.name} anexado`,
      );
    }
    setDescription('');
    setExpiresAt('');
    refresh();
  };

  return (
    <div className="card flush">
      <div className="card-pad">
        {title && <h2>{title}</h2>}
        {hint && <p className="muted small">{hint}</p>}
        <div className="row wrap" style={{ alignItems: 'flex-end' }}>
          <Field label="Descrição (opcional)" className="grow">
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={folder === 'documentos' ? 'Ex.: Certidão permanente do registo comercial' : 'Ex.: Proposta assinada pelo cliente'}
            />
          </Field>
          {folder === 'documentos' && (
            <Field label="Válido até (opcional)">
              <input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
            </Field>
          )}
          <label className={`btn primary file-btn${busy ? ' disabled' : ''}`}>
            📎 Anexar ficheiro
            <input type="file" multiple onChange={(e) => upload(e.target.files).finally(() => (e.target.value = ''))} />
          </label>
        </div>
        <p className="muted small">PDF, fotografias ou outros ficheiros até {MAX_MB} MB. No iPad pode escolher "Tirar fotografia" ou um ficheiro.</p>
      </div>
      <DataTable
        rows={data}
        empty="Pasta vazia."
        columns={[
          {
            h: 'Ficheiro',
            r: (a: any) => (
              <a href="#" onClick={(e) => (e.preventDefault(), run(() => openFile(`/attachments/${a.id}/file`)))}>
                {a.mimeType?.startsWith('image/') ? '🖼️' : a.mimeType === 'application/pdf' ? '📄' : '📎'} {a.name}
              </a>
            ),
          },
          { h: 'Descrição', r: (a: any) => a.description },
          {
            h: 'Validade',
            r: (a: any) =>
              a.expiresAt ? (
                <span style={{ color: a.expiresAt < today() ? 'var(--red)' : undefined }}>
                  {dmy(a.expiresAt)}
                  {a.expiresAt < today() ? ' · caducado' : ''}
                </span>
              ) : (
                ''
              ),
          },
          { h: 'Tamanho', num: true, r: (a: any) => kb(a.size) },
          {
            h: 'Anexado',
            r: (a: any) => (
              <span className="small">
                {dmy(a.createdAt?.slice(0, 10))} {a.uploadedBy && <span className="muted">· {a.uploadedBy}</span>}
              </span>
            ),
          },
          {
            h: '',
            w: 90,
            r: (a: any) => (
              <span className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                <button className="btn icon" title="Descarregar" onClick={() => run(() => openFile(`/attachments/${a.id}/file?download=1`, a.name))}>
                  ⬇
                </button>
                <button className="btn icon" title="Apagar" onClick={() => confirm(`Apagar ${a.name}?`) && run(() => del(`/attachments/${a.id}`), 'Anexo apagado').then(refresh)}>
                  🗑
                </button>
              </span>
            ),
          },
        ]}
      />
    </div>
  );
}

// ───────────── Propostas ─────────────
const PROPOSAL_COLORS: Record<string, string> = { Rascunho: 'orange', Enviada: 'blue', Aceite: 'green', Recusada: 'red' };
const STATUSES = ['Rascunho', 'Enviada', 'Aceite', 'Recusada'];

type PLine = {
  key: number;
  productId?: string | null;
  code: string;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  discount2Pct: string;
  taxPercentage: string;
};
let seq = 1;
const r2 = (v: number) => Math.round(v * 100 + Number.EPSILON) / 100;
const lineNet = (l: PLine) => {
  const gross = r2(Number(l.quantity || 0) * Number(l.unitPrice || 0));
  return r2((gross * (100 - Number(l.discountPct || 0)) * (100 - Number(l.discount2Pct || 0))) / 10000);
};

export function Proposals({ owner }: { owner: Owner }) {
  const qc = useQueryClient();
  const { run } = useAction();
  const { data } = useQuery({ queryKey: ['proposals', owner.customerId ?? owner.leadId], queryFn: () => get('/proposals' + qs(owner)) });
  const [editing, setEditing] = useState<any>(null);
  const [tpl, setTpl] = useState(false);

  const openNew = () => run(() => get('/proposals/draft' + qs(owner))).then((d) => d && setEditing(d));
  const openOne = (id: string) => run(() => get(`/proposals/${id}`)).then((d) => d && setEditing(d));

  return (
    <>
      <div className="card flush">
        <div className="card-pad row wrap" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 style={{ margin: 0 }}>Propostas comerciais</h2>
            <p className="muted small" style={{ margin: '4px 0 0' }}>
              Feitas a partir do formulário-tipo; geram um PDF para enviar ao cliente. Não têm valor fiscal.
            </p>
          </div>
          <div className="row">
            <button className="btn" onClick={() => setTpl(true)}>
              ✎ Formulário-tipo
            </button>
            <button className="btn primary" onClick={openNew}>
              + Nova proposta
            </button>
          </div>
        </div>
        <DataTable
          rows={data}
          empty="Ainda não há propostas."
          onRow={(p: any) => openOne(p.id)}
          columns={[
            { h: 'N.º', r: (p: any) => `${p.year}/${p.number}` },
            { h: 'Data', r: (p: any) => dmy(p.date) },
            { h: 'Assunto', r: (p: any) => p.title },
            {
              h: 'Válida até',
              r: (p: any) => <span style={{ color: p.validUntil && p.validUntil < today() && p.status !== 'Aceite' ? 'var(--red)' : undefined }}>{dmy(p.validUntil)}</span>,
            },
            { h: 'Estado', r: (p: any) => <Badge label={p.status} color={PROPOSAL_COLORS[p.status]} /> },
            { h: 'Total s/ IVA', num: true, r: (p: any) => eur(p.netTotal) },
            {
              h: '',
              w: 64,
              r: (p: any) => (
                <button
                  className="btn icon"
                  title="PDF"
                  onClick={(e) => {
                    e.stopPropagation();
                    run(() => openFile(`/proposals/${p.id}/pdf`));
                  }}
                >
                  PDF
                </button>
              ),
            },
          ]}
        />
      </div>
      <div className="mt">
        <Attachments owner={owner} folder="propostas" title="Propostas anexadas" hint="Propostas recebidas ou assinadas, em PDF ou fotografia." />
      </div>
      {editing && (
        <ProposalForm
          initial={editing}
          owner={owner}
          onClose={() => setEditing(null)}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: ['proposals'] });
          }}
        />
      )}
      {tpl && <TemplateForm onClose={() => setTpl(false)} />}
    </>
  );
}

function ProposalForm({ initial, owner, onClose, onSaved }: { initial: any; owner: Owner; onClose: () => void; onSaved: () => void }) {
  const { run, busy } = useAction();
  const [id, setId] = useState<string | undefined>(initial.id);
  const [number, setNumber] = useState<string | undefined>(initial.id ? `${initial.year}/${initial.number}` : undefined);
  const [f, setF] = useState({
    date: initial.date ?? today(),
    validUntil: initial.validUntil ?? '',
    title: initial.title ?? '',
    intro: initial.intro ?? '',
    conditions: initial.conditions ?? '',
    closing: initial.closing ?? '',
    status: initial.status ?? 'Rascunho',
  });
  const [lines, setLines] = useState<PLine[]>(() =>
    (initial.lines ?? []).map((l: any) => ({
      key: seq++,
      productId: l.productId ?? null,
      code: l.code ?? '',
      description: l.description ?? '',
      unit: l.unit ?? '',
      quantity: String(l.quantity ?? '1'),
      unitPrice: String(l.unitPrice ?? '0'),
      discountPct: String(l.discountPct ?? '0'),
      discount2Pct: String(l.discount2Pct ?? '0'),
      taxPercentage: String(l.taxPercentage ?? '23'),
    })),
  );
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const setLine = (key: number, patch: Partial<PLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addProduct = (p: ProductRef | null) => {
    if (!p) return;
    setLines((ls) => [
      ...ls,
      {
        key: seq++,
        productId: p.id,
        code: p.code,
        description: p.description,
        unit: p.unit,
        quantity: '1',
        unitPrice: String(Number(p.price)),
        discountPct: '0',
        discount2Pct: '0',
        taxPercentage: String(Number(p.taxPercentage)),
      },
    ]);
  };
  const addFree = () =>
    setLines((ls) => [
      ...ls,
      { key: seq++, productId: null, code: '', description: '', unit: 'UN', quantity: '1', unitPrice: '0', discountPct: '0', discount2Pct: '0', taxPercentage: '23' },
    ]);

  const net = lines.reduce((s, l) => s + lineNet(l), 0);
  const byRate = new Map<number, number>();
  for (const l of lines) byRate.set(Number(l.taxPercentage), (byRate.get(Number(l.taxPercentage)) ?? 0) + lineNet(l));
  const tax = [...byRate].reduce((s, [rate, base]) => s + r2((base * rate) / 100), 0);

  const save = async (then?: 'pdf' | 'close') => {
    const body = {
      ...owner,
      ...f,
      validUntil: f.validUntil || null,
      lines: lines
        .filter((l) => l.description.trim())
        .map(({ key: _k, ...l }) => ({
          ...l,
          quantity: String(Number(l.quantity || 0)),
          unitPrice: String(Number(l.unitPrice || 0)),
          discountPct: String(Number(l.discountPct || 0)),
          discount2Pct: String(Number(l.discount2Pct || 0)),
          taxPercentage: String(Number(l.taxPercentage || 0)),
        })),
    };
    const r = await run(() => (id ? put(`/proposals/${id}`, body) : post('/proposals', body)), id ? 'Proposta guardada' : 'Proposta criada');
    if (!r) return;
    setId(r.id);
    setNumber(`${r.year}/${r.number}`);
    onSaved();
    if (then === 'pdf') run(() => openFile(`/proposals/${r.id}/pdf`));
    if (then === 'close') onClose();
  };
  const remove = () => id && confirm('Apagar esta proposta?') && run(() => del(`/proposals/${id}`), 'Proposta apagada').then(() => (onSaved(), onClose()));

  const num = (key: number, k: keyof PLine, label: string) => (
    <input
      inputMode="decimal"
      className="num"
      value={lines.find((l) => l.key === key)![k] as string}
      onChange={(e) => setLine(key, { [k]: e.target.value.replace(',', '.') } as Partial<PLine>)}
      aria-label={label}
    />
  );

  return (
    <Modal
      wide
      title={number ? `Proposta ${number}` : 'Nova proposta'}
      onClose={onClose}
      footer={
        <>
          {id && (
            <button className="btn danger" onClick={remove} style={{ marginRight: 'auto' }}>
              Apagar
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Fechar
          </button>
          <button className="btn" disabled={busy} onClick={() => save('pdf')}>
            Guardar e ver PDF
          </button>
          <button className="btn primary" disabled={busy} onClick={() => save('close')}>
            Guardar
          </button>
        </>
      }
    >
      <div className="grid grid-4">
        <Field label="Data">
          <input type="date" value={f.date} onChange={set('date')} />
        </Field>
        <Field label="Válida até">
          <input type="date" value={f.validUntil ?? ''} onChange={set('validUntil')} />
        </Field>
        <Field label="Estado">
          <select value={f.status} onChange={set('status')}>
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field label="Para">
          <input value={initial.recipientName ?? ''} disabled />
        </Field>
      </div>
      <Field label="Assunto">
        <input value={f.title} onChange={set('title')} />
      </Field>
      <Field label="Texto de abertura">
        <textarea rows={4} value={f.intro} onChange={set('intro')} />
      </Field>

      <h3 className="mt">Artigos</h3>
      <div className="table-wrap">
        <table className="lines">
          <thead>
            <tr>
              <th style={{ width: 100 }}>Código</th>
              <th>Artigo</th>
              <th className="num" style={{ width: 70 }}>
                Qtd.
              </th>
              <th style={{ width: 56 }}>Un.</th>
              <th className="num" style={{ width: 88 }}>
                Preço
              </th>
              <th className="num" style={{ width: 70 }}>
                Desc. 1
              </th>
              <th className="num" style={{ width: 70 }}>
                Desc. 2
              </th>
              <th className="num" style={{ width: 58 }}>
                IVA
              </th>
              <th className="num" style={{ width: 100 }}>
                Total s/ IVA
              </th>
              <th style={{ width: 44 }} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key}>
                <td>
                  <input value={l.code} onChange={(e) => setLine(l.key, { code: e.target.value })} aria-label="Código" />
                </td>
                <td>
                  <input value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} aria-label="Artigo" placeholder="Descrição" />
                </td>
                <td>{num(l.key, 'quantity', 'Quantidade')}</td>
                <td>
                  <input value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value })} aria-label="Unidade" />
                </td>
                <td>{num(l.key, 'unitPrice', 'Preço')}</td>
                <td>{num(l.key, 'discountPct', 'Desconto 1')}</td>
                <td>{num(l.key, 'discount2Pct', 'Desconto 2')}</td>
                <td>{num(l.key, 'taxPercentage', 'IVA')}</td>
                <td className="num" style={{ paddingTop: 9 }}>
                  {eur(lineNet(l))}
                </td>
                <td>
                  <button className="btn icon" aria-label="Remover linha" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
            <tr>
              <td colSpan={2}>
                <ProductPicker value={null} onChange={addProduct} placeholder="Acrescentar artigo: código ou parte do nome" customerId={owner.customerId} />
              </td>
              <td colSpan={8}>
                <button className="btn" onClick={addFree}>
                  + Linha livre
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 24, marginTop: 8 }}>
        <span>
          Total s/ IVA <strong>{eur(net)}</strong>
        </span>
        <span>
          IVA <strong>{eur(tax)}</strong>
        </span>
        <span>
          Total <strong>{eur(net + tax)}</strong>
        </span>
      </div>

      <Field label="Condições">
        <textarea rows={4} value={f.conditions} onChange={set('conditions')} />
      </Field>
      <Field label="Fecho">
        <textarea rows={3} value={f.closing} onChange={set('closing')} />
      </Field>
    </Modal>
  );
}

/** Formulário-tipo: textos-base de todas as propostas da empresa */
function TemplateForm({ onClose }: { onClose: () => void }) {
  const { run, busy } = useAction();
  const { data } = useQuery({ queryKey: ['proposal-template'], queryFn: () => get('/proposals/template') });
  const [f, setF] = useState<any>(null);
  const v = f ?? data;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...v, [k]: e.target.value });
  const qc = useQueryClient();
  return (
    <Modal
      wide
      title="Formulário-tipo das propostas"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn primary"
            disabled={busy || !v}
            onClick={() =>
              run(
                () => put('/proposals/template', { title: v.title, intro: v.intro, conditions: v.conditions, closing: v.closing, validityDays: Number(v.validityDays) || 0 }),
                'Formulário-tipo guardado',
              ).then((r) => r && (qc.invalidateQueries({ queryKey: ['proposal-template'] }), onClose()))
            }
          >
            Guardar
          </button>
        </>
      }
    >
      {!v ? (
        <p className="muted">A carregar…</p>
      ) : (
        <>
          <p className="muted small">
            Estes textos entram em cada proposta nova (de clientes e de prospetos). Pode usar <code>{'{cliente}'}</code>, <code>{'{validade}'}</code> e <code>{'{prazo}'}</code> —
            são trocados pelo nome do cliente, a data de validade e o prazo de pagamento.
          </p>
          <div className="grid grid-2">
            <Field label="Assunto">
              <input value={v.title} onChange={set('title')} />
            </Field>
            <Field label="Validade (dias)">
              <input type="number" min={0} max={365} value={v.validityDays} onChange={set('validityDays')} />
            </Field>
          </div>
          <Field label="Texto de abertura">
            <textarea rows={5} value={v.intro} onChange={set('intro')} />
          </Field>
          <Field label="Condições">
            <textarea rows={5} value={v.conditions} onChange={set('conditions')} />
          </Field>
          <Field label="Fecho">
            <textarea rows={3} value={v.closing} onChange={set('closing')} />
          </Field>
        </>
      )}
    </Modal>
  );
}
