import { useQuery, useQueryClient } from '@tanstack/react-query';
import { OrderPreview } from '../../components/OrderPreview';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { fmtInt, fmtQty, Kpi, KpiGrid, Meter } from '../../components/charts';
import { DataTable, Field, Loading, Modal, PageHead, PrintPage, Tabs, useAction } from '../../components/ui';
import { del, get, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { eur, toDate, today } from '../../lib/format';
import { Bar, d2, hm, PctBar, q2, St, useWarehouses, useWms, useWmsRefresh } from './common';
import { BackorderTag, MissingLines } from '../../components/Backorder';

const STRATEGIES: Record<string, string> = {
  INDIVIDUAL: 'Individual (uma lista por encomenda)',
  LOTE: 'Por lotes (várias encomendas numa lista)',
  ZONA: 'Por zonas (percurso só numa zona)',
  ONDA: 'Por ondas (código de onda)',
  ROTA: 'Por rota (uma lista por localidade)',
};
const STAGE_COLORS: Record<string, string> = { 'POR INICIAR': '', 'EM PICKING': 'orange', SEPARADO: 'blue', CONFERIDO: 'teal', EMBALADO: 'green' };
const Stage = ({ s }: { s: string }) => <span className={`badge ${STAGE_COLORS[s] ?? ''}`}>{s.charAt(0) + s.slice(1).toLowerCase()}</span>;

function useOperators() {
  return useWms<any[]>('/wms/resources/operators').data ?? [];
}

// ───────────── Encomendas para preparar (único sítio onde se cria o picking) ─────────────

const STOCK_COLORS: Record<string, string> = { COMPLETA: 'green', PARCIAL: 'orange', 'SEM STOCK': 'red' };

export function OrdersToPick() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data } = useWms('/wms/outbound/orders');
  const ops = useOperators();
  const zones = useWms<any[]>('/wms/zones').data ?? [];
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [strategy, setStrategy] = useState('LOTE');
  const [mode, setMode] = useState<'TOTAL' | 'ORDER'>('TOTAL');
  const [operatorId, setOperatorId] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [onlyReady, setOnlyReady] = useState(false);
  const [preview, setPreview] = useState<any | null>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  // as que voltaram do picking com faltas também ficam aqui (a laranja enquanto não houver stock)
  const free = (data?.orders ?? []).filter((o: any) => (!o.picking || o.backorder) && (!onlyReady || o.stock === 'COMPLETA'));
  const canPick = (o: any) => o.backorder !== 'NO_STOCK' && Number(o.ordered) > 0;
  const ids = free.filter((o: any) => sel[o.id] && canPick(o)).map((o: any) => o.id);
  const refreshAll = () => (refresh(), qc.invalidateQueries());
  const create = () =>
    run(
      async () => {
        const r = await post<any>('/wms/outbound/waves', { strategy, mode, documentIds: ids, operatorId: operatorId || null, zoneId: strategy === 'ZONA' ? zoneId || null : null });
        setSel({});
        refreshAll();
        if (r.created.length === 1 && !r.errors.length) nav(`/logistica/picking/${r.created[0].id}`);
        return r;
      },
      (r: any) =>
        `${r.created.length} folha(s) de picking criada(s)${r.waveCode ? ` · onda ${r.waveCode}` : ''}${r.errors.length ? ` · ${r.errors.length} com erro: ${r.errors.join('; ')}` : ''}`,
    );
  const reserve = () =>
    run(async () => {
      await post('/picking/reserve', {});
      refreshAll();
    }, 'Reservas atualizadas com o stock disponível');
  return (
    <>
      {preview && <OrderPreview id={preview.id} missing={preview.missing} onClose={() => setPreview(null)} />}
      <PageHead
        title="🧾 Encomendas para preparar"
        sub="Escolha as encomendas, a estratégia e o operador e crie as folhas de picking. O stock fica reservado ao gravar a encomenda."
      >
        <button className="btn" disabled={busy} onClick={reserve} title="Reserva o stock que entretanto entrou para as encomendas incompletas (as mais antigas primeiro)">
          Atribuir stock em falta
        </button>
        <button className="btn" onClick={() => nav('/logistica/picking')}>
          Folhas de picking →
        </button>
      </PageHead>
      {data && data.zones.length > 0 && (
        <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          {data.zones.map((z: any) => (
            <button
              key={z.zone}
              className="btn small"
              onClick={() => setSel(Object.fromEntries(free.filter((o: any) => o.zone === z.zone && canPick(o)).map((o: any) => [o.id, true])))}
              title="Escolher as encomendas desta zona"
            >
              📍 {z.zone} · {z.orders} ({z.ready} completas) · {q2(z.weightKg)} kg
            </button>
          ))}
        </div>
      )}
      <Bar>
        <Field label="Estratégia">
          <select value={strategy} onChange={(e) => setStrategy(e.target.value)}>
            {Object.entries(STRATEGIES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        {strategy !== 'INDIVIDUAL' && (
          <Field label="Separação">
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'TOTAL' | 'ORDER')}
              title="Quantidade total: separa-se por artigo e distribui-se no fim. Encomenda a encomenda: separa-se e confere-se cada encomenda de seguida."
            >
              <option value="TOTAL">Quantidade total (por artigo)</option>
              <option value="ORDER">Encomenda a encomenda</option>
            </select>
          </Field>
        )}
        {strategy === 'ZONA' && (
          <Field label="Zona do armazém">
            <select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
              <option value="">—</option>
              {zones
                .filter((z) => z.type === 'PICKING' || z.type === 'RESERVA')
                .map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.warehouse} · {z.name}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <Field label="Operador">
          <select value={operatorId} onChange={(e) => setOperatorId(e.target.value)}>
            <option value="">(atribuir depois)</option>
            {ops
              .filter((o) => o.active)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
          </select>
        </Field>
        <label className="field check">
          <input type="checkbox" checked={onlyReady} onChange={(e) => setOnlyReady(e.target.checked)} /> Só completas
        </label>
        <button className="btn small" onClick={() => setSel(Object.fromEntries(free.filter(canPick).map((o: any) => [o.id, true])))}>
          Escolher todas
        </button>
        <button className="btn small" onClick={() => setSel({})}>
          Limpar
        </button>
        <button className="btn primary" disabled={busy || !ids.length} onClick={create}>
          Criar picking ({ids.length})
        </button>
      </Bar>
      <DataTable
        rows={data ? free : undefined}
        empty="Não há encomendas por preparar."
        rowClass={(o: any) => (o.backorder === 'NO_STOCK' ? 'row-backorder' : '')}
        onRow={(o: any) => (canPick(o) ? setSel({ ...sel, [o.id]: !sel[o.id] }) : setPreview(o))}
        columns={[
          {
            h: '',
            w: 36,
            r: (o: any) => (
              <input
                type="checkbox"
                disabled={!canPick(o)}
                title={o.backorder === 'NO_STOCK' ? 'Sem stock para o que falta' : undefined}
                checked={!!sel[o.id] && canPick(o)}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setSel({ ...sel, [o.id]: e.target.checked })}
              />
            ),
          },
          {
            h: 'Encomenda',
            r: (o: any) => (
              <>
                <strong>{o.fullNumber}</strong>
                <BackorderTag o={o} />
                {!o.backorder && o.partial && <div className="small backorder-txt">parcialmente satisfeita</div>}
              </>
            ),
          },
          {
            h: 'Ver',
            w: 44,
            r: (o: any) => (
              <button
                className="btn small icon"
                title="Ver a nota de encomenda"
                aria-label={`Ver a nota de encomenda ${o.fullNumber}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setPreview(o);
                }}
              >
                📄
              </button>
            ),
          },
          { h: 'Data', r: (o: any) => d2(o.date) },
          { h: 'Cliente', r: (o: any) => o.customerName },
          { h: 'Zona', r: (o: any) => o.zone },
          {
            h: 'Entrega ótima',
            r: (o: any) =>
              o.delivery ? (
                <span title={`Visita: ${o.visitDay}${o.closingDay ? ` · fecha: ${o.closingDay}` : ''}`}>
                  <strong>{o.delivery.weekday}</strong> <span className="muted small">{d2(o.delivery.date)}</span>
                  {o.deliveryWindows && <div className="muted small">🕘 {o.deliveryWindows}</div>}
                </span>
              ) : (
                <span className="muted small" title="Defina o dia de visita na ficha do cliente ou do estabelecimento">
                  sem dia de visita
                </span>
              ),
          },
          { h: 'Artigos', r: (o: any) => (o.missing ? <MissingLines missing={o.missing} /> : o.lines), num: true },
          { h: 'Peso', r: (o: any) => (o.missing ? '' : `${q2(o.weightKg)} kg`), num: true },
          { h: 'Valor', r: (o: any) => (o.missing ? '' : eur(o.grossTotal)), num: true },
          {
            h: 'Stock',
            r: (o: any) =>
              o.backorder === 'NO_STOCK' ? (
                <span className="badge orange">à espera de stock</span>
              ) : o.backorder === 'PARTIAL' ? (
                <span className="badge blue">parcialmente preparada</span>
              ) : (
                <span className={`badge ${STOCK_COLORS[o.stock] ?? ''}`}>{String(o.stock).toLowerCase()}</span>
              ),
          },
        ]}
      />
      {data && data.orders.some((o: any) => o.picking && !o.backorder) && (
        <>
          <h3>Já em picking</h3>
          <DataTable
            rows={data.orders.filter((o: any) => o.picking && !o.backorder)}
            onRow={(o: any) => nav(`/logistica/picking/${o.picking.id}`)}
            columns={[
              { h: 'Encomenda', r: (o: any) => o.fullNumber },
              { h: 'Cliente', r: (o: any) => o.customerName },
              { h: 'Folha', r: (o: any) => `n.º ${o.picking.number}` },
              { h: 'Estado', r: (o: any) => (o.picking.status === 'OPEN' ? 'Em preparação' : o.ready ? 'Separada, por faturar' : 'Separada') },
            ]}
          />
        </>
      )}
    </>
  );
}

// ───────────── Listas de picking (WMS) ─────────────

export function WmsPicking() {
  const nav = useNavigate();
  const [st, setSt] = useState<'' | 'OPEN' | 'DONE'>('OPEN');
  const { data } = useWms<any[]>('/wms/outbound/picking', { status: st });
  const ops = useOperators();
  const [path, setPath] = useState<string | null>(null);
  const [check, setCheck] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  return (
    <>
      <PageHead title="🛒 Folhas de picking" sub="Folhas criadas nas Encomendas para preparar: operador, percurso, progresso, conferência, embalamento e faturação">
        <button className="btn primary" onClick={() => nav('/logistica/encomendas')}>
          + Nova folha (escolher encomendas)
        </button>
      </PageHead>
      <Tabs
        tabs={[
          ['OPEN', 'Em preparação'],
          ['DONE', 'Separadas'],
          ['', 'Todas'],
        ]}
        value={st}
        onChange={setSt}
      />
      <DataTable
        rows={data}
        empty="Sem folhas de picking."
        onRow={(l: any) => nav(`/logistica/picking/${l.id}`)}
        columns={[
          { h: 'N.º', r: (l: any) => <strong>{l.number}</strong> },
          { h: 'Fase', r: (l: any) => <Stage s={l.stage} /> },
          {
            h: 'Estratégia',
            r: (l: any) => (
              <>
                {(STRATEGIES[l.strategy] ?? '').split(' (')[0] || (l.mode === 'ORDER' ? 'Encomenda a encomenda' : 'Quantidade total')}
                {l.waveCode ? ` · ${l.waveCode}` : ''}
                {l.zone ? ` · ${l.zone}` : ''}
                {l.strategy && l.strategy !== 'INDIVIDUAL' && <div className="muted small">{l.mode === 'ORDER' ? 'encomenda a encomenda' : 'quantidade total'}</div>}
              </>
            ),
          },
          {
            h: 'Operador',
            r: (l: any) =>
              l.status === 'OPEN' ? (
                <select
                  value={l.operatorId ?? ''}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) =>
                    run(async () => {
                      await put(`/wms/outbound/picking/${l.id}`, { operatorId: e.target.value || null });
                      refresh();
                    }, 'Operador atribuído')
                  }
                >
                  <option value="">—</option>
                  {ops.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              ) : (
                (l.operator ?? '')
              ),
          },
          { h: 'Encomendas', r: (l: any) => l.orders, num: true },
          { h: 'Linhas', r: (l: any) => l.lines, num: true },
          { h: 'Progresso', r: (l: any) => (l.status === 'OPEN' ? l.startedAt ? `desde ${hm(l.startedAt)}` : '' : <PctBar value={l.progress} />), w: 130 },
          { h: 'Volumes', r: (l: any) => l.packages || '', num: true },
          {
            h: '',
            r: (l: any) => (
              <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                <button className="btn small" onClick={() => setPath(l.id)}>
                  🧭 Percurso
                </button>
                {l.status === 'OPEN' && !l.startedAt && (
                  <button
                    className="btn small"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await post(`/wms/outbound/picking/${l.id}/start`, {});
                        refresh();
                      }, 'Picking iniciado')
                    }
                  >
                    Iniciar
                  </button>
                )}
                {l.status === 'OPEN' && (
                  <button className="btn small primary" onClick={() => nav(`/logistica/picking/${l.id}`)}>
                    Separar
                  </button>
                )}
                {l.status === 'DONE' && !l.checkedAt && (
                  <button className="btn small" onClick={() => setCheck(l)}>
                    ✅ Conferir
                  </button>
                )}
                {l.status === 'DONE' && (
                  <button className="btn small" onClick={() => nav(`/logistica/picking/${l.id}`)}>
                    🧾 Faturar / guias
                  </button>
                )}
                {l.status === 'DONE' && !l.packedAt && (
                  <button className="btn small primary" onClick={() => nav(`/logistica/embalagem/${l.id}`)}>
                    📦 Embalar
                  </button>
                )}
              </span>
            ),
          },
        ]}
      />
      {path && <PickPath id={path} onClose={() => setPath(null)} />}
      {check && <PickCheck list={check} onClose={() => setCheck(null)} />}
    </>
  );
}

function PickPath({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useWms(`/wms/outbound/picking/${id}/path`);
  return (
    <Modal title={data ? `Percurso da lista n.º ${data.number}` : 'Percurso'} onClose={onClose} wide footer={<PrintPage title="Percurso de picking" />}>
      {!data ? (
        <Loading />
      ) : (
        <>
          <p className="muted small">
            {data.summary.steps} paragens · {data.summary.aisles} corredor(es) · {data.summary.aisleChanges} mudança(s) de corredor · {q2(data.summary.weightKg)} kg
            {data.summary.missing ? ` · ⚠️ ${data.summary.missing} sem stock nas posições` : ''}
          </p>
          <DataTable
            rows={data.steps}
            noExport
            rowClass={(s: any) => (s.missing ? 'warn' : '')}
            columns={[
              { h: '#', r: (s: any) => s.step, num: true },
              { h: 'Posição', r: (s: any) => <strong>{s.bin ?? '—'}</strong> },
              { h: 'Zona', r: (s: any) => s.zone ?? '' },
              { h: 'Artigo', r: (s: any) => `${s.code} ${s.description}` },
              { h: 'Lote', r: (s: any) => `${s.lot ?? ''}${s.expiry ? ` · ${d2(s.expiry)}` : ''}` },
              { h: 'Qtd.', r: (s: any) => `${q2(s.quantity)} ${s.unit ?? ''}`, num: true },
              { h: 'Encomendas', r: (s: any) => <span className="small">{s.orders}</span> },
            ]}
          />
        </>
      )}
    </Modal>
  );
}

function PickCheck({ list, onClose }: { list: any; onClose: () => void }) {
  const { data } = useWms(`/wms/outbound/packing/${list.id}`);
  const [q, setQ] = useState<Record<string, string>>({});
  const [diffs, setDiffs] = useState<any[] | null>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const products = useMemo(() => {
    const m = new Map<string, any>();
    for (const l of data?.lines ?? []) {
      const e = m.get(l.productId) ?? { productId: l.productId, code: l.code, description: l.description, unit: l.unit, quantity: 0 };
      e.quantity += l.quantity;
      m.set(l.productId, e);
    }
    return [...m.values()];
  }, [data]);
  return (
    <Modal
      title={`Conferência final da lista n.º ${list.number}`}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(
              async () => {
                const r = await post<any>(`/wms/outbound/picking/${list.id}/check`, {
                  lines: products.map((p) => ({ productId: p.productId, quantity: String(q[p.productId] ?? '0').replace(',', '.') })),
                });
                setDiffs(r.differences);
                if (r.ok) {
                  refresh();
                  onClose();
                }
                return r;
              },
              (r: any) => (r.ok ? 'Conferência OK' : `${r.differences.length} diferença(s)`),
            )
          }
        >
          Conferir
        </button>
      }
    >
      <p className="muted small">Conte o que foi separado (às cegas) e registe. As diferenças aparecem a seguir.</p>
      {products.map((p) => {
        const d = diffs?.find((x) => x.productId === p.productId);
        return (
          <div key={p.productId} className="row" style={{ gap: 8, marginBottom: 6 }}>
            <span className="grow">
              {p.code} {p.description}
            </span>
            <input style={{ width: 80 }} inputMode="decimal" value={q[p.productId] ?? ''} onChange={(e) => setQ({ ...q, [p.productId]: e.target.value })} />
            {d && (
              <span className="small" style={{ color: '#a33' }}>
                separado {q2(d.expected)}
              </span>
            )}
          </div>
        );
      })}
    </Modal>
  );
}

// ───────────── Packing ─────────────

export function PackingQueue() {
  const nav = useNavigate();
  const { data } = useWms<any[]>('/wms/outbound/packing');
  return (
    <>
      <PageHead title="📦 Packing" sub="Listas separadas à espera de embalamento: conferência, caixas, etiquetas, paletização e controlo de peso" />
      <DataTable
        rows={data}
        empty="Nada por embalar."
        onRow={(l: any) => nav(`/logistica/embalagem/${l.id}`)}
        columns={[
          { h: 'Lista', r: (l: any) => <strong>{l.number}</strong> },
          { h: 'Fase', r: (l: any) => <Stage s={l.stage} /> },
          { h: 'Encomendas', r: (l: any) => l.orders, num: true },
          { h: 'Separado', r: (l: any) => q2(l.picked), num: true },
          { h: 'Volumes', r: (l: any) => l.packages, num: true },
          { h: 'Separada', r: (l: any) => hm(l.completedAt) },
          { h: 'Operador', r: (l: any) => l.operator ?? '' },
        ]}
      />
    </>
  );
}

export function PackingStation() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data } = useWms(`/wms/outbound/packing/${id}`);
  const [sug, setSug] = useState<any[] | null>(null);
  const [box, setBox] = useState<any>(null);
  const [selPk, setSelPk] = useState<Record<string, boolean>>({});
  const [labels, setLabels] = useState<any[] | null>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  if (!data) return <Loading />;
  const docs = [...new Map(data.lines.map((l: any) => [l.documentId, l])).values()] as any[];
  const newBox = (documentId: string, type = 'CAIXA', dims?: any) => {
    const ls = data.lines.filter((l: any) => l.documentId === documentId && l.toPack > 0);
    setBox({
      documentId,
      type,
      lengthCm: dims?.l ?? '',
      widthCm: dims?.w ?? '',
      heightCm: dims?.h ?? '',
      contents: Object.fromEntries(ls.map((l: any) => [l.productId, String(l.toPack)])),
      lines: ls,
    });
  };
  const weigh = (p: any) => {
    const w = prompt(`Peso de ${p.code} (kg)`, p.weightKg != null ? String(p.weightKg) : String(p.expectedWeightKg ?? ''));
    if (w == null) return;
    run(
      async () => {
        const r = await put<any>(`/wms/outbound/packages/${p.id}`, { weightKg: w.replace(',', '.') });
        refresh();
        return r;
      },
      (r: any) => (r.weightOk === false ? `⚠️ Desvio de peso de ${r.deviationPct}%` : 'Peso registado'),
    );
  };
  const boxes = data.packages.filter((p: any) => p.type === 'CAIXA');
  const pallets = data.packages.filter((p: any) => p.type === 'PALETE');
  return (
    <>
      <PageHead title={`Embalagem da lista n.º ${data.number}`} sub={`Tolerância de peso ±${data.tolerancePct}%`}>
        <button className="btn" onClick={() => nav('/logistica/embalagem')}>
          ← Packing
        </button>
        <button className="btn" disabled={busy} onClick={() => run(async () => setSug(await get(`/wms/outbound/packing/${id}/suggest`)))}>
          💡 Otimizar volumes
        </button>
        <button className="btn" disabled={!data.packages.length} onClick={() => setLabels(data.packages)}>
          🏷️ Etiquetas
        </button>
        {!data.packedAt && (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const force =
                  !data.complete || data.weightAlerts
                    ? confirm(data.complete ? 'Há volumes com desvio de peso. Fechar mesmo assim?' : 'Ainda há artigos por embalar. Fechar mesmo assim?')
                    : false;
                if ((!data.complete || data.weightAlerts) && !force) return;
                await post(`/wms/outbound/packing/${id}/close`, { force });
                refresh();
                nav('/logistica/expedicoes');
              }, 'Embalamento fechado: pronto a expedir')
            }
          >
            ✅ Fechar embalamento
          </button>
        )}
      </PageHead>
      {data.packedAt && <div className="alert info">Embalada em {hm(data.packedAt)}.</div>}
      {sug && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3>Sugestão de embalagem</h3>
          {sug.length === 0 && <div className="muted">Já está tudo embalado.</div>}
          {sug.map((s) => (
            <div key={s.documentId} className="row" style={{ gap: 8, marginBottom: 6 }}>
              <span className="grow">
                <strong>{s.fullNumber}</strong> {s.customerName} — {s.suggestion} · {q2(s.volumeL)} L · {q2(s.weightKg)} kg{s.fillPct != null ? ` · ${s.fillPct}% cheio` : ''}
              </span>
              <button className="btn small" onClick={() => newBox(s.documentId, s.type, s.box)}>
                Usar
              </button>
            </div>
          ))}
        </div>
      )}
      {docs.map((d) => {
        const ls = data.lines.filter((l: any) => l.documentId === d.documentId);
        const pend = ls.some((l: any) => l.toPack > 0);
        return (
          <div key={d.documentId} className="card" style={{ marginBottom: 12 }}>
            <div className="row" style={{ marginBottom: 6 }}>
              <strong className="grow">
                {d.fullNumber} · {d.customerName} {d.city ? `(${d.city})` : ''}
              </strong>
              {pend && !data.packedAt && (
                <button className="btn small primary" onClick={() => newBox(d.documentId)}>
                  + Caixa
                </button>
              )}
            </div>
            <DataTable
              rows={ls}
              noExport
              columns={[
                { h: 'Artigo', r: (l: any) => `${l.code} ${l.description}` },
                { h: 'Separado', r: (l: any) => q2(l.quantity), num: true },
                { h: 'Embalado', r: (l: any) => q2(l.packed), num: true },
                { h: 'Falta', r: (l: any) => (l.toPack > 0 ? <strong>{q2(l.toPack)}</strong> : '✓'), num: true },
              ]}
            />
          </div>
        );
      })}
      <h3>Volumes</h3>
      <DataTable
        rows={boxes}
        noExport
        empty="Ainda não há caixas."
        rowClass={(p: any) => (p.weightOk === false ? 'warn' : '')}
        columns={[
          ...(data.packedAt
            ? []
            : [{ h: '', r: (p: any) => (p.palletId ? '' : <input type="checkbox" checked={!!selPk[p.id]} onChange={(e) => setSelPk({ ...selPk, [p.id]: e.target.checked })} />) }]),
          { h: 'Volume', r: (p: any) => <strong>{p.code}</strong> },
          {
            h: 'Conteúdo',
            r: (p: any) => (
              <span className="small">
                {(p.contents ?? []).map((c: any) => `${data.lines.find((l: any) => l.productId === c.productId)?.code ?? ''} ×${q2(c.quantity)}`).join(', ')}
              </span>
            ),
          },
          { h: 'Dimensões', r: (p: any) => (p.lengthCm ? `${p.lengthCm}×${p.widthCm}×${p.heightCm}` : '') },
          { h: 'Previsto', r: (p: any) => `${q2(p.expectedWeightKg)} kg`, num: true },
          { h: 'Pesado', r: (p: any) => (p.weightKg != null ? `${q2(p.weightKg)} kg` : '—'), num: true },
          { h: 'Desvio', r: (p: any) => (p.deviationPct == null ? '' : `${p.weightOk ? '✓' : '⚠️'} ${p.deviationPct}%`), num: true },
          { h: 'Palete', r: (p: any) => pallets.find((x: any) => x.id === p.palletId)?.code ?? '' },
          {
            h: '',
            r: (p: any) =>
              data.packedAt ? null : (
                <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                  <button className="btn small" onClick={() => weigh(p)}>
                    ⚖️ Pesar
                  </button>
                  <button
                    className="btn small"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await del(`/wms/outbound/packages/${p.id}`);
                        refresh();
                      }, 'Volume apagado')
                    }
                  >
                    ✕
                  </button>
                </span>
              ),
          },
        ]}
      />
      {!data.packedAt && boxes.length > 0 && (
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <button
            className="btn"
            disabled={busy || !Object.values(selPk).some(Boolean)}
            onClick={() =>
              run(async () => {
                await post('/wms/outbound/pallets', { packageIds: Object.keys(selPk).filter((k) => selPk[k]) });
                setSelPk({});
                refresh();
              }, 'Palete criada (consolidação)')
            }
          >
            🧱 Paletizar selecionados
          </button>
        </div>
      )}
      {pallets.length > 0 && (
        <>
          <h3>Paletes</h3>
          <DataTable
            rows={pallets}
            noExport
            columns={[
              { h: 'Palete', r: (p: any) => <strong>{p.code}</strong> },
              { h: 'Caixas', r: (p: any) => boxes.filter((b: any) => b.palletId === p.id).length, num: true },
              { h: 'Previsto', r: (p: any) => `${q2(p.expectedWeightKg)} kg`, num: true },
              { h: 'Pesado', r: (p: any) => (p.weightKg != null ? `${q2(p.weightKg)} kg` : '—'), num: true },
              {
                h: '',
                r: (p: any) =>
                  data.packedAt ? null : (
                    <button className="btn small" onClick={() => weigh(p)}>
                      ⚖️ Pesar
                    </button>
                  ),
              },
            ]}
          />
        </>
      )}
      {box && (
        <Modal
          title={box.type === 'PALETE' ? 'Nova palete' : 'Nova caixa'}
          onClose={() => setBox(null)}
          footer={
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await post('/wms/outbound/packages', {
                    pickingId: id,
                    documentId: box.documentId,
                    type: box.type,
                    lengthCm: box.lengthCm ? String(box.lengthCm) : undefined,
                    widthCm: box.widthCm ? String(box.widthCm) : undefined,
                    heightCm: box.heightCm ? String(box.heightCm) : undefined,
                    contents: Object.entries(box.contents)
                      .filter(([, q]) => Number(String(q).replace(',', '.')) > 0)
                      .map(([productId, q]) => ({ productId, quantity: String(q).replace(',', '.') })),
                  });
                  setBox(null);
                  setSug(null);
                  refresh();
                }, 'Volume criado')
              }
            >
              Criar volume
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Comprimento (cm)">
              <input inputMode="decimal" value={box.lengthCm} onChange={(e) => setBox({ ...box, lengthCm: e.target.value })} />
            </Field>
            <Field label="Largura (cm)">
              <input inputMode="decimal" value={box.widthCm} onChange={(e) => setBox({ ...box, widthCm: e.target.value })} />
            </Field>
            <Field label="Altura (cm)">
              <input inputMode="decimal" value={box.heightCm} onChange={(e) => setBox({ ...box, heightCm: e.target.value })} />
            </Field>
          </div>
          <h4>Conteúdo</h4>
          {box.lines.map((l: any) => (
            <div key={l.productId} className="row" style={{ gap: 8, marginBottom: 4 }}>
              <span className="grow">
                {l.code} {l.description} <span className="muted small">(falta {q2(l.toPack)})</span>
              </span>
              <input
                style={{ width: 80 }}
                inputMode="decimal"
                value={box.contents[l.productId] ?? ''}
                onChange={(e) => setBox({ ...box, contents: { ...box.contents, [l.productId]: e.target.value } })}
              />
            </div>
          ))}
        </Modal>
      )}
      {labels && (
        <Modal title="Etiquetas de volumes" wide onClose={() => setLabels(null)} footer={<PrintPage title="Etiquetas de volumes" />}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10 }}>
            {labels.map((p) => {
              const d = docs.find((x) => x.documentId === p.documentId);
              return (
                <div key={p.id} style={{ border: '2px solid #333', borderRadius: 6, padding: 10, background: '#fff', color: '#000', breakInside: 'avoid' }}>
                  <div style={{ fontSize: 20, fontWeight: 700 }}>{p.code}</div>
                  <div>{d?.customerName ?? ''}</div>
                  <div className="small">{d?.city ?? ''}</div>
                  <div className="small">
                    {d?.fullNumber ?? ''} · {p.type === 'PALETE' ? 'Palete' : 'Caixa'} · {q2(p.weightKg ?? p.expectedWeightKg)} kg
                  </div>
                  <div style={{ fontFamily: 'monospace', letterSpacing: 2, marginTop: 6 }}>||| {p.code} |||</div>
                </div>
              );
            })}
          </div>
        </Modal>
      )}
    </>
  );
}

// ───────────── Expedição ─────────────

export function OutboundPending() {
  const { data } = useWms<any[]>('/wms/outbound/pending');
  const cons = useWms<any[]>('/wms/outbound/consolidation').data;
  const [tab, setTab] = useState<'docs' | 'dest'>('dest');
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [plan, setPlan] = useState<{ ids: string[]; destination: string } | null>(null);
  return (
    <>
      <PageHead title="🚛 Expedições pendentes" sub="Documentos prontos a sair (faturas e guias por entregar, encomendas embaladas), consolidados por destino">
        <button className="btn primary" disabled={!Object.values(sel).some(Boolean)} onClick={() => setPlan({ ids: Object.keys(sel).filter((k) => sel[k]), destination: '' })}>
          Preparar carga ({Object.values(sel).filter(Boolean).length})
        </button>
      </PageHead>
      <Tabs
        tabs={[
          ['dest', 'Por destino'],
          ['docs', 'Documentos'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'dest' ? (
        <DataTable
          rows={cons}
          empty="Nada pendente."
          columns={[
            { h: 'Destino', r: (g: any) => <strong>{g.destination}</strong> },
            { h: 'Zona postal', r: (g: any) => g.postalZone },
            { h: 'Documentos', r: (g: any) => g.documents, num: true },
            { h: 'Volumes', r: (g: any) => g.packages, num: true },
            { h: 'Peso', r: (g: any) => `${q2(g.weightKg)} kg`, num: true },
            { h: 'Valor', r: (g: any) => eur(g.value), num: true },
            {
              h: '',
              r: (g: any) => (
                <button className="btn small primary" onClick={() => setPlan({ ids: g.documentIds, destination: g.destination })}>
                  Consolidar carga
                </button>
              ),
            },
          ]}
        />
      ) : (
        <DataTable
          rows={data}
          empty="Nada pendente."
          columns={[
            { h: '', r: (d: any) => <input type="checkbox" checked={!!sel[d.id]} onChange={(e) => setSel({ ...sel, [d.id]: e.target.checked })} /> },
            { h: 'Documento', r: (d: any) => <strong>{d.fullNumber}</strong> },
            { h: 'Data', r: (d: any) => d2(d.date) },
            { h: 'Cliente', r: (d: any) => d.customerName },
            { h: 'Destino', r: (d: any) => d.destination },
            { h: 'Volumes', r: (d: any) => d.packages, num: true },
            { h: 'Peso', r: (d: any) => `${q2(d.weightKg)} kg`, num: true },
            { h: 'Rota', r: (d: any) => d.route ?? '' },
          ]}
        />
      )}
      {plan && <NewShipment plan={plan} onClose={() => setPlan(null)} />}
    </>
  );
}

function NewShipment({ plan, onClose }: { plan: { ids: string[]; destination: string }; onClose: () => void }) {
  const nav = useNavigate();
  const whs = useWarehouses();
  const docks = (useWms<any[]>('/wms/docks').data ?? []).filter((d) => d.active && d.type !== 'IN');
  const { data: vehicles = [] } = useQuery({ queryKey: ['vehicles'], queryFn: () => get<any[]>('/vehicles') });
  const { data: carriers = [] } = useQuery({ queryKey: ['carriers'], queryFn: () => get<any[]>('/carriers') });
  const [f, setF] = useState({ warehouseId: '', date: today(), dockId: '', vehicleId: '', carrierId: '', destination: plan.destination, notes: '' });
  useEffect(() => {
    if (!f.warehouseId && whs[0]) setF((x) => ({ ...x, warehouseId: whs[0].id }));
  }, [whs, f.warehouseId]);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  return (
    <Modal
      title={`Nova carga · ${plan.ids.length} documento(s)`}
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const s = await post<any>('/wms/outbound/shipments', {
                warehouseId: f.warehouseId || undefined,
                date: f.date,
                dockId: f.dockId || null,
                vehicleId: f.vehicleId || null,
                carrierId: f.carrierId || null,
                destination: f.destination,
                notes: f.notes,
                documentIds: plan.ids,
              });
              refresh();
              onClose();
              nav(`/logistica/expedicoes/${s.id}`);
            }, 'Carga criada')
          }
        >
          Criar carga
        </button>
      }
    >
      <div className="form-grid">
        <Field label="Data">
          <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </Field>
        <Field label="Destino">
          <input value={f.destination} onChange={(e) => setF({ ...f, destination: e.target.value })} />
        </Field>
        <Field label="Cais">
          <select value={f.dockId} onChange={(e) => setF({ ...f, dockId: e.target.value })}>
            <option value="">—</option>
            {docks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.warehouse} · {d.code}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Viatura">
          <select value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })}>
            <option value="">—</option>
            {vehicles.map((v: any) => (
              <option key={v.id} value={v.id}>
                {v.plate} {v.description ?? ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Transportador externo">
          <select value={f.carrierId} onChange={(e) => setF({ ...f, carrierId: e.target.value })}>
            <option value="">(frota própria)</option>
            {carriers.map((c: any) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notas">
          <input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

export function Shipments() {
  const nav = useNavigate();
  const [st, setSt] = useState('');
  const { data } = useWms<any[]>('/wms/outbound/shipments', { status: st });
  return (
    <>
      <PageHead title="🚚 Cargas e expedições" sub="Preparação de cargas, sequência de carregamento, conferência de saída e documentação de transporte">
        <button className="btn primary" onClick={() => nav('/logistica/expedicoes-pendentes')}>
          + Nova carga
        </button>
      </PageHead>
      <Tabs
        tabs={[
          ['', 'Todas'],
          ['PLANEADA', 'Planeadas'],
          ['CARGA', 'Em carga'],
          ['CARREGADA', 'Carregadas'],
          ['EXPEDIDA', 'Expedidas'],
        ]}
        value={st}
        onChange={setSt}
      />
      <DataTable
        rows={data}
        empty="Sem cargas."
        onRow={(s: any) => nav(`/logistica/expedicoes/${s.id}`)}
        rowClass={(s: any) => (s.status === 'ANULADA' ? 'cancelled' : '')}
        columns={[
          { h: 'N.º', r: (s: any) => <strong>{s.number}</strong> },
          { h: 'Data', r: (s: any) => d2(s.date) },
          { h: 'Estado', r: (s: any) => <St s={s.status} /> },
          { h: 'Destino', r: (s: any) => s.destination ?? '' },
          { h: 'Cais', r: (s: any) => s.dock ?? '' },
          { h: 'Viatura', r: (s: any) => s.vehicle ?? s.carrier ?? '' },
          { h: 'Rota', r: (s: any) => s.route ?? '' },
          { h: 'Carregado', r: (s: any) => `${s.loaded}/${s.documents}`, num: true },
          {
            h: 'Peso',
            r: (s: any) => (
              <span>
                {q2(s.weightKg)} kg{s.payloadKg ? <span className="muted small"> / {q2(s.payloadKg)}</span> : ''}
              </span>
            ),
            num: true,
          },
          { h: 'Saiu', r: (s: any) => hm(s.departedAt) },
        ]}
      />
    </>
  );
}

export function ShipmentView() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const { data: s } = useWms(`/wms/outbound/shipments/${id}`);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  if (!s) return <Loading />;
  const open = !['EXPEDIDA', 'ANULADA'].includes(s.status);
  const act = (path: string, body: unknown, msg: string) =>
    run(async () => {
      const r = await post<any>(`/wms/outbound/shipments/${id}/${path}`, body);
      refresh();
      return r;
    }, msg);
  return (
    <>
      <PageHead
        title={`Carga n.º ${s.number}`}
        sub={`${d2(s.date)} · ${s.destination || 'vários destinos'}${s.dock ? ` · cais ${s.dock}` : ''}${s.vehicle ? ` · ${s.vehicle}` : ''}${s.carrier ? ` · ${s.carrier}` : ''}`}
      >
        <button className="btn" onClick={() => nav('/logistica/expedicoes')}>
          ← Cargas
        </button>
        <PrintPage title={`Carga ${s.number}`} />
      </PageHead>
      <KpiGrid>
        <Kpi label="Estado" value={null} sub={<St s={s.status} />} />
        <Kpi label="Carregados" value={s.load.loaded} fmt={(v) => `${v}/${s.load.total}`} />
        <Kpi
          label="Peso"
          value={s.load.weightKg}
          fmt={(v) => `${fmtQty(v)} kg`}
          sub={s.load.payloadKg ? `${s.load.weightPct}% da carga útil` : 'sem viatura'}
          tone={s.load.weightPct > 100 ? 'bad' : undefined}
        />
        <Kpi label="Volume" value={s.load.volumeM3} fmt={(v) => `${fmtQty(v)} m³`} sub={s.load.volumePct ? `${s.load.volumePct}% da caixa` : ''} />
      </KpiGrid>
      {s.load.payloadKg > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <Meter value={s.load.weightKg} max={s.load.payloadKg} label="Ocupação da viatura (peso)" fmt={(v) => `${fmtQty(v)} kg`} />
        </div>
      )}
      {open && (
        <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <button className="btn" disabled={busy} onClick={() => act('sequence', {}, 'Sequência de carregamento calculada (última entrega entra primeiro)')}>
            🔃 Sequência de carregamento
          </button>
          <button
            className="btn primary"
            disabled={busy}
            onClick={async () => {
              const force = s.load.loaded < s.load.total ? confirm('Nem tudo foi carregado. Expedir mesmo assim?') : false;
              if (s.load.loaded < s.load.total && !force) return;
              const r = await act('dispatch', { force }, 'Carga expedida');
              if (r?.needsAtCode?.length) alert(`Atenção: comunique à AT as guias ${r.needsAtCode.join(', ')} antes de a viatura sair.`);
            }}
          >
            🚚 Conferência de saída e expedir
          </button>
          {can('MANAGER') && (
            <button className="btn" disabled={busy} onClick={() => confirm('Anular a carga?') && act('cancel', {}, 'Carga anulada')}>
              Anular
            </button>
          )}
        </div>
      )}
      <DataTable
        rows={s.documents}
        noExport
        columns={[
          { h: 'Carregar', r: (d: any) => d.loadSeq, num: true },
          { h: 'Entrega', r: (d: any) => d.stop ?? '', num: true },
          { h: 'Documento', r: (d: any) => <strong>{d.fullNumber}</strong> },
          { h: 'Cliente', r: (d: any) => d.customerName },
          { h: 'Morada', r: (d: any) => <span className="small">{[d.address, d.city].filter(Boolean).join(', ')}</span> },
          { h: 'Volumes', r: (d: any) => <span className="small">{(d.packages ?? []).map((k: any) => k.code).join(', ')}</span> },
          { h: 'Peso', r: (d: any) => `${q2(d.weightKg)} kg`, num: true },
          { h: 'AT', r: (d: any) => (d.needsAtCode ? '⚠️ sem código' : d.atCode ? '✓' : '') },
          {
            h: 'Carregado',
            r: (d: any) =>
              open ? (
                <input
                  type="checkbox"
                  checked={d.loaded}
                  disabled={busy}
                  onChange={(e) => act('load', { documentId: d.id, loaded: e.target.checked }, e.target.checked ? `${d.fullNumber} carregado` : `${d.fullNumber} retirado`)}
                />
              ) : d.loaded ? (
                '✓'
              ) : (
                ''
              ),
          },
        ]}
      />
      <p className="muted small" style={{ marginTop: 12 }}>
        Documentação de transporte: as guias e faturas de cada documento imprimem-se em Vendas; as guias sem código AT têm de ser comunicadas antes da saída.
      </p>
    </>
  );
}

export function DockPlan() {
  const [date, setDate] = useState(today());
  const { data } = useWms<any[]>('/wms/outbound/docks/plan', { date });
  return (
    <>
      <PageHead title="🚪 Planeamento de cais" sub="Marcações de descarga e carga por cais e a ocupação do dia (10 horas úteis)" />
      <Bar>
        <Field label="Dia">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </Bar>
      {data && (
        <KpiGrid>
          <Kpi label="Cais" value={data.length} fmt={fmtInt} />
          <Kpi label="Ocupados agora" value={data.filter((d) => d.occupied).length} fmt={fmtInt} />
          <Kpi label="Marcações" value={data.reduce((s, d) => s + d.visits.length, 0)} fmt={fmtInt} />
          <Kpi label="Cargas" value={data.reduce((s, d) => s + d.shipments.length, 0)} fmt={fmtInt} />
        </KpiGrid>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
        {(data ?? []).map((d) => (
          <div key={d.id} className="card">
            <div className="row" style={{ marginBottom: 6 }}>
              <strong className="grow">
                {d.warehouse} · {d.code} {d.name}
              </strong>
              {d.occupied ? '🚛' : '🟢'}
            </div>
            <PctBar value={d.occupancyPct} />
            {d.visits.map((v: any) => (
              <div key={v.id} className="small" style={{ marginTop: 4 }}>
                {v.scheduledAt ? toDate(v.scheduledAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) : '—'} ·{' '}
                {v.kind === 'DESCARGA' ? '⬇️ descarga' : '⬆️ carga'} · {v.plate || v.carrier || '—'} <St s={v.status} />
              </div>
            ))}
            {d.shipments.map((x: any) => (
              <div key={x.id} className="small" style={{ marginTop: 4 }}>
                📦 Carga {x.number} · {x.destination || ''} <St s={x.status} />
              </div>
            ))}
            {!d.visits.length && !d.shipments.length && <div className="muted small">Livre</div>}
          </div>
        ))}
      </div>
    </>
  );
}
