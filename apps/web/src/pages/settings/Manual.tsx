import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { MANUAL, type ManualBlock, type ManualModule } from './manual-content';

const VERSION = 'Versão 1.0 · dezembro de 2026';

function Block({ b, links }: { b: ManualBlock; links: boolean }) {
  if (typeof b === 'string') return <p>{b}</p>;
  if ('steps' in b)
    return (
      <ol className="manual-steps">
        {b.steps.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
    );
  if ('items' in b)
    return (
      <ul>
        {b.items.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
    );
  if ('tip' in b) return <div className="manual-note tip">💡 {b.tip}</div>;
  if ('warn' in b) return <div className="manual-note warn">⚠️ {b.warn}</div>;
  return (
    <p className="manual-path">
      📍 {b.path}
      {links && b.to && (
        <>
          {' '}
          · <Link to={b.to}>Abrir</Link>
        </>
      )}
    </p>
  );
}

function ModuleBody({ m, links, numbered }: { m: ManualModule; links: boolean; numbered?: number }) {
  return (
    <article className="manual-module" id={`manual-${m.id}`}>
      <h2>
        {numbered ? `${numbered}. ` : ''}
        {m.icon} {m.title}
      </h2>
      <p className="manual-intro">{m.intro}</p>
      {m.sections.map((s, i) => (
        <section key={s.id} id={`manual-${m.id}-${s.id}`}>
          <h3>
            {numbered ? `${numbered}.${i + 1} ` : ''}
            {s.title}
          </h3>
          {s.blocks.map((b, k) => (
            <Block key={k} b={b} links={links} />
          ))}
        </section>
      ))}
    </article>
  );
}

/** Conteúdo só para impressão, colocado diretamente no body */
function PrintView({ modules, company }: { modules: ManualModule[]; company?: string }) {
  const all = modules.length === MANUAL.length;
  return createPortal(
    <div className="manual-print">
      <div className="manual-cover">
        <img className="manual-cover-logo" src="/logo-1024.png?v=3" alt="To Mate" />
        <h1>To Mate</h1>
        <p className="manual-cover-sub">Manual de instruções{all ? '' : ` · ${modules.map((m) => m.title).join(', ')}`}</p>
        {company && <p>{company}</p>}
        <p className="manual-cover-ver">{VERSION}</p>
      </div>
      {all && (
        <div className="manual-toc">
          <h2>Índice</h2>
          <ol>
            {modules.map((m) => (
              <li key={m.id}>
                {m.icon} {m.title}
                <ol>
                  {m.sections.map((s) => (
                    <li key={s.id}>{s.title}</li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        </div>
      )}
      {modules.map((m) => (
        <ModuleBody key={m.id} m={m} links={false} numbered={MANUAL.indexOf(m) + 1} />
      ))}
    </div>,
    document.body,
  );
}

export function ManualTab({ company }: { company?: string }) {
  const [params, setParams] = useSearchParams();
  const current = MANUAL.find((m) => m.id === params.get('m')) ?? MANUAL[0];
  const [q, setQ] = useState('');
  const [printing, setPrinting] = useState<ManualModule[] | null>(null);

  const open = (id: string) => {
    const p = new URLSearchParams(params);
    p.set('m', id);
    setParams(p, { replace: true });
    setQ('');
    window.scrollTo({ top: 0 });
  };

  // impressão: monta o conteúdo, imprime e limpa
  useEffect(() => {
    if (!printing) return;
    document.body.classList.add('printing-manual');
    const done = () => {
      document.body.classList.remove('printing-manual');
      setPrinting(null);
    };
    window.addEventListener('afterprint', done, { once: true });
    const t = setTimeout(() => window.print(), 150);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', done);
      document.body.classList.remove('printing-manual');
    };
  }, [printing]);

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 3) return null;
    const text = (b: ManualBlock): string =>
      typeof b === 'string' ? b : 'steps' in b ? b.steps.join(' ') : 'items' in b ? b.items.join(' ') : 'tip' in b ? b.tip : 'warn' in b ? b.warn : b.path;
    return MANUAL.flatMap((m) => m.sections.filter((s) => (s.title + ' ' + s.blocks.map(text).join(' ')).toLowerCase().includes(t)).map((s) => ({ m, s })));
  }, [q]);

  return (
    <div className="manual">
      <aside className="manual-nav no-print">
        <input className="input" placeholder="Pesquisar no manual…" value={q} onChange={(e) => setQ(e.target.value)} />
        <nav>
          {MANUAL.map((m) => (
            <button key={m.id} className={`manual-nav-item${m.id === current.id && !results ? ' active' : ''}`} onClick={() => open(m.id)}>
              <span>{m.icon}</span> {m.title}
            </button>
          ))}
        </nav>
        <div className="manual-print-btns">
          <button className="btn" onClick={() => setPrinting([current])}>
            🖨️ Imprimir este módulo
          </button>
          <button className="btn secondary" onClick={() => setPrinting(MANUAL)}>
            📘 Imprimir manual completo
          </button>
        </div>
        <p className="muted small">Na janela de impressão pode escolher «Guardar como PDF». {VERSION}.</p>
      </aside>

      <div className="manual-content">
        {results ? (
          <>
            <h2>Resultados para «{q}»</h2>
            {!results.length && <p className="muted">Sem resultados.</p>}
            {results.map(({ m, s }) => (
              <button
                key={m.id + s.id}
                className="manual-result"
                onClick={() => {
                  open(m.id);
                  setTimeout(() => document.getElementById(`manual-${m.id}-${s.id}`)?.scrollIntoView({ behavior: 'smooth' }), 80);
                }}
              >
                <strong>{s.title}</strong>
                <span className="muted">
                  {m.icon} {m.title}
                </span>
              </button>
            ))}
          </>
        ) : (
          <>
            <div className="manual-toc-inline">
              {current.sections.map((s) => (
                <a
                  key={s.id}
                  href={`#manual-${current.id}-${s.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(`manual-${current.id}-${s.id}`)?.scrollIntoView({ behavior: 'smooth' });
                  }}
                >
                  {s.title}
                </a>
              ))}
            </div>
            <ModuleBody m={current} links />
            <div className="manual-pager no-print">
              {MANUAL.indexOf(current) > 0 && (
                <button className="btn secondary" onClick={() => open(MANUAL[MANUAL.indexOf(current) - 1].id)}>
                  ← {MANUAL[MANUAL.indexOf(current) - 1].title}
                </button>
              )}
              <span />
              {MANUAL.indexOf(current) < MANUAL.length - 1 && (
                <button className="btn secondary" onClick={() => open(MANUAL[MANUAL.indexOf(current) + 1].id)}>
                  {MANUAL[MANUAL.indexOf(current) + 1].title} →
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {printing && <PrintView modules={printing} company={company} />}
    </div>
  );
}
