import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { C_CUR, C_PREV, ChartCard, fmtEur0, fmtInt, Kpi, KpiGrid, LineChart } from '../../components/charts';
import { Badge, DataTable, Loading, PageHead, useAction } from '../../components/ui';
import { post } from '../../lib/api';
import { dmy, eur, qty } from '../../lib/format';
import { numTxt, useFin } from '../finance/common';

/** Necessidades de compra: encomendas de clientes por satisfazer e stock mínimo */
export function PurchaseNeeds() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { run, busy } = useAction();
  const { data: d } = useFin('/purchasing/needs');
  const [onlyUrgent, setOnlyUrgent] = useState(false);
  if (!d) return <Loading />;
  const rows = d.rows.filter((r: any) => !onlyUrgent || r.urgent);
  const bySupplier = new Map<string, any[]>();
  rows.filter((r: any) => r.supplierId).forEach((r: any) => bySupplier.set(r.supplierId, [...(bySupplier.get(r.supplierId) ?? []), r]));
  const order = (supplierId: string) =>
    run(async () => {
      const list = bySupplier.get(supplierId) ?? [];
      const doc = await post('/purchases', {
        documentType: 'ECF',
        supplierId,
        lines: list.map((r: any) => ({ productId: r.productId, quantity: String(r.need), unitCost: String(r.price ?? 0) })),
      });
      qc.invalidateQueries();
      nav(`/compras/documentos/${doc.id}`);
    }, 'Encomenda criada');
  return (
    <>
      <PageHead
        title="📋 Necessidades de compra"
        sub="O que é preciso comprar para satisfazer as encomendas de clientes em aberto e repor o stock mínimo, descontando o stock disponível e o que já está encomendado"
      />
      <KpiGrid>
        <Kpi label="Artigos em falta" value={d.totals.products} fmt={fmtInt} />
        <Kpi label="Urgentes" value={d.totals.urgent} fmt={fmtInt} tone={d.totals.urgent ? 'bad' : 'good'} sub="encomendas de clientes sem stock" />
        <Kpi label="Valor estimado" value={d.totals.value} sub={`${d.totals.suppliers} fornecedor(es)`} />
        <Kpi label="Encomendas de clientes" value={d.totals.customerOrders} fmt={fmtInt} sub="com artigos em falta" />
      </KpiGrid>
      <div className="card row" style={{ marginBottom: 12, gap: 12 }}>
        <label className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={onlyUrgent} onChange={(e) => setOnlyUrgent(e.target.checked)} /> Só urgentes
        </label>
        <span className="muted small" style={{ flex: 1 }}>
          Para encomendas baseadas no consumo (prazo de entrega e cobertura), use as sugestões de encomenda.
        </span>
        {[...bySupplier.entries()].map(([id, list]) => (
          <button key={id} className="btn small" disabled={busy} onClick={() => order(id)}>
            + Encomendar a {list[0].supplier} ({list.length})
          </button>
        ))}
      </div>
      <DataTable
        rows={rows}
        empty="Não há necessidades: o stock cobre as encomendas e os mínimos."
        columns={[
          { h: 'Artigo', r: (r: any) => `${r.code} · ${r.description}` },
          { h: 'Família', r: (r: any) => r.family ?? '—' },
          { h: 'Origem', r: (r: any) => <Badge color={r.urgent ? 'red' : 'orange'} label={r.cause} /> },
          { h: 'Stock', r: (r: any) => qty(r.stock), num: true },
          { h: 'Reservado', r: (r: any) => qty(r.reserved), num: true },
          { h: 'Encomendado', r: (r: any) => (r.onOrder ? `${qty(r.onOrder)}${r.eta ? ` (${dmy(r.eta)})` : ''}` : '—'), num: true },
          { h: 'Mínimo', r: (r: any) => qty(r.minStock), num: true },
          { h: 'A comprar', r: (r: any) => <strong>{qty(r.need)}</strong>, num: true },
          { h: 'Fornecedor', r: (r: any) => r.supplier ?? <span className="muted">sem fornecedor</span> },
          { h: 'Valor', r: (r: any) => eur(r.value), num: true },
        ]}
      />
    </>
  );
}

/** Previsão de necessidades: consumo previsto (média recente + sazonalidade) face ao stock */
export function PurchaseForecast() {
  const [months, setMonths] = useState(3);
  const { data: d } = useFin('/purchasing/forecast', { months });
  return (
    <>
      <PageHead title="🔮 Previsão de necessidades" sub="Consumo previsto por artigo a partir das vendas dos últimos 12 meses e da sazonalidade do ano anterior">
        <div className="seg">
          {[1, 3, 6, 12].map((m) => (
            <button key={m} className={months === m ? 'active' : ''} onClick={() => setMonths(m)}>
              {m} {m === 1 ? 'mês' : 'meses'}
            </button>
          ))}
        </div>
      </PageHead>
      {!d ? (
        <Loading />
      ) : (
        <>
          <KpiGrid>
            <Kpi label={`Consumo previsto (${months} m)`} value={d.totals.forecastValue} sub={`${d.totals.products} artigos a custo médio`} />
            <Kpi label="Artigos a comprar" value={d.totals.toBuy} fmt={fmtInt} tone={d.totals.toBuy ? 'warn' : 'good'} />
            <Kpi label="Valor a comprar" value={d.totals.toBuyValue} sub="previsão + mínimo − stock − encomendado" />
          </KpiGrid>
          <ChartCard
            title="Consumo mensal (a custo)"
            sub="Últimos 12 meses e previsão"
            table={{
              rows: [
                ...d.historyMonths.map((m: string, i: number) => ({ m, v: d.series.history[i], k: 'Real' })),
                ...d.months.map((m: string, i: number) => ({ m, v: d.series.forecast[i], k: 'Previsão' })),
              ],
              columns: [
                { h: 'Mês', r: (r: any) => r.m },
                { h: 'Tipo', r: (r: any) => r.k },
                { h: 'Valor', r: (r: any) => eur(r.v), num: true },
              ],
            }}
          >
            <LineChart
              labels={[...d.historyMonths, ...d.months]}
              fmt={fmtEur0}
              series={[
                { name: 'Real', values: [...d.series.history, ...d.months.map(() => null)], color: C_PREV },
                {
                  name: 'Previsão',
                  values: [...d.historyMonths.map((_: unknown, i: number) => (i === d.historyMonths.length - 1 ? d.series.history[i] : null)), ...d.series.forecast],
                  color: C_CUR,
                  dashed: true,
                },
              ]}
            />
          </ChartCard>
          <div className="mt" />
          <DataTable
            rows={d.rows}
            columns={[
              { h: 'Artigo', r: (r: any) => `${r.code} · ${r.description}` },
              { h: 'Fornecedor', r: (r: any) => r.supplier ?? '—' },
              { h: 'Consumo 12 m', r: (r: any) => qty(r.total), num: true },
              { h: `Previsto ${months} m`, r: (r: any) => qty(r.forecast.reduce((a: number, v: number) => a + v, 0)), num: true },
              { h: 'Stock', r: (r: any) => qty(r.stock), num: true },
              { h: 'Encomendado', r: (r: any) => qty(r.onOrder), num: true },
              { h: 'Cobertura', r: (r: any) => (r.coverageDays == null ? '—' : `${numTxt(r.coverageDays, 0)} d`), num: true },
              { h: 'A comprar', r: (r: any) => (r.need > 0 ? <strong>{qty(r.need)}</strong> : '—'), num: true },
              { h: 'Valor', r: (r: any) => (r.need > 0 ? eur(r.value) : '—'), num: true },
            ]}
          />
        </>
      )}
    </>
  );
}
