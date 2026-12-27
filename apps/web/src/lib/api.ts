/** Cliente HTTP da API (token e empresa ativa guardados no navegador). */
const BASE = '/api';

export const session = {
  get token() {
    return localStorage.getItem('erp.token');
  },
  set token(v: string | null) {
    if (v) localStorage.setItem('erp.token', v);
    else localStorage.removeItem('erp.token');
  },
  // A empresa ativa é de cada janela/separador (sessionStorage), para poder trabalhar em várias janelas,
  // até em empresas diferentes, sem uma mudar a outra. A última escolhida serve de ponto de partida às janelas novas.
  get companyId() {
    return sessionStorage.getItem('erp.company') ?? localStorage.getItem('erp.company');
  },
  set companyId(v: string | null) {
    if (v) {
      sessionStorage.setItem('erp.company', v);
      localStorage.setItem('erp.company', v);
    } else {
      sessionStorage.removeItem('erp.company');
      localStorage.removeItem('erp.company');
    }
  },
};

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function headers(json = true): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h['Content-Type'] = 'application/json';
  if (session.token) h.Authorization = `Bearer ${session.token}`;
  if (session.companyId) h['X-Company-Id'] = session.companyId;
  return h;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(BASE + path, { method: opts.method ?? 'GET', headers: headers(), body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const text = await res.text();
  let data: any = null;
  let parsed = true;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    parsed = false; // resposta que não é JSON (ex.: página de erro 502 do servidor durante uma atualização)
  }
  if (res.ok && !parsed) throw new ApiError('Resposta inválida do servidor. Tente outra vez dentro de momentos.', res.status);
  if (!res.ok) {
    if (res.status === 401) {
      session.token = null;
      window.dispatchEvent(new Event('erp:logout'));
    }
    const msg = !parsed
      ? res.status >= 500
        ? 'O servidor está indisponível de momento (a atualizar ou a reiniciar). Tente outra vez dentro de um minuto.'
        : res.statusText || `Erro ${res.status}`
      : Array.isArray(data?.message)
        ? data.message.join('; ')
        : (data?.message ?? res.statusText);
    throw new ApiError(msg, res.status);
  }
  if (opts.method && opts.method !== 'GET') announceChange();
  return data as T;
}

/**
 * Várias janelas do programa: o que se grava numa fica logo efetivo nas outras.
 * Cada gravação avisa as outras janelas, que voltam a ler os dados que estão a mostrar.
 */
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('erp-dados') : null;
function announceChange() {
  channel?.postMessage({ at: Date.now() });
  window.dispatchEvent(new Event('erp:changed'));
}
export function onDataChanged(fn: () => void) {
  const h = () => fn();
  channel?.addEventListener('message', h);
  return () => channel?.removeEventListener('message', h);
}

export const get = <T = any>(path: string) => api<T>(path);
export const post = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body ?? {} });
export const put = <T = any>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const del = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });

/** Abre (PDF) ou descarrega (SAF-T) um ficheiro autenticado. */
export async function openFile(path: string, download?: string) {
  // Safari (iPad/iPhone) só deixa abrir um separador no momento do toque: abre-se já e preenche-se depois
  const win = download ? null : window.open('', '_blank');
  const res = await fetch(BASE + path, { headers: headers(false) }).catch((e) => {
    win?.close();
    throw e;
  });
  if (!res.ok) {
    win?.close();
    const t = await res.text();
    let msg = res.statusText;
    try {
      msg = JSON.parse(t).message;
    } catch {
      /* texto simples */
    }
    throw new ApiError(msg, res.status);
  }
  const url = URL.createObjectURL(await res.blob());
  if (download) {
    const a = document.createElement('a');
    a.href = url;
    a.download = download;
    a.click();
  } else if (win) win.location.href = url;
  else window.location.assign(url);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return p.length ? '?' + p.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&') : '';
};

/** iPad/iPhone: o Safari não imprime PDF dentro de uma moldura; abre-se o PDF e imprime-se pelo botão Partilhar. */
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Envia um PDF autenticado diretamente para a janela de impressão (escolha da impressora). */
export async function printFile(path: string) {
  if (isIOS()) return openFile(path);
  const res = await fetch(BASE + path, { headers: headers(false) });
  if (!res.ok) throw new ApiError(res.statusText, res.status);
  const url = URL.createObjectURL(await res.blob());
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, '_blank');
    }
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 120_000);
  };
  document.body.appendChild(frame);
}
