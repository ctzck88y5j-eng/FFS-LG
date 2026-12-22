import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarList, ChartCard, ChartGrid, fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Badge, DataTable, Field, Loading, Modal, PageHead, useAction } from '../../components/ui';
import { del, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur } from '../../lib/format';
import { pctTxt, useFin, usePeriod } from '../finance/common';
import { channelName, RefSelect, useSalesRefs } from './common';

const growthCell = (v: number | null) => (v == null ? '—' : <span style={{ color: v >= 0 ? '#2e7d32' : '#c62828' }}>{`${v > 0 ? '+' : ''}${pctTxt(v)}`}</span>);

// ───────────── Vendedores ─────────────

export function SalespeopleTeam() {
  const nav = useNavigate();
  const p = usePeriod();
  const { data } = useFin<any[]>('/commercial/salespeople', { from: p.from, to: p.to });
  return (
    <>
      <PageHead title="🧑‍💼 Gestão de vendedores" sub="A equipa comercial: carteira, vendas, margem, visitas, oportunidades e cobranças de cada vendedor">
        <button className="btn" onClick={() => nav('/rh?tab=colaboradores')}>
          Fichas dos colaboradores
        </button>
      </PageHead>
      {p.bar}
      {!data ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Vendedores ativos" value={data.filter((s) => s.active).length} fmt={fmtInt} />
            <Kpi label="Vendas da equipa" value={data.reduce((a, s) => a + s.net, 0)} prev={data.reduce((a, s) => a + s.prev, 0)} />
            <Kpi label="Pipeline ponderado" value={data.reduce((a, s) => a + s.pipeline, 0)} />
            <Kpi label="Dívida vencida das carteiras" value={data.reduce((a, s) => a + s.overdue, 0)} invert />
          </KpiGrid>
          <DataTable
            rows={data}
            empty="Sem vendedores. Crie-os nos colaboradores (RH) com a função comercial."
            onRow={(s: any) => nav(`/vendas/analises/vendedores?salespersonId=${s.id}`)}
            rowClass={(s: any) => (s.active ? '' : 'cancelled')}
            exportTitle="Vendedores"
            columns={[
              { h: 'Vendedor', r: (s: any) => <strong>{s.name}</strong> },
              { h: 'Carteira', r: (s: any) => s.portfolio, num: true },
              { h: 'Clientes c/ compra', r: (s: any) => `${s.customers} (${pctTxt(s.coveragePct, 0)})`, num: true },
              { h: 'Vendas', r: (s: any) => eur(s.net), num: true },
              { h: 'vs ano ant.', r: (s: any) => growthCell(s.growth), num: true },
              { h: 'Margem', r: (s: any) => pctTxt(s.marginPct), num: true },
              { h: 'Ticket médio', r: (s: any) => eur(s.avgTicket), num: true },
              { h: 'Visitas', r: (s: any) => `${s.visits} (${pctTxt(s.visitConversion, 0)})`, num: true },
              { h: 'Oportunidades', r: (s: any) => `${s.opportunities} · ${eur(s.pipeline)}`, num: true },
              { h: 'Prospetos', r: (s: any) => s.leads, num: true },
              { h: 'Vencido', r: (s: any) => (s.overdue ? <span style={{ color: '#c62828' }}>{eur(s.overdue)}</span> : '—'), num: true },
            ]}
          />
          <p className="muted small">Visitas: entre parêntesis, a percentagem que resultou em encomenda. Oportunidades: valor ponderado pela probabilidade.</p>
        </>
      )}
    </>
  );
}

// ───────────── Carteiras de clientes ─────────────

export function Portfolios() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { salespeople } = useSalesRefs();
  const { data } = useFin('/commercial/portfolios');
  const [sel, setSel] = useState<string | null | undefined>(undefined);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const rows = useMemo(
    () =>
      (data?.customers ?? [])
        .map((c: any) => ({ ...c, customerId: c.id, id: c.key }))
        .filter(
          (c: any) =>
            (sel === undefined || (c.salespersonId ?? null) === sel) && (!q || `${c.name} ${c.code} ${c.siteName ?? ''} ${c.city ?? ''}`.toLowerCase().includes(q.toLowerCase())),
        ),
    [data, sel, q],
  );
  if (!data) return <Loading />;
  const spName = (id: string | null) => salespeople.find((s) => s.id === id)?.name ?? 'Sem vendedor';
  const toggle = (id: string) => setPicked((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s.add(id))));
  return (
    <>
      <PageHead
        title="🗂️ Carteiras de clientes"
        sub="Que clientes e estabelecimentos acompanha cada vendedor, com as vendas dos últimos 12 meses. Um cliente com vários estabelecimentos pode ter um vendedor em cada um. Selecione linhas para as passar a outro vendedor."
      />
      <ChartGrid>
        <ChartCard
          title="Vendas por carteira (12 meses)"
          table={{
            rows: data.summary,
            columns: [
              { h: 'Vendedor', r: (s: any) => s.name },
              { h: 'Clientes', r: (s: any) => s.customers, num: true },
              { h: 'Estabelecimentos', r: (s: any) => s.sites, num: true },
              { h: 'Ativos', r: (s: any) => s.active, num: true },
              { h: 'Vendas', r: (s: any) => eur(s.sales12), num: true },
              { h: 'Em aberto', r: (s: any) => eur(s.open), num: true },
            ],
          }}
        >
          <BarList
            items={data.summary.map((s: any) => ({ id: s.id ?? 'none', label: s.name, value: s.sales12, sub: `${s.customers} clientes · ${s.sites} locais · ${s.active} ativos` }))}
            showDelta={false}
            selected={sel === undefined ? undefined : (sel ?? 'none')}
            onSelect={(i) => setSel((cur) => ((cur ?? 'none') === i.id ? undefined : i.id === 'none' ? null : i.id))}
          />
        </ChartCard>
        <ChartCard title="Clientes por carteira">
          <BarList
            items={data.summary.map((s: any) => ({
              id: s.id ?? 'none',
              label: s.name,
              value: s.customers,
              sub: `${pctTxt(s.customers ? (s.active / s.customers) * 100 : null, 0)} ativos`,
            }))}
            showDelta={false}
            fmt={fmtInt}
          />
        </ChartCard>
      </ChartGrid>
      <div className="card row" style={{ gap: 12, flexWrap: 'wrap', marginBottom: 12, alignItems: 'flex-end' }}>
        <Field label="Pesquisar">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cliente, estabelecimento, código ou localidade" />
        </Field>
        {sel !== undefined && (
          <button className="btn small" onClick={() => setSel(undefined)}>
            Carteira: {spName(sel)} ×
          </button>
        )}
        {can('MANAGER') && (
          <>
            <Field label={`Passar ${picked.size} linha(s) para`}>
              <RefSelect items={salespeople} value={to} onChange={setTo} empty="Sem vendedor" />
            </Field>
            <button
              className="btn primary"
              disabled={busy || !picked.size}
              onClick={() =>
                run(async () => {
                  const keys = [...picked];
                  await post('/commercial/assign', {
                    field: 'salespersonId',
                    value: to || null,
                    customerIds: keys.filter((k) => k.startsWith('c:')).map((k) => k.slice(2)),
                    siteIds: keys.filter((k) => k.startsWith('s:')).map((k) => k.slice(2)),
                  });
                  setPicked(new Set());
                  qc.invalidateQueries();
                }, 'Carteira atualizada')
              }
            >
              Mudar vendedor
            </button>
          </>
        )}
      </div>
      <DataTable
        rows={rows}
        empty="Sem clientes."
        onRow={(c: any) => nav(`/clientes/${c.customerId}`)}
        exportTitle="Carteiras de clientes"
        columns={[
          ...(can('MANAGER')
            ? [
                {
                  h: (
                    <input
                      type="checkbox"
                      checked={rows.length > 0 && rows.every((c: any) => picked.has(c.id))}
                      onChange={(e) => setPicked(e.target.checked ? new Set(rows.map((c: any) => c.id)) : new Set())}
                    />
                  ) as any,
                  r: (c: any) => <input type="checkbox" checked={picked.has(c.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(c.id)} />,
                },
              ]
            : []),
          { h: 'Cliente', r: (c: any) => <strong>{c.name}</strong> },
          { h: 'Estabelecimento', r: (c: any) => c.siteName ?? <span className="muted">—</span> },
          { h: 'Localidade', r: (c: any) => c.city ?? '' },
          { h: 'Canal', r: (c: any) => channelName(c.channel) },
          {
            h: 'Vendedor',
            r: (c: any) =>
              c.siteId && !c.ownSalesperson ? (
                <span title="Sem vendedor próprio: usa o do cliente">
                  {spName(c.salespersonId ?? null)} <span className="muted">(do cliente)</span>
                </span>
              ) : (
                spName(c.salespersonId ?? null)
              ),
          },
          { h: 'Vendas 12m', r: (c: any) => eur(c.sales12), num: true },
          { h: 'Última compra', r: (c: any) => (c.last ? dmy(c.last) : '—') },
          { h: 'Em aberto', r: (c: any) => (c.open ? eur(c.open) : ''), num: true },
        ]}
      />
    </>
  );
}

// ───────────── Territórios ─────────────

const splitList = (s: string) =>
  s
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

export function Territories() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { salespeople } = useSalesRefs();
  const { data } = useFin<any[]>('/commercial/territories');
  const [edit, setEdit] = useState<any | null>(null);
  const refresh = () => qc.invalidateQueries();
  const save = () =>
    run(async () => {
      const body = {
        code: edit.code,
        name: edit.name,
        salespersonId: edit.salespersonId || null,
        cities: splitList(edit.citiesTxt),
        postalPrefixes: splitList(edit.postalTxt),
        notes: edit.notes ?? '',
        active: edit.active,
      };
      if (edit.id) await put(`/commercial/territories/${edit.id}`, body);
      else await post('/commercial/territories', body);
      refresh();
      setEdit(null);
    }, 'Território guardado');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead
        title="🗺️ Territórios comerciais"
        sub="Zonas de venda definidas por localidades e códigos postais, com o vendedor responsável. «Aplicar» associa os clientes da zona ao território (e ao vendedor)."
      >
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({ code: '', name: '', salespersonId: '', citiesTxt: '', postalTxt: '', active: true })}>
            + Novo território
          </button>
        )}
      </PageHead>
      <KpiGrid>
        <Kpi label="Territórios" value={data.length} fmt={fmtInt} />
        <Kpi label="Clientes abrangidos" value={data.reduce((a, t) => a + t.customers, 0)} fmt={fmtInt} />
        <Kpi label="Vendas 12 meses" value={data.reduce((a, t) => a + t.sales12, 0)} />
      </KpiGrid>
      <DataTable
        rows={data}
        empty="Sem territórios. Crie, por exemplo, «Grande Lisboa» com os códigos postais 1, 26 e 27."
        onRow={(t: any) => can('MANAGER') && setEdit({ ...t, salespersonId: t.salespersonId ?? '', citiesTxt: t.cities.join(', '), postalTxt: t.postalPrefixes.join(', ') })}
        columns={[
          { h: 'Código', r: (t: any) => t.code },
          { h: 'Território', r: (t: any) => <strong>{t.name}</strong> },
          { h: 'Vendedor', r: (t: any) => t.salesperson || '—' },
          { h: 'Localidades', r: (t: any) => t.cities.join(', ') },
          { h: 'Códigos postais', r: (t: any) => t.postalPrefixes.map((p: string) => `${p}…`).join(', ') },
          { h: 'Clientes', r: (t: any) => `${t.assigned} / ${t.customers}`, num: true },
          { h: 'Vendas 12m', r: (t: any) => eur(t.sales12), num: true },
          { h: 'Estado', r: (t: any) => (t.active ? <Badge color="green" label="Ativo" /> : <Badge label="Inativo" />) },
          ...(can('MANAGER')
            ? [
                {
                  h: '',
                  r: (t: any) => (
                    <button
                      className="btn small"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        const withSp = !!t.salespersonId && confirm(`Atribuir também o vendedor ${t.salesperson} aos clientes do território?`);
                        run(async () => {
                          const r = await post<any>(`/commercial/territories/${t.id}/apply`, { withSalesperson: withSp });
                          refresh();
                          return r;
                        }, 'Território aplicado aos clientes');
                      }}
                    >
                      Aplicar
                    </button>
                  ),
                },
              ]
            : []),
        ]}
      />
      <p className="muted small">Clientes: associados ao território / que correspondem às localidades e códigos postais.</p>
      {edit && (
        <Modal
          title={edit.id ? edit.name : 'Novo território'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() =>
                    confirm('Apagar este território?') &&
                    run(async () => {
                      await del(`/commercial/territories/${edit.id}`);
                      refresh();
                      setEdit(null);
                    }, 'Território apagado')
                  }
                >
                  Apagar
                </button>
              )}
              <button className="btn primary" disabled={busy || !edit.code || !edit.name} onClick={save}>
                Guardar
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Código">
              <input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} />
            </Field>
            <Field label="Nome">
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Vendedor responsável">
              <RefSelect items={salespeople} value={edit.salespersonId} onChange={(v) => setEdit({ ...edit, salespersonId: v })} />
            </Field>
            <label className="field check">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativo
            </label>
            <Field label="Localidades (separadas por vírgulas)" className="span-2">
              <textarea value={edit.citiesTxt} onChange={(e) => setEdit({ ...edit, citiesTxt: e.target.value })} placeholder="Lisboa, Oeiras, Cascais" />
            </Field>
            <Field label="Códigos postais começados por" className="span-2">
              <input value={edit.postalTxt} onChange={(e) => setEdit({ ...edit, postalTxt: e.target.value })} placeholder="1, 26, 27" />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
