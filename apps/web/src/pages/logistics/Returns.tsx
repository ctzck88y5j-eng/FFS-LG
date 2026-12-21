import { useEffect, useState } from 'react';
import { BarList, ColumnChart, fmtQty, Kpi, KpiGrid } from '../../components/charts';
import { CustomerPicker, DataTable, Field, Loading, Modal, PageHead, ProductPicker, type ProductRef, SupplierPicker, useAction } from '../../components/ui';
import { post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { eur, monthName } from '../../lib/format';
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
          { h: 'Documento', r: (r: any) => r.document ?? '' },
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
  const [f, setF] = useState<any>({ warehouseId: '', customer: null, supplier: null, reason: '', notes: '', postStock: true });
  const [lines, setLines] = useState<Array<{ product: ProductRef | null; quantity: string; condition: string; decision: string }>>([
    { product: null, quantity: '', condition: kind === 'DANO' ? 'DANIFICADO' : 'BOM', decision: '' },
  ]);
  useEffect(() => {
    if (!f.warehouseId && whs[0]) setF((x: any) => ({ ...x, warehouseId: whs[0].id }));
  }, [whs, f.warehouseId]);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const ok = lines.filter((l) => l.product && Number(l.quantity.replace(',', '.')) > 0);
  const upd = (i: number, k: string, v: unknown) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <Modal
      title={`Registar: ${KINDS[kind].title.toLowerCase()}`}
      wide
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy || !ok.length || (kind === 'FORNECEDOR' && !f.supplier)}
          onClick={() =>
            run(async () => {
              const r = await post<any>('/wms/returns', {
                kind,
                warehouseId: f.warehouseId,
                customerId: f.customer?.id ?? null,
                supplierId: f.supplier?.id ?? null,
                reason: f.reason,
                notes: f.notes,
                postStock: kind === 'CLIENTE' ? f.postStock : undefined,
                lines: ok.map((l) => ({ productId: l.product!.id, quantity: l.quantity.replace(',', '.'), condition: l.condition, decision: l.decision || undefined })),
              });
              refresh();
              onClose();
              onCreated(r.id);
            }, 'Registado')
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
          <Field label="Cliente">
            <CustomerPicker value={f.customer} onChange={(c) => setF({ ...f, customer: c })} />
          </Field>
        )}
        {kind === 'FORNECEDOR' && (
          <Field label="Fornecedor">
            <SupplierPicker value={f.supplier} onChange={(s) => setF({ ...f, supplier: s })} />
          </Field>
        )}
        <Field label="Motivo">
          <input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
        </Field>
        <Field label="Notas">
          <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        {kind === 'CLIENTE' && (
          <label className="field check span-2">
            <input type="checkbox" checked={f.postStock} onChange={(e) => setF({ ...f, postStock: e.target.checked })} /> Dar entrada no stock (desmarque se a nota de crédito já
            deu entrada)
          </label>
        )}
      </div>
      <h4>Artigos</h4>
      {lines.map((l, i) => (
        <div key={i} className="form-grid" style={{ alignItems: 'end', marginBottom: 6 }}>
          <Field label="Artigo" className="span-2">
            <ProductPicker value={l.product} onChange={(p) => upd(i, 'product', p)} />
          </Field>
          <Field label="Qtd.">
            <input inputMode="decimal" value={l.quantity} onChange={(e) => upd(i, 'quantity', e.target.value)} />
          </Field>
          <Field label="Estado">
            <select value={l.condition} onChange={(e) => upd(i, 'condition', e.target.value)}>
              {Object.entries(CONDITIONS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Decisão">
            <select value={l.decision} onChange={(e) => upd(i, 'decision', e.target.value)}>
              {Object.entries(DECISIONS)
                .filter(([k]) => kind !== 'FORNECEDOR' || k === '' || k === 'DEVOLVER_FORNECEDOR')
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
          </Field>
        </div>
      ))}
      <button className="btn small" onClick={() => setLines([...lines, { product: null, quantity: '', condition: kind === 'DANO' ? 'DANIFICADO' : 'BOM', decision: '' }])}>
        + artigo
      </button>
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
                  {Object.entries(DECISIONS)
                    .filter(([k]) => r.kind !== 'FORNECEDOR' || k === '' || k === 'DEVOLVER_FORNECEDOR')
                    .map(([k, v]) => (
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
    </Modal>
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
