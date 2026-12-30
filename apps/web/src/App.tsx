import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { useAuth } from './lib/auth';
import { financeRoutes } from './pages/finance';
import { Login } from './pages/Login';
import { InviteAccept } from './pages/Invite';
import { execRoutes } from './pages/executive';
import { hrRoutes } from './pages/hr';
import { logisticsRoutes } from './pages/logistics';
import { purchasingRoutes } from './pages/purchasing';
import { salesRoutes } from './pages/sales';
import { lazyNamed } from './lib/lazy';

const mCustomers = () => import('./pages/Customers');
const CustomerList = lazyNamed(mCustomers, 'CustomerList');
const CustomerView = lazyNamed(mCustomers, 'CustomerView');
const mDashboard = () => import('./pages/Dashboard');
const Dashboard = lazyNamed(mDashboard, 'Dashboard');
const mCorrections = () => import('./pages/Corrections');
const Corrections = lazyNamed(mCorrections, 'Corrections');
const mHr = () => import('./pages/Hr');
const Hr = lazyNamed(mHr, 'Hr');
const mInventory = () => import('./pages/Inventory');
const Products = lazyNamed(mInventory, 'Products');
const Stock = lazyNamed(mInventory, 'Stock');
const mStockCounts = () => import('./pages/StockCounts');
const StockCountView = lazyNamed(mStockCounts, 'StockCountView');
const mRebates = () => import('./pages/analytics/Rebates');
const Rebates = lazyNamed(mRebates, 'Rebates');
const mExtractors = () => import('./pages/analytics/Extractors');
const Extractors = lazyNamed(mExtractors, 'Extractors');
const mPartnerActions = () => import('./pages/analytics/PartnerActions');
const PartnerActions = lazyNamed(mPartnerActions, 'PartnerActions');
const mPartnerSummary = () => import('./pages/analytics/PartnerSummary');
const PartnerSummary = lazyNamed(mPartnerSummary, 'PartnerSummary');
const mModuleAnalytics = () => import('./pages/analytics/ModuleAnalytics');
const CrmAnalytics = lazyNamed(mModuleAnalytics, 'CrmAnalytics');
const ExecutiveAnalytics = lazyNamed(mModuleAnalytics, 'ExecutiveAnalytics');
const HrAnalytics = lazyNamed(mModuleAnalytics, 'HrAnalytics');
const LogisticsAnalytics = lazyNamed(mModuleAnalytics, 'LogisticsAnalytics');
const StockAnalytics = lazyNamed(mModuleAnalytics, 'StockAnalytics');
const mPurchasesAnalytics = () => import('./pages/analytics/PurchasesAnalytics');
const PurchasesAnalytics = lazyNamed(mPurchasesAnalytics, 'PurchasesAnalytics');
const mLogistics = () => import('./pages/Logistics');
const Deliveries = lazyNamed(mLogistics, 'Deliveries');
const Guides = lazyNamed(mLogistics, 'Guides');
const PickingView = lazyNamed(mLogistics, 'PickingView');
const mOutbound = () => import('./pages/logistics/Outbound');
const WmsPicking = lazyNamed(mOutbound, 'WmsPicking');
const mDeliveryRoutes = () => import('./pages/DeliveryRoutes');
const DeliveryRoutes = lazyNamed(mDeliveryRoutes, 'DeliveryRoutes');
const DeliveryRouteView = lazyNamed(mDeliveryRoutes, 'DeliveryRouteView');
const mCarrierOperator = () => import('./pages/CarrierOperator');
const CarrierOperator = lazyNamed(mCarrierOperator, 'CarrierOperator');
const mPurchases = () => import('./pages/Purchases');
const PurchaseForm = lazyNamed(mPurchases, 'PurchaseForm');
const PurchaseView = lazyNamed(mPurchases, 'PurchaseView');
const SupplierView = lazyNamed(mPurchases, 'SupplierView');
const mReports = () => import('./pages/Reports');
const Reports = lazyNamed(mReports, 'Reports');
const mSales = () => import('./pages/Sales');
const DocumentForm = lazyNamed(mSales, 'DocumentForm');
const DocumentList = lazyNamed(mSales, 'DocumentList');
const DocumentView = lazyNamed(mSales, 'DocumentView');
const Receipts = lazyNamed(mSales, 'Receipts');
const mPlatform = () => import('./pages/Platform');
const Platform = lazyNamed(mPlatform, 'Platform');
const mSettings = () => import('./pages/Settings');
const Settings = lazyNamed(mSettings, 'Settings');

export function App() {
  const { user, loading, company, companies, selectCompany, logout } = useAuth();
  // ligação de convite: página pública, mesmo com outra sessão aberta
  const invite = /^\/convite\/([\w-]+)$/.exec(window.location.pathname);
  if (invite) return <InviteAccept token={invite[1]} />;
  if (loading) return <Loading />;
  if (!user) return <Login />;
  if (!company && user.isPlatformAdmin)
    return (
      <div className="page-solo">
        <Platform />
      </div>
    );
  if (!company) return <div className="empty">Não tem acesso a nenhuma empresa. Peça um convite ao administrador da sua empresa.</div>;
  if (company.status === 'SUSPENDED' && !user.isPlatformAdmin) {
    const others = companies.filter((c) => c.id !== company.id && c.status !== 'SUSPENDED');
    return (
      <div className="login">
        <div className="card">
          <h2>Empresa suspensa</h2>
          <p>
            O acesso a <b>{company.name}</b> está suspenso{company.suspendedReason ? `: ${company.suspendedReason}` : ''}. Os dados estão guardados. Contacte o fornecedor do
            programa.
          </p>
          {others.length > 0 && (
            <select onChange={(e) => e.target.value && selectCompany(e.target.value)} defaultValue="">
              <option value="">Mudar para outra empresa…</option>
              {others.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <button className="btn mt" onClick={logout}>
            Sair
          </button>
        </div>
      </div>
    );
  }
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="vendas/documentos" element={<DocumentList />} />
        <Route path="vendas/documentos/:id" element={<DocumentView />} />
        <Route path="vendas/novo" element={<DocumentForm key={location.search} />} />
        <Route path="vendas/recibos" element={<Receipts />} />
        <Route path="compras/analise" element={<PurchasesAnalytics />} />
        <Route path="analise/parceiros/reposicoes" element={<Rebates />} />
        <Route path="analise/parceiros/extratores" element={<Extractors />} />
        <Route path="analise/parceiros/acoes" element={<PartnerActions />} />
        <Route path="analise/parceiros/resumo" element={<PartnerSummary />} />
        <Route path="analise/reposicoes" element={<Navigate to="/analise/parceiros/reposicoes" replace />} />
        <Route path="analise/painel" element={<ExecutiveAnalytics />} />
        <Route path="analise/stocks" element={<StockAnalytics />} />
        <Route path="analise/crm" element={<CrmAnalytics />} />
        <Route path="analise/logistica" element={<LogisticsAnalytics />} />
        <Route path="analise/rh" element={<HrAnalytics />} />
        <Route path="clientes" element={<CustomerList />} />
        <Route path="clientes/:id" element={<CustomerView />} />
        <Route path="artigos" element={<Products />} />
        <Route path="stocks" element={<Stock />} />
        <Route path="stocks/inventario/:id" element={<StockCountView />} />
        <Route path="compras/documentos/:id" element={<PurchaseView />} />
        <Route path="compras/novo" element={<PurchaseForm key={location.search} />} />
        <Route path="compras/fornecedores/:id" element={<SupplierView />} />
        <Route path="logistica/picking" element={<WmsPicking />} />
        <Route path="logistica/picking-wms" element={<Navigate to="/logistica/picking" replace />} />
        <Route path="logistica/picking/:id" element={<PickingView />} />
        <Route path="logistica/mapas" element={<DeliveryRoutes />} />
        <Route path="logistica/mapas/:id" element={<DeliveryRouteView />} />
        <Route path="logistica/guias" element={<Guides />} />
        <Route path="logistica/entregas" element={<Deliveries />} />
        <Route path="logistica/operador" element={<CarrierOperator />} />
        <Route path="rh" element={<Hr />} />
        {hrRoutes()}
        {execRoutes()}
        {financeRoutes()}
        {logisticsRoutes()}
        {purchasingRoutes()}
        {salesRoutes()}
        <Route path="correcoes" element={<Corrections />} />
        <Route path="relatorios" element={<Reports />} />
        <Route path="configuracao" element={<Settings />} />
        <Route path="plataforma" element={<Platform />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Route>
    </Routes>
  );
}
