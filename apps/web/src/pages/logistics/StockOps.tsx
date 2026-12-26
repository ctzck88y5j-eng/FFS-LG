import { emptyResp, ResponsibleFields } from '../../components/Responsible';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ColumnChart, fmtInt, fmtPct, fmtQty, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Modal, PageHead, ProductPicker, type ProductRef, Tabs, useAction } from '../../components/ui';
import { post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { eur, monthName } from '../../lib/format';
import { usePeriod } from '../finance/common';
import { Bar, d2, hm, MOVE_KINDS, q2, St, useWarehouses, useWms, useWmsRefresh, WhSelect } from './common';

const STOCK_ST = ['', 'Rutura', 'Sem disponível', 'Abaixo da segurança', 'Abaixo do mínimo', 'Acima do máximo', 'OK'];

// ───────────── Stock em tempo real (disponível / reservado / bloqueado / trânsito) ─────────────

export function RealtimeStock() {
  const nav = useNavigate();
  const [wh, setWh] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const { data } = useWms<any[]>('/wms/stock', { warehouseId: wh, q, status });
  const t = (k: string) => (data ?? []).reduce((s, r) => s + (r[k] ?? 0), 0);
  return (
    <>
      <PageHead title="📊 Stock em tempo real" sub="Físico, reservado para encomendas, bloqueado/quarentena, disponível, por arrumar, em trânsito e encomendado" />
      {data && (
        <KpiGrid>
          <Kpi label="Stock físico" value={t('stock')} fmt={fmtQty} />
          <Kpi label="Reservado" value={t('reserved')} fmt={fmtQty} />
          <Kpi label="Bloqueado / quarentena" value={t('blocked')} fmt={fmtQty} tone={t('blocked') ? 'warn' : undefined} />
          <Kpi label="Disponível" value={t('available')} fmt={fmtQty} />
          <Kpi label="Em trânsito" value={t('inTransit')} fmt={fmtQty} />
          <Kpi label="Valor" value={t('value')} />
        </KpiGrid>
      )}
      <Bar>
        <WhSelect value={wh} onChange={setWh} />
        <Field label="Procurar">
          <input value={q} placeholder="código, descrição ou EAN" onChange={(e) => setQ(e.target.value)} />
        </Field>
        <Field label="Estado">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {STOCK_ST.map((s) => (
              <option key={s} value={s}>
                {s || 'Todos'}
              </option>
            ))}
          </select>
        </Field>
      </Bar>
      <DataTable
        rows={data}
        exportTitle="Stock em tempo real"
        onRow={(r: any) => nav(`/logistica/artigo-360?id=${r.id}`)}
        rowClass={(r: any) => (r.status === 'Rutura' || r.status === 'Sem disponível' ? 'warn' : '')}
        columns={[
          {
            h: 'Artigo',
            r: (r: any) => (
              <span>
                <strong>{r.code}</strong> {r.description}
              </span>
            ),
          },
          { h: 'Armazém', r: (r: any) => r.warehouse },
          { h: 'Físico', r: (r: any) => q2(r.stock), num: true },
          { h: 'Reservado', r: (r: any) => q2(r.reserved), num: true },
          { h: 'Bloqueado', r: (r: any) => q2(r.blocked), num: true },
          { h: 'Disponível', r: (r: any) => <strong>{q2(r.available)}</strong>, num: true },
          { h: 'Por arrumar', r: (r: any) => q2(r.toPutaway), num: true },
          { h: 'Trânsito', r: (r: any) => q2(r.inTransit), num: true },
          { h: 'Encomendado', r: (r: any) => q2(r.onOrder), num: true },
          { h: 'Mín.', r: (r: any) => q2(r.minStock), num: true },
          { h: 'Posições', r: (r: any) => <span className="small">{r.bins ?? ''}</span> },
          { h: 'Estado', r: (r: any) => r.status },
        ]}
      />
    </>
  );
}

export function TransitStock() {
  const { data } = useWms('/wms/stock/transit');
  return (
    <>
      <PageHead title="🚚 Stock em trânsito" sub="Transferências entre armazéns já expedidas e encomendas a fornecedores por receber" />
      <h3>Transferências entre armazéns</h3>
      <DataTable
        rows={data?.transfers}
        empty="Sem transferências em trânsito."
        columns={[
          { h: 'N.º', r: (r: any) => r.number },
          { h: 'De → para', r: (r: any) => `${r.from} → ${r.to}` },
          { h: 'Expedida', r: (r: any) => hm(r.shippedAt) },
          { h: 'Prevista', r: (r: any) => d2(r.expectedDate) },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Qtd.', r: (r: any) => q2(r.quantity), num: true },
        ]}
      />
      <h3>Encomendas a fornecedores</h3>
      <DataTable
        rows={data?.purchases}
        empty="Sem encomendas por receber."
        columns={[
          { h: 'Encomenda', r: (r: any) => r.number },
          { h: 'Fornecedor', r: (r: any) => r.supplier },
          { h: 'Estado', r: (r: any) => (r.stage === 'SHIPPED' ? '🚚 Expedida' : (r.stage ?? '')) },
          { h: 'Prevista', r: (r: any) => d2(r.expectedDate) },
          { h: 'Tracking', r: (r: any) => r.tracking ?? '' },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Qtd.', r: (r: any) => q2(r.quantity), num: true },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
        ]}
      />
    </>
  );
}

export function BlockedStock() {
  const { data } = useWms<any[]>('/wms/stock/blocked');
  const { can } = useAuth();
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const total = (data ?? []).reduce((s, r) => s + r.value, 0);
  return (
    <>
      <PageHead title="🔒 Stock bloqueado e em quarentena" sub="Posições bloqueadas, zonas de quarentena e devoluções, lotes retidos — não está disponível para venda" />
      {data && (
        <KpiGrid>
          <Kpi label="Linhas" value={data.length} fmt={fmtInt} />
          <Kpi label="Valor retido" value={total} tone={total ? 'warn' : undefined} />
        </KpiGrid>
      )}
      <DataTable
        rows={data}
        empty="Nada bloqueado. 👍"
        exportTitle="Stock bloqueado"
        columns={[
          { h: 'Motivo', r: (r: any) => r.reason },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Armazém', r: (r: any) => r.warehouse },
          { h: 'Posição', r: (r: any) => r.bin },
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
          { h: 'Validade', r: (r: any) => d2(r.expiryDate) },
          { h: 'Qtd.', r: (r: any) => q2(r.quantity), num: true },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
          {
            h: '',
            r: (r: any) =>
              can('MANAGER') && r.lotId && r.lotStatus !== 'LIBERADO' ? (
                <button
                  className="btn small"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await post(`/wms/lots/${r.lotId}/status`, { status: 'LIBERADO' });
                      refresh();
                    }, `Lote ${r.lot} liberado`)
                  }
                >
                  Liberar lote
                </button>
              ) : null,
          },
        ]}
      />
    </>
  );
}

export function MinMax() {
  const { can } = useAuth();
  const { data } = useWms<any[]>('/wms/stock/min-max');
  const [only, setOnly] = useState(true);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const rows = (data ?? []).filter((r) => !only || r.suggested.minStock !== r.minStock || r.suggested.maxStock !== r.maxStock || r.suggested.safetyStock !== r.safetyStock);
  const picked = rows.filter((r) => sel[r.id]);
  const apply = () =>
    run(
      async () => {
        const r = await put<any>('/wms/catalog', {
          rows: picked.map((r) => ({ id: r.id, minStock: String(r.suggested.minStock), maxStock: String(r.suggested.maxStock), safetyStock: String(r.suggested.safetyStock) })),
        });
        setSel({});
        refresh();
        return r;
      },
      (r: any) => `${r.updated} artigo(s) atualizado(s)`,
    );
  return (
    <>
      <PageHead
        title="⚖️ Mínimos, máximos e stock de segurança"
        sub="Sugestões a partir do consumo dos últimos 90 dias, da variabilidade semanal e do prazo do fornecedor (nível de serviço ≈95%)"
      >
        {can('MANAGER') && (
          <button className="btn primary" disabled={busy || !picked.length} onClick={apply}>
            Aplicar sugestões ({picked.length})
          </button>
        )}
      </PageHead>
      <Bar>
        <label className="field check">
          <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Só os que mudam
        </label>
        {can('MANAGER') && (
          <button className="btn small" onClick={() => setSel(Object.fromEntries(rows.map((r) => [r.id, true])))}>
            Selecionar todos
          </button>
        )}
      </Bar>
      <DataTable
        rows={data ? rows : undefined}
        exportTitle="Mínimos e máximos"
        columns={[
          ...(can('MANAGER') ? [{ h: '', r: (r: any) => <input type="checkbox" checked={!!sel[r.id]} onChange={(e) => setSel({ ...sel, [r.id]: e.target.checked })} /> }] : []),
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'ABC', r: (r: any) => r.cls },
          { h: 'Stock', r: (r: any) => q2(r.stock), num: true },
          { h: 'Consumo/dia', r: (r: any) => q2(r.daily), num: true },
          { h: 'Cobertura', r: (r: any) => (r.coverDays == null ? '—' : `${r.coverDays} d`), num: true },
          { h: 'Prazo', r: (r: any) => `${r.leadDays} d`, num: true },
          {
            h: 'Segurança',
            r: (r: any) => (
              <span>
                {q2(r.safetyStock)} → <strong>{r.suggested.safetyStock}</strong>
              </span>
            ),
            num: true,
          },
          {
            h: 'Mínimo',
            r: (r: any) => (
              <span>
                {q2(r.minStock)} → <strong>{r.suggested.minStock}</strong>
              </span>
            ),
            num: true,
          },
          {
            h: 'Máximo',
            r: (r: any) => (
              <span>
                {q2(r.maxStock)} → <strong>{r.suggested.maxStock}</strong>
              </span>
            ),
            num: true,
          },
        ]}
      />
    </>
  );
}

export function RotationRules() {
  const { data } = useWms('/wms/stock/rotation');
  return (
    <>
      <PageHead title="🔄 FIFO / FEFO" sub={`Regra de rotação de cada artigo (geral: ${data?.defaultRule ?? '…'}) e o próximo lote e posição que sai`} />
      <DataTable
        rows={data?.rows}
        empty="Sem stock nas posições."
        exportTitle="Rotação"
        columns={[
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Regra', r: (r: any) => <strong>{r.rule}</strong> },
          { h: 'Própria', r: (r: any) => (r.rotation ? '✓' : '') },
          { h: 'Lotes', r: (r: any) => r.lots, num: true },
          { h: 'Posições', r: (r: any) => r.bins, num: true },
          { h: 'Stock', r: (r: any) => q2(r.stock), num: true },
          { h: 'Sai primeiro', r: (r: any) => (r.next ? `${r.next.bin}${r.next.lot ? ` · lote ${r.next.lot}` : ''}` : '—') },
          { h: 'Validade', r: (r: any) => d2(r.next?.expiryDate) },
          { h: 'Entrada', r: (r: any) => d2(r.next?.receivedAt) },
        ]}
      />
    </>
  );
}

const AGE_LABELS: Record<string, string> = { d30: '≤ 30 dias', d90: '31–90', d180: '91–180', d365: '181–365', older: '> 1 ano' };

export function StockAgeing() {
  const { data } = useWms('/wms/stock/ageing');
  return (
    <>
      <PageHead title="⏳ Antiguidade do stock" sub="Há quanto tempo o stock está no armazém (data de entrada na posição)" />
      {data && (
        <div className="card" style={{ marginBottom: 16 }}>
          <ColumnChart labels={data.buckets.map((b: any) => AGE_LABELS[b.key])} series={[{ name: 'Valor', values: data.buckets.map((b: any) => b.value), color: '#6a7d1e' }]} />
        </div>
      )}
      <DataTable
        rows={data?.rows}
        empty="Sem stock nas posições."
        exportTitle="Antiguidade do stock"
        columns={[
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Qtd.', r: (r: any) => q2(r.qty), num: true },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
          { h: 'Idade média', r: (r: any) => `${r.avgAge} d`, num: true },
          { h: 'Mais antigo', r: (r: any) => d2(r.oldest) },
          ...Object.entries(AGE_LABELS).map(([k, l]) => ({ h: l, r: (r: any) => (r[k] ? q2(r[k]) : ''), num: true })),
        ]}
      />
    </>
  );
}

// ───────────── Movimentos internos ─────────────

export function Transfers() {
  const { can } = useAuth();
  const whs = useWarehouses();
  const { data } = useWms<any[]>('/wms/transfers');
  const [add, setAdd] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const act = (t: any, a: string, msg: string) =>
    run(async () => {
      await post(`/wms/transfers/${t.id}/${a}`, {});
      refresh();
    }, msg);
  const lines = (add?.lines ?? []).filter((l: any) => l.product && Number(l.quantity) > 0);
  return (
    <>
      <PageHead title="🔁 Transferências entre armazéns" sub="Preparação (picking na origem), trânsito e receção no destino, com o stock atualizado em cada passo">
        {can('MANAGER') && whs.length > 1 && (
          <button
            className="btn primary"
            onClick={() => setAdd({ fromWarehouseId: whs[0].id, toWarehouseId: whs[1].id, expectedDate: '', notes: '', lines: [{ product: null, quantity: '' }] })}
          >
            + Transferência
          </button>
        )}
      </PageHead>
      {whs.length < 2 && <div className="alert info">Para transferir entre armazéns crie um segundo armazém nas Configurações.</div>}
      <DataTable
        rows={data}
        empty="Sem transferências."
        rowClass={(t: any) => (t.status === 'ANULADA' ? 'cancelled' : '')}
        columns={[
          { h: 'N.º', r: (t: any) => <strong>{t.number}</strong> },
          { h: 'Estado', r: (t: any) => <St s={t.status} /> },
          { h: 'De → para', r: (t: any) => `${t.from} → ${t.to}` },
          { h: 'Artigos', r: (t: any) => <span className="small">{(t.lines ?? []).map((l: any) => `${l.code} ×${q2(l.quantity)}`).join(', ')}</span> },
          { h: 'Prevista', r: (t: any) => d2(t.expectedDate) },
          { h: 'Expedida', r: (t: any) => hm(t.shippedAt) },
          { h: 'Recebida', r: (t: any) => hm(t.receivedAt) },
          {
            h: '',
            r: (t: any) =>
              can('MANAGER') ? (
                <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                  {t.status === 'PREPARACAO' && (
                    <button className="btn small primary" disabled={busy} onClick={() => act(t, 'ship', 'Transferência expedida: em trânsito')}>
                      Expedir
                    </button>
                  )}
                  {t.status === 'TRANSITO' && (
                    <button className="btn small primary" disabled={busy} onClick={() => act(t, 'receive', 'Transferência recebida no destino')}>
                      Receber
                    </button>
                  )}
                  {['PREPARACAO', 'TRANSITO'].includes(t.status) && (
                    <button className="btn small" disabled={busy} onClick={() => confirm('Anular a transferência?') && act(t, 'cancel', 'Transferência anulada')}>
                      Anular
                    </button>
                  )}
                </span>
              ) : null,
          },
        ]}
      />
      {add && (
        <Modal
          title="Nova transferência"
          onClose={() => setAdd(null)}
          wide
          footer={
            <button
              className="btn primary"
              disabled={busy || !lines.length || add.fromWarehouseId === add.toWarehouseId}
              onClick={() =>
                run(async () => {
                  await post('/wms/transfers', {
                    fromWarehouseId: add.fromWarehouseId,
                    toWarehouseId: add.toWarehouseId,
                    expectedDate: add.expectedDate || null,
                    notes: add.notes,
                    lines: lines.map((l: any) => ({ productId: l.product.id, quantity: String(l.quantity).replace(',', '.') })),
                  });
                  setAdd(null);
                  refresh();
                }, 'Transferência criada (tarefa de picking na origem)')
              }
            >
              Criar
            </button>
          }
        >
          <div className="form-grid">
            <WhSelect label="De" value={add.fromWarehouseId} all={false} onChange={(v) => setAdd({ ...add, fromWarehouseId: v })} />
            <WhSelect label="Para" value={add.toWarehouseId} all={false} onChange={(v) => setAdd({ ...add, toWarehouseId: v })} />
            <Field label="Data prevista">
              <input type="date" value={add.expectedDate} onChange={(e) => setAdd({ ...add, expectedDate: e.target.value })} />
            </Field>
            <Field label="Notas">
              <input value={add.notes} onChange={(e) => setAdd({ ...add, notes: e.target.value })} />
            </Field>
          </div>
          {add.lines.map((l: any, i: number) => (
            <div key={i} className="form-grid" style={{ alignItems: 'end' }}>
              <Field label="Artigo" className="span-2">
                <ProductPicker value={l.product} onChange={(p) => setAdd({ ...add, lines: add.lines.map((x: any, j: number) => (j === i ? { ...x, product: p } : x)) })} />
              </Field>
              <Field label="Quantidade">
                <input
                  inputMode="decimal"
                  value={l.quantity}
                  onChange={(e) => setAdd({ ...add, lines: add.lines.map((x: any, j: number) => (j === i ? { ...x, quantity: e.target.value } : x)) })}
                />
              </Field>
            </div>
          ))}
          <button className="btn small" onClick={() => setAdd({ ...add, lines: [...add.lines, { product: null, quantity: '' }] })}>
            + artigo
          </button>
        </Modal>
      )}
    </>
  );
}

/** Movimentos entre localizações e ajustamentos de uma posição */
export function BinMoves() {
  const { can } = useAuth();
  const [wh, setWh] = useState('');
  const whs = useWarehouses();
  const id = wh || whs[0]?.id || '';
  const [product, setProduct] = useState<ProductRef | null>(null);
  const { data } = useWms<any[]>('/wms/stock/bins', { warehouseId: id, productId: product?.id }, !!id);
  const bins = useWms<any[]>('/wms/bins', { warehouseId: id }, !!id).data ?? [];
  const [mv, setMv] = useState<any>(null);
  const [adj, setAdj] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  return (
    <>
      <PageHead title="↔️ Movimentos entre posições e ajustamentos" sub="Mudar stock de posição (com lote) e acertar a quantidade de uma posição; o histórico fica registado" />
      <Bar>
        <WhSelect value={id} onChange={setWh} all={false} />
        <div style={{ minWidth: 280 }}>
          <Field label="Artigo">
            <ProductPicker value={product} onChange={setProduct} />
          </Field>
        </div>
      </Bar>
      <DataTable
        rows={data}
        empty="Sem stock nas posições."
        columns={[
          { h: 'Posição', r: (r: any) => <strong>{r.bin}</strong> },
          { h: 'Zona', r: (r: any) => r.zone ?? '' },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          {
            h: 'Lote',
            r: (r: any) =>
              r.lot ? (
                <span>
                  {r.lot} {r.lotStatus !== 'LIBERADO' && <St s={r.lotStatus} />}
                </span>
              ) : (
                ''
              ),
          },
          { h: 'Validade', r: (r: any) => d2(r.expiryDate) },
          { h: 'Idade', r: (r: any) => `${r.ageDays} d`, num: true },
          { h: 'Qtd.', r: (r: any) => q2(r.quantity), num: true },
          {
            h: '',
            r: (r: any) => (
              <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                <button className="btn small" onClick={() => setMv({ r, toBinId: '', quantity: String(r.quantity) })}>
                  Mover
                </button>
                {can('MANAGER') && (
                  <button className="btn small" onClick={() => setAdj({ r, counted: String(r.quantity), reason: '', ...emptyResp() })}>
                    Ajustar
                  </button>
                )}
              </span>
            ),
          },
        ]}
      />
      {mv && (
        <Modal
          title={`Mover ${mv.r.code} de ${mv.r.bin}`}
          onClose={() => setMv(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || !mv.toBinId || !(Number(String(mv.quantity).replace(',', '.')) > 0)}
              onClick={() =>
                run(async () => {
                  await post('/wms/moves', {
                    fromBinId: mv.r.binId,
                    toBinId: mv.toBinId,
                    productId: mv.r.productId,
                    lotId: mv.r.lotId,
                    quantity: String(mv.quantity).replace(',', '.'),
                  });
                  setMv(null);
                  refresh();
                }, 'Movimento registado')
              }
            >
              Mover
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Para a posição">
              <select value={mv.toBinId} onChange={(e) => setMv({ ...mv, toBinId: e.target.value })}>
                <option value="">—</option>
                {bins
                  .filter((b) => b.id !== mv.r.binId && b.active)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} · {b.zoneName ?? ''} {b.blocked ? '🔒' : ''} {b.items ? `(${b.items})` : '(livre)'}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Quantidade">
              <input inputMode="decimal" value={mv.quantity} onChange={(e) => setMv({ ...mv, quantity: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
      {adj && (
        <Modal
          title={`Ajustar ${adj.r.code} em ${adj.r.bin}`}
          onClose={() => setAdj(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy || adj.counted === ''}
              onClick={() =>
                run(async () => {
                  await post('/wms/bins/adjust', {
                    binId: adj.r.binId,
                    productId: adj.r.productId,
                    lotId: adj.r.lotId,
                    counted: String(adj.counted).replace(',', '.'),
                    reason: adj.reason,
                    ...(adj.responsibleId ? { responsibleId: adj.responsibleId, chargeResponsible: adj.chargeResponsible } : {}),
                  });
                  setAdj(null);
                  refresh();
                }, 'Ajustamento registado (stock acertado)')
              }
            >
              Ajustar
            </button>
          }
        >
          <p className="muted small">Atual: {q2(adj.r.quantity)}. A diferença gera um movimento de stock (acerto) e fica no histórico.</p>
          <div className="form-grid">
            <Field label="Quantidade real">
              <input inputMode="decimal" value={adj.counted} onChange={(e) => setAdj({ ...adj, counted: e.target.value })} />
            </Field>
            <Field label="Motivo">
              <select value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })}>
                <option value="">Acerto</option>
                <option>Quebra</option>
                <option>Erro de arrumação</option>
                <option>Contagem</option>
                <option>Furto</option>
                <option>Validade</option>
              </select>
            </Field>
            {Number(String(adj.counted).replace(',', '.')) < Number(adj.r.quantity) && (
              <ResponsibleFields value={{ responsibleId: adj.responsibleId ?? '', chargeResponsible: !!adj.chargeResponsible }} onChange={(r) => setAdj({ ...adj, ...r })} />
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

export function Replenishment() {
  const { data } = useWms<any[]>('/wms/replenishment');
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const due = (data ?? []).filter((r) => r.due && !r.taskId && r.need > 0).length;
  return (
    <>
      <PageHead title="🔂 Reposição de picking" sub="Posições de picking (com artigo fixo) abaixo do ponto de reposição e stock disponível na reserva">
        <button
          className="btn primary"
          disabled={busy || !due}
          onClick={() =>
            run(
              async () => {
                const r = await post<any>('/wms/replenishment', {});
                refresh();
                return r;
              },
              (r: any) => `${r.tasks} tarefa(s) de reposição criada(s)`,
            )
          }
        >
          Criar tarefas ({due})
        </button>
      </PageHead>
      <DataTable
        rows={data}
        empty="Nenhuma posição de picking precisa de reposição. Defina o artigo fixo e o mínimo/máximo nas posições de picking."
        rowClass={(r: any) => (r.urgent ? 'warn' : '')}
        columns={[
          { h: 'Armazém', r: (r: any) => r.warehouse },
          { h: 'Posição', r: (r: any) => <strong>{r.bin}</strong> },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Atual', r: (r: any) => q2(r.current), num: true },
          { h: 'Ponto', r: (r: any) => q2(r.point), num: true },
          { h: 'Máximo', r: (r: any) => q2(r.max), num: true },
          { h: 'Reservado', r: (r: any) => q2(r.reserved), num: true },
          { h: 'Na reserva', r: (r: any) => q2(r.reserve), num: true },
          { h: 'Repor', r: (r: any) => <strong>{q2(r.need)}</strong>, num: true },
          { h: 'Estado', r: (r: any) => (r.taskId ? '📋 Tarefa criada' : r.urgent ? '🔴 Urgente' : 'A repor') },
          {
            h: '',
            r: (r: any) =>
              r.taskId ? (
                <button
                  className="btn small"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await post(`/wms/tasks/${r.taskId}/execute`, {});
                      refresh();
                    }, 'Reposição feita')
                  }
                >
                  Executar
                </button>
              ) : null,
          },
        ]}
      />
    </>
  );
}

export function MoveHistory() {
  const { from, to, bar } = usePeriod(new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const { data } = useWms<any[]>('/wms/moves', { from, to, kind, q });
  const cons = useWms('/wms/consistency');
  const { can } = useAuth();
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  return (
    <>
      <PageHead title="📜 Histórico de movimentos" sub="Cada entrada, saída, arrumação, reposição, transferência e acerto — por posição, lote, operador e utilizador" />
      {cons.data && !cons.data.ok && (
        <div className="alert warn">
          {cons.data.differences.length} artigo(s) com o stock do armazém diferente da soma das posições.{' '}
          {can('MANAGER') && (
            <button
              className="btn small"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await post('/wms/consistency/fix', {});
                  refresh();
                }, 'Posições acertadas ao stock')
              }
            >
              Acertar posições
            </button>
          )}
        </div>
      )}
      {bar}
      <Bar>
        <Field label="Tipo">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(MOVE_KINDS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Procurar">
          <input value={q} placeholder="artigo ou referência" onChange={(e) => setQ(e.target.value)} />
        </Field>
      </Bar>
      <DataTable
        rows={data}
        exportTitle="Movimentos do armazém"
        columns={[
          { h: 'Quando', r: (m: any) => hm(m.at) },
          { h: 'Tipo', r: (m: any) => MOVE_KINDS[m.kind] ?? m.kind },
          { h: 'Artigo', r: (m: any) => `${m.code} ${m.description}` },
          { h: 'Lote', r: (m: any) => m.lot ?? '' },
          { h: 'De → para', r: (m: any) => `${m.from ?? '·'} → ${m.to ?? '·'}` },
          { h: 'Armazém', r: (m: any) => m.warehouse ?? '' },
          { h: 'Qtd.', r: (m: any) => q2(m.quantity), num: true },
          { h: 'Documento', r: (m: any) => m.document ?? m.reference ?? '' },
          { h: 'Quem', r: (m: any) => m.operator ?? m.user ?? '' },
        ]}
      />
    </>
  );
}

// ───────────── Inventários ─────────────

export function CycleCounts() {
  const nav = useNavigate();
  const { can } = useAuth();
  const whs = useWarehouses();
  const [wh, setWh] = useState('');
  const id = wh || whs[0]?.id || '';
  const [cls, setCls] = useState('');
  const [onlyDue, setOnlyDue] = useState(true);
  const [blind, setBlind] = useState(true);
  const { data } = useWms<any[]>('/wms/counts/cycle', { warehouseId: id }, !!id);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const rows = (data ?? []).filter((r) => (!onlyDue || r.due) && (!cls || r.cls === cls));
  return (
    <>
      <PageHead title="🔢 Inventário rotativo" sub="Contagens frequentes por classe ABC (A mais vezes, C menos), sem parar o armazém">
        {can('MANAGER') && (
          <button
            className="btn primary"
            disabled={busy || !rows.some((r) => r.due)}
            onClick={() =>
              run(async () => {
                const c = await post<any>('/wms/counts/cycle', { warehouseId: id, cls, blind, limit: 30 });
                refresh();
                nav(`/stocks/inventario/${c.id}`);
              }, 'Contagem rotativa criada')
            }
          >
            Criar contagem (até 30 artigos)
          </button>
        )}
      </PageHead>
      <Bar>
        <WhSelect value={id} onChange={setWh} all={false} />
        <Field label="Classe">
          <select value={cls} onChange={(e) => setCls(e.target.value)}>
            <option value="">Todas</option>
            <option>A</option>
            <option>B</option>
            <option>C</option>
          </select>
        </Field>
        <label className="field check">
          <input type="checkbox" checked={onlyDue} onChange={(e) => setOnlyDue(e.target.checked)} /> Só em atraso
        </label>
        <label className="field check">
          <input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} /> Contagem cega (sem mostrar o stock)
        </label>
      </Bar>
      <DataTable
        rows={data ? rows : undefined}
        empty="Nenhum artigo com contagem em atraso. 👍"
        exportTitle="Plano de inventário rotativo"
        columns={[
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'ABC', r: (r: any) => r.cls },
          { h: 'Frequência', r: (r: any) => `${r.frequency} d`, num: true },
          { h: 'Stock', r: (r: any) => q2(r.stock), num: true },
          { h: 'Última contagem', r: (r: any) => d2(r.lastCount) },
          { h: 'Última diferença', r: (r: any) => (r.lastDiff ? q2(r.lastDiff) : ''), num: true },
          { h: 'Próxima', r: (r: any) => (r.nextCount ? d2(r.nextCount) : 'nunca contado') },
          { h: 'Estado', r: (r: any) => (r.inOpenCount ? '📋 Em contagem' : r.due ? `⚠️ ${r.overdueDays >= 9999 ? 'nunca' : `${r.overdueDays} d atraso`}` : 'Em dia') },
        ]}
      />
    </>
  );
}

export function CountApprovals() {
  const nav = useNavigate();
  const { can } = useAuth();
  const [st, setSt] = useState<'Aberto' | 'Fechado' | ''>('Aberto');
  const { data } = useWms<any[]>('/wms/counts', { status: st });
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  return (
    <>
      <PageHead title="✅ Aprovação de ajustamentos" sub="Contagens prontas: veja as diferenças e o valor, e aprove para acertar o stock (acima do limite definido exige gestor)" />
      <Tabs
        tabs={[
          ['Aberto', 'Por aprovar'],
          ['Fechado', 'Aprovadas'],
          ['', 'Todas'],
        ]}
        value={st}
        onChange={setSt}
      />
      <DataTable
        rows={data}
        empty="Sem contagens."
        onRow={(c: any) => nav(`/stocks/inventario/${c.id}`)}
        columns={[
          {
            h: 'Contagem',
            r: (c: any) => (
              <strong>
                {c.year}/{c.number}
              </strong>
            ),
          },
          { h: 'Data', r: (c: any) => d2(c.date) },
          { h: 'Tipo', r: (c: any) => `${c.kind ?? 'GERAL'}${c.blind ? ' 🙈' : ''}` },
          { h: 'Armazém', r: (c: any) => c.warehouse },
          { h: 'Descrição', r: (c: any) => c.description },
          { h: 'Contados', r: (c: any) => `${c.counted}/${c.lines}`, num: true },
          { h: 'Com diferença', r: (c: any) => (c.withDiff == null ? '🙈' : c.withDiff), num: true },
          { h: 'Valor diferenças', r: (c: any) => (c.diffValue == null ? '🙈' : eur(c.diffValue)), num: true },
          { h: 'Precisão', r: (c: any) => (c.accuracy == null ? '—' : `${c.accuracy}%`), num: true },
          {
            h: 'Estado',
            r: (c: any) => (c.status === 'Fechado' ? `Aprovada por ${c.closedBy ?? '—'}` : c.ready ? (c.needsApproval ? '⚠️ Exige gestor' : 'Pronta') : 'Em contagem'),
          },
          {
            h: '',
            r: (c: any) =>
              c.status === 'Aberto' && c.ready && (can('MANAGER') || !c.needsApproval) ? (
                <button
                  className="btn small primary"
                  disabled={busy}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirm('Aprovar e acertar o stock?'))
                      run(async () => {
                        await post(`/wms/counts/${c.id}/approve`, {});
                        refresh();
                      }, 'Contagem aprovada: stock acertado');
                  }}
                >
                  Aprovar
                </button>
              ) : null,
          },
        ]}
      />
    </>
  );
}

export function CountReconciliation() {
  const { data } = useWms<any[]>('/wms/counts/reconciliation');
  return (
    <>
      <PageHead title="🧮 Reconciliação" sub="Diferenças entre o sistema e o contado, com valor e artigos com diferenças repetidas" />
      <DataTable
        rows={data}
        empty="Sem diferenças nas contagens. 👍"
        exportTitle="Reconciliação de inventário"
        columns={[
          { h: 'Contagem', r: (r: any) => `${r.count} · ${d2(r.date)}` },
          { h: 'Estado', r: (r: any) => r.status },
          { h: 'Armazém', r: (r: any) => r.warehouse },
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'Local', r: (r: any) => r.location ?? '' },
          { h: 'Sistema', r: (r: any) => q2(r.systemQty), num: true },
          { h: 'Contado', r: (r: any) => q2(r.countedQty), num: true },
          { h: 'Diferença', r: (r: any) => <strong style={{ color: r.difference < 0 ? '#a33' : '#2a7' }}>{q2(r.difference)}</strong>, num: true },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
          { h: 'Motivo', r: (r: any) => r.reason ?? '' },
          { h: 'Repetida', r: (r: any) => (r.recurring > 1 ? `⚠️ ${r.recurring}×` : '') },
        ]}
      />
    </>
  );
}

export function CountAudit() {
  const { data } = useWms('/wms/counts/audit');
  return (
    <>
      <PageHead title="🕵️ Auditoria de inventários" sub="Precisão do inventário ao longo do tempo, quebras e sobras, e registo de quem contou e aprovou" />
      {data && (
        <>
          <KpiGrid>
            <Kpi label="Precisão" value={data.accuracy} fmt={fmtPct} tone={data.accuracy < 95 ? 'warn' : 'good'} />
            <Kpi label="Contagens fechadas" value={data.counts.length} fmt={fmtInt} />
            <Kpi label="Linhas contadas" value={data.lines} fmt={fmtInt} sub={`${data.avgPerCount} por contagem`} />
            <Kpi label="Quebras" value={data.months.reduce((s: number, m: any) => s + m.loss, 0)} invert />
            <Kpi label="Sobras" value={data.months.reduce((s: number, m: any) => s + m.gain, 0)} />
          </KpiGrid>
          {data.months.length > 0 && (
            <div className="card" style={{ marginBottom: 16 }}>
              <h3>Precisão por mês</h3>
              <ColumnChart
                labels={data.months.map((m: any) => monthName(m.month))}
                series={[{ name: 'Precisão', values: data.months.map((m: any) => m.accuracy), color: '#6a7d1e' }]}
                fmt={fmtPct}
              />
            </div>
          )}
          <h3>Registo</h3>
          <DataTable
            rows={data.log}
            empty="Sem registos."
            columns={[
              { h: 'Quando', r: (a: any) => hm(a.at) },
              { h: 'Ação', r: (a: any) => a.action },
              { h: 'Utilizador', r: (a: any) => a.user ?? '' },
              { h: 'Detalhe', r: (a: any) => <span className="small muted">{a.data ? JSON.stringify(a.data).slice(0, 120) : ''}</span> },
            ]}
          />
        </>
      )}
    </>
  );
}
