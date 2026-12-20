import { Navigate, useSearchParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get, openFile, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { eur, n2, qty, today } from '../lib/format';
import { DataTable, Field, PageHead, Tabs, useAction } from '../components/ui';

type Tab = 'vendas' | 'saldos' | 'iva' | 'recap' | 'saft';
const DIMS: Record<string, string> = {
  salesperson: 'Vendedor',
  brand: 'Marca',
  partner: 'Parceiro',
  customer: 'Cliente',
  product: 'Artigo',
  family: 'Família (completa)',
  family1: 'Família (1.º nível)',
  segment: 'Tipo de cliente',
  city: 'Localidade',
};

/** O mapa de IVA, o recapitulativo, a antiguidade de saldos e o SAF-T passaram para o Financeiro */
const MOVED: Record<string, string> = {
  iva: '/financeiro/fiscal/mapa-iva',
  recap: '/financeiro/fiscal/recapitulativo',
  saldos: '/financeiro/receber/antiguidade',
  saft: '/financeiro/contabilidade/saft',
};

export function Reports() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'vendas';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const y = today().slice(0, 4);
  const [from, setFrom] = useState(`${y}-01-01`);
  const [to, setTo] = useState(today());
  const moved = MOVED[tab];
  if (moved) return <Navigate to={moved} replace />;
  return (
    <>
      <PageHead title="Relatórios AT" sub="Vendas por dimensão. O mapa de IVA, o recapitulativo, a antiguidade de saldos e o SAF-T estão no menu Financeiro." />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[['vendas', 'Vendas por dimensão']]} />
      {tab !== 'saldos' && (
        <div className="card row" style={{ marginBottom: 16 }}>
          <Field label="De">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Até">
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
      )}
      {tab === 'vendas' && <SalesByDim from={from} to={to} />}
      {tab === 'saldos' && <Aging />}
      {tab === 'iva' && <Vat from={from} to={to} />}
      {tab === 'recap' && <Recap from={from} to={to} />}
      {tab === 'saft' && <Saft from={from} to={to} />}
    </>
  );
}

function SalesByDim({ from, to }: { from: string; to: string }) {
  const [by, setBy] = useState('salesperson');
  const { data } = useQuery({ queryKey: ['rep-sales', by, from, to], queryFn: () => get('/reports/sales' + qs({ by, from, to })) });
  const { months, rows } = useMemo(() => {
    const months = [...new Set((data ?? []).map((r: any) => r.month as string))].sort() as string[];
    const map = new Map<string, Record<string, number>>();
    for (const r of data ?? []) {
      const o = map.get(r.key) ?? {};
      o[r.month] = (o[r.month] ?? 0) + Number(r.net);
      o.qty = (o.qty ?? 0) + Number(r.qty);
      map.set(r.key, o);
    }
    const rows = [...map.entries()].map(([key, o]) => ({ id: key, key, ...o, total: months.reduce((s, m) => s + (o[m] ?? 0), 0) })).sort((a, b) => b.total - a.total);
    return { months, rows };
  }, [data]);
  const grand = rows.reduce((s, r) => s + r.total, 0);
  return (
    <div className="card flush">
      <div className="row" style={{ padding: 12 }}>
        <span className="muted">Agrupar por</span>
        <select value={by} onChange={(e) => setBy(e.target.value)} style={{ width: 'auto' }}>
          {Object.entries(DIMS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <span className="muted small">Vendas líquidas sem IVA (notas de crédito a subtrair)</span>
      </div>
      <DataTable
        rows={data ? rows : undefined}
        columns={[
          { h: DIMS[by], r: (r: any) => r.key },
          ...months.map((m) => ({ h: m, num: true, r: (r: any) => (r[m] ? eur(r[m]) : '') })),
          { h: 'Qtd.', num: true, r: (r: any) => qty(r.qty) },
          { h: 'Total', num: true, r: (r: any) => <strong>{eur(r.total)}</strong> },
          { h: '%', num: true, r: (r: any) => (grand ? `${n2((100 * r.total) / grand)}%` : '') },
        ]}
      />
    </div>
  );
}

export function Aging() {
  const { data } = useQuery({ queryKey: ['aging'], queryFn: () => get('/reports/aging') });
  const sum = (k: string) => (data ?? []).reduce((s: number, r: any) => s + Number(r[k]), 0);
  return (
    <div className="card flush">
      <DataTable
        rows={data}
        empty="Não há valores em aberto."
        columns={[
          { h: 'Cliente', r: (r: any) => <Link to={`/clientes/${r.id}`}>{r.name}</Link> },
          { h: 'NIF', r: (r: any) => r.tax_id },
          { h: 'Não vencido', num: true, r: (r: any) => eur(r.not_due) },
          { h: '1–30 dias', num: true, r: (r: any) => eur(r.d30) },
          { h: '31–60', num: true, r: (r: any) => eur(r.d60) },
          { h: '61–90', num: true, r: (r: any) => eur(r.d90) },
          { h: '+90 dias', num: true, r: (r: any) => <span style={{ color: Number(r.over90) > 0 ? 'var(--red)' : undefined }}>{eur(r.over90)}</span> },
          { h: 'Total', num: true, r: (r: any) => <strong>{eur(r.total)}</strong> },
        ]}
        footer={
          data?.length ? (
            <tr className="total">
              <td colSpan={2}>Total</td>
              {['not_due', 'd30', 'd60', 'd90', 'over90', 'total'].map((k) => (
                <td key={k} className="num">
                  {eur(sum(k))}
                </td>
              ))}
            </tr>
          ) : undefined
        }
      />
    </div>
  );
}

export function Vat({ from, to }: { from: string; to: string }) {
  const { data } = useQuery({ queryKey: ['vat', from, to], queryFn: () => get('/reports/vat' + qs({ from, to })) });
  return (
    <div className="card flush">
      <DataTable
        rows={data}
        columns={[
          { h: 'Espaço fiscal', r: (r: any) => r.region },
          { h: 'Código', r: (r: any) => r.code },
          { h: 'Taxa', num: true, r: (r: any) => `${n2(r.pct)}%` },
          { h: 'Base tributável', num: true, r: (r: any) => eur(r.base) },
          { h: 'IVA liquidado', num: true, r: (r: any) => eur(r.tax) },
        ]}
      />
      <p className="muted small" style={{ padding: '0 12px' }}>
        Apoio ao preenchimento da declaração periódica. O IVA dos documentos é calculado por taxa em cada documento, pelo que pode haver diferenças de cêntimos face a esta soma.
      </p>
    </div>
  );
}

export function Saft({ from, to }: { from: string; to: string }) {
  const { can } = useAuth();
  const { run, busy } = useAction();
  return (
    <div className="card">
      <h2>Exportar SAF-T (PT) de faturação</h2>
      <p>
        Gera o ficheiro SAF-T versão 1.04_01 (codificação Windows-1252) com clientes, artigos, tabela de IVA, documentos de faturação, documentos de conferência (orçamentos e
        encomendas) e recibos do período. O período tem de estar dentro do mesmo ano.
      </p>
      <p className="muted small">Comunicação mensal à AT: até ao dia 5 do mês seguinte (Portal das Finanças → e-Fatura → Comunicação de faturas → Enviar ficheiro SAF-T).</p>
      <button
        className="btn primary"
        disabled={busy || !can('MANAGER')}
        onClick={() => run(() => openFile(`/saft${qs({ from, to })}`, `SAFT-PT_${from}_${to}.xml`), 'Ficheiro gerado')}
      >
        Descarregar SAF-T de {from} a {to}
      </button>
    </div>
  );
}

const SCOPES: Record<string, string> = {
  all: 'Todos os clientes',
  national: 'Clientes nacionais',
  intra: 'Clientes da UE (Declaração Recapitulativa)',
  extra: 'Clientes fora da UE (exportações)',
};

export function Recap({ from, to }: { from: string; to: string }) {
  const [scope, setScope] = useState('all');
  const [min, setMin] = useState('0');
  const { data } = useQuery({ queryKey: ['recap', from, to, scope, min], queryFn: () => get('/reports/recap' + qs({ from, to, scope, min })) });
  const intra = scope === 'intra';
  const t = data?.totals ?? {};
  const cols: any[] = [
    { h: 'NIF', r: (r: any) => (r.finalConsumer ? '—' : intra ? r.vatNumber : r.taxId) },
    { h: 'Cliente', r: (r: any) => (r.finalConsumer ? <span className="muted">{r.name}</span> : r.name) },
    { h: 'País', r: (r: any) => r.country },
    { h: 'Docs.', num: true, r: (r: any) => (r.credits ? `${r.docs} (−${r.credits} NC)` : r.docs) },
  ];
  if (intra)
    cols.push(
      { h: 'Bens (art.º 14.º RITI)', num: true, r: (r: any) => eur(r.intraGoods) },
      { h: 'Serviços (art.º 6.º CIVA)', num: true, r: (r: any) => eur(r.intraServices) },
      { h: 'Outras isentas', num: true, r: (r: any) => eur(r.baseIse - r.intraGoods - r.intraServices) },
    );
  else
    cols.push(
      { h: 'Base taxa normal', num: true, r: (r: any) => eur(r.baseNor) },
      { h: 'Base taxa intermédia', num: true, r: (r: any) => eur(r.baseInt) },
      { h: 'Base taxa reduzida', num: true, r: (r: any) => eur(r.baseRed) },
      { h: 'Isento / 0%', num: true, r: (r: any) => eur(r.baseIse) },
    );
  cols.push(
    { h: 'Total sem IVA', num: true, r: (r: any) => <strong>{eur(r.base)}</strong> },
    { h: 'IVA', num: true, r: (r: any) => eur(r.tax) },
    { h: 'Total com IVA', num: true, r: (r: any) => eur(r.total) },
  );
  const footKeys = intra ? ['intraGoods', 'intraServices', 'other', 'base', 'tax', 'total'] : ['baseNor', 'baseInt', 'baseRed', 'baseIse', 'base', 'tax', 'total'];
  return (
    <>
      <div className="card row" style={{ marginBottom: 16, alignItems: 'flex-end' }}>
        <Field label="Clientes">
          <select className="an-sel" value={scope} onChange={(e) => setScope(e.target.value)}>
            {Object.entries(SCOPES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Só clientes com vendas a partir de (€, sem IVA)">
          <select className="an-sel" value={min} onChange={(e) => setMin(e.target.value)}>
            <option value="0">Todos</option>
            <option value="1000">1 000 €</option>
            <option value="5000">5 000 €</option>
            <option value="25000">25 000 €</option>
          </select>
        </Field>
        {data && (
          <p className="muted small" style={{ margin: 0 }}>
            {data.listedCustomers} de {data.customers} clientes · total do período {eur(data.grand.base)} sem IVA
            {data.listedCustomers < data.customers && ` (listados ${eur(t.base)})`}
          </p>
        )}
      </div>
      <div className="card flush">
        <DataTable
          rows={data?.rows}
          columns={cols}
          footer={
            data?.rows?.length ? (
              <tr className="total">
                <td colSpan={4}>Total ({data.listedCustomers} clientes)</td>
                {footKeys.map((k) => (
                  <td key={k} className="num">
                    {eur(k === 'other' ? t.baseIse - t.intraGoods - t.intraServices : t[k])}
                  </td>
                ))}
              </tr>
            ) : undefined
          }
        />
        <p className="muted small" style={{ padding: '0 12px 12px' }}>
          {intra
            ? 'Base para a Declaração Recapitulativa (Portal das Finanças → IVA → Declaração Recapitulativa): vendas isentas a sujeitos passivos de outros Estados-membros, identificados pelo número de IVA intracomunitário (confirme-o no VIES). Entrega até ao dia 20 do mês seguinte ao período.'
            : 'Vendas líquidas por cliente (faturas, faturas simplificadas, faturas-recibo e notas de débito, menos notas de crédito; documentos anulados excluídos). Os consumidores finais sem NIF aparecem agrupados. Serve para conferir com o e-Fatura e para o contabilista.'}
        </p>
      </div>
    </>
  );
}
