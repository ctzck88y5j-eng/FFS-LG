import type { Role } from './auth.decorators';

/**
 * Permissões por perfil (como nos ERP de gama alta): cada perfil tem um NÍVEL por módulo e DIREITOS especiais.
 *
 * Níveis: 0 sem acesso · 1 consultar · 2 criar e alterar · 3 total (inclui anular e apagar)
 * O nível é verificado no servidor em cada pedido (guarda global), pelo caminho e pelo método HTTP.
 */
export const MODULES = {
  vendas: 'Vendas (documentos e recibos)',
  clientes: 'Clientes e estabelecimentos',
  crm: 'CRM (prospetos, visitas, propostas)',
  stocks: 'Stocks e artigos',
  compras: 'Compras e fornecedores',
  logistica: 'Logística (picking, guias, viaturas)',
  financeiro: 'Financeiro (tesouraria, pendentes, SAF-T)',
  rh: 'Recursos humanos',
  analises: 'Análises e relatórios',
  configuracao: 'Configuração e ferramentas',
} as const;
export type ModuleKey = keyof typeof MODULES;
export const LEVELS = ['Sem acesso', 'Consultar', 'Criar e alterar', 'Total (anular e apagar)'];

export interface Rights {
  /** Ver custos, margens e preços de compra */
  costs: boolean;
  /** Alterar o preço de venda na linha */
  prices: boolean;
  /** Desconto máximo por linha (Desc. 1 e Desc. 2 somados em cascata), em % */
  discountMax: number;
  /** Só a sua carteira: vê e emite apenas para os clientes do vendedor associado */
  portfolio: boolean;
  /** Exportar listas para Excel/PDF */
  export: boolean;
}
export const RIGHTS: Record<keyof Rights, string> = {
  costs: 'Ver custos e margens',
  prices: 'Alterar preços de venda',
  discountMax: 'Desconto máximo (%)',
  portfolio: 'Só a sua carteira de clientes',
  export: 'Exportar para Excel/PDF',
};

export interface Permissions {
  modules: Record<ModuleKey, number>;
  rights: Rights;
}

const all = (n: number) => Object.fromEntries(Object.keys(MODULES).map((k) => [k, n])) as Record<ModuleKey, number>;
const FULL_RIGHTS: Rights = { costs: true, prices: true, discountMax: 100, portfolio: false, export: true };

/** Perfis-tipo criados em cada empresa (podem ser alterados ou duplicados) */
export const DEFAULT_PROFILES: Array<{ key: string; name: string; description: string; baseRole: Role; permissions: Permissions }> = [
  {
    key: 'admin',
    name: 'Administrador',
    description: 'Acesso total, incluindo utilizadores, séries e configuração',
    baseRole: 'ADMIN',
    permissions: { modules: all(3), rights: FULL_RIGHTS },
  },
  {
    key: 'direcao',
    name: 'Direção',
    description: 'Tudo, exceto configurar a empresa e os utilizadores',
    baseRole: 'MANAGER',
    permissions: { modules: { ...all(3), configuracao: 1 }, rights: FULL_RIGHTS },
  },
  {
    key: 'gestor-comercial',
    name: 'Gestor comercial',
    description: 'Vendas, clientes e CRM em total; consulta de stocks e análises',
    baseRole: 'MANAGER',
    permissions: {
      modules: { vendas: 3, clientes: 3, crm: 3, stocks: 1, compras: 0, logistica: 1, financeiro: 1, rh: 0, analises: 1, configuracao: 0 },
      rights: { costs: true, prices: true, discountMax: 30, portfolio: false, export: true },
    },
  },
  {
    key: 'vendedor',
    name: 'Vendedor',
    description: 'Emite encomendas e faturas para a sua carteira; sem custos nem margens',
    baseRole: 'USER',
    permissions: {
      modules: { vendas: 2, clientes: 2, crm: 2, stocks: 1, compras: 0, logistica: 0, financeiro: 0, rh: 0, analises: 0, configuracao: 0 },
      rights: { costs: false, prices: false, discountMax: 10, portfolio: true, export: false },
    },
  },
  {
    key: 'armazem',
    name: 'Armazém e logística',
    description: 'Picking, guias, receções e inventários',
    baseRole: 'USER',
    permissions: {
      modules: { vendas: 1, clientes: 1, crm: 0, stocks: 2, compras: 1, logistica: 3, financeiro: 0, rh: 0, analises: 0, configuracao: 0 },
      rights: { costs: false, prices: false, discountMax: 0, portfolio: false, export: true },
    },
  },
  {
    key: 'compras',
    name: 'Compras',
    description: 'Encomendas a fornecedores, receções e faturas de fornecedor',
    baseRole: 'USER',
    permissions: {
      modules: { vendas: 1, clientes: 0, crm: 0, stocks: 2, compras: 3, logistica: 1, financeiro: 1, rh: 0, analises: 1, configuracao: 0 },
      rights: { costs: true, prices: false, discountMax: 0, portfolio: false, export: true },
    },
  },
  {
    key: 'financeiro',
    name: 'Financeiro',
    description: 'Recibos, pagamentos, tesouraria, pendentes e SAF-T',
    baseRole: 'MANAGER',
    permissions: {
      modules: { vendas: 2, clientes: 1, crm: 0, stocks: 1, compras: 2, logistica: 0, financeiro: 3, rh: 1, analises: 1, configuracao: 0 },
      rights: { costs: true, prices: false, discountMax: 0, portfolio: false, export: true },
    },
  },
  {
    key: 'consulta',
    name: 'Consulta',
    description: 'Só consulta (sem criar nem alterar nada)',
    baseRole: 'USER',
    permissions: { modules: { ...all(1), configuracao: 0, rh: 0 }, rights: { costs: false, prices: false, discountMax: 0, portfolio: false, export: true } },
  },
];

/** Utilizadores sem perfil atribuído: permissões equivalentes ao papel antigo (compatibilidade) */
export function permissionsForRole(role: Role): Permissions {
  const key = role === 'ADMIN' ? 'admin' : role === 'MANAGER' ? 'direcao' : 'vendedor';
  const p = DEFAULT_PROFILES.find((x) => x.key === key)!.permissions;
  // o papel "Utilizador" antigo não tinha limite de carteira nem de desconto
  if (role === 'MANAGER') return { ...p, modules: { ...p.modules, configuracao: 2 } };
  return role === 'USER'
    ? {
        modules: { ...p.modules, logistica: 2, stocks: 2, compras: 1, financeiro: 1, analises: 1 },
        rights: { ...p.rights, portfolio: false, discountMax: 100, prices: true, export: true },
      }
    : p;
}

/** Normaliza permissões gravadas (módulos e direitos em falta ficam com o mínimo) */
export function normalize(p: Partial<Permissions> | null | undefined): Permissions {
  const modules = all(0);
  for (const k of Object.keys(MODULES) as ModuleKey[]) {
    const v = Number(p?.modules?.[k] ?? 0);
    modules[k] = Number.isFinite(v) ? Math.max(0, Math.min(3, Math.round(v))) : 0;
  }
  const r = p?.rights ?? ({} as Partial<Rights>);
  return {
    modules,
    rights: {
      costs: !!r.costs,
      prices: !!r.prices,
      discountMax: Math.max(0, Math.min(100, Number(r.discountMax ?? 0) || 0)),
      portfolio: !!r.portfolio,
      export: !!r.export,
    },
  };
}

const TRANSPORT = new Set(['GT', 'GR', 'GA', 'GC', 'GD']);
/** Leitura de ficheiros-base (artigos, clientes, …) usada por vários módulos: basta ter acesso a algum */
const LOOKUP = new Set([
  'products',
  'customers',
  'customer-sites',
  'suppliers',
  'families',
  'brands',
  'partners',
  'taxes',
  'salespeople',
  'vehicles',
  'carriers',
  'series',
  'company',
  'sandbox',
]);

/**
 * Módulo(s) e nível exigidos por um pedido. Devolve null quando o pedido não é controlado aqui
 * (autenticação, perfil do próprio utilizador) ou é leitura de ficheiros-base.
 */
export function requirement(method: string, path: string, body: any): { any: ModuleKey[]; level: number } | null {
  const parts = path
    .replace(/^\/?api\//, '')
    .replace(/^\//, '')
    .split('?')[0]
    .split('/');
  const root = parts[0];
  const m = method.toUpperCase();
  const isRead = m === 'GET' || m === 'HEAD';
  const destructive = m === 'DELETE' || parts.includes('cancel') || parts.includes('void');
  const level = isRead ? 1 : destructive ? 3 : 2;
  if (['auth', 'profiles'].includes(root) && (root === 'auth' || parts[1] === 'me')) return null;
  if (isRead && LOOKUP.has(root) && !((root === 'company' || root === 'carriers') && parts[1])) return null;
  const R = (...any: ModuleKey[]) => ({ any, level });
  switch (root) {
    case 'documents':
      if (!isRead && m === 'POST' && parts.length === 1) return R(...(TRANSPORT.has(body?.documentType) ? (['logistica', 'vendas'] as ModuleKey[]) : (['vendas'] as ModuleKey[])));
      return R('vendas', 'logistica');
    case 'receipts':
      return R('vendas', 'financeiro');
    case 'delivery-routes':
      return R('logistica');
    case 'picking':
    case 'carriers':
    case 'vehicles':
      return root === 'vehicles' || (root === 'carriers' && !parts[1]?.match(/^(export|import|pending)$/)) ? R('configuracao', 'logistica') : R('logistica');
    case 'customers':
    case 'customer-sites':
    case 'attachments':
      return R('clientes');
    case 'crm':
    case 'proposals':
      return R('crm');
    case 'products':
    case 'families':
    case 'brands':
    case 'partners':
    case 'inventory':
      return R('stocks');
    case 'netting':
      return R('financeiro', 'vendas', 'compras');
    case 'purchase-targets':
      return R('compras');
    case 'sales-targets':
      return R('vendas');
    case 'purchases':
    case 'suppliers':
      return R('compras', ...(root === 'purchases' && isRead ? (['logistica', 'financeiro'] as ModuleKey[]) : []));
    case 'finance':
    case 'treasury':
    case 'saft':
      return R('financeiro');
    case 'open-items':
      return R('financeiro', 'vendas', 'compras');
    case 'hr':
    case 'commissions':
      return R('rh');
    case 'exec':
      return R('analises', 'financeiro');
    case 'analytics':
    case 'reports':
    case 'simulation':
      return R('analises');
    case 'at':
      return parts[1] === 'documents' ? R('vendas', 'logistica') : R('configuracao');
    case 'series':
      // séries e ATCUD: Financeiro › Fiscalidade › Séries documentais e ATCUD
      return R('financeiro', 'configuracao');
    case 'certification':
      return R('financeiro', 'configuracao');
    case 'company':
    case 'taxes':
    case 'salespeople':
    case 'import':
    case 'export':
    case 'sandbox':
    case 'corrections':
    case 'profiles':
      return R('configuracao');
    default:
      return null;
  }
}

/** Utilizador limitado à sua carteira: devolve o vendedor a impor nos filtros (uuid nulo se não tiver ficha). */
export function portfolioOf(ctx: { perms?: Permissions; salespersonId?: string | null }): string | undefined {
  if (!ctx.perms?.rights.portfolio) return undefined;
  return ctx.salespersonId || '00000000-0000-0000-0000-000000000000';
}
