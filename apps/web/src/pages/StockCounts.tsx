import { emptyResp, ResponsibleFields, type Resp } from '../components/Responsible';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, post, put, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dmy, eur, qty, today } from '../lib/format';
import { FamilySelect } from '../components/families';
import { Badge, DataTable, Exportable, Field, Modal, PageHead, PrintPage, PrintPdf, ProductPicker, type ProductRef, useAction, useForm } from '../components/ui';

const COUNT_COLORS: Record<string, string> = { Aberto: 'orange', Fechado: 'green', Anulado: 'red' };
const num = (s: string) => Number(String(s).replace(',', '.'));

/** Separador "Inventário" da página de stocks: lista de inventários e criação das fichas de contagem. */
export function StockCountList() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [creating, setCreating] = useState(false);
  const { data } = useQuery({ queryKey: ['stock-counts'], queryFn: () => get('/inventory/counts') });
  return (
    <>
      <div className="card row" style={{ marginBottom: 16 }}>
        <span className="muted">
          1. Criar o inventário (gera as fichas de contagem pela ordem do armazém) · 2. Imprimir as fichas e contar · 3. Registar o contado · 4. Fechar: o stock real é acertado e
          as diferenças vão para o resumo de quebras.
        </span>
        <span className="grow" />
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setCreating(true)}>
            + Novo inventário
          </button>
        )}
      </div>
      <div className="card flush">
        <DataTable
          rows={data}
          onRow={(c: any) => nav(`/stocks/inventario/${c.id}`)}
          empty="Ainda não há inventários."
          columns={[
            { h: 'N.º', r: (c: any) => <strong>{`INV ${c.year}/${c.number}`}</strong> },
            { h: 'Data', r: (c: any) => dmy(c.date) },
            { h: 'Descrição', r: (c: any) => c.description },
            { h: 'Armazém', r: (c: any) => c.warehouse },
            { h: 'Contados', num: true, r: (c: any) => `${c.counted} / ${c.lines}` },
            { h: 'Quebras', num: true, r: (c: any) => (c.status === 'Fechado' ? eur(c.lossValue) : '—') },
            { h: 'Sobras', num: true, r: (c: any) => (c.status === 'Fechado' ? eur(c.gainValue) : '—') },
            { h: 'Estado', r: (c: any) => <Badge label={c.status} color={COUNT_COLORS[c.status]} /> },
          ]}
        />
      </div>
      {creating && <NewCount onClose={() => setCreating(false)} onCreated={(id) => nav(`/stocks/inventario/${id}`)} />}
    </>
  );
}

function NewCount({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => get('/inventory/warehouses') });
  const f = useForm({ warehouseId: '', date: today(), description: '', familyId: '', aisle: '', onlyWithStock: false });
  const def = warehouses.find((w: any) => w.isDefault)?.id ?? warehouses[0]?.id ?? '';
  const wh = f.values.warehouseId || def;
  return (
    <Modal
      title="Novo inventário"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !wh}
          onClick={() =>
            run(async () => {
              const v = f.values;
              const c = await post('/inventory/counts', {
                warehouseId: wh,
                date: v.date,
                description: v.description || undefined,
                familyId: v.familyId || undefined,
                aisle: v.aisle || undefined,
                onlyWithStock: v.onlyWithStock,
              });
              qc.invalidateQueries({ queryKey: ['stock-counts'] });
              onCreated(c.id);
            }, 'Fichas de contagem criadas')
          }
        >
          Criar fichas de contagem
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Armazém">
          <select value={wh} onChange={(e) => f.set('warehouseId', e.target.value)}>
            {warehouses.map((w: any) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Data do inventário">
          <input type="date" {...f.bind('date')} />
        </Field>
        <Field label="Descrição" className="span-2">
          <input placeholder="Ex.: Inventário anual 2026" {...f.bind('description')} />
        </Field>
        <Field label="Família (inclui subfamílias)">
          <FamilySelect value={f.values.familyId} onChange={(v) => f.set('familyId', v)} empty="— todas —" />
        </Field>
        <Field label="Só o corredor">
          <input placeholder="Ex.: 1 (vazio = todos)" {...f.bind('aisle')} />
        </Field>
        <label className="check span-2">
          <input type="checkbox" checked={f.values.onlyWithStock} onChange={(e) => f.set('onlyWithStock', e.target.checked)} /> Só artigos com stock no sistema
        </label>
      </div>
      <p className="muted small">
        O stock do sistema fica registado neste momento. Movimentos posteriores não alteram a ficha: conte logo a seguir à criação, ou bloqueie as saídas enquanto conta.
      </p>
    </Modal>
  );
}

type Edit = { countedQty: string; reason: string; notes: string };

/** Registo do inventário: quantidades contadas, diferenças e fecho (acerto do stock real). */
export function StockCountView() {
  const { id } = useParams();
  const { can } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const { run, busy } = useAction();
  const { data: c } = useQuery({ queryKey: ['stock-count', id], queryFn: () => get(`/inventory/counts/${id}`) });
  const { data: reasons } = useQuery({ queryKey: ['stock-reasons'], queryFn: () => get('/inventory/reasons') });
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [filter, setFilter] = useState<'todos' | 'falta' | 'dif'>('todos');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState<ProductRef | null>(null);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (!c) return;
    const e: Record<string, Edit> = {};
    for (const l of c.lines) e[l.id] = { countedQty: l.countedQty == null ? '' : String(Number(l.countedQty)), reason: l.reason ?? '', notes: l.notes ?? '' };
    setEdits(e);
  }, [c]);

  const open = c?.status === 'Aberto';
  const lines = useMemo(() => {
    if (!c) return undefined;
    return c.lines.map((l: any) => {
      const e = edits[l.id];
      const counted = open ? (e?.countedQty ?? '') : l.countedQty == null ? '' : String(Number(l.countedQty));
      const diff = counted === '' || l.systemQty == null ? null : open ? num(counted) - Number(l.systemQty) : Number(l.difference ?? num(counted) - Number(l.systemQty));
      return { ...l, counted, diff };
    });
  }, [c, edits, open]);
  const shown = (lines ?? []).filter((l: any) => {
    if (filter === 'falta' && l.counted !== '') return false;
    if (filter === 'dif' && !(l.diff && Math.abs(l.diff) > 1e-9)) return false;
    if (q && !`${l.productCode} ${l.description} ${l.location}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });
  const dirty =
    c &&
    c.lines.some((l: any) => {
      const e = edits[l.id];
      return e && (e.countedQty !== (l.countedQty == null ? '' : String(Number(l.countedQty))) || e.reason !== (l.reason ?? '') || e.notes !== (l.notes ?? ''));
    });
  const counted = (lines ?? []).filter((l: any) => l.counted !== '').length;
  const withDiff = (lines ?? []).filter((l: any) => l.diff && Math.abs(l.diff) > 1e-9);

  const save = async () => {
    const payload = c.lines
      .map((l: any) => ({ id: l.id, ...edits[l.id] }))
      .filter((l: any) => l.countedQty !== undefined)
      .map((l: any) => ({ id: l.id, countedQty: l.countedQty === '' ? null : String(num(l.countedQty)), reason: l.reason, notes: l.notes }));
    await put(`/inventory/counts/${id}/lines`, { lines: payload });
    await qc.invalidateQueries({ queryKey: ['stock-count', id] });
  };
  const set = (lineId: string, k: keyof Edit, v: string) => setEdits((s) => ({ ...s, [lineId]: { ...s[lineId], [k]: v } }));

  if (!c) return <PageHead title="Inventário" />;
  const ref = `INV ${c.year}/${c.number}`;
  return (
    <>
      <PageHead
        title={`Inventário ${c.year}/${c.number}`}
        sub={
          <>
            {dmy(c.date)} · Armazém {c.warehouse} – {c.warehouseName}
            {c.familyName ? ` · Família ${c.familyName}` : ''}
            {c.aisle ? ` · Corredor ${c.aisle}` : ''} · {c.description} · <Badge label={c.status} color={COUNT_COLORS[c.status]} />
          </>
        }
      >
        <Link className="btn" to="/stocks?tab=inventario">
          ← Inventários
        </Link>
        <PrintPdf path={`/inventory/counts/${id}/sheet`} fileName={`Ficha_contagem_${c.year}_${c.number}.pdf`} label="Fichas (sem stock)" />
        <PrintPdf path={`/inventory/counts/${id}/sheet?stock=1`} fileName={`Ficha_contagem_${c.year}_${c.number}_stock.pdf`} label="Fichas com stock" />
      </PageHead>

      <div className="card row" style={{ marginBottom: 16 }}>
        <span>
          Contados: <strong>{counted}</strong> de {lines?.length ?? 0}
        </span>
        <span>
          Com diferença: <strong>{withDiff.length}</strong>
        </span>
        {c.status === 'Fechado' && (
          <>
            <span>
              Quebras: <strong className="neg">{eur(c.lossValue)}</strong>
            </span>
            <span>
              Sobras: <strong>{eur(c.gainValue)}</strong>
            </span>
          </>
        )}
        <span className="grow" />
        {open && (
          <>
            <button className="btn" disabled={busy || !dirty} onClick={() => run(save, 'Contagens guardadas')}>
              💾 Guardar contagens
            </button>
            {can('MANAGER') && (
              <>
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() =>
                    confirm(`Anular o inventário ${ref}? O stock não é alterado.`) &&
                    run(async () => (await post(`/inventory/counts/${id}/cancel`, {}), qc.invalidateQueries()), 'Inventário anulado')
                  }
                >
                  Anular
                </button>
                <button className="btn primary" disabled={busy || !counted} onClick={() => run(async () => (dirty && (await save()), setClosing(true)))}>
                  ✔ Fechar inventário
                </button>
              </>
            )}
          </>
        )}
      </div>

      <div className="card row" style={{ marginBottom: 12 }}>
        {(
          [
            ['todos', 'Todos'],
            ['falta', `Por contar (${(lines?.length ?? 0) - counted})`],
            ['dif', `Com diferença (${withDiff.length})`],
          ] as const
        ).map(([k, l]) => (
          <button key={k} className={`btn small ${filter === k ? 'primary' : ''}`} onClick={() => setFilter(k)}>
            {l}
          </button>
        ))}
        <input placeholder="Procurar código, artigo ou localização" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 280 }} />
        <span className="grow" />
        {open && (
          <div className="row" style={{ minWidth: 320 }}>
            <div className="grow">
              <ProductPicker value={adding} onChange={setAdding} />
            </div>
            <button
              className="btn small"
              disabled={!adding || busy}
              onClick={() =>
                run(
                  async () => (await post(`/inventory/counts/${id}/lines`, { productId: adding!.id }), setAdding(null), qc.invalidateQueries({ queryKey: ['stock-count', id] })),
                  'Artigo acrescentado',
                )
              }
            >
              + Artigo
            </button>
          </div>
        )}
      </div>

      <div className="card flush">
        <DataTable
          rows={lines ? shown : undefined}
          exportTitle={`Inventario_${c.year}_${c.number}`}
          rowClass={(l: any) => (l.diff && Math.abs(l.diff) > 1e-9 ? 'row-warn' : '')}
          columns={[
            { h: 'Localização', r: (l: any) => l.location || <span className="muted">—</span> },
            { h: 'Código', r: (l: any) => <strong>{l.productCode}</strong> },
            { h: 'Artigo', r: (l: any) => l.description },
            { h: 'Un.', r: (l: any) => l.unit },
            {
              h: 'Sistema',
              num: true,
              r: (l: any) =>
                l.systemQty == null ? (
                  <span className="muted" title="Contagem cega: o stock do sistema aparece depois de fechar">
                    🙈 cega
                  </span>
                ) : (
                  qty(l.systemQty)
                ),
            },
            {
              h: 'Contado',
              num: true,
              w: 110,
              r: (l: any) =>
                open ? (
                  <input
                    className="num"
                    inputMode="decimal"
                    style={{ width: 90 }}
                    value={edits[l.id]?.countedQty ?? ''}
                    onChange={(e) => set(l.id, 'countedQty', e.target.value)}
                    aria-label={`Contado ${l.productCode}`}
                  />
                ) : l.counted === '' ? (
                  <span className="muted">não contado</span>
                ) : (
                  qty(l.counted)
                ),
            },
            {
              h: 'Diferença',
              num: true,
              r: (l: any) =>
                l.diff == null ? (
                  ''
                ) : Math.abs(l.diff) < 1e-9 ? (
                  <span className="muted">0</span>
                ) : (
                  <strong className={l.diff < 0 ? 'neg' : 'pos'}>
                    {l.diff > 0 ? '+' : ''}
                    {qty(l.diff)}
                  </strong>
                ),
            },
            ...(c.status === 'Fechado' ? [{ h: 'Valor', num: true, r: (l: any) => (l.diff ? eur(l.diff * Number(l.unitCost ?? 0)) : '') }] : []),
            {
              h: 'Motivo',
              r: (l: any) =>
                open ? (
                  l.diff && Math.abs(l.diff) > 1e-9 ? (
                    <select value={edits[l.id]?.reason ?? ''} onChange={(e) => set(l.id, 'reason', e.target.value)} aria-label={`Motivo ${l.productCode}`}>
                      <option value="">Diferença de inventário</option>
                      {(l.diff < 0 ? reasons?.count?.loss : reasons?.count?.gain)
                        ?.filter((r: string) => r !== 'Diferença de inventário')
                        .map((r: string) => (
                          <option key={r}>{r}</option>
                        ))}
                    </select>
                  ) : (
                    ''
                  )
                ) : (
                  l.reason
                ),
            },
            {
              h: 'Observações',
              r: (l: any) => (open ? <input value={edits[l.id]?.notes ?? ''} onChange={(e) => set(l.id, 'notes', e.target.value)} style={{ minWidth: 120 }} /> : l.notes),
            },
          ]}
        />
      </div>
      {closing && <CloseCount c={c} lines={lines ?? []} onClose={() => setClosing(false)} onDone={() => (qc.invalidateQueries(), nav(`/stocks/inventario/${id}`))} />}
    </>
  );
}

function CloseCount({ c, lines, onClose, onDone }: { c: any; lines: any[]; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const [asZero, setAsZero] = useState(false);
  const cost = new Map<string, number>(lines.map((l) => [l.productId, Number(l.averageCost ?? 0)]));
  const effective = lines.map((l) => ({ ...l, diff: l.counted === '' ? (asZero ? -Number(l.systemQty) : null) : l.diff }));
  const loss = effective.filter((l) => l.diff && l.diff < 0);
  const gain = effective.filter((l) => l.diff && l.diff > 0);
  const val = (ls: any[]) => ls.reduce((s, l) => s + Math.abs(l.diff) * (cost.get(l.productId) ?? 0), 0);
  const uncounted = lines.filter((l) => l.counted === '').length;
  const [resp, setResp] = useState<Resp>(emptyResp());
  return (
    <Modal
      title={`Fechar o inventário ${c.year}/${c.number}`}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(
              async () => (await post(`/inventory/counts/${c.id}/close`, { uncountedAsZero: asZero, ...(resp.responsibleId ? resp : {}) }), onClose(), onDone()),
              'Inventário fechado e stock acertado',
            )
          }
        >
          Fechar e acertar o stock
        </button>
      }
    >
      {c.blind && <div className="alert info">🙈 Contagem cega: as diferenças só aparecem depois de fechar (o resumo abaixo não as inclui).</div>}
      <p>
        Ao fechar, as diferenças entram como movimentos de inventário (motivo indicado em cada linha) e o stock real passa a ser o contado. Depois de fechado não pode ser alterado.
      </p>
      <table className="compact">
        <tbody>
          <tr>
            <td>Artigos a diminuir (quebras)</td>
            <td className="num">{loss.length}</td>
            <td className="num neg">{eur(val(loss))}</td>
          </tr>
          <tr>
            <td>Artigos a aumentar (sobras)</td>
            <td className="num">{gain.length}</td>
            <td className="num">{eur(val(gain))}</td>
          </tr>
        </tbody>
      </table>
      {uncounted > 0 && (
        <>
          <p className="alert warn">{uncounted} artigo(s) não foram contados. Por omissão ficam com o stock que têm.</p>
          <label className="check">
            <input type="checkbox" checked={asZero} onChange={(e) => setAsZero(e.target.checked)} /> Os não contados não existem: pôr o stock a zero
          </label>
        </>
      )}
      {loss.length > 0 && (
        <div className="form-grid mt-s">
          <ResponsibleFields value={resp} onChange={setResp} valueEur={val(loss)} />
        </div>
      )}
      <p className="muted small">Faltas ao preço de compra (custo médio); sobras ao preço da última compra, que entra no custo médio.</p>
    </Modal>
  );
}

/** Separador "Quebras": resumo de quebras e sobras por categoria/conta, motivo e artigo, para a contabilidade. */
export function LossesReport() {
  const year = today().slice(0, 4);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(today());
  const [warehouseId, setWarehouseId] = useState('');
  const { data: warehouses = [] } = useQuery({ queryKey: ['warehouses'], queryFn: () => get('/inventory/warehouses') });
  const { data } = useQuery({ queryKey: ['stock-losses', from, to, warehouseId], queryFn: () => get(`/inventory/losses${qs({ from, to, warehouseId })}`) });
  const groupCols = (h: string) => [
    { h: 'Tipo', r: (g: any) => <Badge label={g.kind} color={g.kind === 'Perda' ? 'red' : 'green'} /> },
    { h, r: (g: any) => <strong>{g.key}</strong> },
    { h: 'Conta SNC (sugerida)', r: (g: any) => g.account || '—' },
    { h: 'Movimentos', num: true, r: (g: any) => g.count },
    { h: 'Quantidade', num: true, r: (g: any) => qty(g.quantity) },
    { h: 'Valor ao custo', num: true, r: (g: any) => eur(g.value) },
  ];
  return (
    <div id="losses">
      <div className="card row" style={{ marginBottom: 16 }}>
        <Field label="De">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Até">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Armazém">
          <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">Todos</option>
            {warehouses.map((w: any) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>
        </Field>
        <span className="grow" />
        <span>
          Quebras: <strong className="neg">{eur(data?.lossTotal ?? 0)}</strong>
        </span>
        <span>
          Sobras: <strong>{eur(data?.gainTotal ?? 0)}</strong>
        </span>
        <PrintPage title={`Resumo de quebras ${dmy(from)} a ${dmy(to)}`} />
      </div>
      <div className="card flush">
        <h3 style={{ padding: '12px 16px 0' }}>Por categoria (para a contabilidade)</h3>
        <DataTable rows={data?.byCategory} exportTitle="Quebras_por_categoria" empty="Sem quebras nem sobras no período." columns={groupCols('Categoria')} />
      </div>
      <div className="card flush">
        <h3 style={{ padding: '12px 16px 0' }}>Por motivo</h3>
        <DataTable rows={data?.byReason} exportTitle="Quebras_por_motivo" empty="—" columns={groupCols('Motivo')} />
        <h3 className="mt-s">Por responsável{Number(data?.chargedTotal) > 0 ? ` · imputado aos responsáveis: ${eur(data.chargedTotal)}` : ''}</h3>
        <DataTable rows={data?.byResponsible} exportTitle="Quebras_por_responsavel" empty="—" columns={groupCols('Responsável')} />
      </div>
      <div className="card flush">
        <h3 style={{ padding: '12px 16px 0' }}>Detalhe por artigo</h3>
        <Exportable title="Quebras_detalhe">
          <DataTable
            rows={data?.items}
            noExport
            empty="—"
            columns={[
              { h: 'Data', r: (i: any) => dmy(i.date) },
              { h: 'Artigo', r: (i: any) => `${i.code} · ${i.description}` },
              { h: 'Armazém', r: (i: any) => i.warehouse },
              { h: 'Motivo', r: (i: any) => i.reason },
              { h: 'Responsável', r: (i: any) => (i.responsible ? `${i.responsible}${i.charged ? ' (imputado)' : ''}` : '—') },
              { h: 'Categoria', r: (i: any) => i.category },
              { h: 'Qtd.', num: true, r: (i: any) => `${qty(i.quantity)} ${i.unit}` },
              { h: 'Custo', num: true, r: (i: any) => eur(i.unitCost) },
              { h: 'Valor', num: true, r: (i: any) => <span className={i.kind === 'Perda' ? 'neg' : ''}>{eur(i.value)}</span> },
              { h: 'Referência', r: (i: any) => i.reference },
            ]}
          />
        </Exportable>
      </div>
      <p className="muted small">
        Inclui as saídas com motivo de perda (quebra, validade, deterioração, furto…) e as diferenças dos inventários. As contas SNC são uma sugestão (6842 quebras, 6841 sinistros,
        6848 outras perdas, 7842 sobras) — confirme com o contabilista. Quando o módulo de contabilidade estiver feito, este resumo gera o lançamento.
      </p>
    </div>
  );
}
