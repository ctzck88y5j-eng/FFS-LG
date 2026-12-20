import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';

/** Mapa de módulos do ERP. Os que ainda não existem aparecem como "brevemente". */
const MODULES: Array<{ title: string; items: Array<{ to?: string; label: string; role?: 'MANAGER' | 'ADMIN' }> }> = [
  { title: 'Geral', items: [{ to: '/', label: 'Painel' }] },
  {
    title: 'Vendas',
    items: [
      { to: '/vendas/documentos', label: 'Documentos' },
      { to: '/vendas/novo', label: 'Novo documento' },
      { to: '/vendas/pendentes', label: 'Documentos pendentes' },
      { to: '/vendas/recibos', label: 'Recibos' },
      { to: '/vendas/analise', label: '📊 Análise de vendas' },
      { to: '/analise/reposicoes', label: '🎁 Reposições de parceiros' },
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
      { to: '/compras/pendentes', label: 'Documentos pendentes' },
      { to: '/compras/pagamentos', label: 'Pagamentos' },
      { to: '/compras/fornecedores', label: 'Fornecedores' },
      { to: '/compras/sugestao', label: 'Sugestão de encomenda' },
      { to: '/compras/analise', label: '📊 Análise de compras' },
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
    items: [{ to: '/tesouraria', label: 'Tesouraria', role: 'MANAGER' }, { to: '/rh', label: 'Recursos humanos', role: 'MANAGER' }, { label: 'Contabilidade' }],
  },
  {
    title: 'Análise',
    items: [
      { to: '/vendas/analise', label: '📊 Análise de vendas' },
      { to: '/compras/analise', label: '📊 Análise de compras' },
      { to: '/analise/reposicoes', label: '🎁 Reposições de parceiros' },
      { to: '/relatorios', label: 'Relatórios e SAF-T' },
    ],
  },
  {
    title: 'Ferramentas',
    items: [
      { to: '/correcoes', label: 'Verificação e correções', role: 'MANAGER' },
      { to: '/rh?tab=simulador', label: 'Simulador salarial', role: 'MANAGER' },
      { to: '/configuracao?tab=testes', label: 'Empresa de testes', role: 'ADMIN' },
    ],
  },
];

/** O endereço atual pertence a este item? (compara caminho e, se o item tiver, o separador ?tab=) */
function isActive(to: string, path: string, search: string) {
  const [p, q] = to.split('?');
  if (p === '/') return path === '/';
  if (!(path === p || path.startsWith(p + '/'))) return false;
  return q ? new URLSearchParams(search).get('tab') === new URLSearchParams(q).get('tab') : true;
}

export function Layout() {
  const { user, companies, company, selectCompany, logout, can } = useAuth();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState<string | null>(null);
  const [alignRight, setAlignRight] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  // fecha o submenu ao mudar de página, ao tocar fora ou com Esc
  useEffect(() => setOpen(null), [pathname, search]);
  useEffect(() => {
    const close = (e: Event) => navRef.current && !navRef.current.contains(e.target as Node) && setOpen(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  const groups = MODULES.map((g) => ({ ...g, items: g.items.filter((i) => !i.role || can(i.role)) })).filter((g) => g.items.length);
  return (
    <div className="app">
      <header className="appbar">
        <div className="appbar-top">
          <div className="brand">
            <img className="brand-logo" src="/logo.svg" alt="" />
            <span className="brand-name">
              To <span className="brand-accent">Mate</span>
            </span>
          </div>
          <div className="appbar-user">
            {companies.length > 1 ? (
              <select value={company?.id} onChange={(e) => selectCompany(e.target.value)} aria-label="Empresa">
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.isSandbox ? `🧪 ${c.name}` : c.name}
                  </option>
                ))}
              </select>
            ) : (
              <strong>{company?.name}</strong>
            )}
            <NavLink
              to="/configuracao"
              className={() => `appbar-config${pathname === '/configuracao' && new URLSearchParams(search).get('tab') !== 'testes' ? ' active' : ''}`}
              title="Configuração"
            >
              ⚙<span> Configuração</span>
            </NavLink>
            <span className="appbar-name">{user?.name}</span>
            <button className="btn small" onClick={logout}>
              Sair
            </button>
          </div>
        </div>
        <nav className="menu" ref={navRef} aria-label="Menu principal">
          {groups.map((g) => {
            const active = g.items.some((i) => i.to && isActive(i.to, pathname, search));
            // menus com uma só opção são ligação direta
            if (g.items.length === 1) {
              const i = g.items[0];
              return i.to ? (
                <NavLink key={g.title} to={i.to} end={i.to === '/'} className={`menu-top${active ? ' active' : ''}`}>
                  {g.title === 'Geral' ? i.label : g.title}
                </NavLink>
              ) : (
                <span key={g.title} className="menu-top soon" title="Brevemente">
                  {g.title} <small>brevemente</small>
                </span>
              );
            }
            const isOpen = open === g.title;
            return (
              <div key={g.title} className={`menu-group${isOpen ? ' open' : ''}`}>
                <button
                  type="button"
                  className={`menu-top${active ? ' active' : ''}`}
                  aria-expanded={isOpen}
                  aria-haspopup="true"
                  onClick={(e) => {
                    // perto da margem direita, o submenu abre para a esquerda
                    setAlignRight(e.currentTarget.getBoundingClientRect().left + 250 > window.innerWidth);
                    setOpen(isOpen ? null : g.title);
                  }}
                >
                  {g.title}{' '}
                  <span className="caret" aria-hidden>
                    ▾
                  </span>
                </button>
                {isOpen && (
                  <div className={`submenu${alignRight ? ' right' : ''}`} role="menu">
                    {g.items.map((i) =>
                      i.to ? (
                        <NavLink key={i.label} to={i.to} role="menuitem" className={() => (isActive(i.to!, pathname, search) ? 'active' : '')}>
                          {i.label}
                        </NavLink>
                      ) : (
                        <span key={i.label} className="soon">
                          {i.label} <small>brevemente</small>
                        </span>
                      ),
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </header>
      <div className="main">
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
