import type { ReactNode } from 'react';
import { Navigate, Route, useLocation } from 'react-router-dom';
import { PageHead } from '../../components/ui';
import { lazyNamed } from '../../lib/lazy';
const PartnerActions = lazyNamed(() => import('../analytics/PartnerActions'), 'PartnerActions');
const ReturnsList = lazyNamed(() => import('../logistics/Returns'), 'ReturnsList');

const mSalesAnalytics = () => import('../analytics/SalesAnalytics');
const SalesAnalytics = lazyNamed(mSalesAnalytics, 'SalesAnalytics');
const mBaseCrm = () => import('../Crm');
const Agenda = lazyNamed(mBaseCrm, 'Agenda');
const Leads = lazyNamed(mBaseCrm, 'Leads');
const mBaseCustomers = () => import('../Customers');
const CustomerList = lazyNamed(mBaseCustomers, 'CustomerList');
const mHrCommissions = () => import('../HrCommissions');
const Commissions = lazyNamed(mHrCommissions, 'Commissions');
const mLogistics = () => import('../Logistics');
const Deliveries = lazyNamed(mLogistics, 'Deliveries');
const Guides = lazyNamed(mLogistics, 'Guides');
const mSales = () => import('../Sales');
const DocumentList = lazyNamed(mSales, 'DocumentList');
const mUsers = () => import('../settings/Users');
const ProfilesTab = lazyNamed(mUsers, 'ProfilesTab');
const mTargets = () => import('../Targets');
const Targets = lazyNamed(mTargets, 'Targets');
const mAi = () => import('./Ai');
const AiGrowth = lazyNamed(mAi, 'AiGrowth');
const AiNextOrders = lazyNamed(mAi, 'AiNextOrders');
const AiRecommendations = lazyNamed(mAi, 'AiRecommendations');
const AiRisk = lazyNamed(mAi, 'AiRisk');
const AiSuggestions = lazyNamed(mAi, 'AiSuggestions');
const mControl = () => import('./Control');
const CreditLimits = lazyNamed(mControl, 'CreditLimits');
const SalesApprovals = lazyNamed(mControl, 'SalesApprovals');
const SalesAudit = lazyNamed(mControl, 'SalesAudit');
const SalesAutomations = lazyNamed(mControl, 'SalesAutomations');
const SalesDocTypes = lazyNamed(mControl, 'SalesDocTypes');
const SalesPolicies = lazyNamed(mControl, 'SalesPolicies');
const mCrm = () => import('./Crm');
const ContactsActivities = lazyNamed(mCrm, 'ContactsActivities');
const Opportunities = lazyNamed(mCrm, 'Opportunities');
const Pipeline = lazyNamed(mCrm, 'Pipeline');
const Prospecting = lazyNamed(mCrm, 'Prospecting');
const mCustomers = () => import('./Customers');
const CustomerGroups = lazyNamed(mCustomers, 'CustomerGroups');
const CustomerHistoryPage = lazyNamed(mCustomers, 'CustomerHistoryPage');
const Segmentation = lazyNamed(mCustomers, 'Segmentation');
const mDashboard = () => import('./Dashboard');
const SalesAlerts = lazyNamed(mDashboard, 'SalesAlerts');
const SalesDashboard = lazyNamed(mDashboard, 'SalesDashboard');
const SalesKpis = lazyNamed(mDashboard, 'SalesKpis');
const SalesTargetsOverview = lazyNamed(mDashboard, 'SalesTargetsOverview');
const mIntelligence = () => import('./Intelligence');
const GrowthPlan = lazyNamed(mIntelligence, 'GrowthPlan');
const Markets = lazyNamed(mIntelligence, 'Markets');
const Profitability = lazyNamed(mIntelligence, 'Profitability');
const ScenarioSimulator = lazyNamed(mIntelligence, 'ScenarioSimulator');
const mOrders = () => import('./Orders');
const DeliveriesPending = lazyNamed(mOrders, 'DeliveriesPending');
const DeliveryProofs = lazyNamed(mOrders, 'DeliveryProofs');
const SalesCredits = lazyNamed(mOrders, 'SalesCredits');
const SalesIssues = lazyNamed(mOrders, 'SalesIssues');
const SalesOrders = lazyNamed(mOrders, 'SalesOrders');
const mPricing = () => import('./Pricing');
const CustomerRappel = lazyNamed(mPricing, 'CustomerRappel');
const CustomerSpecialPrices = lazyNamed(mPricing, 'CustomerSpecialPrices');
const Discounts = lazyNamed(mPricing, 'Discounts');
const PriceLists = lazyNamed(mPricing, 'PriceLists');
const Promotions = lazyNamed(mPricing, 'Promotions');
const SalesContracts = lazyNamed(mPricing, 'SalesContracts');
const mTeam = () => import('./Team');
const Portfolios = lazyNamed(mTeam, 'Portfolios');
const SalespeopleTeam = lazyNamed(mTeam, 'SalespeopleTeam');
const Territories = lazyNamed(mTeam, 'Territories');

type Item = { path: string; label: string; element?: ReactNode; to?: string; role?: 'MANAGER' | 'ADMIN' };
type Group = { label: string; items: Item[] };
const M = 'MANAGER' as const;

const docs = (type: string, title: string, sub: string, newLabel?: string) => <DocumentList key={type} fixedType={type} title={title} sub={sub} newLabel={newLabel} />;

export const SALES: Group[] = [
  {
    label: '📊 Dashboard comercial',
    items: [
      { path: '', label: '🌐 Visão global de vendas', to: '/vendas' },
      { path: 'indicadores', label: '🎯 Indicadores de desempenho', element: <SalesKpis /> },
      { path: 'objetivos', label: '🏁 Objetivos e resultados', element: <SalesTargetsOverview /> },
      { path: 'alertas', label: '🔔 Alertas inteligentes', element: <SalesAlerts /> },
    ],
  },
  {
    label: '🧑‍💼 Clientes',
    items: [
      { path: 'clientes', label: '🪪 Ficha de cliente (360°)', to: '/clientes' },
      { path: 'clientes/segmentacao', label: '🧩 Segmentação de clientes', element: <Segmentation /> },
      { path: 'clientes/grupos', label: '👥 Grupos de clientes', element: <CustomerGroups /> },
      { path: 'clientes/historico', label: '🗂️ Histórico comercial', element: <CustomerHistoryPage /> },
      { path: 'clientes/potenciais', label: '🌱 Clientes potenciais', element: <Leads /> },
    ],
  },
  {
    label: '🤝 CRM e oportunidades',
    items: [
      { path: 'crm/prospeccao', label: '🔭 Prospeção comercial', element: <Prospecting /> },
      { path: 'crm/pipeline', label: '📈 Pipeline de vendas', element: <Pipeline /> },
      { path: 'crm/agenda', label: '📅 Agenda e visitas comerciais', element: <Agenda /> },
      { path: 'crm/oportunidades', label: '💼 Oportunidades de negócio', element: <Opportunities /> },
      { path: 'crm/contactos', label: '📇 Contactos e atividades', element: <ContactsActivities /> },
    ],
  },
  {
    label: '🏷️ Preços e condições comerciais',
    items: [
      { path: 'precos/tabelas', label: '🏷️ Tabelas de preços', element: <PriceLists /> },
      { path: 'precos/clientes', label: '🤝 Preços personalizados por cliente', element: <CustomerSpecialPrices /> },
      { path: 'precos/descontos', label: '🎟️ Descontos e bonificações', element: <Discounts /> },
      { path: 'precos/campanhas', label: '📣 Campanhas e promoções', element: <Promotions /> },
      { path: 'precos/contratos', label: '📜 Contratos comerciais', element: <SalesContracts /> },
      { path: 'precos/rappel', label: '🎁 Rappel de clientes', element: <CustomerRappel /> },
      { path: 'precos/acoes-parceiros', label: '📣 Ações dos parceiros', element: <PartnerActions /> },
    ],
  },
  {
    label: '🛒 Encomendas',
    items: [
      { path: 'novo?type=NE', label: '➕ Nova encomenda', to: '/vendas/novo?type=NE' },
      {
        path: 'encomendas/propostas',
        label: '📝 Propostas e orçamentos',
        element: docs('OR', '📝 Propostas e orçamentos', 'Orçamentos enviados aos clientes — convertem-se em encomenda ou fatura', 'Orçamento'),
      },
      { path: 'encomendas/pendentes', label: '⏳ Encomendas pendentes', element: <SalesOrders view="pending" key="p" /> },
      { path: 'encomendas/preparacao', label: '📦 Encomendas em preparação', element: <SalesOrders view="prep" key="r" /> },
      { path: 'encomendas/historico', label: '🗂️ Histórico de encomendas', element: <SalesOrders view="history" key="h" /> },
    ],
  },
  {
    label: '🧾 Faturação',
    items: [
      { path: 'faturacao/faturas', label: '🧾 Faturas', element: docs('FT', '🧾 Faturas', 'Vendas a prazo — entram na conta corrente do cliente', 'Fatura') },
      { path: 'faturacao/faturas-recibo', label: '🧾 Faturas-recibo', element: docs('FR', '🧾 Faturas-recibo', 'Vendas pagas no momento', 'Fatura-recibo') },
      { path: 'faturacao/notas-credito', label: '↩️ Notas de crédito', element: docs('NC', '↩️ Notas de crédito', 'Devoluções, descontos e acertos sobre faturas') },
      { path: 'faturacao/notas-debito', label: '➕ Notas de débito', element: docs('ND', '➕ Notas de débito', 'Valores acrescentados a faturas (portes, acertos de preço)') },
      { path: 'faturacao/transporte', label: '🚛 Documentos de transporte', element: <Guides /> },
      { path: 'documentos', label: '📚 Todos os documentos', to: '/vendas/documentos' },
      { path: 'recibos', label: '💳 Recibos', to: '/vendas/recibos' },
    ],
  },
  {
    label: '🚚 Expedição e entregas',
    items: [
      { path: 'expedicao/pendentes', label: '🚚 Entregas pendentes', element: <DeliveriesPending /> },
      { path: 'expedicao/planeamento', label: '🗺️ Planeamento de distribuição', to: '/logistica/mapas' },
      { path: 'expedicao/estado', label: '📍 Estado das entregas', element: <Deliveries /> },
      { path: 'expedicao/comprovativos', label: '✍️ Comprovativos de entrega', element: <DeliveryProofs /> },
    ],
  },
  {
    label: '↩️ Devoluções e reclamações',
    items: [
      { path: 'devolucoes', label: '↩️ Devoluções de clientes', element: <ReturnsList kind="CLIENTE" key="ret" /> },
      { path: 'devolucoes/reclamacoes', label: '📣 Reclamações', element: <SalesIssues kind="CLAIM" key="claim" /> },
      { path: 'devolucoes/nao-conformidades', label: '⚠️ Não conformidades', element: <SalesIssues kind="NC" key="nc" /> },
      { path: 'devolucoes/creditos', label: '💳 Créditos pendentes', element: <SalesCredits /> },
    ],
  },
  {
    label: '👔 Equipa comercial',
    items: [
      { path: 'equipa/vendedores', label: '🧑‍💼 Gestão de vendedores', element: <SalespeopleTeam /> },
      { path: 'equipa/carteiras', label: '🗂️ Carteiras de clientes', element: <Portfolios /> },
      { path: 'equipa/territorios', label: '🗺️ Territórios comerciais', element: <Territories /> },
      {
        path: 'equipa/objetivos',
        label: '🎯 Objetivos individuais',
        element: <Targets key="si" kind="SALES" individual title="🎯 Objetivos individuais" sub="Objetivos de venda de cada vendedor, com o ritmo e a previsão de fecho" />,
      },
      {
        path: 'equipa/comissoes',
        label: '💶 Comissões e incentivos',
        role: M,
        element: (
          <>
            <PageHead title="💶 Comissões e incentivos" sub="Planos de comissões dos vendedores e o mapa do que cada um ganhou" />
            <Commissions />
          </>
        ),
      },
    ],
  },
  {
    label: '🔍 Sales Intelligence',
    items: [
      { path: 'inteligencia/vendas', label: '📊 Análise de vendas', element: <SalesAnalytics key="v" only={['geral', 'evolucao', 'rankings']} title="📊 Análise de vendas" /> },
      {
        path: 'inteligencia/clientes',
        label: '🧑‍💼 Análise de clientes',
        element: <SalesAnalytics key="c" only={['clientes']} title="🧑‍💼 Análise de clientes" sub="RFM, retenção e coortes de clientes" />,
      },
      {
        path: 'inteligencia/produtos',
        label: '🏷️ Análise de produtos',
        element: <SalesAnalytics key="a" only={['artigos']} title="🏷️ Análise de produtos" sub="Artigos, margem e curva ABC" />,
      },
      { path: 'inteligencia/rentabilidade', label: '💹 Análise de rentabilidade', element: <Profitability /> },
      {
        path: 'inteligencia/vendedores',
        label: '🧑‍💼 Análise de vendedores',
        element: <SalesAnalytics key="s" only={['rankings', 'evolucao']} title="🧑‍💼 Análise de vendedores" sub="Escolha o vendedor no filtro para ver o desempenho dele" />,
      },
      { path: 'inteligencia/mercados', label: '🌍 Análise de mercados e canais', element: <Markets /> },
    ],
  },
  {
    label: '🗓️ Planeamento e previsões',
    items: [
      { path: 'planeamento/orcamento', label: '💶 Orçamento de vendas', element: <Targets key="s" kind="SALES" /> },
      {
        path: 'planeamento/previsao',
        label: '🔮 Previsão de vendas',
        element: <SalesAnalytics key="f" only={['previsao']} title="🔮 Previsão de vendas" sub="Fecho previsto do ano e dos próximos meses" />,
      },
      { path: 'planeamento/cenarios', label: '🧪 Simulação de cenários', element: <ScenarioSimulator /> },
      { path: 'planeamento/crescimento', label: '🚀 Plano de crescimento', element: <GrowthPlan /> },
    ],
  },
  {
    label: '🤖 Inteligência artificial',
    items: [
      { path: 'ia/crescimento', label: '🌱 Oportunidades de crescimento', element: <AiGrowth /> },
      { path: 'ia/risco', label: '⚠️ Clientes em risco', element: <AiRisk /> },
      { path: 'ia/sugestoes', label: '💡 Sugestões de venda', element: <AiSuggestions /> },
      { path: 'ia/previsao', label: '🔮 Previsão de encomendas', element: <AiNextOrders /> },
      { path: 'ia/recomendacoes', label: '🤖 Recomendações comerciais', element: <AiRecommendations /> },
    ],
  },
  {
    label: '🛡️ Aprovações e controlo',
    items: [
      { path: 'aprovacoes/descontos', label: '🎟️ Descontos excecionais', element: <SalesApprovals kind="DISCOUNT" key="d" /> },
      { path: 'aprovacoes/margens', label: '📉 Margens abaixo do mínimo', element: <SalesApprovals kind="MARGIN" key="m" /> },
      { path: 'aprovacoes/credito', label: '🔐 Limites de crédito', element: <CreditLimits /> },
      { path: 'aprovacoes/auditoria', label: '🕵️ Auditoria comercial', element: <SalesAudit />, role: M },
    ],
  },
  {
    label: '⚙️ Configurações',
    items: [
      { path: 'configuracoes/politicas', label: '📐 Políticas comerciais', element: <SalesPolicies /> },
      { path: 'configuracoes/tipos', label: '🗂️ Tipos de documentos', element: <SalesDocTypes /> },
      { path: 'configuracoes/automatismos', label: '⚙️ Automatismos', element: <SalesAutomations /> },
      {
        path: 'configuracoes/permissoes',
        label: '🔑 Permissões',
        role: M,
        element: (
          <>
            <PageHead title="🔑 Permissões" sub="Perfis de acesso: o que cada utilizador pode ver e fazer nas vendas e nos outros módulos" />
            <ProfilesTab />
          </>
        ),
      },
    ],
  },
];

/** Entradas do menu "Vendas" */
export const SALES_MENU = SALES.map((g) => ({
  label: g.label,
  children: g.items.map((i) => ({ to: i.to ?? `/vendas/${i.path}`, label: i.label, role: i.role })),
}));

/** Endereços antigos → novos (mantém os filtros do endereço) */
const OLD: Record<string, string> = {
  '/vendas/analise': '/vendas/inteligencia/vendas',
  '/crm/agenda': '/vendas/crm/agenda',
  '/crm/prospetos': '/vendas/clientes/potenciais',
  '/crm/pendentes': '/vendas/crm/contactos?tab=tarefas',
};
function Moved() {
  const { pathname, search } = useLocation();
  const to = OLD[pathname] ?? '/vendas';
  return <Navigate to={search && !to.includes('?') ? `${to}${search}` : to} replace />;
}

export function salesRoutes() {
  return [
    <Route key="sd" path="vendas" element={<SalesDashboard />} />,
    <Route key="sc" path="vendas/clientes" element={<CustomerList />} />,
    ...SALES.flatMap((g) => g.items.filter((i) => i.element).map((i) => <Route key={i.path} path={`vendas/${i.path}`} element={i.element} />)),
    ...Object.keys(OLD).map((p) => <Route key={p} path={p.slice(1)} element={<Moved />} />),
  ];
}
