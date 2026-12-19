import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';

/** Mapa de módulos do ERP. Os que ainda não existem aparecem como "brevemente". */
const MODULES: Array<{ title: string; items: Array<{ to?: string; label: string; role?: 'MANAGER' | 'ADMIN' }> }> = [
  { title: 'Geral', items: [{ to: '/', label: 'Painel' }] },
  {
    title: 'Vendas',
    items: [
      { to: '/vendas/documentos', label: 'Documentos' },
      { to: '/vendas/novo', label: 'Novo documento' },
      { to: '/vendas/recibos', label: 'Recibos' },
      { to: '/clientes', label: 'Clientes' },
    ],
  },
  {
    title: 'Stocks',
    items: [
      { to: '/artigos', label: 'Artigos' },
      { to: '/stocks', label: 'Stocks e movimentos' },
    ],
  },
  {
    title: 'CRM',
    items: [
      { to: '/crm/agenda', label: 'Agenda de visitas' },
      { to: '/crm/prospetos', label: 'Prospetos' },
      { to: '/crm/pendentes', label: 'Pendentes' },
    ],
  },
  {
    title: 'Compras',
    items: [
      { to: '/compras/documentos', label: 'Documentos de compra' },
      { to: '/compras/pagamentos', label: 'Pagamentos' },
      { to: '/compras/fornecedores', label: 'Fornecedores' },
      { to: '/compras/sugestao', label: 'Sugestão de encomenda' },
    ],
  },
  {
    title: 'Logística',
    items: [
      { to: '/logistica/picking', label: 'Picking' },
      { to: '/logistica/guias', label: 'Guias de transporte' },
      { to: '/logistica/entregas', label: 'Entregas' },
    ],
  },
  {
    title: 'Financeiro',
    items: [
      { to: '/tesouraria', label: 'Tesouraria', role: 'MANAGER' },
      { to: '/rh', label: 'Recursos humanos', role: 'MANAGER' },
    ],
  },
  { title: 'Análise', items: [{ to: '/relatorios', label: 'Relatórios e SAF-T' }] },
  {
    title: 'Ferramentas',
    items: [
      { to: '/correcoes', label: 'Verificação e correções', role: 'MANAGER' },
      { to: '/rh?tab=simulador', label: 'Simulador salarial', role: 'MANAGER' },
      { to: '/configuracao?tab=testes', label: 'Empresa de testes', role: 'ADMIN' },
    ],
  },
  { title: 'Próximos módulos', items: [{ label: 'Contabilidade' }] },
  { title: 'Sistema', items: [{ to: '/configuracao', label: 'Configuração' }] },
];

export function Layout() {
  const { user, companies, company, selectCompany, logout, can } = useAuth();
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">F</div>
          FFS ERP
        </div>
        {MODULES.map((g) => (
          <div className="nav-group" key={g.title}>
            <div className="nav-title">{g.title}</div>
            <nav className="nav">
              {g.items.filter((i) => !i.role || can(i.role)).map((i) =>
                i.to ? (
                  <NavLink key={i.label} to={i.to} end={i.to === '/'}>
                    {i.label}
                  </NavLink>
                ) : (
                  <span key={i.label} className="soon">
                    {i.label} <small>brevemente</small>
                  </span>
                ),
              )}
            </nav>
          </div>
        ))}
      </aside>
      <div className="main">
        <header className="topbar">
          {companies.length > 1 ? (
            <select value={company?.id} onChange={(e) => selectCompany(e.target.value)} style={{ width: 'auto' }} aria-label="Empresa">
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.isSandbox ? `🧪 ${c.name}` : c.name}
                </option>
              ))}
            </select>
          ) : (
            <strong style={{ color: 'var(--dark)' }}>{company?.name}</strong>
          )}
          <span className="muted">{user?.name}</span>
          <button className="btn small" onClick={logout}>
            Sair
          </button>
        </header>
        {company?.isSandbox && (
          <div className="sandbox-bar" role="status">
            <span aria-hidden>🧪</span>
            <span>
              <strong>EMPRESA DE TESTES</strong> — pode experimentar à vontade: os documentos emitidos aqui são de formação, não têm valor fiscal e não afetam a empresa real.
            </span>
            {companies.some((c) => c.id === company.sandboxOfId) && (
              <button className="btn small" onClick={() => selectCompany(company.sandboxOfId!)}>
                Voltar à empresa real
              </button>
            )}
          </div>
        )}
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
