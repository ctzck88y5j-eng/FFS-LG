import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BarList, ChartCard, ChartGrid, fmtInt, Kpi, KpiGrid } from '../../components/charts';
import { Badge, CustomerPicker, type CustomerRef, DataTable, Field, Loading, Modal, PageHead, useAction } from '../../components/ui';
import { del, post, put } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dmy, eur } from '../../lib/format';
import { pctTxt, useFin } from '../finance/common';
import { channelName, RefSelect, useSalesRefs } from './common';

const RISK: Record<string, [string, string]> = { HIGH: ['red', 'Risco alto'], MEDIUM: ['orange', 'Risco médio'], LOW: ['blue', 'Risco baixo'] };

/** Ficha 360° do cliente (separador da ficha de cliente) */
export function Customer360({ id }: { id: string }) {
  const nav = useNavigate();
  const { data: d } = useFin(`/commercial/customers/${id}/360`);
  if (!d) return <Loading />;
  const c = d.customer;
  return (
    <>
      {c.creditBlocked && <div className="alert error">Cliente bloqueado por crédito — só um gestor pode desbloquear em Vendas › Aprovações › Limites de crédito.</div>}
      <KpiGrid>
        <Kpi label="Vendas últimos 12 meses" value={d.sales12} prev={d.salesPrev12} />
        <Kpi label="Documentos (12 meses)" value={d.docs12} fmt={fmtInt} sub={d.lastPurchase ? `última compra ${dmy(d.lastPurchase)}` : 'sem compras'} />
        <Kpi
          label="Em dívida"
          value={d.open}
          sub={d.overdue > 0 ? `${eur(d.overdue)} vencido` : d.creditLimit ? `${pctTxt(d.creditUsePct)} do limite de ${eur(d.creditLimit)}` : 'sem limite de crédito'}
          tone={d.overdue > 0 || (d.creditUsePct ?? 0) > 100 ? 'bad' : (d.creditUsePct ?? 0) > 90 ? 'warn' : 'good'}
        />
        <Kpi
          label="Última visita"
          value={d.lastVisit ? Math.max(0, Math.round((Date.now() - new Date(d.lastVisit).getTime()) / 86_400_000)) : null}
          fmt={(v) => `há ${fmtInt(v)} dias`}
          sub={d.lastVisit ? dmy(d.lastVisit) : 'nunca visitado'}
        />
      </KpiGrid>
      {(d.sites ?? []).length > 1 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3>Estabelecimentos e vendedores</h3>
          <DataTable
            rows={d.sites}
            noExport
            columns={[
              { h: 'Estabelecimento', r: (x: any) => <strong>{`${x.code} · ${x.name}`}</strong> },
              { h: 'Localidade', r: (x: any) => x.city || '—' },
              {
                h: 'Vendedor',
                r: (x: any) => (
                  <>
                    {x.salesperson ?? '—'} {!x.ownSalesperson && <span className="muted">(do cliente)</span>}
                  </>
                ),
              },
              { h: 'Vendas 12 m', r: (x: any) => eur(x.sales12), num: true },
              { h: 'Em aberto', r: (x: any) => (x.open ? eur(x.open) : ''), num: true },
            ]}
          />
        </div>
      )}
      <div className="grid grid-2">
        <div className="card">
          <h3>Perfil comercial</h3>
          <table className="kv">
            <tbody>
              <tr>
                <td>{(c.salespeople ?? []).length > 1 ? 'Vendedores' : 'Vendedor'}</td>
                <td>{(c.salespeople ?? []).length > 1 ? c.salespeople.join(', ') : (c.salesperson ?? '—')}</td>
              </tr>
              <tr>
                <td>Canal</td>
                <td>{channelName(c.channel)}</td>
              </tr>
              <tr>
                <td>Tipo / segmento</td>
                <td>{c.segment || '—'}</td>
              </tr>
              <tr>
                <td>Grupo</td>
                <td>{c.group ?? '—'}</td>
              </tr>
              <tr>
                <td>Tabela de preços</td>
                <td>{c.priceList ?? 'PVP'}</td>
              </tr>
              <tr>
                <td>Território</td>
                <td>{c.territory ?? '—'}</td>
              </tr>
              <tr>
                <td>Preços personalizados</td>
                <td>{d.specialPrices}</td>
              </tr>
              <tr>
                <td>Contratos em vigor</td>
                <td>{d.activeContracts}</td>
              </tr>
              <tr>
                <td>Oportunidades abertas</td>
                <td>{d.openOpportunities}</td>
              </tr>
              <tr>
                <td>Reclamações abertas</td>
                <td>{d.openIssues}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="card">
          <h3>🤖 Leitura automática</h3>
          {d.risk ? (
            <div className="alert warn">
              <Badge color={RISK[d.risk.level][0]} label={RISK[d.risk.level][1]} /> {d.risk.reasons.join(' · ')}
            </div>
          ) : (
            <p className="muted">Sem sinais de risco: compra ao ritmo habitual.</p>
          )}
          {d.nextOrder && (
            <p>
              📅 Próxima encomenda prevista: <strong>{dmy(d.nextOrder.nextDate)}</strong> (~{eur(d.nextOrder.expectedValue)}, de {d.nextOrder.usualDays} em {d.nextOrder.usualDays}{' '}
              dias)
            </p>
          )}
          {d.suggestions.length > 0 && (
            <>
              <strong>Sugestões de venda</strong>
              <ul>
                {d.suggestions.map((s: any) => (
                  <li key={s.productId + s.kind}>
                    {s.product} <span className="muted small">— {s.reason}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn small" onClick={() => nav(`/vendas/novo?type=NE&customer=${id}`)}>
              Nova encomenda
            </button>
            <button className="btn small" onClick={() => nav(`/vendas/devolucoes/reclamacoes?customer=${id}`)}>
              Registar reclamação
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

const KIND: Record<string, string> = { DOC: '🧾', REC: '💶', VISIT: '🚗', PROP: '📄', ISSUE: '📣', OPP: '🎯' };

/** Histórico comercial (separador da ficha e página própria) */
export function CustomerHistory({ id }: { id: string }) {
  const nav = useNavigate();
  const [kind, setKind] = useState('');
  const { data: d } = useFin(`/commercial/customers/${id}/history`);
  if (!d) return <Loading />;
  const events = kind ? d.events.filter((e: any) => e.kind === kind) : d.events;
  return (
    <>
      <ChartGrid>
        <ChartCard
          title="Vendas por ano"
          table={{
            rows: d.years,
            columns: [
              { h: 'Ano', r: (r: any) => r.year },
              { h: 'Vendas', r: (r: any) => eur(r.net), num: true },
              { h: 'Docs.', r: (r: any) => r.docs, num: true },
            ],
          }}
        >
          <BarList items={d.years.map((y: any) => ({ id: String(y.year), label: String(y.year), value: y.net }))} showDelta={false} />
        </ChartCard>
        <ChartCard
          title="Artigos mais comprados"
          table={{
            rows: d.products,
            columns: [
              { h: 'Artigo', r: (r: any) => r.description },
              { h: 'Vendas', r: (r: any) => eur(r.net), num: true },
            ],
          }}
        >
          <BarList items={d.products.map((p: any) => ({ id: p.id, label: p.description, value: p.net, sub: `última ${dmy(p.last)}` }))} showDelta={false} />
        </ChartCard>
      </ChartGrid>
      <div className="seg mt">
        {[
          ['', 'Tudo'],
          ['DOC', 'Documentos'],
          ['REC', 'Recibos'],
          ['VISIT', 'Visitas'],
          ['PROP', 'Propostas'],
          ['ISSUE', 'Reclamações'],
          ['OPP', 'Oportunidades'],
        ].map(([k, l]) => (
          <button key={k} className={kind === k ? 'active' : ''} onClick={() => setKind(k)}>
            {l}
          </button>
        ))}
      </div>
      <DataTable
        rows={events}
        onRow={(e: any) => e.link && nav(e.link)}
        empty="Sem movimentos."
        columns={[
          { h: '', r: (e: any) => KIND[e.kind] },
          { h: 'Data', r: (e: any) => dmy(e.date) },
          { h: 'Movimento', r: (e: any) => e.title },
          { h: 'Estado', r: (e: any) => e.state || '' },
          { h: 'Valor', r: (e: any) => (e.value == null ? '' : eur(e.value)), num: true },
        ]}
      />
    </>
  );
}

export function CustomerHistoryPage() {
  const [c, setC] = useState<CustomerRef | null>(null);
  return (
    <>
      <PageHead title="🗂️ Histórico comercial" sub="Tudo o que aconteceu com um cliente: documentos, pagamentos, visitas, propostas, reclamações e oportunidades">
        {c && (
          <Link className="btn" to={`/clientes/${c.id}`}>
            Abrir ficha
          </Link>
        )}
      </PageHead>
      <div className="card" style={{ marginBottom: 16 }}>
        <Field label="Cliente">
          <CustomerPicker value={c} onChange={setC} placeholder="Pesquisar cliente…" autoFocus />
        </Field>
      </div>
      {c ? <CustomerHistory id={c.id} key={c.id} /> : <p className="muted">Escolha um cliente.</p>}
    </>
  );
}

const RFM_COLOR: Record<string, string> = {
  Campeões: 'green',
  Leais: 'green',
  Novos: 'blue',
  Promissores: 'blue',
  'A acompanhar': 'gray',
  'Em risco': 'orange',
  Perdidos: 'red',
  'Sem compras': 'gray',
};

/** Segmentação de clientes: RFM, ABC, canal, grupo e tipo */
export function Segmentation() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { groups } = useSalesRefs();
  const { data: d } = useFin('/commercial/segmentation');
  const [f, setF] = useState<{ key: string; value: string } | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  const rows = useMemo(() => {
    if (!d) return [];
    if (!f) return d.rows;
    const gName = (id: string) => groups.find((g) => g.id === id)?.name ?? '(sem)';
    const val = (r: any) =>
      f.key === 'rfm' ? r.rfm : f.key === 'abc' ? r.abc : f.key === 'segment' ? r.segment || '(sem)' : f.key === 'channel' ? r.channel || '(sem)' : gName(r.groupId);
    return d.rows.filter((r: any) => val(r) === f.value);
  }, [d, f, groups]);
  if (!d) return <Loading />;
  const card = (title: string, key: string, items: any[]) => (
    <ChartCard
      title={title}
      table={{
        rows: items,
        columns: [
          { h: title, r: (r: any) => r.label },
          { h: 'Clientes', r: (r: any) => r.count, num: true },
          { h: 'Vendas 12m', r: (r: any) => eur(r.net), num: true },
        ],
      }}
    >
      <BarList
        items={items.map((g: any) => ({
          id: g.label,
          label: key === 'channel' ? channelName(g.label === '(sem)' ? '' : g.label) : g.label,
          value: g.net,
          sub: `${g.count} clientes`,
        }))}
        showDelta={false}
        selected={f?.key === key ? f.value : null}
        onSelect={(i) => setF(f?.key === key && f.value === i.id ? null : { key, value: i.id })}
      />
    </ChartCard>
  );
  return (
    <>
      <PageHead
        title="🧩 Segmentação de clientes"
        sub="RFM (recência, frequência e valor dos últimos 12 meses), ABC (80/15/5 % das vendas), canal, tipo e grupo. Toque numa barra para filtrar."
      />
      <ChartGrid cols={3}>
        {card('Segmento RFM', 'rfm', d.byRfm)}
        {card('Classe ABC', 'abc', d.byAbc)}
        {card('Canal de venda', 'channel', d.byChannel)}
        {card('Tipo de cliente', 'segment', d.bySegment)}
        {card('Grupo de clientes', 'group', d.byGroup)}
      </ChartGrid>
      {f && (
        <div className="alert info">
          Filtro: <strong>{f.value}</strong> ({rows.length} clientes){' '}
          <button className="btn small" onClick={() => setF(null)}>
            Limpar
          </button>
        </div>
      )}
      {can('MANAGER') && sel.length > 0 && (
        <div className="card row" style={{ gap: 8, marginBottom: 12 }}>
          <strong>{sel.length} selecionado(s)</strong>
          <RefSelect items={groups} value={target} onChange={setTarget} empty="— sem grupo —" />
          <button
            className="btn primary small"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await post('/commercial/assign', { field: 'groupId', value: target || null, customerIds: sel });
                setSel([]);
                qc.invalidateQueries();
              }, 'Grupo atribuído')
            }
          >
            Mudar de grupo
          </button>
        </div>
      )}
      <DataTable
        rows={rows}
        onRow={(r: any) => nav(`/clientes/${r.id}`)}
        columns={[
          ...(can('MANAGER')
            ? [
                {
                  h: '',
                  r: (r: any) => (
                    <input
                      type="checkbox"
                      checked={sel.includes(r.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setSel(e.target.checked ? [...sel, r.id] : sel.filter((x) => x !== r.id))}
                    />
                  ),
                },
              ]
            : []),
          { h: 'Cliente', r: (r: any) => <strong>{r.name}</strong> },
          { h: 'Localidade', r: (r: any) => r.city },
          { h: 'Canal', r: (r: any) => channelName(r.channel) },
          { h: 'RFM', r: (r: any) => <Badge color={RFM_COLOR[r.rfm]} label={r.rfm} /> },
          { h: 'R·F·M', r: (r: any) => (r.r ? `${r.r}·${r.f}·${r.m}` : '—') },
          { h: 'ABC', r: (r: any) => r.abc },
          { h: 'Dias s/ comprar', r: (r: any) => r.recency ?? '—', num: true },
          { h: 'Docs.', r: (r: any) => r.docs, num: true },
          { h: 'Vendas 12m', r: (r: any) => eur(r.net), num: true },
          { h: 'Var.', r: (r: any) => pctTxt(r.growth), num: true },
          { h: 'Margem', r: (r: any) => pctTxt(r.marginPct), num: true },
        ]}
      />
    </>
  );
}

/** Grupos de clientes: condições comuns (tabela de preços, desconto, prazo) */
export function CustomerGroups() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { priceLists } = useSalesRefs();
  const { data } = useFin('/commercial/groups');
  const [edit, setEdit] = useState<any | null>(null);
  const save = () =>
    run(async () => {
      const body = {
        code: edit.code,
        name: edit.name,
        priceListId: edit.priceListId || null,
        discountPct: String(Number(String(edit.discountPct ?? 0).replace(',', '.')) || 0),
        paymentTermsDays: edit.paymentTermsDays === '' || edit.paymentTermsDays == null ? null : Number(edit.paymentTermsDays),
        notes: edit.notes ?? '',
        active: edit.active ?? true,
      };
      if (edit.id) await put(`/commercial/groups/${edit.id}`, body);
      else await post('/commercial/groups', body);
      qc.invalidateQueries();
      setEdit(null);
    }, 'Grupo guardado');
  const remove = () =>
    confirm('Apagar este grupo? Os clientes ficam sem grupo.') &&
    run(async () => {
      await del(`/commercial/groups/${edit.id}`);
      qc.invalidateQueries();
      setEdit(null);
    }, 'Grupo apagado');
  if (!data) return <Loading />;
  return (
    <>
      <PageHead
        title="👥 Grupos de clientes"
        sub="Agrupe clientes com as mesmas condições: tabela de preços, desconto e prazo de pagamento. O desconto do grupo aplica-se quando é maior que o do cliente."
      >
        {can('MANAGER') && (
          <button className="btn primary" onClick={() => setEdit({ code: '', name: '', discountPct: '0', paymentTermsDays: '', priceListId: '', active: true })}>
            + Novo grupo
          </button>
        )}
      </PageHead>
      <KpiGrid>
        <Kpi label="Grupos" value={data.length} fmt={fmtInt} />
        <Kpi label="Clientes em grupos" value={data.reduce((a: number, g: any) => a + g.customers, 0)} fmt={fmtInt} />
        <Kpi label="Vendas 12m dos grupos" value={data.reduce((a: number, g: any) => a + g.sales12, 0)} />
      </KpiGrid>
      <DataTable
        rows={data}
        empty="Ainda não há grupos. Crie, por exemplo, «Horeca premium», «Revenda» ou «Cadeias»."
        onRow={(g: any) => can('MANAGER') && setEdit({ ...g, discountPct: String(Number(g.discountPct)), paymentTermsDays: g.paymentTermsDays ?? '' })}
        columns={[
          { h: 'Código', r: (g: any) => g.code },
          { h: 'Grupo', r: (g: any) => <strong>{g.name}</strong> },
          { h: 'Tabela de preços', r: (g: any) => g.priceListName ?? 'PVP' },
          { h: 'Desconto', r: (g: any) => pctTxt(Number(g.discountPct)), num: true },
          { h: 'Prazo', r: (g: any) => (g.paymentTermsDays != null ? `${g.paymentTermsDays} d.` : '—'), num: true },
          { h: 'Clientes', r: (g: any) => g.customers, num: true },
          { h: 'Vendas 12m', r: (g: any) => eur(g.sales12), num: true },
          { h: 'Estado', r: (g: any) => (g.active ? <Badge color="green" label="Ativo" /> : <Badge label="Inativo" />) },
        ]}
      />
      {edit && (
        <Modal
          title={edit.id ? `Grupo ${edit.name}` : 'Novo grupo'}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <button className="btn danger" disabled={busy} onClick={remove}>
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
            <Field label="Tabela de preços">
              <RefSelect items={priceLists} value={edit.priceListId} onChange={(v) => setEdit({ ...edit, priceListId: v })} empty="PVP do artigo" />
            </Field>
            <Field label="Desconto %">
              <input inputMode="decimal" value={edit.discountPct} onChange={(e) => setEdit({ ...edit, discountPct: e.target.value })} />
            </Field>
            <Field label="Prazo de pagamento (dias)">
              <input type="number" min={0} value={edit.paymentTermsDays} onChange={(e) => setEdit({ ...edit, paymentTermsDays: e.target.value })} />
            </Field>
            <label className="field check">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Ativo
            </label>
            <Field label="Notas" className="span-2">
              <textarea value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
