import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { fmtDays, fmtInt, fmtPct, Kpi, KpiGrid } from '../../components/charts';
import { Badge, DataTable, Loading, PageHead, useAction } from '../../components/ui';
import { post } from '../../lib/api';
import { dmy, dmyhm, eur, qty } from '../../lib/format';
import { n, numTxt, pctTxt, useFin, usePeriod } from '../finance/common';
import { ISSUE_STATUS } from './Orders';

const price = (v: unknown) => Number(v).toLocaleString('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 4 });
const CHECK: Record<string, [string, string]> = { OK: ['Sem diferenças', 'green'], DIFF: ['Com diferenças', 'orange'], NOORDER: ['Sem encomenda', 'red'] };

/** Conferência de faturas (preço e quantidade face à encomenda/receção) */
export function InvoiceCheck() {
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const p = usePeriod(new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10));
  const [pending, setPending] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const { data: d } = useFin('/purchasing/invoices/check', { from: p.from, to: p.to, status: pending ? 'pending' : undefined });
  const check = (r: any, undo = false) =>
    run(
      async () => {
        const note = !undo && r.status !== 'OK' ? (prompt('Nota da conferência (ex.: preço aceite, NC pedida):', '') ?? null) : '';
        if (note === null) return;
        await post(`/purchasing/invoices/${r.id}/check`, { note, undo });
        qc.invalidateQueries();
      },
      undo ? 'Conferência anulada' : 'Fatura conferida',
    );
  return (
    <>
      <PageHead
        title="✅ Conferência de faturas"
        sub={
          d
            ? `Cada linha é comparada com a receção ou a encomenda: preço líquido (tolerância ${d.tolerance.price}%) e quantidade (tolerância ${d.tolerance.qty}%)`
            : 'Preço e quantidade faturados face à encomenda e à receção'
        }
      >
        <Link className="btn" to="/compras/configuracoes/politicas">
          Tolerâncias
        </Link>
      </PageHead>
      {p.bar}
      {!d ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Faturas no período" value={d.totals.invoices} fmt={fmtInt} />
            <Kpi label="Por conferir" value={d.totals.pending} fmt={fmtInt} tone={d.totals.pending ? 'warn' : 'good'} />
            <Kpi
              label="Com diferenças"
              value={d.totals.withDiffs}
              fmt={fmtInt}
              tone={d.totals.withDiffs ? 'bad' : 'good'}
              sub={d.totals.noOrder ? `${d.totals.noOrder} sem encomenda` : undefined}
            />
            <Kpi
              label="Diferença de preço"
              value={d.totals.priceDiff}
              tone={d.totals.priceDiff > 0 ? 'bad' : undefined}
              hint="Valor faturado acima (ou abaixo) do preço da encomenda/receção"
            />
          </KpiGrid>
          <label className="row" style={{ gap: 6, marginBottom: 8 }}>
            <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> Só por conferir
          </label>
          <DataTable
            rows={d.rows}
            empty="Todas as faturas do período estão conferidas."
            onRow={(r: any) => setOpen(open === r.id ? null : r.id)}
            columns={[
              {
                h: 'Fatura',
                r: (r: any) => (
                  <Link to={`/compras/documentos/${r.id}`} onClick={(e) => e.stopPropagation()}>
                    {r.fullNumber}
                  </Link>
                ),
              },
              { h: 'N.º fornecedor', r: (r: any) => r.supplierReference },
              { h: 'Data', r: (r: any) => dmy(r.date) },
              { h: 'Fornecedor', r: (r: any) => r.supplierName },
              { h: 'Origem', r: (r: any) => r.origin ?? <span className="muted">direta</span> },
              { h: 'Total', r: (r: any) => eur(r.grossTotal), num: true },
              {
                h: 'Dif. preço',
                r: (r: any) => (Math.abs(r.priceDiff) > 0.005 ? <span style={{ color: r.priceDiff > 0 ? 'var(--red)' : 'var(--green)' }}>{eur(r.priceDiff)}</span> : '—'),
                num: true,
              },
              { h: 'Dif. qtd.', r: (r: any) => (Math.abs(r.qtyDiff) > 1e-6 ? qty(r.qtyDiff) : '—'), num: true },
              { h: 'Resultado', r: (r: any) => <Badge color={CHECK[r.status][1]} label={CHECK[r.status][0]} /> },
              {
                h: 'Conferida',
                r: (r: any) =>
                  r.checkedAt ? (
                    <span className="small" title={r.checkNote || undefined}>
                      ✓ {r.checkedBy} · {dmyhm(r.checkedAt)}
                      {r.checkNote ? ` · ${r.checkNote}` : ''}
                    </span>
                  ) : (
                    '—'
                  ),
              },
              {
                h: '',
                r: (r: any) => (
                  <button
                    className={`btn small${r.checkedAt ? '' : ' primary'}`}
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      check(r, !!r.checkedAt);
                    }}
                  >
                    {r.checkedAt ? 'Anular' : 'Conferir'}
                  </button>
                ),
              },
            ]}
          />
          {open &&
            (() => {
              const r = d.rows.find((x: any) => x.id === open);
              if (!r) return null;
              return (
                <section className="card mt">
                  <h3 style={{ marginTop: 0 }}>{r.fullNumber} · linhas com diferenças</h3>
                  {!r.lines.length ? (
                    <div className="muted">Sem diferenças nas linhas.</div>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Artigo</th>
                          <th className="num">Qtd. faturada</th>
                          <th className="num">Qtd. origem</th>
                          <th className="num">Preço faturado</th>
                          <th className="num">Preço origem</th>
                          <th className="num">Variação</th>
                          <th className="num">Valor</th>
                          <th>Diferença</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.lines.map((l: any) => (
                          <tr key={l.lineNumber}>
                            <td>{l.lineNumber}</td>
                            <td>
                              {l.code} · {l.description}
                            </td>
                            <td className="num">
                              {qty(l.qty)} {l.unit}
                            </td>
                            <td className="num">{l.refQty != null ? qty(l.refQty) : '—'}</td>
                            <td className="num">{price(l.price)}</td>
                            <td className="num">{l.refPrice != null ? price(l.refPrice) : '—'}</td>
                            <td className="num">{l.pricePct != null ? `${l.pricePct > 0 ? '+' : ''}${pctTxt(l.pricePct)}` : '—'}</td>
                            <td className="num">{eur(l.value)}</td>
                            <td>{l.issue}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              );
            })()}
        </>
      )}
    </>
  );
}

/** Créditos pendentes: devoluções por creditar, notas de crédito por descontar e reclamações com valor */
export function PendingCredits() {
  const nav = useNavigate();
  const { data: d } = useFin('/purchasing/credits');
  if (!d) return <Loading />;
  return (
    <>
      <PageHead
        title="💳 Créditos pendentes"
        sub="O que os fornecedores nos devem: devoluções ainda sem nota de crédito, notas de crédito por descontar nos pagamentos e reclamações em aberto"
      />
      <KpiGrid>
        <Kpi label="Devoluções por creditar" value={d.totals.returns} sub={`${d.returns.length} devolução(ões)`} tone={d.totals.returns ? 'warn' : undefined} />
        <Kpi label="Notas de crédito por descontar" value={d.totals.notes} sub={`${d.notes.length} nota(s)`} onClick={() => nav('/financeiro/pagar/pagamentos')} />
        <Kpi label="Reclamações / NC com valor" value={d.totals.issues} sub={`${d.issues.length} em aberto`} />
        <Kpi label="Total a recuperar" value={d.totals.returns + d.totals.notes + d.totals.issues} tone="good" />
      </KpiGrid>
      <h3>Por fornecedor</h3>
      <DataTable
        rows={d.bySupplier}
        empty="Sem créditos pendentes."
        onRow={(r: any) => nav(`/compras/fornecedores/${r.supplierId}`)}
        columns={[
          { h: 'Fornecedor', r: (r: any) => r.supplierName },
          { h: 'Devoluções', r: (r: any) => (r.returns ? eur(r.returns) : '—'), num: true },
          { h: 'Notas de crédito', r: (r: any) => (r.notes ? eur(r.notes) : '—'), num: true },
          { h: 'Reclamações', r: (r: any) => (r.issues ? eur(r.issues) : '—'), num: true },
          { h: 'Total', r: (r: any) => <strong>{eur(r.returns + r.notes + r.issues)}</strong>, num: true },
        ]}
      />
      <h3>Devoluções por creditar</h3>
      <DataTable
        rows={d.returns}
        empty="Todas as devoluções estão creditadas."
        onRow={(r: any) => nav(`/compras/documentos/${r.id}`)}
        columns={[
          { h: 'Devolução', r: (r: any) => r.fullNumber },
          { h: 'Data', r: (r: any) => dmy(r.date) },
          { h: 'Fornecedor', r: (r: any) => r.supplierName },
          { h: 'Origem', r: (r: any) => r.origin ?? '—' },
          { h: 'Dias', r: (r: any) => r.days ?? '—', num: true },
          { h: 'Valor', r: (r: any) => eur(r.grossTotal), num: true },
          {
            h: '',
            r: (r: any) => (
              <button
                className="btn small primary"
                onClick={(e) => {
                  e.stopPropagation();
                  nav(`/compras/novo?type=VNC&from=${r.id}`);
                }}
              >
                Registar nota de crédito
              </button>
            ),
          },
        ]}
      />
      <h3>Notas de crédito por descontar</h3>
      <DataTable
        rows={d.notes}
        empty="Sem notas de crédito por descontar."
        onRow={(r: any) => nav(`/compras/documentos/${r.id}`)}
        columns={[
          { h: 'Nota de crédito', r: (r: any) => r.fullNumber },
          { h: 'N.º fornecedor', r: (r: any) => r.supplierReference },
          { h: 'Data', r: (r: any) => dmy(r.date) },
          { h: 'Fornecedor', r: (r: any) => r.supplierName },
          { h: 'Total', r: (r: any) => eur(r.grossTotal), num: true },
          { h: 'Por descontar', r: (r: any) => <strong>{eur(r.available)}</strong>, num: true },
        ]}
      />
      <h3>Reclamações e não conformidades com valor</h3>
      <DataTable
        rows={d.issues}
        empty="Sem reclamações em aberto."
        onRow={(r: any) => nav(r.kind === 'NC' ? '/compras/rececao/nao-conformidades' : '/compras/devolucoes/reclamacoes')}
        columns={[
          { h: 'Número', r: (r: any) => `${r.kind === 'NC' ? 'NC' : 'RF'} ${r.year}/${r.number}` },
          { h: 'Data', r: (r: any) => dmy(r.date) },
          { h: 'Fornecedor', r: (r: any) => r.supplierName },
          { h: 'Motivo', r: (r: any) => r.reason },
          { h: 'Estado', r: (r: any) => <Badge color={ISSUE_STATUS[r.status]?.[1]} label={ISSUE_STATUS[r.status]?.[0] ?? r.status} /> },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
        ]}
      />
    </>
  );
}

const DIMS: Array<[string, string]> = [
  ['product', 'Artigo'],
  ['family', 'Família'],
  ['brand', 'Marca'],
  ['supplier', 'Fornecedor'],
];

/** Rentabilidade das compras: o que se comprou face ao que se vendeu e à margem obtida */
export function PurchaseProfitability() {
  const p = usePeriod();
  const [dim, setDim] = useState('product');
  const { data: d } = useFin('/purchasing/profitability', { from: p.from, to: p.to, dim });
  return (
    <>
      <PageHead
        title="💹 Rentabilidade das compras"
        sub="Margem obtida na venda do que se compra, rotação (vendido / comprado), cobertura do stock e retorno do capital investido em stock"
      >
        <div className="seg">
          {DIMS.map(([k, l]) => (
            <button key={k} className={dim === k ? 'active' : ''} onClick={() => setDim(k)}>
              {l}
            </button>
          ))}
        </div>
      </PageHead>
      {p.bar}
      {!d ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label="Compras" value={d.totals.purchases} />
            <Kpi label="Vendas" value={d.totals.sales} />
            <Kpi label="Margem bruta" value={d.totals.margin} sub={`${pctTxt(d.totals.marginPct)} das vendas`} tone="good" />
            <Kpi label="Stock atual (a custo)" value={d.totals.stockValue} sub={`cobertura ${numTxt(d.totals.coverageDays, 0)} dias`} />
            <Kpi label="Retorno do stock" value={d.totals.roi} fmt={fmtPct} hint="Margem do período / valor do stock (GMROI)" />
          </KpiGrid>
          <DataTable
            rows={d.rows}
            columns={[
              { h: DIMS.find(([k]) => k === dim)![1], r: (r: any) => r.label },
              ...(dim !== 'product' ? [{ h: 'Artigos', r: (r: any) => fmtInt(r.products), num: true }] : []),
              { h: 'Compras', r: (r: any) => eur(r.purchases), num: true },
              { h: 'Vendas', r: (r: any) => eur(r.sales), num: true },
              { h: 'Custo das vendas', r: (r: any) => eur(r.cogs), num: true },
              { h: 'Margem', r: (r: any) => eur(r.margin), num: true },
              {
                h: 'Margem %',
                r: (r: any) => <span style={{ color: r.marginPct != null && r.marginPct < 15 ? 'var(--red)' : undefined }}>{pctTxt(r.marginPct)}</span>,
                num: true,
              },
              { h: 'Markup', r: (r: any) => pctTxt(r.markupPct), num: true },
              ...(dim === 'product'
                ? [
                    { h: 'Preço compra', r: (r: any) => (r.avgBuy ? price(r.avgBuy) : '—'), num: true },
                    { h: 'Preço venda', r: (r: any) => (r.avgSell ? price(r.avgSell) : '—'), num: true },
                  ]
                : []),
              { h: 'Vendido/comprado', r: (r: any) => pctTxt(r.sellThroughPct, 0), num: true },
              { h: 'Stock', r: (r: any) => eur(r.stockValue), num: true },
              { h: 'Cobertura', r: (r: any) => (r.coverageDays == null ? '—' : fmtDays(r.coverageDays)), num: true },
              { h: 'Retorno', r: (r: any) => (r.roi == null ? '—' : pctTxt(r.roi, 0)), num: true },
            ]}
          />
          <p className="muted small">
            Vendido/comprado acima de 100% significa que se vendeu mais do que se comprou (o stock baixou); muito abaixo indica compras em excesso. Valores sem IVA.
          </p>
        </>
      )}
    </>
  );
}

export { n };
