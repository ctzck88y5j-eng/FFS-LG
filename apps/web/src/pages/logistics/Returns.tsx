import { useEffect, useState } from 'react';
import { BarList, ColumnChart, fmtQty, Kpi, KpiGrid } from '../../components/charts';
import { CustomerPicker, DataTable, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, useAction } from '../../components/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { DocTrace } from '../../components/DocTrace';
import { get, post, put, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur, monthName } from '../../lib/format';
import { usePeriod } from '../finance/common';
import { d2, hm, q2, St, useWarehouses, useWms, useWmsRefresh } from './common';

const KINDS: Record<string, { title: string; icon: string; sub: string }> = {
  CLIENTE: {
    title: 'Devoluções de clientes',
    icon: '↩️',
    sub: 'Entrada na zona de devoluções, inspeção do estado e decisão: reintegrar, quarentena, abater ou devolver ao fornecedor',
  },
  FORNECEDOR: { title: 'Devoluções a fornecedores', icon: '↪️', sub: 'Saída de mercadoria para o fornecedor (defeito, erro de envio, validade)' },
  DANO: { title: 'Produtos danificados', icon: '💥', sub: 'Mercadoria danificada no armazém: isolar em quarentena e decidir o destino' },
};
const CONDITIONS: Record<string, string> = {
  BOM: 'Bom estado',
  EMBALAGEM: 'Embalagem danificada',
  DANIFICADO: 'Danificado',
  VALIDADE: 'Fora de validade',
  DEFEITO: 'Defeito',
  ERRO: 'Erro de envio',
};
const DECISIONS: Record<string, string> = {
  '': '(por decidir)',
  REINTEGRAR: 'Reintegrar no stock',
  QUARENTENA: 'Quarentena',
  ABATER: 'Abater',
  DEVOLVER_FORNECEDOR: 'Devolver ao fornecedor',
};

export function ReturnsList({ kind }: { kind: 'CLIENTE' | 'FORNECEDOR' | 'DANO' }) {
  const k = KINDS[kind];
  const { data } = useWms<any[]>('/wms/returns', { kind });
  const [add, setAdd] = useState(false);
  const [view, setView] = useState<string | null>(null);
  return (
    <>
      <PageHead title={`${k.icon} ${k.title}`} sub={k.sub}>
        <button className="btn primary" onClick={() => setAdd(true)}>
          + Registar
        </button>
      </PageHead>
      <DataTable
        rows={data}
        empty="Sem registos."
        exportTitle={k.title}
        onRow={(r: any) => setView(r.id)}
        rowClass={(r: any) => (r.status === 'ANULADA' ? 'cancelled' : '')}
        columns={[
          { h: 'N.º', r: (r: any) => <strong>{r.number}</strong> },
          { h: 'Data', r: (r: any) => d2(r.date) },
          { h: 'Estado', r: (r: any) => <St s={r.status} /> },
          { h: kind === 'FORNECEDOR' ? 'Fornecedor' : 'Cliente', r: (r: any) => r.customer ?? r.supplier ?? '' },
          { h: kind === 'CLIENTE' ? 'Fatura' : 'Documento', r: (r: any) => r.document ?? '' },
          ...(kind === 'CLIENTE'
            ? [
                {
                  h: 'Nota de crédito',
                  r: (r: any) => r.creditNumber ?? (r.status !== 'ANULADA' && r.documentId ? <span className="badge orange">por emitir</span> : ''),
                },
              ]
            : []),
          {
            h: 'Ao fornecedor',
            r: (r: any) => r.purchaseNumber ?? (r.toSupplier && r.status === 'FECHADA' ? <span className="badge orange">por criar</span> : ''),
          },
          { h: 'Motivo', r: (r: any) => r.reason ?? '' },
          { h: 'Armazém', r: (r: any) => r.warehouse },
          { h: 'Linhas', r: (r: any) => r.lines, num: true },
          { h: 'Qtd.', r: (r: any) => q2(r.quantity), num: true },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
        ]}
      />
      {add && <NewReturn kind={kind} onClose={() => setAdd(false)} onCreated={(id) => setView(id)} />}
      {view && <ReturnView id={view} onClose={() => setView(null)} />}
    </>
  );
}

function NewReturn({ kind, onClose, onCreated }: { kind: string; onClose: () => void; onCreated: (id: string) => void }) {
  const whs = useWarehouses();
  const [f, setF] = useState<any>({ warehouseId: '', customer: null, invoiceId: '', reason: '', notes: '' });
  type L = {
    product: ProductRef | null;
    productId?: string;
    code?: string;
    description?: string;
    unit?: string;
    max?: number;
    originLineId?: string | null;
    quantity: string;
    condition: string;
    decision: string;
  };
  const blank = (): L => ({ product: null, quantity: '', condition: kind === 'DANO' ? 'DANIFICADO' : 'BOM', decision: '' });
  const [lines, setLines] = useState<L[]>(kind === 'CLIENTE' ? [] : [blank()]);
  useEffect(() => {
    if (!f.warehouseId && whs[0]) setF((x: any) => ({ ...x, warehouseId: whs[0].id }));
  }, [whs, f.warehouseId]);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  // devolução de cliente: parte sempre de uma fatura do cliente (só os artigos e quantidades que faltam devolver)
  const { data: invoices = [] } = useQuery({
    queryKey: ['return-invoices', f.customer?.id],
    queryFn: () => get<any[]>('/documents' + qs({ customerId: f.customer!.id, type: 'FT,FS,FR', status: 'N' })),
    enabled: kind === 'CLIENTE' && !!f.customer,
  });
  const pickInvoice = (id: string) =>
    run(async () => {
      setF((x: any) => ({ ...x, invoiceId: id }));
      if (!id) return setLines([]);
      const tpl = await get<any>(`/documents/${id}/template/NC`);
      // só artigos com stock (os serviços não se devolvem fisicamente)
      const ids = [...new Set<string>(tpl.lines.map((l: any) => l.productId).filter(Boolean))];
      const prods = await Promise.all(ids.map((pid) => get<any>(`/products/${pid}`).catch(() => null)));
      const stocked = new Set(prods.filter((x) => x?.trackStock).map((x) => x.id));
      const ls: L[] = tpl.lines
        .filter((l: any) => stocked.has(l.productId) && Number(l.quantity) > 0)
        .map((l: any) => ({
          product: null,
          productId: l.productId,
          code: l.productCode ?? '',
          description: l.description,
          unit: l.unit ?? '',
          max: Number(l.quantity) * Number(l.unitFactor ?? 1),
          originLineId: l.originLineId,
          quantity: '',
          condition: 'BOM',
          decision: '',
        }));
      if (!ls.length) throw new Error('Os artigos desta fatura já foram todos devolvidos ou creditados');
      setLines(ls);
    });
  const qn = (v: string) => Number(String(v).replace(',', '.'));
  const ok = lines.filter((l) => (l.product || l.productId) && qn(l.quantity) > 0);
  const over = lines.some((l) => l.max != null && qn(l.quantity) > l.max + 1e-9);
  const upd = (i: number, k: string, v: unknown) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <Modal
      title={`Registar: ${KINDS[kind].title.toLowerCase()}`}
      wide
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !ok.length || over || (kind === 'CLIENTE' && !f.invoiceId)}
          onClick={() =>
            run(async () => {
              const r = await post<any>('/wms/returns', {
                kind,
                warehouseId: f.warehouseId,
                customerId: f.customer?.id ?? null,
                documentId: f.invoiceId || null,
                reason: f.reason,
                notes: f.notes,
                lines: ok.map((l) => ({
                  productId: l.product?.id ?? l.productId,
                  quantity: String(qn(l.quantity)),
                  condition: l.condition,
                  decision: l.decision || undefined,
                  originLineId: l.originLineId || undefined,
                })),
              });
              refresh();
              onClose();
              onCreated(r.id);
            }, 'Registado: a mercadoria entrou na zona de devoluções')
          }
        >
          Registar
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Armazém">
          <select value={f.warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })}>
            {whs.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} · {w.name}
              </option>
            ))}
          </select>
        </Field>
        {kind === 'CLIENTE' && (
          <>
            <Field label="Cliente">
              <CustomerPicker
                value={f.customer}
                onChange={(c) => {
                  setF({ ...f, customer: c, invoiceId: '' });
                  setLines([]);
                }}
              />
            </Field>
            <Field label="Fatura do cliente com a mercadoria" className="span-2">
              <select value={f.invoiceId} onChange={(e) => pickInvoice(e.target.value)} disabled={!f.customer}>
                <option value="">{f.customer ? 'Escolha a fatura' : 'Escolha primeiro o cliente'}</option>
                {invoices.map((d: any) => (
                  <option key={d.id} value={d.id}>
                    {d.fullNumber} · {dmy(d.date)} · {eur(d.grossTotal)}
                  </option>
                ))}
              </select>
            </Field>
          </>
        )}
        <Field label="Motivo">
          <input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
        </Field>
        <Field label="Notas">
          <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
      {kind === 'CLIENTE' && (
        <p className="muted small">
          A mercadoria entra no stock agora, na zona de devoluções, para inspeção. A nota de crédito cria-se depois a partir desta devolução e já não mexe no stock.
        </p>
      )}
      <h4>Artigos</h4>
      {kind === 'CLIENTE' && !lines.length && <p className="muted">Escolha o cliente e a fatura: aparecem os artigos que se podem devolver.</p>}
      {lines.length > 0 && (
        <div className="table-wrap">
          <table className="lines">
            <thead>
              <tr>
                <th>Artigo</th>
                <th className="num" style={{ width: 130 }}>
                  Qtd.
                </th>
                <th style={{ width: 190 }}>Estado</th>
                <th style={{ width: 210 }}>Decisão</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    {l.productId && !l.product ? (
                      <span>
                        <strong>{l.code}</strong> {l.description}
                      </span>
                    ) : (
                      <ProductPicker value={l.product} onChange={(p) => upd(i, 'product', p)} />
                    )}
                  </td>
                  <td>
                    <input
                      className="right"
                      inputMode="decimal"
                      value={l.quantity}
                      placeholder="0"
                      onChange={(e) => upd(i, 'quantity', e.target.value)}
                      style={l.max != null && qn(l.quantity) > l.max + 1e-9 ? { borderColor: 'var(--red)' } : undefined}
                    />
                    {l.max != null && (
                      <div className="muted small">
                        máx. {fmtQty(l.max)} {l.unit ?? ''}
                      </div>
                    )}
                  </td>
                  <td>
                    <select value={l.condition} onChange={(e) => upd(i, 'condition', e.target.value)}>
                      {Object.entries(CONDITIONS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select value={l.decision} onChange={(e) => upd(i, 'decision', e.target.value)}>
                      {Object.entries(DECISIONS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {kind !== 'CLIENTE' && (
        <button className="btn small" onClick={() => setLines([...lines, blank()])}>
          + artigo
        </button>
      )}
    </Modal>
  );
}

function ReturnView({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useAuth();
  const { data: r } = useWms(`/wms/returns/${id}`);
  const [lines, setLines] = useState<any[]>([]);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  useEffect(() => {
    if (r) setLines(r.lines.map((l: any) => ({ ...l, decision: l.decision ?? '' })));
  }, [r]);
  if (!r)
    return (
      <Modal title="Devolução" onClose={onClose}>
        <Loading />
      </Modal>
    );
  const open = !['FECHADA', 'ANULADA'].includes(r.status);
  const body = () => ({
    lines: lines.map((l) => ({
      productId: l.productId,
      lotId: l.lotId ?? null,
      quantity: String(l.quantity),
      condition: l.condition,
      decision: l.decision || undefined,
      binId: l.binId ?? null,
    })),
  });
  return (
    <Modal
      title={`${KINDS[r.kind]?.title ?? 'Devolução'} n.º ${r.number}`}
      wide
      onClose={onClose}
      footer={
        open ? (
          <>
            {r.status === 'ABERTA' && (
              <button
                className="btn"
                disabled={busy}
                onClick={() =>
                  confirm('Anular?') &&
                  run(async () => {
                    await post(`/wms/returns/${id}/cancel`, {});
                    refresh();
                    onClose();
                  }, 'Anulada')
                }
              >
                Anular
              </button>
            )}
            <button
              className="btn"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await put(`/wms/returns/${id}`, body());
                  refresh();
                }, 'Decisões guardadas')
              }
            >
              Guardar decisões
            </button>
            {can('MANAGER') && (
              <button
                className="btn primary"
                disabled={busy || lines.some((l) => !l.decision)}
                onClick={() =>
                  run(async () => {
                    await put(`/wms/returns/${id}`, body());
                    await post(`/wms/returns/${id}/process`, {});
                    refresh();
                    onClose();
                  }, 'Processada: stock movimentado')
                }
              >
                ✅ Processar
              </button>
            )}
          </>
        ) : null
      }
    >
      <p>
        <St s={r.status} /> {d2(r.date)} · {r.warehouse} {r.customer && `· ${r.customer}`} {r.supplier && `· ${r.supplier}`} {r.document && `· ${r.document}`}
        {r.reason && <> · {r.reason}</>}
      </p>
      <DataTable
        rows={lines}
        noExport
        columns={[
          { h: 'Artigo', r: (l: any) => `${l.code} ${l.description}` },
          { h: 'Lote', r: (l: any) => l.lot ?? '' },
          { h: 'Qtd.', r: (l: any) => q2(l.quantity), num: true },
          { h: 'Estado', r: (l: any) => CONDITIONS[l.condition] ?? l.condition },
          { h: 'Valor', r: (l: any) => eur(l.value), num: true },
          {
            h: 'Decisão',
            r: (l: any) =>
              open ? (
                <select value={l.decision} onChange={(e) => setLines(lines.map((x) => (x === l ? { ...x, decision: e.target.value } : x)))}>
                  {Object.entries(DECISIONS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              ) : (
                (DECISIONS[l.decision] ?? l.decision)
              ),
          },
        ]}
      />
      <ReturnFollowUp r={r} />
      <DocTrace kind="ret" id={r.id} />
    </Modal>
  );
}

/** Seguimento da devolução: nota de crédito ao cliente e devolução ao fornecedor (um só caminho, em qualquer menu) */
function ReturnFollowUp({ r }: { r: any }) {
  const nav = useNavigate();
  const toSupplier = r.lines.some((l: any) => l.decision === 'DEVOLVER_FORNECEDOR');
  if (r.status === 'ANULADA') return null;
  return (
    <div className="row mt" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      {r.kind === 'CLIENTE' &&
        r.documentId &&
        (r.creditDocumentId ? (
          <span>
            Nota de crédito: <Link to={`/vendas/documentos/${r.creditDocumentId}`}>{r.creditNumber}</Link>
          </span>
        ) : (
          <button className="btn primary" onClick={() => nav(`/vendas/novo?type=NC&from=${r.documentId}&devolucao=${r.id}`)}>
            🧾 Criar nota de crédito ao cliente
          </button>
        ))}
      {toSupplier &&
        (r.purchaseDocumentId ? (
          <span>
            Devolução ao fornecedor: <Link to={`/compras/documentos/${r.purchaseDocumentId}`}>{r.purchaseNumber}</Link>
          </span>
        ) : r.status === 'FECHADA' ? (
          <button className="btn" onClick={() => nav(`/compras/novo?type=VDF&devolucao=${r.id}`)}>
            ↪️ Criar devolução ao fornecedor
          </button>
        ) : (
          <span className="muted small">Depois de processar, os artigos a devolver ao fornecedor ficam na quarentena até criar a devolução ao fornecedor.</span>
        ))}
    </div>
  );
}

export function DamagedStock() {
  const { data } = useWms<any[]>('/wms/returns/damaged');
  const whs = useWarehouses();
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const writeOff = (r: any) =>
    run(async () => {
      const x = await post<any>('/wms/returns', {
        kind: 'DANO',
        warehouseId: r.warehouseId ?? whs[0]?.id,
        reason: `Abate de ${r.bin}`,
        lines: [{ productId: r.productId, lotId: r.lotId, quantity: String(r.quantity), condition: 'DANIFICADO', decision: 'ABATER', binId: r.binId }],
      });
      await post(`/wms/returns/${x.id}/process`, {});
      refresh();
    }, `${r.code} abatido`);
  const reintegrate = (r: any) =>
    run(async () => {
      const x = await post<any>('/wms/returns', {
        kind: 'DANO',
        warehouseId: r.warehouseId ?? whs[0]?.id,
        reason: `Reintegração de ${r.bin}`,
        lines: [{ productId: r.productId, lotId: r.lotId, quantity: String(r.quantity), condition: 'BOM', decision: 'REINTEGRAR', binId: r.binId }],
      });
      await post(`/wms/returns/${x.id}/process`, {});
      refresh();
    }, `${r.code} reintegrado no stock`);
  return (
    <>
      <PageHead title="🧪 Quarentena e danificados" sub="Stock em quarentena, nas devoluções por decidir, em posições bloqueadas ou com o lote retido" />
      <DataTable
        rows={data}
        empty="Nada em quarentena. 👍"
        exportTitle="Quarentena"
        columns={[
          { h: 'Posição', r: (r: any) => `${r.warehouse} · ${r.bin}` },
          { h: 'Zona', r: (r: any) => r.zone ?? '' },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          {
            h: 'Lote',
            r: (r: any) =>
              r.lot ? (
                <span>
                  {r.lot} <St s={r.lotStatus} />
                </span>
              ) : (
                ''
              ),
          },
          { h: 'Desde', r: (r: any) => d2(r.since) },
          { h: 'Qtd.', r: (r: any) => q2(r.quantity), num: true },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
          {
            h: '',
            r: (r: any) => (
              <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                <button className="btn small" disabled={busy} onClick={() => confirm(`Reintegrar ${q2(r.quantity)} × ${r.code} no stock vendável?`) && reintegrate(r)}>
                  Reintegrar
                </button>
                <button className="btn small" disabled={busy} onClick={() => confirm(`Abater ${q2(r.quantity)} × ${r.code}?`) && writeOff(r)}>
                  Abater
                </button>
              </span>
            ),
          },
        ]}
      />
    </>
  );
}

export function LossesBreakage() {
  const { from, to, bar } = usePeriod();
  const { data } = useWms('/wms/returns/losses', { from, to });
  const months = [...new Set<string>((data?.rows ?? []).map((r: any) => r.month))];
  return (
    <>
      <PageHead title="📉 Quebras e perdas" sub="Saídas por quebra, validade, deterioração, furto e diferenças de inventário" />
      {bar}
      {data && (
        <>
          <KpiGrid>
            <Kpi label="Total de perdas" value={data.total} invert />
            {data.byReason.slice(0, 4).map((r: any) => (
              <Kpi key={r.reason} label={r.reason} value={r.value} invert />
            ))}
          </KpiGrid>
          <div className="card" style={{ marginBottom: 16 }}>
            <ColumnChart
              labels={months.map(monthName)}
              stacked
              series={data.byReason.map((b: any, i: number) => ({
                name: b.reason,
                values: months.map((m) => data.rows.filter((r: any) => r.month === m && r.reason === b.reason).reduce((s: number, r: any) => s + r.value, 0)),
                color: ['#a0522d', '#c9a227', '#6a7d1e', '#2f6fb0', '#7a5195'][i % 5],
              }))}
            />
          </div>
          <div className="card">
            <h3>Artigos com mais perdas</h3>
            <BarList items={data.top.map((t: any) => ({ id: t.code, label: `${t.code} ${t.description}`, value: t.value, sub: `${fmtQty(t.quantity)} un.` }))} />
          </div>
        </>
      )}
    </>
  );
}

export function WriteOffs() {
  const { data } = useWms<any[]>('/wms/returns/write-offs');
  return (
    <>
      <PageHead title="🗑️ Abates" sub="Mercadoria abatida no armazém (com posição e lote), a partir de devoluções, danos ou quarentena" />
      <DataTable
        rows={data}
        empty="Sem abates."
        exportTitle="Abates"
        columns={[
          { h: 'Quando', r: (m: any) => hm(m.createdAt) },
          { h: 'Artigo', r: (m: any) => `${m.code} ${m.description}` },
          { h: 'Lote', r: (m: any) => m.lot ?? '' },
          { h: 'Posição', r: (m: any) => `${m.warehouse} · ${m.bin ?? ''}` },
          { h: 'Referência', r: (m: any) => m.reference ?? '' },
          { h: 'Qtd.', r: (m: any) => q2(m.quantity), num: true },
          { h: 'Valor', r: (m: any) => eur(m.value), num: true },
        ]}
      />
    </>
  );
}
