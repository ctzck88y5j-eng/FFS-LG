import type { ReactNode } from 'react';
import { Navigate, Route, useLocation } from 'react-router-dom';
import { FinHead, usePeriod } from './common';
import { lazyNamed } from '../../lib/lazy';

const mSeries = () => import('./Series');
const SeriesManagement = lazyNamed(mSeries, 'SeriesManagement');
const SeriesCommunication = lazyNamed(mSeries, 'SeriesCommunication');
const ValidationCodes = lazyNamed(mSeries, 'ValidationCodes');
const DocumentNumbering = lazyNamed(mSeries, 'DocumentNumbering');
const SeriesFinalization = lazyNamed(mSeries, 'SeriesFinalization');
const SeriesHistory = lazyNamed(mSeries, 'SeriesHistory');
const Certification = lazyNamed(() => import('./Certification'), 'Certification');
type MenuEntry = { to?: string; label: string; role?: 'MANAGER' | 'ADMIN'; children?: MenuEntry[] };

const mAccountStatement = () => import('../AccountStatement');
const AccountStatement = lazyNamed(mAccountStatement, 'AccountStatement');
const mModuleAnalytics = () => import('../analytics/ModuleAnalytics');
const TreasuryAnalytics = lazyNamed(mModuleAnalytics, 'TreasuryAnalytics');
const mNetting = () => import('../Netting');
const Netting = lazyNamed(mNetting, 'Netting');
const mOpenItems = () => import('../OpenItems');
const CustomerOpenItems = lazyNamed(mOpenItems, 'CustomerOpenItems');
const SupplierOpenItems = lazyNamed(mOpenItems, 'SupplierOpenItems');
const mPurchases = () => import('../Purchases');
const SupplierPayments = lazyNamed(mPurchases, 'SupplierPayments');
const mReports = () => import('../Reports');
const Aging = lazyNamed(mReports, 'Aging');
const Recap = lazyNamed(mReports, 'Recap');
const Saft = lazyNamed(mReports, 'Saft');
const Vat = lazyNamed(mReports, 'Vat');
const mTreasury = () => import('../Treasury');
const Accounts = lazyNamed(mTreasury, 'Accounts');
const Forecast = lazyNamed(mTreasury, 'Forecast');
const Movements = lazyNamed(mTreasury, 'Movements');
const Reconciliation = lazyNamed(mTreasury, 'Reconciliation');
const mDeposits = () => import('../treasury/Deposits');
const DepositSheet = lazyNamed(mDeposits, 'DepositSheet');
const Cheques = lazyNamed(mDeposits, 'Cheques');
const mAccounting = () => import('./Accounting');
const BalanceSheet = lazyNamed(mAccounting, 'BalanceSheet');
const ChartOfAccounts = lazyNamed(mAccounting, 'ChartOfAccounts');
const IncomeStatement = lazyNamed(mAccounting, 'IncomeStatement');
const JournalEntries = lazyNamed(mAccounting, 'JournalEntries');
const Journals = lazyNamed(mAccounting, 'Journals');
const TrialBalance = lazyNamed(mAccounting, 'TrialBalance');
const mAnalysis = () => import('./Analysis');
const Evolution = lazyNamed(mAnalysis, 'Evolution');
const Margins = lazyNamed(mAnalysis, 'Margins');
const Ratios = lazyNamed(mAnalysis, 'Ratios');
const mAssets = () => import('./Assets');
const Capex = lazyNamed(mAssets, 'Capex');
const FixedAssets = lazyNamed(mAssets, 'FixedAssets');
const Leases = lazyNamed(mAssets, 'Leases');
const Vehicles = lazyNamed(mAssets, 'Vehicles');
const mDashboard = () => import('./Dashboard');
const FinanceDashboard = lazyNamed(mDashboard, 'FinanceDashboard');
const mOperations = () => import('./Operations');
const CashFlow = lazyNamed(mOperations, 'CashFlow');
const Commitments = lazyNamed(mOperations, 'Commitments');
const CreditRisk = lazyNamed(mOperations, 'CreditRisk');
const Loans = lazyNamed(mOperations, 'Loans');
const Overdue = lazyNamed(mOperations, 'Overdue');
const PayablesAging = lazyNamed(mOperations, 'PayablesAging');
const PaymentCalendar = lazyNamed(mOperations, 'PaymentCalendar');
const mPlanning = () => import('./Planning');
const BreakEven = lazyNamed(mPlanning, 'BreakEven');
const BudgetControl = lazyNamed(mPlanning, 'BudgetControl');
const Budgets = lazyNamed(mPlanning, 'Budgets');
const CostCenters = lazyNamed(mPlanning, 'CostCenters');
const CostStructure = lazyNamed(mPlanning, 'CostStructure');
const Profitability = lazyNamed(mPlanning, 'Profitability');
const Scenarios = lazyNamed(mPlanning, 'Scenarios');
const mTax = () => import('./Tax');
const FiscalCalendar = lazyNamed(mTax, 'FiscalCalendar');
const Irc = lazyNamed(mTax, 'Irc');
const TaxesPayable = lazyNamed(mTax, 'TaxesPayable');
const VatPeriods = lazyNamed(mTax, 'VatPeriods');
const Withholdings = lazyNamed(mTax, 'Withholdings');

/** Página antiga com título do Financeiro */
const Titled = ({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) => (
  <>
    <FinHead title={title} sub={sub} />
    {children}
  </>
);
/** Relatórios antigos que precisam de um intervalo de datas */
function WithPeriod({ title, sub, render }: { title: string; sub?: string; render: (from: string, to: string) => ReactNode }) {
  const p = usePeriod();
  return (
    <>
      <FinHead title={title} sub={sub} />
      {p.bar}
      {render(p.from, p.to)}
    </>
  );
}

/** sub: agrupa o item num submenu dentro do grupo (ex.: Fiscalidade › Gestão Documental Fiscal) */
type Item = { path: string; label: string; element: ReactNode; role?: 'MANAGER' | 'ADMIN'; sub?: string };
type Group = { label: string; items: Item[] };

const M = 'MANAGER' as const;
export const FINANCE: Group[] = [
  {
    label: '🗂️ Contabilidade',
    items: [
      { path: 'contabilidade/plano', label: '📚 Plano de contas e parâmetros', element: <ChartOfAccounts />, role: M },
      { path: 'contabilidade/lancamentos', label: '✍️ Lançamentos', element: <JournalEntries />, role: M },
      { path: 'contabilidade/diarios', label: '📒 Diários', element: <Journals />, role: M },
      { path: 'contabilidade/balancete', label: '⚖️ Balancetes', element: <TrialBalance />, role: M },
      { path: 'contabilidade/balanco', label: '🏛️ Balanço', element: <BalanceSheet />, role: M },
      { path: 'contabilidade/resultados', label: '📈 Demonstração de resultados', element: <IncomeStatement />, role: M },
      {
        path: 'contabilidade/saft',
        label: '📤 SAF-T para o contabilista',
        element: <WithPeriod title="📤 SAF-T (PT)" sub="Ficheiro para o contabilista ou para a AT" render={(f, t) => <Saft from={f} to={t} />} />,
        role: M,
      },
    ],
  },
  {
    label: '📥 Contas a receber',
    items: [
      { path: 'receber/conta-corrente', label: '📒 Contas correntes de clientes', element: <AccountStatement kind="customer" key="c" /> },
      { path: 'receber/pendentes', label: '⏳ Faturas por liquidar', element: <CustomerOpenItems /> },
      { path: 'receber/vencidas', label: '⏰ Dívidas vencidas', element: <Overdue /> },
      { path: 'receber/antiguidade', label: '⏱️ Antiguidade de saldos (aging)', element: <Titled title="⏱️ Antiguidade de saldos de clientes">{<Aging />}</Titled> },
      { path: 'receber/risco', label: '🛡️ Limites de crédito e risco', element: <CreditRisk /> },
      { path: 'receber/encontro-contas', label: '🔄 Encontro de contas', element: <Netting key="r" /> },
    ],
  },
  {
    label: '📤 Contas a pagar',
    items: [
      { path: 'pagar/conta-corrente', label: '📒 Contas correntes de fornecedores', element: <AccountStatement kind="supplier" key="s" /> },
      { path: 'pagar/pendentes', label: '⏳ Faturas por pagar', element: <SupplierOpenItems /> },
      { path: 'pagar/pagamentos', label: '💸 Pagamentos', element: <SupplierPayments /> },
      { path: 'pagar/calendario', label: '🗓️ Calendário de pagamentos', element: <PaymentCalendar /> },
      { path: 'pagar/antiguidade', label: '⏱️ Antiguidade de saldos', element: <PayablesAging /> },
      { path: 'pagar/compromissos', label: '📌 Compromissos', element: <Commitments /> },
      { path: 'pagar/encontro-contas', label: '🔄 Encontro de contas', element: <Netting key="p" /> },
    ],
  },
  {
    label: '💶 Tesouraria',
    items: [
      { path: 'tesouraria/contas', label: '🏦 Contas bancárias', element: <Titled title="🏦 Contas bancárias e caixa">{<Accounts />}</Titled>, role: M },
      {
        path: 'tesouraria/caixa',
        label: '💵 Caixa',
        element: (
          <Titled title="💵 Caixa" sub="Movimentos das contas de caixa">
            {<Movements cash />}
          </Titled>
        ),
        role: M,
      },
      {
        path: 'tesouraria/deposito',
        label: '🧾 Folha de caixa e depósitos',
        element: (
          <Titled title="🧾 Folha de caixa e depósitos" sub="Numerário e cheques do dia a levar ao banco; o depósito passa os valores da caixa para a conta bancária">
            {<DepositSheet />}
          </Titled>
        ),
      },
      {
        path: 'tesouraria/cheques',
        label: '📝 Cheques em carteira',
        element: (
          <Titled title="📝 Cheques em carteira" sub="Cheques recebidos de clientes: a depositar, pré-datados e depositados">
            {<Cheques />}
          </Titled>
        ),
      },
      { path: 'tesouraria/movimentos', label: '↔️ Movimentos', element: <Titled title="↔️ Movimentos de tesouraria">{<Movements />}</Titled>, role: M },
      { path: 'tesouraria/conciliacao', label: '✅ Reconciliação bancária', element: <Titled title="✅ Reconciliação bancária">{<Reconciliation />}</Titled>, role: M },
      { path: 'tesouraria/cash-flow', label: '💧 Cash flow', element: <CashFlow />, role: M },
      { path: 'tesouraria/previsao', label: '🔮 Previsão de tesouraria', element: <Titled title="🔮 Previsão de tesouraria">{<Forecast />}</Titled>, role: M },
      { path: 'tesouraria/financiamentos', label: '🏦 Financiamentos', element: <Loans />, role: M },
      { path: 'tesouraria/analise', label: '📊 Análise de tesouraria', element: <TreasuryAnalytics />, role: M },
    ],
  },
  {
    label: '🏛️ Fiscalidade',
    items: [
      { path: 'fiscal/iva', label: '🧾 IVA', element: <VatPeriods /> },
      { path: 'fiscal/mapa-iva', label: '🧮 Mapa de IVA', element: <WithPeriod title="🧮 Mapa de IVA" sub="IVA das vendas por taxa" render={(f, t) => <Vat from={f} to={t} />} /> },
      {
        path: 'fiscal/recapitulativo',
        label: '📋 Mapa recapitulativo',
        element: <WithPeriod title="📋 Mapa recapitulativo de vendas" render={(f, t) => <Recap from={f} to={t} />} />,
      },
      { path: 'fiscal/irc', label: '🏢 IRC', element: <Irc /> },
      { path: 'fiscal/retencoes', label: '✂️ Retenções na fonte', element: <Withholdings /> },
      { path: 'fiscal/impostos', label: '💶 Impostos a pagar', element: <TaxesPayable /> },
      { path: 'fiscal/calendario', label: '📅 Calendário fiscal', element: <FiscalCalendar key="c" /> },
      { path: 'fiscal/obrigacoes', label: '📤 Obrigações declarativas', element: <FiscalCalendar declarations key="d" /> },
      { path: 'fiscal/series/gestao', label: '🗃️ Gestão de séries', sub: '🔢 Séries documentais e ATCUD', element: <SeriesManagement /> },
      { path: 'fiscal/series/comunicacao', label: '📡 Comunicação de séries à AT', sub: '🔢 Séries documentais e ATCUD', element: <SeriesCommunication /> },
      { path: 'fiscal/series/codigos', label: '🔐 Códigos de validação', sub: '🔢 Séries documentais e ATCUD', element: <ValidationCodes /> },
      { path: 'fiscal/series/numeracao', label: '#️⃣ Numeração documental', sub: '🔢 Séries documentais e ATCUD', element: <DocumentNumbering /> },
      { path: 'fiscal/series/finalizacao', label: '🏁 Finalização de séries', sub: '🔢 Séries documentais e ATCUD', element: <SeriesFinalization /> },
      { path: 'fiscal/series/historico', label: '🗂️ Histórico de comunicações', sub: '🔢 Séries documentais e ATCUD', element: <SeriesHistory /> },
      { path: 'fiscal/certificacao', label: '🏅 Certificação AT', element: <Certification /> },
    ],
  },
  {
    label: '📋 Orçamentos e previsões',
    items: [
      { path: 'orcamentos/lista', label: '📋 Orçamento anual e mensal', element: <Budgets />, role: M },
      { path: 'orcamentos/controlo', label: '🎯 Real vs. orçamentado e forecast', element: <BudgetControl />, role: M },
      { path: 'orcamentos/cenarios', label: '🧪 Simulação de cenários', element: <Scenarios />, role: M },
    ],
  },
  {
    label: '🎛️ Controlo de gestão',
    items: [
      { path: 'gestao/centros', label: '🏷️ Centros de custo e de lucro', element: <CostCenters />, role: M },
      { path: 'gestao/rentabilidade', label: '💹 Rentabilidade por unidade', element: <Profitability />, role: M },
      { path: 'gestao/custos', label: '🧱 Custos fixos/variáveis e diretos/indiretos', element: <CostStructure />, role: M },
      { path: 'gestao/equilibrio', label: '⚖️ Ponto de equilíbrio', element: <BreakEven />, role: M },
    ],
  },
  {
    label: '🏗️ Ativos e património',
    items: [
      { path: 'ativos/imobilizado', label: '🏗️ Imobilizado e depreciações', element: <FixedAssets />, role: M },
      { path: 'ativos/viaturas', label: '🚚 Viaturas e equipamentos', element: <Vehicles />, role: M },
      { path: 'ativos/leasing', label: '📃 Leasing e renting', element: <Leases />, role: M },
      { path: 'ativos/capex', label: '📐 CAPEX', element: <Capex />, role: M },
    ],
  },
  {
    label: '🔍 Análises financeiras',
    items: [
      { path: 'analises/margens', label: '📊 Margens, EBITDA e EBIT', element: <Margins />, role: M },
      { path: 'analises/racios', label: '🧮 Liquidez, solvabilidade, endividamento e rentabilidade', element: <Ratios />, role: M },
      { path: 'analises/evolucao', label: '📉 Evolução de resultados', element: <Evolution />, role: M },
    ],
  },
];

/** Entradas do menu "Financeiro" */
export const FINANCE_MENU = [
  { to: '/financeiro', label: '📊 Dashboard financeiro', role: M },
  ...FINANCE.map((g) => {
    const children: MenuEntry[] = [];
    for (const i of g.items) {
      const e = { to: `/financeiro/${i.path}`, label: i.label, role: i.role };
      if (!i.sub) children.push(e);
      else {
        const s = children.find((c) => c.label === i.sub && c.children);
        if (s) s.children!.push(e);
        else children.push({ label: i.sub, children: [e] });
      }
    }
    return { label: g.label, children };
  }),
];

/** Endereços antigos → novos (mantém os filtros do endereço) */
const OLD: Record<string, string> = {
  '/vendas/pendentes': '/financeiro/receber/pendentes',
  '/vendas/conta-corrente': '/financeiro/receber/conta-corrente',
  '/vendas/encontro-contas': '/financeiro/receber/encontro-contas',
  '/compras/pendentes': '/financeiro/pagar/pendentes',
  '/compras/conta-corrente': '/financeiro/pagar/conta-corrente',
  '/compras/encontro-contas': '/financeiro/pagar/encontro-contas',
  '/compras/pagamentos': '/financeiro/pagar/pagamentos',
  '/analise/tesouraria': '/financeiro/tesouraria/analise',
  '/financeiro/fiscal/documental/series': '/financeiro/fiscal/series/gestao',
};
const TREASURY_TAB: Record<string, string> = { contas: 'contas', movimentos: 'movimentos', conciliacao: 'conciliacao', previsao: 'previsao' };

function Moved() {
  const { pathname, search } = useLocation();
  const sp = new URLSearchParams(search);
  if (pathname === '/tesouraria') {
    const tab = TREASURY_TAB[sp.get('tab') ?? 'contas'] ?? 'contas';
    sp.delete('tab');
    const rest = sp.toString();
    return <Navigate to={`/financeiro/tesouraria/${tab}${rest ? `?${rest}` : ''}`} replace />;
  }
  return <Navigate to={`${OLD[pathname] ?? '/financeiro'}${search}`} replace />;
}

export function financeRoutes() {
  return [
    <Route key="fin" path="financeiro" element={<FinanceDashboard />} />,
    ...FINANCE.flatMap((g) => g.items.map((i) => <Route key={i.path} path={`financeiro/${i.path}`} element={i.element} />)),
    ...[...Object.keys(OLD), '/tesouraria'].map((p) => <Route key={p} path={p.slice(1)} element={<Moved />} />),
  ];
}
