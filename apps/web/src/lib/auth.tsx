import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { get, post, session } from './api';

export interface CompanyRef {
  id: string;
  name: string;
  taxId: string;
  role: 'ADMIN' | 'MANAGER' | 'USER';
  isSandbox?: boolean;
  sandboxOfId?: string | null;
}
interface AuthState {
  user: { id: string; name: string; email: string } | null;
  companies: CompanyRef[];
  company: CompanyRef | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: Record<string, string>) => Promise<void>;
  logout: () => void;
  selectCompany: (id: string) => void;
  reload: () => Promise<void>;
  can: (role: 'ADMIN' | 'MANAGER') => boolean;
}

const Ctx = createContext<AuthState>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [user, setUser] = useState<AuthState['user']>(null);
  const [companies, setCompanies] = useState<CompanyRef[]>([]);
  const [companyId, setCompanyId] = useState<string | null>(session.companyId);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!session.token) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await get('/auth/me');
      setUser(me.user);
      setCompanies(me.companies);
      const keep = me.companies.find((c: CompanyRef) => c.id === session.companyId) ?? me.companies[0];
      session.companyId = keep?.id ?? null;
      setCompanyId(keep?.id ?? null);
    } catch {
      session.token = null;
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    const onLogout = () => setUser(null);
    window.addEventListener('erp:logout', onLogout);
    return () => window.removeEventListener('erp:logout', onLogout);
  }, [reload]);

  const company = companies.find((c) => c.id === companyId) ?? null;
  const rank = { USER: 1, MANAGER: 2, ADMIN: 3 };

  const value: AuthState = {
    user,
    companies,
    company,
    loading,
    login: async (email, password) => {
      const r = await post('/auth/login', { email, password });
      session.token = r.token;
      await reload();
    },
    register: async (data) => {
      const r = await post('/auth/register', data);
      session.token = r.token;
      await reload();
    },
    logout: () => {
      session.token = null;
      session.companyId = null;
      qc.clear();
      setUser(null);
    },
    selectCompany: (id) => {
      session.companyId = id;
      setCompanyId(id);
      qc.clear();
    },
    reload,
    can: (role) => !!company && rank[company.role] >= rank[role],
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
