import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { ToastProvider } from './components/ui';
import { AuthProvider } from './lib/auth';
import './styles.css';
import { applyTheme } from './lib/theme';
import { installTabOrder } from './lib/tab-order';
import { onDataChanged } from './lib/api';

// depois de uma atualização do programa, uma janela aberta pode pedir ficheiros que já não existem:
// recarrega uma vez para ir buscar a versão nova (no máximo uma vez por minuto, para nunca entrar em ciclo)
window.addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem('erp.reloadAt') || 0);
  if (Date.now() - last > 60_000) {
    sessionStorage.setItem('erp.reloadAt', String(Date.now()));
    e.preventDefault();
    window.location.reload();
  }
});

applyTheme();

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: true } } });

// gravou-se noutra janela: volta a ler o que esta janela está a mostrar
onDataChanged(() => queryClient.invalidateQueries());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

installTabOrder();
