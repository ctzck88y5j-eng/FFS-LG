import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

/** Uma entrada pesquisável: onde fica (caminho no menu), para onde vai e palavras extra */
export type SearchEntry = { to: string; label: string; where: string; keys?: string };

// palavras que não ajudam a encontrar ("criar marcas" procura "marca")
const STOP = new Set(
  'criar cria novo nova novos novas adicionar acrescentar registar registo inserir fazer ver abrir consultar procurar onde editar alterar mudar gerir gestao lista listar de da do das dos o a os as e em para com um uma no na nos nas por que como ao aos'.split(
    ' ',
  ),
);

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .trim();
// singular simples: marcas→marca, fornecedores→fornecedor, armazéns→armazem, operações→operacao
function stem(w: string) {
  if (w.length > 4 && w.endsWith('oes')) w = w.slice(0, -3) + 'ao';
  else if (w.length > 4 && w.endsWith('ens')) w = w.slice(0, -3) + 'em';
  else if (w.length > 5 && /[rz]es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s')) w = w.slice(0, -1);
  return w;
}

function words(s: string) {
  return norm(s).split(/\s+/).filter(Boolean).map(stem);
}

// a palavra começa pela pesquisa (ou o contrário, para palavras com 4+ letras: transporte/transportes)
const pre = (w: string, t: string) => w.startsWith(t) || (w.length >= 4 && t.startsWith(w));

/** Pontuação: todas as palavras da pesquisa têm de aparecer (no início de uma palavra) */
function score(e: { lw: string[]; kw: string[]; ww: string[] }, q: string[]) {
  let s = 0;
  for (const t of q) {
    if (e.lw.some((w) => w === t)) s += 10;
    else if (e.lw.some((w) => pre(w, t))) s += 6;
    else if (e.kw.some((w) => pre(w, t))) s += 4;
    else if (e.ww.some((w) => pre(w, t))) s += 2;
    else return 0;
  }
  return s - e.lw.length * 0.1;
}

export function MenuSearch({ entries }: { entries: SearchEntry[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const nav = useNavigate();

  const index = useMemo(() => entries.map((e) => ({ e, lw: words(e.label), kw: words(e.keys ?? ''), ww: words(e.where) })), [entries]);
  const terms = useMemo(() => {
    const all = words(q);
    const useful = all.filter((w) => !STOP.has(w));
    return useful.length ? useful : all;
  }, [q]);
  // «criar», «novo», «nova»…: os atalhos de criação vêm primeiro
  const wantsNew = /\b(criar|cria|nov[ao]s?|adicionar|emitir|registar|inserir)\b/.test(norm(q));
  const results = useMemo(() => {
    if (!terms.length) return [];
    const seen = new Set<string>();
    return index
      .map((x) => {
        const sc = score(x, terms);
        return { e: x.e, s: sc > 0 && wantsNew && /➕|\bnov[ao]s?\b/i.test(x.e.label) ? sc + 8 : sc };
      })
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .filter((x) => (seen.has(x.e.to) ? false : (seen.add(x.e.to), true)))
      .slice(0, 12)
      .map((x) => x.e);
  }, [index, terms, wantsNew]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    if (open) setTimeout(() => input.current?.focus(), 0);
    const out = (e: Event) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
      // Ctrl+K / ⌘K abre a pesquisa
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener('pointerdown', out);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', out);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  const go = (e?: SearchEntry) => {
    if (!e) return;
    setOpen(false);
    setQ('');
    nav(e.to);
  };

  return (
    <div className="menu-search" ref={box}>
      <button type="button" className="appbar-config search-btn" title="Procurar (Ctrl+K)" aria-label="Procurar" aria-expanded={open} onClick={() => setOpen(!open)}>
        🔍<span> Procurar</span>
      </button>
      {open && (
        <div className="search-pop" role="dialog" aria-label="Procurar no programa">
          <input
            ref={input}
            type="search"
            value={q}
            placeholder="O que procura? Ex.: criar marcas, nova fatura, armazéns…"
            autoComplete="off"
            enterKeyHint="go"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === 'Enter') go(results[sel]);
            }}
          />
          {q.trim() && (
            <ul className="search-results" role="listbox">
              {results.length ? (
                results.map((r, i) => (
                  <li key={r.to + r.label} role="option" aria-selected={i === sel}>
                    <button type="button" className={i === sel ? 'sel' : ''} onPointerEnter={() => setSel(i)} onClick={() => go(r)}>
                      <span className="search-label">{r.label}</span>
                      <small>{r.where}</small>
                    </button>
                  </li>
                ))
              ) : (
                <li className="search-none">Nada encontrado. Experimente outra palavra (ex.: «marca» em vez de «marcas comerciais»).</li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
