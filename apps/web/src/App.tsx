import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { useAuth } from './lib/auth';
import { Agenda, Leads, Tasks } from './pages/Crm';
import { CustomerList, CustomerView } from './pages/Customers';
import { Dashboard } from './pages/Dashboard';
import { Products, Stock } from './pages/Inventory';
import { Login } from './pages/Login';
import { Reports } from './pages/Reports';
import { DocumentForm, DocumentList, DocumentView, Receipts } from './pages/Sales';
import { Settings } from './pages/Settings';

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
        <Route path="clientes" element={<CustomerList />} />
        <Route path="clientes/:id" element={<CustomerView />} />
        <Route path="artigos" element={<Products />} />
        <Route path="stocks" element={<Stock />} />
        <Route path="crm/agenda" element={<Agenda />} />
        <Route path="crm/prospetos" element={<Leads />} />
        <Route path="crm/pendentes" element={<Tasks />} />
        <Route path="relatorios" element={<Reports />} />
        <Route path="configuracao" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Route>
    </Routes>
  );
}
