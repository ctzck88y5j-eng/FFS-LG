import { Navigate, Route, Routes } from 'react-router-dom';
import { CustomerOpenItems, SupplierOpenItems } from './pages/OpenItems';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { useAuth } from './lib/auth';
import { Agenda, Leads, Tasks } from './pages/Crm';
import { CustomerList, CustomerView } from './pages/Customers';
import { Dashboard } from './pages/Dashboard';
import { Corrections } from './pages/Corrections';
import { Hr } from './pages/Hr';
import { Products, Stock } from './pages/Inventory';
import { StockCountView } from './pages/StockCounts';
import { Rebates } from './pages/analytics/Rebates';
import { AccountStatement } from './pages/AccountStatement';
import { Netting } from './pages/Netting';
import { CrmAnalytics, ExecutiveAnalytics, HrAnalytics, LogisticsAnalytics, StockAnalytics, TreasuryAnalytics } from './pages/analytics/ModuleAnalytics';
import { PurchasesAnalytics } from './pages/analytics/PurchasesAnalytics';
import { SalesAnalytics } from './pages/analytics/SalesAnalytics';
import { Deliveries, Guides, Picking, PickingView } from './pages/Logistics';
import { DeliveryRoutes, DeliveryRouteView } from './pages/DeliveryRoutes';
import { CarrierOperator } from './pages/CarrierOperator';
import { Login } from './pages/Login';
import { PurchaseForm, PurchaseList, PurchaseView, Reorder, SupplierList, SupplierPayments, SupplierView } from './pages/Purchases';
import { Reports } from './pages/Reports';
import { DocumentForm, DocumentList, DocumentView, Receipts } from './pages/Sales';
import { Settings } from './pages/Settings';
import { Targets } from './pages/Targets';
import { Treasury } from './pages/Treasury';

export function App() {
  const { user, loading, company } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Login />;
  if (!company) return <div className="empty">Não tem acesso a nenhuma empresa. Peça acesso a um administrador.</div>;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="vendas/documentos" element={<DocumentList />} />
        <Route path="vendas/documentos/:id" element={<DocumentView />} />
        <Route path="vendas/novo" element={<DocumentForm key={location.search} />} />
        <Route path="vendas/recibos" element={<Receipts />} />
        <Route path="vendas/analise" element={<SalesAnalytics />} />
        <Route path="compras/analise" element={<PurchasesAnalytics />} />
        <Route path="compras/objetivos" element={<Targets key="p" kind="PURCHASE" />} />
        <Route path="vendas/objetivos" element={<Targets key="s" kind="SALES" />} />
        <Route path="analise/reposicoes" element={<Rebates />} />
        <Route path="analise/painel" element={<ExecutiveAnalytics />} />
        <Route path="analise/stocks" element={<StockAnalytics />} />
        <Route path="analise/tesouraria" element={<TreasuryAnalytics />} />
        <Route path="analise/crm" element={<CrmAnalytics />} />
        <Route path="analise/logistica" element={<LogisticsAnalytics />} />
        <Route path="analise/rh" element={<HrAnalytics />} />
        <Route path="vendas/pendentes" element={<CustomerOpenItems />} />
        <Route path="vendas/conta-corrente" element={<AccountStatement kind="customer" key="c" />} />
        <Route path="vendas/encontro-contas" element={<Netting />} />
        <Route path="compras/conta-corrente" element={<AccountStatement kind="supplier" key="s" />} />
        <Route path="compras/encontro-contas" element={<Netting />} />
        <Route path="clientes" element={<CustomerList />} />
        <Route path="clientes/:id" element={<CustomerView />} />
        <Route path="artigos" element={<Products />} />
        <Route path="stocks" element={<Stock />} />
        <Route path="stocks/inventario/:id" element={<StockCountView />} />
        <Route path="crm/agenda" element={<Agenda />} />
        <Route path="crm/prospetos" element={<Leads />} />
        <Route path="crm/pendentes" element={<Tasks />} />
        <Route path="compras/documentos" element={<PurchaseList />} />
        <Route path="compras/documentos/:id" element={<PurchaseView />} />
        <Route path="compras/novo" element={<PurchaseForm key={location.search} />} />
        <Route path="compras/pagamentos" element={<SupplierPayments />} />
        <Route path="compras/pendentes" element={<SupplierOpenItems />} />
        <Route path="compras/fornecedores" element={<SupplierList />} />
        <Route path="compras/fornecedores/:id" element={<SupplierView />} />
        <Route path="compras/sugestao" element={<Reorder />} />
        <Route path="logistica/picking" element={<Picking />} />
        <Route path="logistica/picking/:id" element={<PickingView />} />
        <Route path="logistica/mapas" element={<DeliveryRoutes />} />
        <Route path="logistica/mapas/:id" element={<DeliveryRouteView />} />
        <Route path="logistica/guias" element={<Guides />} />
        <Route path="logistica/entregas" element={<Deliveries />} />
        <Route path="logistica/operador" element={<CarrierOperator />} />
        <Route path="tesouraria" element={<Treasury />} />
        <Route path="rh" element={<Hr />} />
        <Route path="correcoes" element={<Corrections />} />
        <Route path="relatorios" element={<Reports />} />
        <Route path="configuracao" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Route>
    </Routes>
  );
}
