import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { type ModuleKey, useAuth } from '../lib/auth';

/** Mapa de módulos do ERP. Os que ainda não existem aparecem como "brevemente". */
type MenuItem = { to?: string; label: string; role?: 'MANAGER' | 'ADMIN'; children?: MenuItem[] };
const MODULES: Array<{ title: string; items: MenuItem[] }> = [
  { title: 'Geral', items: [{ to: '/', label: 'Painel' }] },
  {
    title: 'Vendas',
    items: [
      { to: '/vendas/documentos', label: '🧾 Documentos' },
      { to: '/vendas/novo', label: '➕ Novo documento' },
      { to: '/vendas/pendentes', label: '⏳ Contas a receber' },
      { to: '/vendas/conta-corrente', label: '📒 Conta corrente' },
      { to: '/vendas/encontro-contas', label: '🔄 Encontro de contas' },
      { to: '/vendas/recibos', label: '💳 Recibos' },
      { to: '/vendas/objetivos', label: '🎯 Objetivos de vendas' },
      { to: '/clientes', label: '🧑‍💼 Clientes' },
    ],
  },
  {
    title: 'Stocks',
    items: [
      { to: '/artigos', label: '🏷️ Artigos' },
      { to: '/stocks', label: '📦 Stocks e movimentos' },
    ],
  },
  {
    title: 'CRM',
    items: [
      { to: '/crm/agenda', label: '📅 Agenda de visitas' },
      { to: '/crm/prospetos', label: '🎯 Prospetos' },
      { to: '/crm/pendentes', label: '📌 Pendentes' },
    ],
  },
  {
    title: 'Compras',
    items: [
      { to: '/compras/documentos', label: '🧾 Documentos de compra' },
      { to: '/compras/pendentes', label: '⏳ Contas a pagar' },
      { to: '/compras/conta-corrente', label: '📒 Conta corrente' },
      { to: '/compras/encontro-contas', label: '🔄 Encontro de contas' },
      { to: '/compras/pagamentos', label: '💸 Pagamentos' },
      { to: '/compras/fornecedores', label: '🏭 Fornecedores' },
      { to: '/compras/sugestao', label: '💡 Sugestão de encomenda' },
      { to: '/compras/objetivos', label: '🎯 Objetivos de compra' },
    ],
  },
  {
    title: 'Logística',
    items: [
      { to: '/logistica/picking', label: '🛒 Picking' },
      { to: '/logistica/mapas', label: '🗺️ Mapas de entregas' },
      { to: '/logistica/guias', label: '📄 Guias de transporte' },
      { to: '/logistica/entregas', label: '🚚 Entregas' },
      { to: '/logistica/operador', label: '🏬 Operadores logísticos e transportadores' },
    ],
  },
  {
    title: 'Recursos humanos',
    items: [
      { to: '/rh?tab=processamento', label: '💰 Processamento salarial', role: 'MANAGER' },
      { to: '/rh?tab=colaboradores', label: '👥 Colaboradores', role: 'MANAGER' },
      { to: '/rh?tab=ausencias', label: '🏖️ Férias e ausências', role: 'MANAGER' },
      { to: '/rh?tab=comissoes', label: '💶 Comissões', role: 'MANAGER' },
      { to: '/rh?tab=parametros', label: '⚙️ Parâmetros e tabelas IRS', role: 'MANAGER' },
      { to: '/rh?tab=simulador', label: '🧮 Simulador salarial', role: 'MANAGER' },
    ],
  },
  {
    title: 'Contabilidade',
    items: [
      {
        label: '💶 Tesouraria',
        children: [
          { to: '/tesouraria?tab=contas', label: '🏦 Bancos e caixa', role: 'MANAGER' },
          { to: '/tesouraria?tab=movimentos', label: '↔️ Movimentos', role: 'MANAGER' },
          { to: '/tesouraria?tab=conciliacao', label: '✅ Conciliação bancária', role: 'MANAGER' },
          { to: '/tesouraria?tab=previsao', label: '🔮 Previsão de tesouraria', role: 'MANAGER' },
        ],
      },
      { to: '/relatorios?tab=saft', label: '📤 SAF-T para o contabilista', role: 'MANAGER' },
      { to: '/relatorios?tab=iva', label: '🧮 Mapa de IVA' },
      { to: '/relatorios?tab=recap', label: '📋 Mapa recapitulativo de vendas' },
      { to: '/relatorios?tab=saldos', label: '⏱️ Antiguidade de saldos' },
      { label: '📚 Plano de contas e lançamentos' },
      { label: '🗓️ Declaração periódica de IVA' },
    ],
  },
  {
    title: 'Análise',
    items: [
      { to: '/analise/painel', label: '🎯 Painel executivo' },
      { to: '/vendas/analise', label: '📊 Análise de vendas' },
      { to: '/compras/analise', label: '🛍️ Análise de compras' },
      { to: '/analise/stocks', label: '📦 Análise de stocks' },
      { to: '/analise/tesouraria', label: '💶 Análise de tesouraria' },
      { to: '/analise/crm', label: '🤝 Análise comercial (CRM)' },
      { to: '/analise/logistica', label: '🚚 Análise de logística' },
      { to: '/analise/rh', label: '👥 Análise de recursos humanos' },
      { to: '/analise/reposicoes', label: '🎁 Reposições de parceiros' },
      { to: '/relatorios?tab=vendas', label: '🏛️ Relatórios AT' },
    ],
  },
  {
    title: 'Ferramentas',
    items: [
      { to: '/correcoes', label: '🛠️ Verificação e correções', role: 'MANAGER' },
      { to: '/configuracao?tab=testes', label: '🧪 Empresa de testes', role: 'ADMIN' },
    ],
  },
];

/** Módulo de permissões a que pertence cada endereço do menu */
const PATH_MODULE: Array<[string, ModuleKey]> = [
  ['/vendas/analise', 'analises'],
  ['/compras/analise', 'analises'],
  ['/analise', 'analises'],
  ['/relatorios?tab=vendas', 'analises'],
  ['/relatorios', 'financeiro'],
  ['/vendas', 'vendas'],
  ['/clientes', 'clientes'],
  ['/artigos', 'stocks'],
  ['/stocks', 'stocks'],
  ['/crm', 'crm'],
  ['/compras', 'compras'],
  ['/logistica', 'logistica'],
  ['/tesouraria', 'financeiro'],
  ['/rh', 'rh'],
  ['/correcoes', 'configuracao'],
  ['/configuracao', 'configuracao'],
];
const moduleOf = (to: string) => PATH_MODULE.find(([p]) => to === p || to.startsWith(p + '/') || to.startsWith(p + '?'))?.[1];

/** O endereço atual pertence a este item? (compara caminho e, se o item tiver, o separador ?tab=) */
function isActive(to: string, path: string, search: string) {
  const [p, q] = to.split('?');
  if (p === '/') return path === '/';
  if (!(path === p || path.startsWith(p + '/'))) return false;
  return q ? new URLSearchParams(search).get('tab') === new URLSearchParams(q).get('tab') : true;
}

export function Layout() {
  const { user, companies, company, selectCompany, logout, can, perm } = useAuth();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState<string | null>(null);
  const [alignRight, setAlignRight] = useState(false);
  const [openSub, setOpenSub] = useState<string | null>(null);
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
  const allowed = (i: MenuItem) => (!i.role || can(i.role)) && (!i.to || !moduleOf(i.to) || perm(moduleOf(i.to)!));
  const groups = MODULES.map((g) => ({
    ...g,
    items: g.items.map((i) => (i.children ? { ...i, children: i.children.filter(allowed) } : i)).filter((i) => (i.children ? i.children.length > 0 : allowed(i))),
  })).filter((g) => g.items.length);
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
            {perm('configuracao') && (
              <NavLink
                to="/configuracao"
                className={() => `appbar-config${pathname === '/configuracao' && new URLSearchParams(search).get('tab') !== 'testes' ? ' active' : ''}`}
                title="Configuração"
              >
                ⚙<span> Configuração</span>
              </NavLink>
            )}
            <span className="appbar-name">{user?.name}</span>
            <button className="btn small" onClick={logout}>
              Sair
            </button>
          </div>
        </div>
        <nav className="menu" ref={navRef} aria-label="Menu principal">
          {groups.map((g) => {
            const active = g.items.some((i) => (i.to && isActive(i.to, pathname, search)) || i.children?.some((c) => c.to && isActive(c.to, pathname, search)));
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
                      i.children ? (
                        <div key={i.label} className={`submenu-group${openSub === i.label || i.children.some((c) => c.to && isActive(c.to, pathname, search)) ? ' open' : ''}`}>
                          <button type="button" className="submenu-head" aria-expanded={openSub === i.label} onClick={() => setOpenSub(openSub === i.label ? null : i.label)}>
                            {i.label} <span aria-hidden>▸</span>
                          </button>
                          <div className="submenu-children">
                            {i.children.map((c) => (
                              <NavLink key={c.label} to={c.to!} role="menuitem" className={() => (isActive(c.to!, pathname, search) ? 'active' : '')}>
                                {c.label}
                              </NavLink>
                            ))}
                          </div>
                        </div>
                      ) : i.to ? (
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
