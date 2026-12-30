import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get, qs } from '../../lib/api';
import { dmy, eur, qty } from '../../lib/format';
import { CustomerPicker, DataTable, PageHead } from '../../components/ui';
import { CMP_LABEL, DimSelect, PeriodBar, SectionTitle, useAnalyticsParams } from '../../components/analytics';
import { BarList, C_CUR, ChartCard, ChartGrid, ColumnChart, Delta, fmtEur0, fmtPct, Kpi, KpiGrid } from '../../components/charts';

const KEYS = ['partnerId', 'customerId', 'productId', 'brandId', 'familyId', 'salespersonId'] as const;
type Key = (typeof KEYS)[number];
const NAMES: Record<Key, string> = { partnerId: 'Parceiro', customerId: 'Cliente', productId: 'Artigo', brandId: 'Marca', familyId: 'Família', salespersonId: 'Vendedor' };
/** Cor das ofertas (2.ª cor categórica; o Desc. 1 usa a cor principal) */
const C_OFFER = '#f47230';

/** Mapa de reposições: o Desc. 1 e as ofertas dos artigos de cada parceiro, para lhe pedir o reembolso. */
export function Rebates() {
  const a = useAnalyticsParams(KEYS);
  type View = 'partner' | 'product' | 'customer' | 'detail';
  // ?tab=detail abre logo a vista linha a linha (ex.: vindo de uma ação de parceiro)
  const [view, setView] = useState<View>((['partner', 'product', 'customer', 'detail'] as View[]).includes(a.tab as View) ? (a.tab as View) : 'partner');
  const { data: opts } = useQuery({ queryKey: ['an-options'], queryFn: () => get('/analytics/options') });
  const { data: d, isFetching } = useQuery({ queryKey: ['an-rebates', a.query], queryFn: () => get('/analytics/rebates' + qs(a.query)), placeholderData: (p) => p });
  const k = d?.kpis;
  const partnerName = a.filters.partnerId ? a.labels.partnerId || d?.partners?.find((p: any) => p.id === a.filters.partnerId)?.label : '';
  return (
    <>
      <PageHead
        title="Reposições de parceiros"
        sub={`Desconto da coluna «Desc. 1» e ofertas que cada parceiro repõe · comparação com o ${CMP_LABEL[a.compare]}${isFetching ? ' · a atualizar…' : ''}`}
      />
      <PeriodBar a={a} names={NAMES} title={`Reposições${partnerName ? ` — ${partnerName}` : ''}`}>
        {opts && (
          <>
            <DimSelect
              label="Parceiro"
              value={a.filters.partnerId}
              options={[...opts.partners, { id: 'none', name: '(sem parceiro)' }]}
              onChange={(id, n) => a.setFilter('partnerId', id, n)}
            />
            <div className="an-cust">
              Cliente
              <CustomerPicker
                value={a.filters.customerId ? ({ id: a.filters.customerId, name: a.labels.customerId || 'Cliente' } as any) : null}
                onChange={(c) => a.setFilter('customerId', c?.id ?? null, c?.name)}
                placeholder="Todos os clientes"
              />
            </div>
            <DimSelect label="Marca" value={a.filters.brandId} options={opts.brands} onChange={(id, n) => a.setFilter('brandId', id, n)} all="Todas" />
            <DimSelect
              label="Vendedor"
              value={a.filters.salespersonId}
              options={[...opts.salespeople, { id: 'none', name: '(sem vendedor)' }]}
              onChange={(id, n) => a.setFilter('salespersonId', id, n)}
            />
          </>
        )}
      </PeriodBar>
      {!d ? (
        <div className="card muted">A calcular…</div>
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Total a repor" value={k.total} prev={k.prev.total} sub={`${k.lines} linhas`} />
            <Kpi label="Desconto Desc. 1" value={k.d1} prev={k.prev.d1} />
            <Kpi label="Ofertas (preço de venda)" value={k.offerValue} prev={k.prev.offerValue} sub={`${qty(k.offerQty)} unidades · custo ${fmtEur0(k.offerCost)}`} />
            <Kpi
              label="📣 Das ações mensais"
              value={d.fromActions.total}
              sub={`${d.fromActions.lines} linhas · ${k.total ? fmtPct((d.fromActions.total / k.total) * 100) : '0%'} do total`}
            />
          </KpiGrid>
          {d.partners.some((p: any) => p.id === 'none' && p.total) && !a.filters.partnerId && (
            <div className="alert info" style={{ marginBottom: 12 }}>
              Há descontos e ofertas em artigos sem parceiro ({fmtEur0(d.partners.find((p: any) => p.id === 'none').total)}). Associe o parceiro na ficha do artigo para os poder
              pedir.
            </div>
          )}
          <ChartGrid>
            <ChartCard
              title="Reposições por período"
              sub="Desc. 1 e ofertas"
              table={{
                rows: d.trend,
                columns: [
                  { h: 'Período', r: (t: any) => t.label },
                  { h: 'Desc. 1', num: true, r: (t: any) => fmtEur0(t.d1) },
                  { h: 'Ofertas', num: true, r: (t: any) => fmtEur0(t.offer) },
                  { h: 'Total', num: true, r: (t: any) => fmtEur0(t.d1 + t.offer) },
                ],
              }}
            >
              <ColumnChart
                stacked
                labels={d.trend.map((t: any) => t.label)}
                series={[
                  { name: 'Desc. 1', values: d.trend.map((t: any) => t.d1), color: C_CUR },
                  { name: 'Ofertas', values: d.trend.map((t: any) => t.offer), color: C_OFFER },
                ]}
              />
            </ChartCard>
            <ChartCard title="Por parceiro" sub="Clique para ver o mapa de um parceiro">
              <BarList
                items={d.partners.map((p: any) => ({
                  id: p.id,
                  label: p.label,
                  value: p.total,
                  prev: p.prevTotal,
                  sub: `Desc. 1 ${fmtEur0(p.d1)} · ofertas ${fmtEur0(p.offerValue)}`,
                }))}
                onSelect={(it) => a.toggleFilter('partnerId', it.id, it.label)}
                selected={a.filters.partnerId}
              />
            </ChartCard>
          </ChartGrid>
          {d.fromActions.actions.length > 0 && (
            <div className="card">
              <h3 style={{ marginTop: 0 }}>📣 Reposições das ações mensais</h3>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Ação</th>
                      <th>Parceiro</th>
                      <th>Mês</th>
                      <th className="num">Linhas</th>
                      <th className="num">A repor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.fromActions.actions.map((x: any) => (
                      <tr key={x.id}>
                        <td>
                          <Link to={`/vendas/precos/acoes-parceiros?month=${x.month}`}>{x.title}</Link>
                        </td>
                        <td>{x.partner}</td>
                        <td>
                          {x.month.slice(5, 7)}/{x.month.slice(0, 4)}
                        </td>
                        <td className="num">{x.lines}</td>
                        <td className="num">
                          <b>{eur(x.total)}</b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <SectionTitle title={partnerName ? `Mapa de reposições — ${partnerName}` : 'Mapa de reposições'} sub="Exporte para Excel ou PDF e envie ao parceiro">
            <div className="an-tabs" style={{ margin: 0 }}>
              {(
                [
                  ['partner', 'Por parceiro'],
                  ['product', 'Por artigo'],
                  ['customer', 'Por cliente'],
                  ['detail', 'Linha a linha'],
                ] as const
              ).map(([v, l]) => (
                <button key={v} className={`btn small ${view === v ? 'primary' : ''}`} onClick={() => setView(v)}>
                  {l}
                </button>
              ))}
            </div>
          </SectionTitle>
          <div className="card flush">
            {view === 'partner' && (
              <DataTable
                rows={d.partners}
                exportTitle="Reposicoes_por_parceiro"
                empty="Sem descontos nem ofertas no período."
                onRow={(p: any) => a.toggleFilter('partnerId', p.id, p.label)}
                columns={[
                  { h: 'Parceiro', r: (p: any) => p.label },
                  { h: 'Desc. 1', num: true, r: (p: any) => eur(p.d1) },
                  { h: 'Ofertas (un.)', num: true, r: (p: any) => qty(p.offerQty) },
                  { h: 'Ofertas (€)', num: true, r: (p: any) => eur(p.offerValue) },
                  { h: 'Total a repor', num: true, r: (p: any) => <b>{eur(p.total)}</b> },
                  { h: 'Comparação', num: true, r: (p: any) => eur(p.prevTotal) },
                  { h: 'Variação', num: true, r: (p: any) => <Delta cur={p.total} prev={p.prevTotal} invert /> },
                  { h: 'Faturas', num: true, r: (p: any) => p.docs },
                  { h: 'Clientes', num: true, r: (p: any) => p.customers },
                ]}
              />
            )}
            {view === 'product' && (
              <DataTable
                rows={d.products}
                exportTitle="Reposicoes_por_artigo"
                empty="Sem descontos nem ofertas no período."
                onRow={(p: any) => a.toggleFilter('productId', p.id, p.label)}
                columns={[
                  { h: 'Artigo', r: (p: any) => p.label },
                  { h: 'Parceiro', r: (p: any) => p.partner },
                  { h: 'Desc. 1', num: true, r: (p: any) => eur(p.d1) },
                  { h: 'Ofertas (un.)', num: true, r: (p: any) => qty(p.offerQty) },
                  { h: 'Ofertas (€)', num: true, r: (p: any) => eur(p.offerValue) },
                  { h: 'Total a repor', num: true, r: (p: any) => <b>{eur(p.total)}</b> },
                  { h: 'Peso', num: true, r: (p: any) => (k.total ? fmtPct((p.total / k.total) * 100) : '—') },
                ]}
              />
            )}
            {view === 'customer' && (
              <DataTable
                rows={d.customers}
                exportTitle="Reposicoes_por_cliente"
                empty="Sem descontos nem ofertas no período."
                onRow={(p: any) => p.id !== 'none' && a.toggleFilter('customerId', p.id, p.label)}
                columns={[
                  { h: 'Cliente', r: (p: any) => p.label },
                  { h: 'Desc. 1', num: true, r: (p: any) => eur(p.d1) },
                  { h: 'Ofertas (un.)', num: true, r: (p: any) => qty(p.offerQty) },
                  { h: 'Ofertas (€)', num: true, r: (p: any) => eur(p.offerValue) },
                  { h: 'Total a repor', num: true, r: (p: any) => <b>{eur(p.total)}</b> },
                ]}
              />
            )}
            {view === 'detail' && (
              <>
                {d.truncated && <div className="alert info">A mostrar as primeiras 5000 linhas. Reduza o período ou filtre por parceiro.</div>}
                <DataTable
                  rows={d.detail}
                  exportTitle={`Mapa_reposicoes${partnerName ? `_${partnerName}` : ''}`}
                  empty="Sem descontos nem ofertas no período."
                  columns={[
                    { h: 'Data', r: (x: any) => dmy(x.date) },
                    { h: 'Documento', r: (x: any) => <Link to={`/vendas/documentos/${x.docId}`}>{x.doc}</Link> },
                    { h: 'Cliente', r: (x: any) => `${x.customer}${x.site ? ` · ${x.site}` : ''}` },
                    ...(a.filters.partnerId ? [] : [{ h: 'Parceiro', r: (x: any) => x.partner }]),
                    { h: 'Artigo', r: (x: any) => x.product },
                    { h: 'Qtd.', num: true, r: (x: any) => `${qty(x.qty)} ${x.unit}` },
                    { h: 'Preço', num: true, r: (x: any) => eur(x.price) },
                    { h: 'Desc. 1 %', num: true, r: (x: any) => (x.offer ? <span className="offer-tag">🎁 Oferta</span> : fmtPct(x.d1Pct)) },
                    { h: 'Desc. 1 €', num: true, r: (x: any) => (x.d1 ? eur(x.d1) : '') },
                    { h: 'Oferta €', num: true, r: (x: any) => (x.offerValue ? eur(x.offerValue) : '') },
                    { h: 'A repor', num: true, r: (x: any) => <b>{eur(x.total)}</b> },
                    {
                      h: 'Origem',
                      r: (x: any) => [x.action && `📣 Ação mensal: ${x.action}`, x.agreement && `📜 ${x.agreement}`].filter(Boolean).join(' · ') || 'Condição habitual',
                    },
                  ]}
                />
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}
