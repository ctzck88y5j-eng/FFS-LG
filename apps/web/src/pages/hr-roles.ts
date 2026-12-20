// Departamentos e funções mais comuns nas empresas portuguesas (sugestões; o campo continua livre).
export const DEPARTMENTS: Record<string, string[]> = {
  Administração: ['Administrador', 'Diretor-geral', 'Assistente de direção', 'Secretária de direção'],
  Comercial: [
    'Diretor comercial',
    'Chefe de vendas',
    'Gestor de mercado',
    'Key account manager',
    'Gestor de conta',
    'Vendedor',
    'Vendedora',
    'Delegado comercial',
    'Técnico comercial',
    'Promotor de vendas',
    'Televendedor',
    'Assistente comercial',
  ],
  Marketing: ['Diretor de marketing', 'Gestor de produto', 'Gestor de marca', 'Técnico de marketing', 'Gestor de marketing digital', 'Designer gráfico'],
  'Financeiro e contabilidade': ['Diretor financeiro', 'Controller', 'Contabilista certificado', 'Técnico de contabilidade', 'Tesoureiro', 'Técnico de cobranças'],
  'Recursos humanos': ['Diretor de recursos humanos', 'Técnico de recursos humanos', 'Técnico de processamento salarial'],
  Compras: ['Diretor de compras', 'Comprador', 'Técnico de compras'],
  'Logística e armazém': [
    'Diretor de logística',
    'Chefe de armazém',
    'Fiel de armazém',
    'Operador de armazém',
    'Preparador de encomendas',
    'Operador de empilhador',
    'Motorista',
    'Ajudante de motorista',
  ],
  Produção: ['Diretor de produção', 'Chefe de produção', 'Operador de produção', 'Técnico de qualidade', 'Técnico de manutenção'],
  'Apoio ao cliente': ['Técnico de apoio ao cliente', 'Técnico de pós-venda'],
  Loja: ['Gerente de loja', 'Subgerente de loja', 'Operador de caixa', 'Repositor'],
  Informática: ['Diretor de sistemas de informação', 'Técnico de informática', 'Programador'],
  'Serviços administrativos': ['Administrativo', 'Rececionista', 'Telefonista'],
};

const ROLE_DEPT = new Map(Object.entries(DEPARTMENTS).flatMap(([d, roles]) => roles.map((r) => [r.toLowerCase(), d] as const)));

/** Departamento do catálogo a que pertence a função (ou undefined se for uma função livre). */
export const departmentOf = (jobTitle?: string) => ROLE_DEPT.get((jobTitle ?? '').trim().toLowerCase());

/** Mesma regra da API (hr/sales-staff.ts): estas funções tornam o colaborador vendedor. */
export const SALES_ROLE_RE = /vended|vendas|comercial|key account|gestor de (mercado|conta|cliente)|delegado|promotor/i;
/** Funções de apoio (ex.: Assistente comercial) não são vendedores. */
export const NOT_SALES_RE = /assistente/i;
export const isSalesRole = (jobTitle?: string | null) => SALES_ROLE_RE.test(jobTitle ?? '') && !NOT_SALES_RE.test(jobTitle ?? '');
