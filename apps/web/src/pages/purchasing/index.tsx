import type { ReactNode } from 'react';
import { Navigate, Route, useLocation } from 'react-router-dom';
import { lazyNamed } from '../../lib/lazy';

const mSettings = () => import('../Settings');
const PartnersCrud = lazyNamed(mSettings, 'PartnersCrud');
const mPurchasesAnalytics = () => import('../analytics/PurchasesAnalytics');
const PurchasesAnalytics = lazyNamed(mPurchasesAnalytics, 'PurchasesAnalytics');
const mPurchases = () => import('../Purchases');
const PurchaseList = lazyNamed(mPurchases, 'PurchaseList');
const Reorder = lazyNamed(mPurchases, 'Reorder');
const SupplierList = lazyNamed(mPurchases, 'SupplierList');
const mTargets = () => import('../Targets');
const Targets = lazyNamed(mTargets, 'Targets');
const mControl = () => import('./Control');
const ApprovalLimits = lazyNamed(mControl, 'ApprovalLimits');
const Approvals = lazyNamed(mControl, 'Approvals');
const PurchaseAudit = lazyNamed(mControl, 'PurchaseAudit');
const PurchaseAutomations = lazyNamed(mControl, 'PurchaseAutomations');
const PurchaseDocTypes = lazyNamed(mControl, 'PurchaseDocTypes');
const PurchasePolicies = lazyNamed(mControl, 'PurchasePolicies');
const mDashboard = () => import('./Dashboard');
const PurchasingAlerts = lazyNamed(mDashboard, 'PurchasingAlerts');
const PurchasingDashboard = lazyNamed(mDashboard, 'PurchasingDashboard');
const PurchasingKpis = lazyNamed(mDashboard, 'PurchasingKpis');
const mDocuments = () => import('./Documents');
const InvoiceCheck = lazyNamed(mDocuments, 'InvoiceCheck');
const PendingCredits = lazyNamed(mDocuments, 'PendingCredits');
const PurchaseProfitability = lazyNamed(mDocuments, 'PurchaseProfitability');
const mNegotiation = () => import('./Negotiation');
const Contracts = lazyNamed(mNegotiation, 'Contracts');
const QuoteComparison = lazyNamed(mNegotiation, 'QuoteComparison');
const RappelIncentives = lazyNamed(mNegotiation, 'RappelIncentives');
const Rfqs = lazyNamed(mNegotiation, 'Rfqs');
const mOrders = () => import('./Orders');
const GoodsCheck = lazyNamed(mOrders, 'GoodsCheck');
const Issues = lazyNamed(mOrders, 'Issues');
const OrdersView = lazyNamed(mOrders, 'OrdersView');
const PendingReceptions = lazyNamed(mOrders, 'PendingReceptions');
const mPlanning = () => import('./Planning');
const PurchaseForecast = lazyNamed(mPlanning, 'PurchaseForecast');
const PurchaseNeeds = lazyNamed(mPlanning, 'PurchaseNeeds');
const mSuppliers = () => import('./Suppliers');
const SupplierCatalog = lazyNamed(mSuppliers, 'SupplierCatalog');
const SupplierConditions = lazyNamed(mSuppliers, 'SupplierConditions');
const SupplierEvaluation = lazyNamed(mSuppliers, 'SupplierEvaluation');

type Item = { path: string; label: string; element?: ReactNode; to?: string; role?: 'MANAGER' | 'ADMIN' };
type Group = { label: string; items: Item[] };
const M = 'MANAGER' as const;

export const PURCHASING: Group[] = [
  {
    label: '📊 Dashboard de compras',
    items: [
      { path: '', label: '🌐 Visão global', to: '/compras' },
      { path: 'indicadores', label: '🎯 Indicadores de desempenho', element: <PurchasingKpis /> },
      { path: 'alertas', label: '🔔 Alertas e tarefas', element: <PurchasingAlerts /> },
    ],
  },
  {
    label: '🗓️ Planeamento de compras',
    items: [
      { path: 'planeamento/necessidades', label: '📋 Necessidades de compra', element: <PurchaseNeeds /> },
      { path: 'planeamento/sugestoes', label: '💡 Sugestões de encomenda', element: <Reorder /> },
      { path: 'planeamento/previsao', label: '🔮 Previsão de necessidades', element: <PurchaseForecast /> },
      { path: 'planeamento/orcamento', label: '💶 Orçamento de compras', element: <Targets key="p" kind="PURCHASE" /> },
    ],
  },
  {
    label: '🏭 Fornecedores',
    items: [
      { path: 'fornecedores', label: '🪪 Ficha de fornecedor', element: <SupplierList /> },
      { path: 'fornecedores/parceiros', label: '🤝 Parceiros', element: <PartnersCrud /> },
      { path: 'fornecedores/catalogos', label: '📒 Catálogos e tabelas de preços', element: <SupplierCatalog /> },
      { path: 'fornecedores/condicoes', label: '🤝 Condições comerciais', element: <SupplierConditions /> },
      { path: 'fornecedores/avaliacao', label: '⭐ Avaliação de fornecedores', element: <SupplierEvaluation /> },
    ],
  },
  {
    label: '🤝 Negociação e contratos',
    items: [
      { path: 'negociacao/cotacoes', label: '📨 Pedidos de cotação', element: <Rfqs /> },
      { path: 'negociacao/comparacao', label: '⚖️ Comparação de propostas', element: <QuoteComparison /> },
      { path: 'negociacao/contratos', label: '📜 Contratos e acordos comerciais', element: <Contracts /> },
      { path: 'negociacao/rappel', label: '🎁 Rappel e incentivos', element: <RappelIncentives /> },
    ],
  },
  {
    label: '🛒 Encomendas',
    items: [
      { path: 'novo?type=ECF', label: '➕ Nova encomenda', to: '/compras/novo?type=ECF' },
      { path: 'encomendas/pendentes', label: '⏳ Encomendas pendentes', element: <OrdersView view="pending" key="p" /> },
      { path: 'encomendas/transito', label: '🚚 Encomendas em trânsito', element: <OrdersView view="transit" key="t" /> },
      { path: 'encomendas/historico', label: '🗂️ Histórico de encomendas', element: <OrdersView view="history" key="h" /> },
    ],
  },
  {
    label: '📦 Receção de mercadorias',
    items: [
      { path: 'rececao/pendentes', label: '📦 Receções pendentes', element: <PendingReceptions /> },
      {
        path: 'rececao/guias',
        label: '🧾 Guias de remessa',
        element: (
          <PurchaseList
            fixedType="VGR"
            key="VGR"
            title="🧾 Guias de remessa"
            sub="Receções de mercadoria com a guia do fornecedor — por faturar até chegar a fatura"
            newLabel="Receção"
          />
        ),
      },
      { path: 'rececao/conferencia', label: '🔎 Conferência de mercadorias', element: <GoodsCheck /> },
      { path: 'rececao/nao-conformidades', label: '⚠️ Não conformidades', element: <Issues kind="NC" key="nc" /> },
    ],
  },
  {
    label: '🧾 Documentos de compra',
    items: [
      {
        path: 'documentos/faturas',
        label: '🧾 Faturas de fornecedores',
        element: (
          <PurchaseList fixedType="VFT" key="VFT" title="🧾 Faturas de fornecedores" sub="Faturas a pagar a prazo — entram na conta corrente e no stock" newLabel="Fatura" />
        ),
      },
      {
        path: 'documentos/faturas-recibo',
        label: '🧾 Faturas-recibo',
        element: (
          <PurchaseList
            fixedType="VFR"
            key="VFR"
            title="🧾 Faturas-recibo"
            sub="Faturas pagas no momento (pronto pagamento) — ficam liquidadas ao registar"
            newLabel="Fatura-recibo"
          />
        ),
      },
      {
        path: 'documentos/notas-credito',
        label: '↩️ Notas de crédito',
        element: (
          <PurchaseList
            fixedType="VNC"
            key="VNC"
            title="↩️ Notas de crédito de fornecedores"
            sub="Créditos do fornecedor: devoluções, descontos e acertos — abrem a partir da fatura ou da devolução"
          />
        ),
      },
      {
        path: 'documentos/notas-debito',
        label: '➕ Notas de débito',
        element: (
          <PurchaseList
            fixedType="VND"
            key="VND"
            title="➕ Notas de débito de fornecedores"
            sub="Valores acrescentados a uma fatura (portes, acertos de preço) — abrem a partir da fatura"
          />
        ),
      },
      { path: 'documentos/conferencia', label: '✅ Conferência de faturas', element: <InvoiceCheck /> },
      { path: 'documentos', label: '📚 Todos os documentos', element: <PurchaseList key="all" /> },
    ],
  },
  {
    label: '↩️ Devoluções',
    items: [
      {
        path: 'devolucoes',
        label: '↩️ Devoluções a fornecedores',
        element: (
          <PurchaseList
            fixedType="VDF"
            key="VDF"
            title="↩️ Devoluções a fornecedores"
            sub="Mercadoria devolvida (sai do stock) — fica por creditar até registar a nota de crédito do fornecedor. Abra a guia ou a fatura e use «Devolver»."
          />
        ),
      },
      { path: 'devolucoes/reclamacoes', label: '📣 Reclamações', element: <Issues kind="CLAIM" key="claim" /> },
      { path: 'devolucoes/creditos', label: '💳 Créditos pendentes', element: <PendingCredits /> },
    ],
  },
  {
    label: '🔍 Análises de compras',
    items: [
      {
        path: 'analises/custos',
        label: '💶 Análise de custos',
        element: <PurchasesAnalytics key="c" only={['geral', 'evolucao', 'pagamentos']} title="💶 Análise de custos" sub="Quanto se compra, a quem e como evolui" />,
      },
      {
        path: 'analises/precos',
        label: '📈 Evolução de preços',
        element: <PurchasesAnalytics key="p" only={['precos']} title="📈 Evolução de preços" sub="Preço médio de compra por artigo e efeito das subidas" />,
      },
      {
        path: 'analises/fornecedores',
        label: '🏭 Análise de fornecedores',
        element: <PurchasesAnalytics key="f" only={['rankings']} title="🏭 Análise de fornecedores" sub="Peso de cada fornecedor, família e marca nas compras" />,
      },
      { path: 'analises/rentabilidade', label: '💹 Rentabilidade das compras', element: <PurchaseProfitability /> },
    ],
  },
  {
    label: '🛡️ Aprovações e controlo',
    items: [
      { path: 'aprovacoes/pendentes', label: '🖊️ Compras por aprovar', element: <Approvals /> },
      { path: 'aprovacoes/limites', label: '🔐 Limites de autorização', element: <ApprovalLimits /> },
      { path: 'aprovacoes/auditoria', label: '🕵️ Auditoria de compras', element: <PurchaseAudit />, role: M },
    ],
  },
  {
    label: '⚙️ Configurações',
    items: [
      { path: 'configuracoes/politicas', label: '📐 Políticas de compra', element: <PurchasePolicies /> },
      { path: 'configuracoes/automatismos', label: '⚙️ Automatismos', element: <PurchaseAutomations /> },
      { path: 'configuracoes/tipos', label: '🗂️ Tipos de documentos', element: <PurchaseDocTypes /> },
    ],
  },
];

/** Entradas do menu "Compras" */
export const PURCHASING_MENU = PURCHASING.map((g) => ({
  label: g.label,
  children: g.items.map((i) => ({ to: i.to ?? `/compras/${i.path}`, label: i.label, role: i.role })),
}));

/** Endereços antigos → novos (mantém os filtros do endereço) */
const OLD: Record<string, string> = {
  '/compras/sugestao': '/compras/planeamento/sugestoes',
  '/compras/objetivos': '/compras/planeamento/orcamento',
};
function Moved() {
  const { pathname, search } = useLocation();
  return <Navigate to={`${OLD[pathname] ?? '/compras'}${search}`} replace />;
}

export function purchasingRoutes() {
  return [
    <Route key="pd" path="compras" element={<PurchasingDashboard />} />,
    ...PURCHASING.flatMap((g) => g.items.filter((i) => i.element).map((i) => <Route key={i.path} path={`compras/${i.path}`} element={i.element} />)),
    ...Object.keys(OLD).map((p) => <Route key={p} path={p.slice(1)} element={<Moved />} />),
  ];
}
