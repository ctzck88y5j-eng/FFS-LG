import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { type ModuleKey, useAuth } from '../lib/auth';
import { goToWindow, useWindowNo } from '../lib/windows';
import { EXEC_MENU } from '../pages/executive';
import { FINANCE_MENU } from '../pages/finance';
import { HR_MENU } from '../pages/hr';
import { LOGISTICS_MENU } from '../pages/logistics';
import { PURCHASING_MENU } from '../pages/purchasing';
import { SALES_MENU } from '../pages/sales';
import { MenuSearch, type SearchEntry } from './MenuSearch';
import { Loading } from './ui';
import { ExpiringConditionsBanner } from './ExpiringConditions';
import { DOC_NAMES } from '../lib/format';
import { recordVisit, setAreaResolver } from '../lib/trail';

/** Mapa de módulos do ERP. Os que ainda não existem aparecem como "brevemente". */
type MenuItem = { to?: string; label: string; role?: 'MANAGER' | 'ADMIN'; children?: MenuItem[] };
const MODULES: Array<{ title: string; items: MenuItem[] }> = [
  // Executive — Enterprise Performance Management (substitui o antigo "Painel", que fica em Executive › Painel operacional)
  { title: 'Executive', items: EXEC_MENU },
  { title: 'Vendas', items: SALES_MENU },
  { title: 'Compras', items: PURCHASING_MENU },
  { title: 'Logística', items: LOGISTICS_MENU },
  { title: 'Recursos humanos', items: HR_MENU },
  { title: 'Financeiro', items: FINANCE_MENU },
  {
    title: 'Análise',
    items: [
      { to: '/analise/painel', label: '🎯 Painel executivo' },
      { to: '/vendas/inteligencia/vendas', label: '📊 Análise de vendas' },
      { to: '/compras/analise', label: '🛍️ Análise de compras' },
      { to: '/analise/stocks', label: '📦 Análise de stocks' },
      { to: '/analise/crm', label: '🤝 Análise comercial (CRM)' },
      { to: '/analise/logistica', label: '🚚 Análise de logística' },
      { to: '/analise/rh', label: '👥 Análise de recursos humanos' },
      {
        label: '🤝 Parceiros',
        children: [
          { to: '/analise/parceiros/resumo', label: '📝 Resumo mensal' },
          { to: '/analise/parceiros/acoes', label: '📣 Ações dos parceiros' },
          { to: '/analise/parceiros/reposicoes', label: '🎁 Reposições' },
          { to: '/analise/parceiros/extratores', label: '📤 Extratores' },
        ],
      },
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

/** Palavras-chave extra para a pesquisa de alguns menus */
const MENU_KEYS: Record<string, string> = {
  '/logistica/familias': 'familias subfamilia categoria artigos',
  '/compras/fornecedores/parceiros': 'parceiros fornecedor casa representada prefixo',
  '/financeiro/fiscal/series/gestao': 'series atcud numeracao documento gestao documental fiscal',
  '/financeiro/fiscal/series/comunicacao': 'comunicar series at webservice',
  '/financeiro/fiscal/series/codigos': 'codigo validacao atcud',
  '/financeiro/fiscal/certificacao': 'certificacao certificado at saft xsd chave publica modelo 24 assinatura',
  '/financeiro/fiscal/series/finalizacao': 'finalizar series fecho ano',
  '/logistica/marcas': 'marcas sub-marca brand artigos',
  '/analise/parceiros/extratores': 'extrator ficheiro envio automatico parceiro exportar',
  '/analise/parceiros/reposicoes': 'reposicao rebate oferta parceiro mapa',
  '/logistica/tms/frota': 'viaturas matricula camiao carrinha frota',
};
/** Separadores da Configuração (também aparecem na pesquisa) */
const SETTINGS: Array<[string, string, string?]> = [
  ['empresa', '🏢 Dados da empresa', 'nif morada logotipo'],
  ['aparencia', '🎨 Aparência', 'cor tema'],
  ['iva', '💯 Taxas de IVA', 'imposto isencao'],
  ['at', '🏛️ Comunicação AT', 'autoridade tributaria financas webservice'],
  ['utilizadores', '👤 Utilizadores', 'senha password acesso'],
  ['perfis', '🔐 Perfis e permissões', 'acesso'],
  ['importar', '📥 Importar / exportar', 'excel ficheiro'],
  ['auditoria', '📜 Registo de atividade', 'log historico'],
  ['testes', '🧪 Empresa de testes', 'sandbox formacao demo'],
];
/** Atalhos para criar documentos */
const NEW_DOCS: Array<[string, string]> = [
  ['FT', 'fatura'],
  ['FR', 'fatura recibo'],
  ['FS', 'fatura simplificada'],
  ['NC', 'nota credito'],
  ['ND', 'nota debito'],
  ['OR', 'orcamento proposta'],
  ['NE', 'nota encomenda'],
  ['GT', 'guia transporte'],
  ['GR', 'guia remessa'],
];

/** Módulo de permissões a que pertence cada endereço do menu */
const PATH_MODULE: Array<[string, ModuleKey]> = [
  ['/vendas/inteligencia', 'analises'],
  ['/compras/analise', 'analises'],
  ['/compras/analises', 'analises'],
  ['/analise', 'analises'],
  ['/executive', 'analises'],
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
  ['/financeiro', 'financeiro'],
  ['/rh', 'rh'],
  ['/correcoes', 'configuracao'],
  ['/configuracao', 'configuracao'],
];
const moduleOf = (to: string) => PATH_MODULE.find(([p]) => to === p || to.startsWith(p + '/') || to.startsWith(p + '?'))?.[1];

/** O endereço atual pertence a este item? (compara caminho e, se o item tiver, o separador ?tab=) */
function isActive(to: string, path: string, search: string) {
  const [p, q] = to.split('?');
  if (p === '/' || p === '/financeiro' || p === '/compras' || p === '/vendas' || p === '/logistica') return path === p;
  if (!(path === p || path.startsWith(p + '/'))) return false;
  return q ? new URLSearchParams(search).get('tab') === new URLSearchParams(q).get('tab') : true;
}

// a que menu principal pertence um endereço: o item de menu com o caminho mais comprido que o contém
const MENU_PATHS: Array<[string, string]> = (() => {
  const out: Array<[string, string]> = [];
  const walk = (title: string, items: MenuItem[]) =>
    items.forEach((i) => {
      if (i.to) out.push([i.to.split('?')[0], title]);
      if (i.children) walk(title, i.children);
    });
  MODULES.forEach((g) => walk(g.title, g.items));
  return out.sort((a, b) => b[0].length - a[0].length);
})();
setAreaResolver((path) => {
  const hit = MENU_PATHS.find(([p]) => p !== '/' && (path === p || path.startsWith(p + '/')));
  return hit ? hit[1] : path.split('/')[1] || 'inicio';
});

export function Layout() {
  const { user, companies, company, selectCompany, logout, can, perm } = useAuth();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState<string | null>(null);
  /** menu principal aberto no telemóvel (botão ☰) */
  const [mob, setMob] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  // estado dos submenus: aberto/fechado por escolha do utilizador (sem escolha, abre o que contém a página atual)
  const [subs, setSubs] = useState<Record<string, boolean>>({});
  const navRef = useRef<HTMLElement>(null);
  // fecha o submenu ao mudar de página, ao tocar fora ou com Esc
  useEffect(() => {
    setOpen(null);
    setMob(false);
    recordVisit(pathname, pathname + search);
  }, [pathname, search]);
  useEffect(() => setSubs({}), [open]);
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
  // o Executive abre a quem tem análises ou financeiro (como na API)
  const modOk = (to: string) => (to.startsWith('/executive') ? perm('analises') || perm('financeiro') : !moduleOf(to) || perm(moduleOf(to)!));
  const allowed = (i: MenuItem) => (!i.role || can(i.role)) && (!i.to || modOk(i.to));
  // filtra recursivamente (submenus dentro de submenus, ex.: Logística › TMS › Dispatch)
  const prune = (items: MenuItem[]): MenuItem[] =>
    items.map((i) => (i.children ? { ...i, children: prune(i.children) } : i)).filter((i) => (i.children ? i.children.length > 0 : allowed(i)));
  const groups = MODULES.map((g) => ({ ...g, items: prune(g.items) })).filter((g) => g.items.length);
  const hasActive = (i: MenuItem): boolean => (!!i.to && isActive(i.to, pathname, search)) || !!i.children?.some(hasActive);
  const renderItem = (i: MenuItem, path: string) => {
    if (i.children) {
      const key = `${path}›${i.label}`;
      const subOpen = subs[key] ?? i.children.some(hasActive);
      return (
        <div key={key} className={`submenu-group${subOpen ? ' open' : ''}`}>
          <button type="button" className="submenu-head" aria-expanded={subOpen} onClick={() => setSubs((m) => ({ ...m, [key]: !subOpen }))}>
            {i.label} <span aria-hidden>▸</span>
          </button>
          {subOpen && <div className="submenu-children">{i.children.map((c) => renderItem(c, key))}</div>}
        </div>
      );
    }
    return i.to ? (
      <NavLink key={i.label} to={i.to} role="menuitem" className={() => (isActive(i.to!, pathname, search) ? 'active' : '')}>
        {i.label}
      </NavLink>
    ) : (
      <span key={i.label} className="soon">
        {i.label} <small>brevemente</small>
      </span>
    );
  };
  // índice da pesquisa: todos os menus que o utilizador pode ver, configuração e atalhos
  const entries = useMemo(() => {
    const out: SearchEntry[] = [];
    const walk = (items: MenuItem[], where: string) => {
      for (const i of items) {
        if (i.children) walk(i.children, `${where} › ${i.label}`);
        else if (i.to) out.push({ to: i.to, label: i.label, where, keys: MENU_KEYS[i.to] });
      }
    };
    for (const g of groups) walk(g.items, g.title);
    if (perm('configuracao')) for (const [t, l, k] of SETTINGS) out.push({ to: `/configuracao?tab=${t}`, label: l, where: 'Configuração', keys: k });
    if (perm('vendas'))
      for (const [t, k] of NEW_DOCS)
        out.push({
          to: `/vendas/novo?type=${t}`,
          label: `➕ Nova ${DOC_NAMES[t]?.toLowerCase() ?? t}`.replace('Nova orçamento', 'Novo orçamento'),
          where: 'Vendas › Emitir documento',
          keys: k,
        });
    if (perm('clientes')) out.push({ to: '/clientes', label: '🪪 Clientes', where: 'Vendas', keys: 'ficha cliente nif' });
    if (perm('stocks')) out.push({ to: '/artigos', label: '🏷️ Artigos', where: 'Logística', keys: 'produto ficha artigo ean codigo barras' });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups.length, company?.id, user?.id]);
  const win = useWindowNo();
  useEffect(() => {
    const base = document.title.replace(/^W\d+ · /, '');
    document.title = win.count > 1 ? `W${win.n} · ${base}` : base;
  }, [win.n, win.count, pathname]);
  return (
    <div className="app">
      <header className="appbar">
        <div className="appbar-top">
          <div className="brand">
            <button type="button" className="menu-toggle" aria-label="Menu" aria-expanded={mob} onClick={() => setMob((v) => !v)}>
              {mob ? '✕' : '☰'}
            </button>
            <img className="brand-logo" src="/logo.svg?v=3" alt="" />
            <span className="brand-name">
              To <span className="brand-accent">Mate</span>
            </span>
            {win.count > 1 && (
              <span className="win-tabs" role="group" aria-label="Janelas abertas">
                {win.list.map((w) => (
                  <button
                    key={w.n}
                    type="button"
                    className={`win-badge${w.n === win.n ? ' current' : ''}`}
                    aria-current={w.n === win.n ? 'true' : undefined}
                    title={w.n === win.n ? `Está na janela ${w.n}${w.page ? ` · ${w.page}` : ''}` : `Ir para a janela ${w.n}${w.page ? ` · ${w.page}` : ''}`}
                    onClick={() => goToWindow(w.n)}
                  >
                    W{w.n}
                  </button>
                ))}
              </span>
            )}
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
            <MenuSearch entries={entries} />
            <button
              type="button"
              className="appbar-config search-btn"
              title="Abrir esta página noutra janela, para trabalhar em várias tarefas ao mesmo tempo"
              aria-label="Nova janela"
              onClick={() => window.open(window.location.href, '_blank')}
            >
              ⧉<span> Nova janela</span>
            </button>
            {perm('configuracao') && (
              <NavLink
                to="/configuracao"
                className={() => `appbar-config${pathname === '/configuracao' && new URLSearchParams(search).get('tab') !== 'testes' ? ' active' : ''}`}
                title="Configuração"
              >
                ⚙<span> Configuração</span>
              </NavLink>
            )}
            {user?.isPlatformAdmin && (
              <NavLink to="/plataforma" className={() => `appbar-config${pathname === '/plataforma' ? ' active' : ''}`} title="Administração da plataforma">
                🏢<span> Plataforma</span>
              </NavLink>
            )}
            <span className="appbar-name">{user?.name}</span>
            <button className="btn small" onClick={logout}>
              Sair
            </button>
          </div>
        </div>
        <nav className={`menu${mob ? ' mob-open' : ''}`} ref={navRef} aria-label="Menu principal">
          {groups.map((g) => {
            const active = g.items.some(hasActive);
            // menus com uma só opção são ligação direta
            if (g.items.length === 1) {
              const i = g.items[0];
              return i.to ? (
                <NavLink key={g.title} to={i.to} end={i.to === '/'} className={`menu-top${active ? ' active' : ''}`}>
                  {g.title === 'Executive' ? 'Painel' : g.title}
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
                  title={g.title === 'Executive' ? 'Enterprise Performance Management' : undefined}
                >
                  {g.title}{' '}
                  <span className="caret" aria-hidden>
                    ▾
                  </span>
                </button>
                {isOpen && (
                  <div className={`submenu${alignRight ? ' right' : ''}`} role="menu">
                    {g.items.map((i) => renderItem(i, g.title))}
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
          <ExpiringConditionsBanner />
          {/* as páginas carregam a pedido; a chave reinicia o fallback ao mudar de página */}
          <Suspense key={pathname} fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
