import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { fmtInt, fmtPct, Kpi, KpiGrid } from '../../components/charts';
import { DataTable, Field, Modal, PageHead, useAction } from '../../components/ui';
import { get, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { eur } from '../../lib/format';
import { Bar, PctBar, q2, useWarehouses, useWms, useWmsRefresh, WhSelect, ZONE_TYPES } from './common';

// ───────────── Armazéns ─────────────

export function WmsWarehouses() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data } = useWms<any[]>('/wms/warehouses');
  const { data: carriers = [] } = useQuery<any[]>({ queryKey: ['/carriers'], queryFn: () => get('/carriers') });
  const [edit, setEdit] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const save = () =>
    run(async () => {
      const { id, code, name, address, isDefault, active, carrierId } = edit;
      const body = { code, name, address: address ?? '', isDefault: !!isDefault, active: active !== false, carrierId: carrierId || null };
      await (id ? put(`/inventory/warehouses/${id}`, body) : post('/inventory/warehouses', body));
      setEdit(null);
      refresh();
      qc.invalidateQueries({ queryKey: ['/inventory/warehouses'] });
    }, 'Armazém guardado');
  return (
    <>
      <PageHead title="🏭 Armazéns" sub="Vários armazéns, com zonas, posições, cais e stock de cada um. Clique num armazém para o alterar.">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({ code: '', name: '', address: '', isDefault: !(data ?? []).length, active: true, carrierId: '' })}>
            + Armazém
          </button>
        )}
      </PageHead>
      <DataTable
        rows={data}
        exportTitle="Armazéns"
        empty="Ainda não há armazéns. Crie o primeiro em «+ Armazém»."
        onRow={can('MANAGER') ? (w: any) => setEdit({ ...w, carrierId: w.carrierId ?? '' }) : undefined}
        columns={[
          { h: 'Código', r: (w: any) => <strong>{w.code}</strong> },
          { h: 'Nome', r: (w: any) => `${w.name}${w.isDefault ? ' ⭐' : ''}${w.active ? '' : ' (inativo)'}` },
          { h: 'Morada', r: (w: any) => w.address ?? '' },
          { h: 'Operador', r: (w: any) => carriers.find((c) => c.id === w.carrierId)?.name ?? '' },
          { h: 'Zonas', r: (w: any) => w.zones, num: true },
          { h: 'Posições', r: (w: any) => w.bins, num: true },
          { h: 'Ocupadas', r: (w: any) => <PctBar value={w.bins ? Math.round((w.usedBins / w.bins) * 100) : 0} />, w: 140 },
          { h: 'Cais', r: (w: any) => w.docks, num: true },
          { h: 'Artigos', r: (w: any) => w.skus, num: true },
          { h: 'Unidades', r: (w: any) => q2(w.units), num: true },
          { h: 'Por arrumar', r: (w: any) => q2(w.toPutaway), num: true },
          { h: 'Valor', r: (w: any) => eur(w.value), num: true },
        ]}
      />
      {edit && (
        <Modal
          title={edit.id ? `Armazém ${edit.code}` : 'Novo armazém'}
          onClose={() => setEdit(null)}
          footer={
            <button className="btn primary" disabled={busy || !edit.code || !edit.name} onClick={save}>
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Código">
              <input value={edit.code} maxLength={20} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Nome">
              <input value={edit.name} maxLength={200} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Morada (ponto de partida das rotas)">
              <input value={edit.address ?? ''} maxLength={200} onChange={(e) => setEdit({ ...edit, address: e.target.value })} />
            </Field>
            <Field label="Gerido por operador logístico">
              <select value={edit.carrierId ?? ''} onChange={(e) => setEdit({ ...edit, carrierId: e.target.value })}>
                <option value="">— Não (armazém próprio)</option>
                {carriers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <label className="check">
              <input type="checkbox" checked={!!edit.isDefault} onChange={(e) => setEdit({ ...edit, isDefault: e.target.checked })} /> Armazém por omissão
            </label>
            <label className="check">
              <input type="checkbox" checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativo
            </label>
          </div>
          <p className="muted small mt">
            Se o armazém for gerido por um operador logístico, as guias e faturas que saem dele ficam atribuídas ao operador e entram na lista de expedições a enviar-lhe. Depois de
            criar o armazém, defina as zonas, as posições e os cais nas páginas seguintes deste menu.
          </p>
        </Modal>
      )}
    </>
  );
}

// ───────────── Zonas ─────────────

export function Zones() {
  const { can } = useAuth();
  const [wh, setWh] = useState('');
  const { data } = useWms<any[]>('/wms/zones', { warehouseId: wh });
  const whs = useWarehouses();
  const [edit, setEdit] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const save = () =>
    run(async () => {
      const { id, warehouseId, code, name, type, abc, temperature, color, active } = edit;
      const b = { warehouseId, code, name, type, abc, temperature, color, active };
      await (id ? put(`/wms/zones/${id}`, b) : post('/wms/zones', b));
      setEdit(null);
      refresh();
    }, 'Zona guardada');
  return (
    <>
      <PageHead title="🗂️ Zonas e corredores" sub="Receção, reserva, picking, expedição, quarentena, devoluções e frio — com a classe ABC de cada zona">
        {can('MANAGER') && (
          <button
            className="btn primary"
            onClick={() => setEdit({ warehouseId: wh || whs[0]?.id, code: '', name: '', type: 'RESERVA', abc: '', temperature: '', color: '', active: true })}
          >
            + Zona
          </button>
        )}
      </PageHead>
      <Bar>
        <WhSelect value={wh} onChange={setWh} />
      </Bar>
      <DataTable
        rows={data}
        empty="Sem zonas. As zonas base são criadas ao abrir o mapa ou gerar posições."
        onRow={can('MANAGER') ? (z: any) => setEdit({ ...z }) : undefined}
        columns={[
          { h: 'Armazém', r: (z: any) => z.warehouse },
          { h: 'Código', r: (z: any) => <strong style={{ borderLeft: `4px solid ${z.color || '#ccc'}`, paddingLeft: 6 }}>{z.code}</strong> },
          { h: 'Nome', r: (z: any) => z.name },
          { h: 'Tipo', r: (z: any) => ZONE_TYPES[z.type] ?? z.type },
          { h: 'ABC', r: (z: any) => z.abc || '—' },
          { h: 'Temperatura', r: (z: any) => z.temperature || '' },
          { h: 'Posições', r: (z: any) => z.bins, num: true },
          { h: 'Ocupadas', r: (z: any) => <PctBar value={z.bins ? Math.round((z.usedBins / z.bins) * 100) : 0} />, w: 140 },
          { h: 'Unidades', r: (z: any) => q2(z.units), num: true },
          { h: 'Ativa', r: (z: any) => (z.active ? '✓' : '—') },
        ]}
      />
      {edit && (
        <Modal
          title={edit.id ? `Zona ${edit.code}` : 'Nova zona'}
          onClose={() => setEdit(null)}
          footer={
            <button className="btn primary" disabled={busy || !edit.code || !edit.name || !edit.warehouseId} onClick={save}>
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Armazém">
              <select value={edit.warehouseId ?? ''} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, warehouseId: e.target.value })}>
                {whs.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tipo">
              <select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
                {Object.entries(ZONE_TYPES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Código">
              <input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Nome">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Classe ABC (para arrumação)">
              <select value={edit.abc ?? ''} onChange={(e) => setEdit({ ...edit, abc: e.target.value })}>
                <option value="">—</option>
                <option>A</option>
                <option>B</option>
                <option>C</option>
              </select>
            </Field>
            <Field label="Temperatura">
              <input value={edit.temperature ?? ''} placeholder="ex.: 12-16 ºC" onChange={(e) => setEdit({ ...edit, temperature: e.target.value })} />
            </Field>
            <Field label="Cor">
              <input type="color" value={edit.color || '#8a9a5b'} onChange={(e) => setEdit({ ...edit, color: e.target.value })} />
            </Field>
            <label className="field check">
              <input type="checkbox" checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}

// ───────────── Estantes e posições ─────────────

const BIN_TYPES: Record<string, string> = { PICKING: 'Picking', PALETE: 'Palete', PRATELEIRA: 'Prateleira', CHAO: 'Chão', ESPECIAL: 'Especial' };

export function Bins() {
  const { can } = useAuth();
  const whs = useWarehouses();
  const [wh, setWh] = useState('');
  const [zone, setZone] = useState('');
  const [q, setQ] = useState('');
  const [free, setFree] = useState(false);
  const { data } = useWms<any[]>('/wms/bins', { warehouseId: wh, zoneId: zone, q, free: free ? '1' : '' });
  const zones = useWms<any[]>('/wms/zones', { warehouseId: wh }).data ?? [];
  const [edit, setEdit] = useState<any>(null);
  const [gen, setGen] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  useEffect(() => setZone(''), [wh]);
  const numOr = (v: unknown) => (v === '' || v == null ? undefined : String(v).replace(',', '.'));
  const save = () =>
    run(async () => {
      const e = edit;
      const b: any = {
        warehouseId: e.warehouseId,
        zoneId: e.zoneId || null,
        code: e.code,
        aisle: e.aisle ?? '',
        rack: e.rack ?? '',
        level: e.level ?? '',
        position: e.position ?? '',
        type: e.type,
        capacityL: numOr(e.capacityL),
        maxWeightKg: numOr(e.maxWeightKg),
        maxPallets: Number(e.maxPallets) || 0,
        pickSeq: Number(e.pickSeq) || 0,
        blocked: !!e.blocked,
        blockReason: e.blockReason ?? '',
        minQty: numOr(e.minQty),
        maxQty: numOr(e.maxQty),
        active: e.active !== false,
      };
      if (b.type === 'ESPECIAL') delete b.type;
      await (e.id ? put(`/wms/bins/${e.id}`, b) : post('/wms/bins', b));
      setEdit(null);
      refresh();
    }, 'Posição guardada');
  const generate = () =>
    run(
      async () => {
        const r = await post('/wms/bins/generate', {
          warehouseId: gen.warehouseId,
          zoneId: gen.zoneId || null,
          aisles: gen.aisles,
          racks: Number(gen.racks),
          levels: Number(gen.levels),
          positions: Number(gen.positions) || 1,
          type: gen.type,
          capacityL: numOr(gen.capacityL),
          maxWeightKg: numOr(gen.maxWeightKg),
          maxPallets: Number(gen.maxPallets) || 0,
        });
        setGen(null);
        refresh();
        return r;
      },
      (r: any) => `${r.created} posições criadas${r.skipped ? ` (${r.skipped} já existiam)` : ''}`,
    );
  return (
    <>
      <PageHead title="🧱 Estantes e posições" sub="Corredor-estante-nível-posição, com tipo, capacidade, peso máximo, ordem de percurso e bloqueios">
        {can('MANAGER') && (
          <>
            <button
              className="btn"
              onClick={() =>
                setGen({
                  warehouseId: wh || whs[0]?.id,
                  zoneId: zone,
                  aisles: 'A-C',
                  racks: 5,
                  levels: 3,
                  positions: 1,
                  type: 'PALETE',
                  capacityL: '1500',
                  maxWeightKg: '1000',
                  maxPallets: 1,
                })
              }
            >
              ⚙️ Gerar em série
            </button>
            <button className="btn primary" onClick={() => setEdit({ warehouseId: wh || whs[0]?.id, zoneId: zone, code: '', type: 'PALETE', active: true })}>
              + Posição
            </button>
          </>
        )}
      </PageHead>
      <Bar>
        <WhSelect value={wh} onChange={setWh} />
        <Field label="Zona">
          <select value={zone} onChange={(e) => setZone(e.target.value)}>
            <option value="">Todas</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.warehouse} · {z.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Procurar">
          <input value={q} placeholder="posição ou artigo" onChange={(e) => setQ(e.target.value)} />
        </Field>
        <label className="field check">
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} /> Só livres
        </label>
      </Bar>
      <DataTable
        rows={data}
        exportTitle="Posições"
        onRow={can('MANAGER') ? (b: any) => setEdit({ ...b }) : undefined}
        rowClass={(b: any) => (b.blocked ? 'cancelled' : '')}
        columns={[
          { h: 'Armazém', r: (b: any) => b.warehouse },
          { h: 'Posição', r: (b: any) => <strong>{b.code}</strong> },
          { h: 'Zona', r: (b: any) => b.zoneName ?? '' },
          { h: 'Tipo', r: (b: any) => BIN_TYPES[b.type] ?? b.type },
          { h: 'Percurso', r: (b: any) => b.pickSeq || '', num: true },
          { h: 'Conteúdo', r: (b: any) => <span className="small">{b.items ?? <span className="muted">livre</span>}</span> },
          { h: 'Unid.', r: (b: any) => q2(b.units), num: true },
          { h: 'Volume', r: (b: any) => (b.capacityL ? <PctBar value={b.occupancyPct ?? 0} /> : <span className="muted small">{q2(b.usedL)} L</span>), w: 130 },
          { h: 'Peso', r: (b: any) => `${q2(b.weightKg)}${b.maxWeightKg ? ` / ${q2(b.maxWeightKg)}` : ''} kg`, num: true },
          { h: 'Fixo', r: (b: any) => b.fixedProduct ?? '' },
          { h: 'Estado', r: (b: any) => (b.blocked ? `🔒 ${b.blockReason || 'Bloqueada'}` : b.active ? '' : 'Inativa') },
        ]}
      />
      {edit && (
        <Modal
          title={edit.id ? `Posição ${edit.code}` : 'Nova posição'}
          onClose={() => setEdit(null)}
          footer={
            <button className="btn primary" disabled={busy || !edit.code || !edit.warehouseId} onClick={save}>
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Armazém">
              <select value={edit.warehouseId ?? ''} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, warehouseId: e.target.value })}>
                {whs.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Zona">
              <select value={edit.zoneId ?? ''} onChange={(e) => setEdit({ ...edit, zoneId: e.target.value })}>
                <option value="">(reserva)</option>
                {zones
                  .filter((z) => z.warehouseId === edit.warehouseId)
                  .map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Código">
              <input value={edit.code} disabled={edit.type === 'ESPECIAL'} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Tipo">
              <select value={edit.type} disabled={edit.type === 'ESPECIAL'} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
                {Object.entries(BIN_TYPES)
                  .filter(([k]) => k !== 'ESPECIAL' || edit.type === 'ESPECIAL')
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Corredor">
              <input value={edit.aisle ?? ''} onChange={(e) => setEdit({ ...edit, aisle: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Estante">
              <input value={edit.rack ?? ''} onChange={(e) => setEdit({ ...edit, rack: e.target.value })} />
            </Field>
            <Field label="Nível">
              <input value={edit.level ?? ''} onChange={(e) => setEdit({ ...edit, level: e.target.value })} />
            </Field>
            <Field label="Posição">
              <input value={edit.position ?? ''} onChange={(e) => setEdit({ ...edit, position: e.target.value })} />
            </Field>
            <Field label="Capacidade (L)">
              <input inputMode="decimal" value={edit.capacityL ?? ''} onChange={(e) => setEdit({ ...edit, capacityL: e.target.value })} />
            </Field>
            <Field label="Peso máximo (kg)">
              <input inputMode="decimal" value={edit.maxWeightKg ?? ''} onChange={(e) => setEdit({ ...edit, maxWeightKg: e.target.value })} />
            </Field>
            <Field label="Paletes">
              <input inputMode="numeric" value={edit.maxPallets ?? ''} onChange={(e) => setEdit({ ...edit, maxPallets: e.target.value })} />
            </Field>
            <Field label="Ordem no percurso">
              <input inputMode="numeric" value={edit.pickSeq ?? ''} onChange={(e) => setEdit({ ...edit, pickSeq: e.target.value })} />
            </Field>
            <Field label="Reposição: mínimo">
              <input inputMode="decimal" value={edit.minQty ?? ''} onChange={(e) => setEdit({ ...edit, minQty: e.target.value })} />
            </Field>
            <Field label="Reposição: máximo">
              <input inputMode="decimal" value={edit.maxQty ?? ''} onChange={(e) => setEdit({ ...edit, maxQty: e.target.value })} />
            </Field>
            <label className="field check">
              <input type="checkbox" checked={!!edit.blocked} onChange={(e) => setEdit({ ...edit, blocked: e.target.checked })} /> Bloqueada
            </label>
            {edit.blocked && (
              <Field label="Motivo do bloqueio">
                <input value={edit.blockReason ?? ''} onChange={(e) => setEdit({ ...edit, blockReason: e.target.value })} />
              </Field>
            )}
            <label className="field check">
              <input type="checkbox" checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativa
            </label>
          </div>
        </Modal>
      )}
      {gen && (
        <Modal
          title="Gerar posições em série"
          onClose={() => setGen(null)}
          footer={
            <button className="btn primary" disabled={busy || !gen.aisles || !gen.warehouseId} onClick={generate}>
              Gerar
            </button>
          }
        >
          <p className="muted small">
            Cria as posições com o código <strong>corredor-estante-nível</strong> (ex.: A-01-1) e a ordem de percurso em serpentina. As posições que já existem ficam como estão.
          </p>
          <div className="form-grid">
            <Field label="Armazém">
              <select value={gen.warehouseId ?? ''} onChange={(e) => setGen({ ...gen, warehouseId: e.target.value })}>
                {whs.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Zona">
              <select value={gen.zoneId ?? ''} onChange={(e) => setGen({ ...gen, zoneId: e.target.value })}>
                <option value="">(sem zona)</option>
                {zones
                  .filter((z) => z.warehouseId === gen.warehouseId)
                  .map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Corredores (A-D ou A,B,C)">
              <input value={gen.aisles} onChange={(e) => setGen({ ...gen, aisles: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Estantes por corredor">
              <input inputMode="numeric" value={gen.racks} onChange={(e) => setGen({ ...gen, racks: e.target.value })} />
            </Field>
            <Field label="Níveis">
              <input inputMode="numeric" value={gen.levels} onChange={(e) => setGen({ ...gen, levels: e.target.value })} />
            </Field>
            <Field label="Posições por nível">
              <input inputMode="numeric" value={gen.positions} onChange={(e) => setGen({ ...gen, positions: e.target.value })} />
            </Field>
            <Field label="Tipo">
              <select value={gen.type} onChange={(e) => setGen({ ...gen, type: e.target.value })}>
                {['PALETE', 'PICKING', 'PRATELEIRA', 'CHAO'].map((k) => (
                  <option key={k} value={k}>
                    {BIN_TYPES[k]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Capacidade (L)">
              <input inputMode="decimal" value={gen.capacityL} onChange={(e) => setGen({ ...gen, capacityL: e.target.value })} />
            </Field>
            <Field label="Peso máximo (kg)">
              <input inputMode="decimal" value={gen.maxWeightKg} onChange={(e) => setGen({ ...gen, maxWeightKg: e.target.value })} />
            </Field>
            <Field label="Paletes por posição">
              <input inputMode="numeric" value={gen.maxPallets} onChange={(e) => setGen({ ...gen, maxPallets: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}

// ───────────── Mapa digital ─────────────

function cellColor(b: any) {
  if (b.blocked) return '#c0392b';
  if (!b.units) return '#eef0e6';
  const p = b.occupancyPct;
  if (p == null) return '#b9c88a';
  if (p >= 95) return '#a0522d';
  if (p >= 70) return '#c9a227';
  return '#8a9a5b';
}

export function WarehouseMap() {
  const whs = useWarehouses();
  const [wh, setWh] = useState('');
  const id = wh || whs[0]?.id || '';
  const { data } = useWms('/wms/map', { warehouseId: id }, !!id);
  const [sel, setSel] = useState<any>(null);
  return (
    <>
      <PageHead title="🗺️ Mapa do armazém" sub="Corredores e estantes com a ocupação de cada posição (níveis de cima para baixo). Toque numa posição para ver o conteúdo." />
      <Bar>
        <WhSelect value={id} onChange={setWh} all={false} />
        <span className="small row" style={{ gap: 10 }}>
          {[
            ['#eef0e6', 'Livre'],
            ['#8a9a5b', 'Até 70%'],
            ['#c9a227', '70–95%'],
            ['#a0522d', 'Cheia'],
            ['#b9c88a', 'Com stock (sem capacidade definida)'],
            ['#c0392b', 'Bloqueada'],
          ].map(([c, l]) => (
            <span key={l} className="row" style={{ gap: 4 }}>
              <span style={{ width: 14, height: 14, borderRadius: 3, background: c, border: '1px solid #ccc', display: 'inline-block' }} /> {l}
            </span>
          ))}
        </span>
      </Bar>
      {data && (
        <>
          <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            {data.special.map((b: any) => (
              <button key={b.id} className="btn small" onClick={() => setSel(b)}>
                {b.code} · {q2(b.units)} un.
              </button>
            ))}
          </div>
          {!data.aisles.length && <div className="muted">Ainda não há posições neste armazém. Crie-as em Estantes e posições (⚙️ Gerar em série).</div>}
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', paddingBottom: 12 }}>
            {data.aisles.map((a: any) => (
              <div key={a.aisle} className="card" style={{ padding: 10, minWidth: 'max-content' }}>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>Corredor {a.aisle}</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {a.racks.map((r: any) => (
                    <div key={r.rack} style={{ display: 'grid', gap: 3 }}>
                      {r.bins.map((b: any) => (
                        <div
                          key={b.id}
                          title={`${b.code}${b.items ? ` — ${b.items}` : ' — livre'}`}
                          onClick={() => setSel(b)}
                          style={{
                            width: 42,
                            height: 26,
                            borderRadius: 4,
                            background: cellColor(b),
                            border: `2px solid ${b.color || 'transparent'}`,
                            cursor: 'pointer',
                            fontSize: 10,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: b.units && !b.blocked ? '#fff' : '#555',
                          }}
                        >
                          {b.level}
                        </div>
                      ))}
                      <div className="muted small" style={{ textAlign: 'center' }}>
                        {r.rack}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      {sel && (
        <Modal title={`Posição ${sel.code}`} onClose={() => setSel(null)}>
          <p>
            {sel.zoneName ?? ''} · {BIN_TYPES[sel.type] ?? sel.type}
            {sel.blocked && <strong> · 🔒 {sel.blockReason || 'Bloqueada'}</strong>}
          </p>
          <p>{sel.items ?? 'Livre'}</p>
          <p className="muted small">
            {q2(sel.units)} unidades · {q2(sel.usedL)} L{sel.capacityL ? ` de ${q2(sel.capacityL)} L` : ''} · {q2(sel.weightKg)} kg
            {sel.maxWeightKg ? ` de ${q2(sel.maxWeightKg)} kg` : ''}
          </p>
        </Modal>
      )}
    </>
  );
}

// ───────────── Capacidade ─────────────

export function Capacity() {
  const { data } = useWms('/wms/capacity');
  return (
    <>
      <PageHead title="📐 Capacidade de armazenamento" sub="Posições ocupadas, livres e bloqueadas, volume e peso por armazém e zona" />
      {data && (
        <>
          <KpiGrid>
            <Kpi label="Posições" value={data.total.bins} fmt={fmtInt} />
            <Kpi
              label="Ocupadas"
              value={data.total.used}
              fmt={fmtInt}
              sub={`${data.total.usedPct}%`}
              tone={data.total.usedPct > 90 ? 'bad' : data.total.usedPct > 75 ? 'warn' : undefined}
            />
            <Kpi label="Livres" value={data.total.bins - data.total.used} fmt={fmtInt} />
            <Kpi label="Ocupação em volume" value={data.total.volumePct} fmt={fmtPct} sub={`${q2(data.total.usedL)} de ${q2(data.total.capacityL)} L`} />
          </KpiGrid>
          <DataTable
            rows={data.rows}
            exportTitle="Capacidade"
            columns={[
              { h: 'Armazém', r: (r: any) => r.warehouse },
              { h: 'Zona', r: (r: any) => r.zone },
              { h: 'Posições', r: (r: any) => r.bins, num: true },
              { h: 'Ocupadas', r: (r: any) => r.used, num: true },
              { h: 'Livres', r: (r: any) => r.free, num: true },
              { h: 'Bloqueadas', r: (r: any) => r.blocked, num: true },
              { h: 'Ocupação', r: (r: any) => <PctBar value={r.usedPct} />, w: 140 },
              { h: 'Volume', r: (r: any) => (r.volumePct == null ? '—' : <PctBar value={r.volumePct} />), w: 140 },
              { h: 'Paletes', r: (r: any) => r.pallets, num: true },
              { h: 'Peso', r: (r: any) => `${q2(r.weightKg)} / ${q2(r.maxWeightKg)} kg`, num: true },
            ]}
          />
        </>
      )}
    </>
  );
}

// ───────────── Slotting ─────────────

export function Slotting() {
  const { data } = useWms('/wms/slotting');
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const [all, setAll] = useState(false);
  const rows = (data?.rows ?? []).filter((r: any) => all || r.issue);
  const move = (r: any) =>
    run(async () => {
      await post('/wms/moves', { productId: r.id, fromBinId: r.binId, toBinId: r.suggestion.binId, quantity: String(r.qty) });
      refresh();
    }, `${r.code} movido para ${r.suggestion.code}`);
  return (
    <>
      <PageHead
        title="🎯 Slotting (otimização de posições)"
        sub="Classe ABC pelas saídas dos últimos 90 dias: os artigos de alta rotação devem estar no picking, perto da expedição"
      />
      {data && (
        <KpiGrid>
          {data.summary.map((s: any) => (
            <Kpi key={s.cls} label={`Classe ${s.cls}`} value={s.products} fmt={fmtInt} sub={`${s.issues} posição(ões) a rever`} tone={s.issues ? 'warn' : undefined} />
          ))}
        </KpiGrid>
      )}
      <Bar>
        <label className="field check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Mostrar todos (não só os que estão mal posicionados)
        </label>
      </Bar>
      <DataTable
        rows={data ? rows : undefined}
        empty="Tudo bem posicionado. 👍"
        exportTitle="Slotting"
        columns={[
          { h: 'Artigo', r: (r: any) => `${r.code} ${r.description}` },
          { h: 'ABC', r: (r: any) => <strong>{r.cls}</strong> },
          { h: 'Saídas 90 d', r: (r: any) => q2(r.out90), num: true },
          { h: 'Picks', r: (r: any) => r.picks90, num: true },
          { h: 'Posição', r: (r: any) => `${r.warehouse} · ${r.bin}` },
          { h: 'Zona', r: (r: any) => r.zone ?? '' },
          { h: 'Qtd.', r: (r: any) => q2(r.qty), num: true },
          { h: 'Problema', r: (r: any) => (r.issue ? <span className="small">{r.issue}</span> : '✓') },
          {
            h: 'Sugestão',
            r: (r: any) =>
              r.suggestion ? (
                <button className="btn small" disabled={busy} onClick={() => move(r)}>
                  Mover para {r.suggestion.code}
                </button>
              ) : (
                ''
              ),
          },
        ]}
      />
    </>
  );
}

// ───────────── Cais ─────────────

export function Docks() {
  const { can } = useAuth();
  const whs = useWarehouses();
  const { data } = useWms<any[]>('/wms/docks');
  const [edit, setEdit] = useState<any>(null);
  const { run, busy } = useAction();
  const refresh = useWmsRefresh();
  const save = () =>
    run(async () => {
      const { id, warehouseId, code, name, type, active } = edit;
      await (id ? put(`/wms/docks/${id}`, { warehouseId, code, name, type, active }) : post('/wms/docks', { warehouseId, code, name, type, active }));
      setEdit(null);
      refresh();
    }, 'Cais guardado');
  return (
    <>
      <PageHead title="🚪 Cais de carga e descarga" sub="Cais de entrada, saída ou mistos de cada armazém">
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({ warehouseId: whs[0]?.id, code: '', name: '', type: 'MISTO', active: true })}>
            + Cais
          </button>
        )}
      </PageHead>
      <DataTable
        rows={data}
        empty="Sem cais."
        onRow={can('MANAGER') ? (d: any) => setEdit({ ...d }) : undefined}
        columns={[
          { h: 'Armazém', r: (d: any) => d.warehouse },
          { h: 'Código', r: (d: any) => <strong>{d.code}</strong> },
          { h: 'Nome', r: (d: any) => d.name },
          { h: 'Tipo', r: (d: any) => ({ IN: 'Entrada', OUT: 'Saída', MISTO: 'Misto' })[d.type as string] ?? d.type },
          { h: 'Agora', r: (d: any) => (d.busy ? '🚛 Ocupado' : 'Livre') },
          { h: 'Ativo', r: (d: any) => (d.active ? '✓' : '—') },
        ]}
      />
      {edit && (
        <Modal
          title={edit.id ? `Cais ${edit.code}` : 'Novo cais'}
          onClose={() => setEdit(null)}
          footer={
            <button className="btn primary" disabled={busy || !edit.code || !edit.name} onClick={save}>
              Guardar
            </button>
          }
        >
          <div className="form-grid">
            <Field label="Armazém">
              <select value={edit.warehouseId ?? ''} onChange={(e) => setEdit({ ...edit, warehouseId: e.target.value })}>
                {whs.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tipo">
              <select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
                <option value="IN">Entrada</option>
                <option value="OUT">Saída</option>
                <option value="MISTO">Misto</option>
              </select>
            </Field>
            <Field label="Código">
              <input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Nome">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <label className="field check">
              <input type="checkbox" checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativo
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}
