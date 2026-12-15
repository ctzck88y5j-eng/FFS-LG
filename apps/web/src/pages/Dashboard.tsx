import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { get } from '../lib/api';
import { eur, pct, qty } from '../lib/format';
import { Badge, DataTable, Loading, PageHead } from '../components/ui';
import { SalesChart } from '../components/SalesChart';

export function Dashboard() {
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ['dashboard'], queryFn: () => get('/reports/dashboard') });
  if (!data) return <Loading />;
  const k = data.kpi;
  const ytd = Number(k.ytd);
  const prev = Number(k.prev_ytd);
  const delta = prev > 0 ? ((ytd - prev) / prev) * 100 : null;
  return (
    <>
      <PageHead title="Painel" sub="Vendas líquidas (faturas menos notas de crédito, sem IVA)">
        <Link className="btn primary" to="/vendas/novo">
          + Novo documento
        </Link>
      </PageHead>
      <div className="grid grid-kpi">
        <div className="card kpi">
          <div className="label">Vendas do mês</div>
          <div className="value">{eur(k.month)}</div>
        </div>
        <div className="card kpi">
          <div className="label">Vendas do ano</div>
          <div className="value">{eur(k.ytd)}</div>
          <div className={`delta ${delta == null ? '' : delta >= 0 ? 'up' : 'down'}`}>{delta == null ? 'sem histórico do ano anterior' : `${pct(delta)} vs. mesmo período do ano anterior`}</div>
        </div>
        <div className="card kpi">
          <div className="label">Clientes ativos no ano</div>
          <div className="value">{k.active_customers}</div>
        </div>
        <div className="card kpi">
          <div className="label">Valores em aberto</div>
          <div className="value">{eur(k.open)}</div>
          <div className={`delta ${Number(k.overdue) > 0 ? 'down' : ''}`}>
            {eur(k.overdue)} vencidos ({k.overdue_docs} doc.)
          </div>
        </div>
        <div className="card kpi">
          <div className="label">Valor do stock</div>
          <div className="value">{eur(k.stockValue)}</div>
          <div className={`delta ${k.stockAlerts > 0 ? 'down' : ''}`}>{k.stockAlerts} artigos com alerta</div>
        </div>
      </div>

      <div className="card mt">
        <h2>Vendas líquidas por mês</h2>
        <SalesChart data={data.monthly} />
      </div>

      <div className="grid grid-2 mt">
        <div className="card flush">
          <h2>Melhores clientes do ano</h2>
          <DataTable
            rows={data.topCustomers}
            onRow={(r: any) => nav(`/clientes/${r.id}`)}
            columns={[
              { h: 'Cliente', r: (r: any) => r.name },
              { h: 'Vendas', num: true, r: (r: any) => eur(r.net) },
            ]}
          />
        </div>
        <div className="card flush">
          <h2>Artigos mais vendidos do ano</h2>
          <DataTable
            rows={data.topProducts}
            columns={[
              { h: 'Artigo', r: (r: any) => `${r.code} · ${r.description}` },
              { h: 'Qtd.', num: true, r: (r: any) => qty(r.qty) },
              { h: 'Vendas', num: true, r: (r: any) => eur(r.net) },
            ]}
          />
        </div>
      </div>

      {data.stockAlerts.length > 0 && (
        <div className="card flush mt">
          <h2>Alertas de stock</h2>
          <DataTable
            rows={data.stockAlerts}
            onRow={() => nav('/stocks')}
            columns={[
              { h: 'Artigo', r: (r: any) => `${r.code} · ${r.description}` },
              { h: 'Stock', num: true, r: (r: any) => qty(r.stock) },
              { h: 'Mínimo', num: true, r: (r: any) => qty(r.minStock) },
              { h: 'Vendido 90 dias', num: true, r: (r: any) => qty(r.sold) },
              { h: 'Cobertura', num: true, r: (r: any) => (r.coverageDays == null ? '—' : `${r.coverageDays} dias`) },
              { h: 'Estado', r: (r: any) => <Badge value={r.status} /> },
            ]}
          />
        </div>
      )}
    </>
  );
}
