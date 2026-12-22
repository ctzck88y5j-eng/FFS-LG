import type { ReactNode } from 'react';
import { Navigate, Route } from 'react-router-dom';
import { lazyNamed } from '../../lib/lazy';

const m0 = () => import('./Dash');
const GlobalView = lazyNamed(m0, 'GlobalView');
const Indicators = lazyNamed(m0, 'Indicators');
const Consolidated = lazyNamed(m0, 'Consolidated');
const Scorecard = lazyNamed(m0, 'Scorecard');
const Alerts = lazyNamed(m0, 'Alerts');
const Entities = lazyNamed(m0, 'Entities');
const Sites = lazyNamed(m0, 'Sites');
const Units = lazyNamed(m0, 'Units');
const Structure = lazyNamed(m0, 'Structure');
const CorporateChart = lazyNamed(m0, 'CorporateChart');
const RespCenters = lazyNamed(m0, 'RespCenters');
const m1 = () => import('./Fin');
const EpmAnalyses = lazyNamed(m1, 'EpmAnalyses');
const TreasuryForecast = lazyNamed(m1, 'TreasuryForecast');
const EbitdaEbit = lazyNamed(m1, 'EbitdaEbit');
const CashFlowView = lazyNamed(m1, 'CashFlowView');
const Returns = lazyNamed(m1, 'Returns');
const Debt = lazyNamed(m1, 'Debt');
const Liquidity = lazyNamed(m1, 'Liquidity');
const DepartmentBudgets = lazyNamed(m1, 'DepartmentBudgets');
const BudgetVariance = lazyNamed(m1, 'BudgetVariance');
const RollingForecast = lazyNamed(m1, 'RollingForecast');
const Scenarios = lazyNamed(m1, 'Scenarios');
const m2 = () => import('./Strategy');
const StrategicPlan = lazyNamed(m2, 'StrategicPlan');
const Objectives = lazyNamed(m2, 'Objectives');
const KpisOkrs = lazyNamed(m2, 'KpisOkrs');
const BalancedScorecard = lazyNamed(m2, 'BalancedScorecard');
const ActionPlans = lazyNamed(m2, 'ActionPlans');
const Swot = lazyNamed(m2, 'Swot');
const m3 = () => import('../finance/Accounting');
const FinIncomeStatement = lazyNamed(m3, 'IncomeStatement');
const FinBalanceSheet = lazyNamed(m3, 'BalanceSheet');
const m4 = () => import('../finance/Planning');
const FinBudgets = lazyNamed(m4, 'Budgets');
const m6 = () => import('./Perf');
const ByCompany = lazyNamed(m6, 'ByCompany');
const ByUnit = lazyNamed(m6, 'ByUnit');
const ByDepartment = lazyNamed(m6, 'ByDepartment');
const ByActivity = lazyNamed(m6, 'ByActivity');
const Efficiency = lazyNamed(m6, 'Efficiency');
const Benchmarking = lazyNamed(m6, 'Benchmarking');
const Participations = lazyNamed(m6, 'Participations');
const Properties = lazyNamed(m6, 'Properties');
const BusinessAssets = lazyNamed(m6, 'BusinessAssets');
const Investments = lazyNamed(m6, 'Investments');
const CapexOpex = lazyNamed(m6, 'CapexOpex');
const RoiPayback = lazyNamed(m6, 'RoiPayback');
const Valuation = lazyNamed(m6, 'Valuation');
const m7 = () => import('./Gov');
const FinancialRisks = lazyNamed(m7, 'FinancialRisks');
const CommercialRisks = lazyNamed(m7, 'CommercialRisks');
const OperationalRisks = lazyNamed(m7, 'OperationalRisks');
const SupplierRisks = lazyNamed(m7, 'SupplierRisks');
const TechRisks = lazyNamed(m7, 'TechRisks');
const RiskMatrix = lazyNamed(m7, 'RiskMatrix');
const Contingency = lazyNamed(m7, 'Contingency');
const Governance = lazyNamed(m7, 'Governance');
const Obligations = lazyNamed(m7, 'Obligations');
const Contracts = lazyNamed(m7, 'Contracts');
const Licenses = lazyNamed(m7, 'Licenses');
const Insurance = lazyNamed(m7, 'Insurance');
const InternalAudit = lazyNamed(m7, 'InternalAudit');
const InternalControl = lazyNamed(m7, 'InternalControl');
const Gdpr = lazyNamed(m7, 'Gdpr');
const ExecSettings = lazyNamed(m7, 'ExecSettings');
const m8 = () => import('./Work');
const CurrentProjects = lazyNamed(m8, 'CurrentProjects');
const Timeline = lazyNamed(m8, 'Timeline');
const Owners = lazyNamed(m8, 'Owners');
const ProjectBudgets = lazyNamed(m8, 'ProjectBudgets');
const ProjectResults = lazyNamed(m8, 'ProjectResults');
const Milestones = lazyNamed(m8, 'Milestones');
const PendingDecisions = lazyNamed(m8, 'PendingDecisions');
const InvestmentApprovals = lazyNamed(m8, 'InvestmentApprovals');
const FinancialApprovals = lazyNamed(m8, 'FinancialApprovals');
const Minutes = lazyNamed(m8, 'Minutes');
const Resolutions = lazyNamed(m8, 'Resolutions');
const DecisionHistory = lazyNamed(m8, 'DecisionHistory');
const EnvIndicators = lazyNamed(m8, 'EnvIndicators');
const SocialResponsibility = lazyNamed(m8, 'SocialResponsibility');
const EsgGovernance = lazyNamed(m8, 'EsgGovernance');
const Energy = lazyNamed(m8, 'Energy');
const Carbon = lazyNamed(m8, 'Carbon');
const Assistant = lazyNamed(m8, 'Assistant');
const ResultsForecast = lazyNamed(m8, 'ResultsForecast');
const TrendAnalysis = lazyNamed(m8, 'TrendAnalysis');
const Anomalies = lazyNamed(m8, 'Anomalies');
const DecisionSimulator = lazyNamed(m8, 'DecisionSimulator');
const Recommendations = lazyNamed(m8, 'Recommendations');
const MonthlyReport = lazyNamed(m8, 'MonthlyReport');
const BoardReport = lazyNamed(m8, 'BoardReport');
const ShareholdersReport = lazyNamed(m8, 'ShareholdersReport');
const ConsolidatedReport = lazyNamed(m8, 'ConsolidatedReport');
const CustomReports = lazyNamed(m8, 'CustomReports');

type Item = { path: string; label: string; element?: ReactNode; to?: string; role?: 'MANAGER' | 'ADMIN' };
type Group = { label: string; items: Item[] };
const M = 'MANAGER' as const;

/** Menu Executive — Enterprise Performance Management: 14 áreas */
export const EXEC: Group[] = [
  {
    label: '🗼 Executive Dashboard',
    items: [
      { path: 'dash/global', label: '🌐 Visão global da empresa', element: <GlobalView />, role: M },
      { path: 'dash/indicators', label: '📊 Indicadores estratégicos', element: <Indicators />, role: M },
      { path: 'dash/consolidated', label: '🧮 Resultados consolidados', element: <Consolidated />, role: M },
      { path: 'dash/scorecard', label: '🎯 Executive Scorecard', element: <Scorecard />, role: M },
      { path: 'dash/alerts', label: '🚨 Alertas críticos', element: <Alerts />, role: M },
      { path: 'analyses', label: '🧠 Análises EPM (ROE, ROIC, EVA, DSCR…)', element: <EpmAnalyses />, role: M },
      // painel operacional do dia a dia (vendas, documentos, stocks), visível a todos
      { path: '', to: '/', label: '📋 Painel operacional' },
    ],
  },
  {
    label: '🏢 Gestão empresarial',
    items: [
      { path: 'org/entities', label: '🏢 Empresas e participações', element: <Entities />, role: M },
      { path: 'org/sites', label: '📍 Estabelecimentos', element: <Sites />, role: M },
      { path: 'org/units', label: '🧭 Unidades de negócio', element: <Units />, role: M },
      { path: 'org/structure', label: '🌳 Estrutura societária', element: <Structure />, role: M },
      { path: 'org/chart', label: '🗂️ Organograma empresarial', element: <CorporateChart />, role: M },
      { path: 'org/centers', label: '🎯 Centros de responsabilidade', element: <RespCenters />, role: M },
    ],
  },
  {
    label: '🧭 Planeamento estratégico',
    items: [
      { path: 'strategy/plan', label: '🔭 Plano estratégico', element: <StrategicPlan />, role: M },
      { path: 'strategy/objectives', label: '🎯 Objetivos empresariais', element: <Objectives />, role: M },
      { path: 'strategy/kpis', label: '📈 KPIs e OKRs', element: <KpisOkrs />, role: M },
      { path: 'strategy/bsc', label: '⚖️ Balanced Scorecard', element: <BalancedScorecard />, role: M },
      { path: 'strategy/actions', label: '✅ Planos de ação', element: <ActionPlans />, role: M },
      { path: 'strategy/swot', label: '🧩 Análise SWOT', element: <Swot />, role: M },
    ],
  },
  {
    label: '💶 Performance financeira',
    items: [
      { path: 'fin/income', label: '📈 Demonstração de resultados', element: <FinIncomeStatement />, role: M },
      { path: 'fin/balance', label: '🏛️ Balanço patrimonial', element: <FinBalanceSheet />, role: M },
      { path: 'fin/ebitda', label: '📊 EBITDA e EBIT', element: <EbitdaEbit />, role: M },
      { path: 'fin/cashflow', label: '💧 Cash Flow', element: <CashFlowView />, role: M },
      { path: 'fin/returns', label: '💹 Rentabilidade do capital', element: <Returns />, role: M },
      { path: 'fin/debt', label: '🏦 Endividamento', element: <Debt />, role: M },
      { path: 'fin/liquidity', label: '🧯 Liquidez e solvabilidade', element: <Liquidity />, role: M },
    ],
  },
  {
    label: '🗓️ Orçamentos e previsões',
    items: [
      { path: 'budget/annual', label: '📋 Orçamento anual', element: <FinBudgets />, role: M },
      { path: 'budget/departments', label: '🏢 Orçamentos departamentais', element: <DepartmentBudgets />, role: M },
      { path: 'budget/variance', label: '🎯 Real vs. orçamento', element: <BudgetVariance />, role: M },
      { path: 'budget/rolling', label: '🔄 Rolling Forecast', element: <RollingForecast />, role: M },
      { path: 'budget/treasury', label: '🔮 Previsão de tesouraria', element: <TreasuryForecast />, role: M },
      { path: 'budget/scenarios', label: '🧪 Simulação de cenários', element: <Scenarios />, role: M },
    ],
  },
  {
    label: '🚀 Business Performance',
    items: [
      { path: 'perf/company', label: '🏢 Desempenho por empresa', element: <ByCompany />, role: M },
      { path: 'perf/units', label: '🧭 Desempenho por unidade de negócio', element: <ByUnit />, role: M },
      { path: 'perf/departments', label: '👥 Desempenho por departamento', element: <ByDepartment />, role: M },
      { path: 'perf/activity', label: '🏷️ Rentabilidade por atividade', element: <ByActivity />, role: M },
      { path: 'perf/efficiency', label: '⚙️ Eficiência operacional', element: <Efficiency />, role: M },
      { path: 'perf/benchmarking', label: '🏁 Benchmarking', element: <Benchmarking />, role: M },
    ],
  },
  {
    label: '🏛️ Patrimónios e investimentos',
    items: [
      { path: 'assets/participations', label: '📈 Participações financeiras', element: <Participations />, role: M },
      { path: 'assets/properties', label: '🏠 Património imobiliário', element: <Properties />, role: M },
      { path: 'assets/business', label: '🏗️ Ativos empresariais', element: <BusinessAssets />, role: M },
      { path: 'assets/investments', label: '💼 Projetos de investimento', element: <Investments />, role: M },
      { path: 'assets/capex', label: '📐 CAPEX e OPEX', element: <CapexOpex />, role: M },
      { path: 'assets/roi', label: '⏱️ ROI e período de recuperação', element: <RoiPayback />, role: M },
      { path: 'assets/valuation', label: '🏷️ Avaliação de empresas', element: <Valuation />, role: M },
    ],
  },
  {
    label: '🛡️ Gestão de riscos',
    items: [
      { path: 'risk/financial', label: '💶 Riscos financeiros', element: <FinancialRisks />, role: M },
      { path: 'risk/commercial', label: '🤝 Riscos comerciais', element: <CommercialRisks />, role: M },
      { path: 'risk/operational', label: '⚙️ Riscos operacionais', element: <OperationalRisks />, role: M },
      { path: 'risk/suppliers', label: '🏭 Riscos de fornecedores', element: <SupplierRisks />, role: M },
      { path: 'risk/technology', label: '💻 Riscos tecnológicos', element: <TechRisks />, role: M },
      { path: 'risk/matrix', label: '🎯 Matriz de riscos', element: <RiskMatrix />, role: M },
      { path: 'risk/contingency', label: '🛟 Planos de contingência', element: <Contingency />, role: M },
    ],
  },
  {
    label: '⚖️ Governance & Compliance',
    items: [
      { path: 'gov/governance', label: '🏛️ Governação empresarial', element: <Governance />, role: M },
      { path: 'gov/obligations', label: '📅 Obrigações legais', element: <Obligations />, role: M },
      { path: 'gov/contracts', label: '📑 Contratos empresariais', element: <Contracts />, role: M },
      { path: 'gov/licenses', label: '📜 Licenças e certificações', element: <Licenses />, role: M },
      { path: 'gov/insurance', label: '🛡️ Seguros empresariais', element: <Insurance />, role: M },
      { path: 'gov/audit', label: '🔍 Auditoria interna', element: <InternalAudit />, role: M },
      { path: 'gov/controls', label: '🧷 Controlo interno', element: <InternalControl />, role: M },
      { path: 'gov/gdpr', label: '🔐 RGPD', element: <Gdpr />, role: M },
      { path: 'gov/settings', label: '⚙️ Pressupostos e referências', element: <ExecSettings />, role: M },
    ],
  },
  {
    label: '🚀 Projetos estratégicos',
    items: [
      { path: 'projects/current', label: '🚀 Projetos em curso', element: <CurrentProjects />, role: M },
      { path: 'projects/timeline', label: '🗓️ Cronogramas', element: <Timeline />, role: M },
      { path: 'projects/owners', label: '👤 Responsáveis', element: <Owners />, role: M },
      { path: 'projects/budgets', label: '💶 Orçamentos', element: <ProjectBudgets />, role: M },
      { path: 'projects/results', label: '🎯 Objetivos e resultados', element: <ProjectResults />, role: M },
      { path: 'projects/milestones', label: '🏁 Marcos e prazos', element: <Milestones />, role: M },
    ],
  },
  {
    label: '✍️ Decisões e aprovações',
    items: [
      { path: 'decisions/pending', label: '⏳ Decisões pendentes', element: <PendingDecisions />, role: M },
      { path: 'decisions/investments', label: '💼 Autorizações de investimento', element: <InvestmentApprovals />, role: M },
      { path: 'decisions/financial', label: '💶 Aprovações financeiras', element: <FinancialApprovals />, role: M },
      { path: 'decisions/minutes', label: '📝 Atas de reuniões', element: <Minutes />, role: M },
      { path: 'decisions/resolutions', label: '📌 Deliberações', element: <Resolutions />, role: M },
      { path: 'decisions/history', label: '📚 Histórico de decisões', element: <DecisionHistory />, role: M },
    ],
  },
  {
    label: '🌿 Sustentabilidade',
    items: [
      { path: 'esg/environment', label: '🌿 Indicadores ambientais', element: <EnvIndicators />, role: M },
      { path: 'esg/social', label: '🤲 Responsabilidade social', element: <SocialResponsibility />, role: M },
      { path: 'esg/governance', label: '🏛️ Governação', element: <EsgGovernance />, role: M },
      { path: 'esg/energy', label: '⚡ Consumo energético', element: <Energy />, role: M },
      { path: 'esg/carbon', label: '🌍 Pegada de carbono', element: <Carbon />, role: M },
    ],
  },
  {
    label: '🤖 Assistente AI',
    items: [
      { path: 'ai/assistant', label: '🤖 Assistente de administração', element: <Assistant />, role: M },
      { path: 'ai/forecast', label: '🔮 Previsão de resultados', element: <ResultsForecast />, role: M },
      { path: 'ai/trends', label: '📈 Análise de tendências', element: <TrendAnalysis />, role: M },
      { path: 'ai/anomalies', label: '🚨 Deteção de anomalias', element: <Anomalies />, role: M },
      { path: 'ai/simulate', label: '🧭 Simulação de decisões', element: <DecisionSimulator />, role: M },
      { path: 'ai/recommendations', label: '💡 Recomendações estratégicas', element: <Recommendations />, role: M },
    ],
  },
  {
    label: '📑 Reporting',
    items: [
      { path: 'reports/monthly', label: '🗓️ Relatório mensal de gestão', element: <MonthlyReport />, role: M },
      { path: 'reports/board', label: '🏛️ Relatório de administração', element: <BoardReport />, role: M },
      { path: 'reports/shareholders', label: '👥 Relatório para sócios', element: <ShareholdersReport />, role: M },
      { path: 'reports/consolidated', label: '🏢 Relatório consolidado', element: <ConsolidatedReport />, role: M },
      { path: 'reports/custom', label: '🧩 Relatórios personalizados', element: <CustomReports />, role: M },
    ],
  },
];

export const EXEC_MENU = EXEC.map((g) => ({
  label: g.label,
  children: g.items.map((i) => ({ to: i.to ?? `/executive/${i.path}`, label: i.label, role: i.role })),
}));

export function execRoutes() {
  return [
    <Route key="executive" path="executive" element={<Navigate to="/executive/dash/global" replace />} />,
    ...EXEC.flatMap((g) => g.items.filter((i) => i.element).map((i) => <Route key={i.path} path={`executive/${i.path}`} element={i.element} />)),
  ];
}
