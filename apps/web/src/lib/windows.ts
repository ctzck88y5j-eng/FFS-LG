import { useEffect, useState } from 'react';

/**
 * Numera as janelas abertas do programa (W1, W2, ...) para se saber em qual se está.
 * Cada janela anuncia-se no localStorage a cada 2 s; as que deixam de se anunciar saem da lista.
 * O número fica guardado na janela (sessionStorage) para não mudar ao recarregar.
 */
type Entry = { n: number; started: number; ts: number; page?: string };
const KEY = 'erp.janelas';
const ME = Math.random().toString(36).slice(2) + Date.now().toString(36);
const STARTED = Date.now();
const ALIVE_MS = 6000;

function read(): Record<string, Entry> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}

function live(all: Record<string, Entry>) {
  const now = Date.now();
  return Object.fromEntries(Object.entries(all).filter(([id, e]) => id === ME || now - e.ts < ALIVE_MS));
}

let myNo = 0;

/** write=false: só lê a lista (resposta a um aviso de outra janela, para não ficarem a responder umas às outras) */
function beat(write = true): { n: number; count: number; list: { n: number; page: string }[] } {
  const all = live(read());
  const others = Object.entries(all).filter(([id]) => id !== ME);
  // o número é de quem o tem há mais tempo
  const taken = (n: number) => others.some(([id, e]) => e.n === n && (e.started < STARTED || (e.started === STARTED && id < ME)));
  const before = myNo;
  if (!myNo) myNo = Number(sessionStorage.getItem('erp.janela')) || 0;
  // uma janela aberta a partir de outra herda o sessionStorage: se o número já está em uso por uma janela mais antiga, escolhe outro
  if (!myNo || taken(myNo)) {
    let n = 1;
    while (others.some(([, e]) => e.n === n)) n++;
    myNo = n;
  }
  sessionStorage.setItem('erp.janela', String(myNo));
  // nome da janela: permite que as outras a tragam para a frente com window.open('', nome)
  if (window.name !== `erp-w${myNo}`) window.name = `erp-w${myNo}`;
  const page = (document.querySelector('.page-head h1')?.textContent ?? '').trim().slice(0, 60);
  all[ME] = { n: myNo, started: STARTED, ts: Date.now(), page };
  if (write || myNo !== before) {
    try {
      localStorage.setItem(KEY, JSON.stringify(all));
    } catch {
      /* sem armazenamento: fica sem numeração */
    }
  }
  const list = Object.values(all)
    .map((e) => ({ n: e.n, page: e.page ?? '' }))
    .sort((a, b) => a.n - b.n);
  return { n: myNo, count: list.length, list };
}

function leave() {
  const all = read();
  delete all[ME];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* ignora */
  }
}

/** Número desta janela e quantas janelas do programa estão abertas. */
export function useWindowNo() {
  const [st, setSt] = useState(() => beat());
  useEffect(() => {
    const tick = (write = true) =>
      setSt((p) => {
        const s = beat(write);
        return JSON.stringify(s) === JSON.stringify(p) ? p : s;
      });
    const iv = window.setInterval(() => tick(), 2000);
    const onStorage = (e: StorageEvent) => e.key === KEY && tick(false);
    const onMsg = (e: MessageEvent) => e.data?.focus === myNo && window.focus();
    focusChannel?.addEventListener('message', onMsg);
    window.addEventListener('storage', onStorage);
    window.addEventListener('pagehide', leave);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pagehide', leave);
      focusChannel?.removeEventListener('message', onMsg);
    };
  }, []);
  return st;
}

const focusChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('erp-janelas') : null;

/** Salta para a janela n (W1, W2, ...). */
export function goToWindow(n: number) {
  if (n === myNo) return;
  const name = `erp-w${n}`;
  let w: Window | null = null;
  try {
    w = window.open('', name);
  } catch {
    w = null;
  }
  let blank = false;
  try {
    blank = !!w && w.location.href === 'about:blank';
  } catch {
    blank = false;
  }
  if (w && !blank) {
    w.focus();
    return;
  }
  // a janela não é alcançável por nome (foi aberta à parte): fecha a vazia e pede-lhe que venha para a frente
  if (w && blank) w.close();
  focusChannel?.postMessage({ focus: n });
}
