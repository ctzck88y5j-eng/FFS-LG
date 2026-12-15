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
  { title: 'Análise', items: [{ to: '/relatorios', label: 'Relatórios e SAF-T' }] },
  {
    title: 'Próximos módulos',
    items: [{ label: 'Compras' }, { label: 'Logística' }, { label: 'Tesouraria' }, { label: 'Contabilidade' }, { label: 'Recursos humanos' }],
  },
  { title: 'Sistema', items: [{ to: '/configuracao', label: 'Configuração' }] },
];

export function Layout() {
  const { user, companies, company, selectCompany, logout } = useAuth();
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
              {g.items.map((i) =>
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
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <strong style={{ color: 'var(--navy)' }}>{company?.name}</strong>
          )}
          <span className="muted">{user?.name}</span>
          <button className="btn small" onClick={logout}>
            Sair
          </button>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
