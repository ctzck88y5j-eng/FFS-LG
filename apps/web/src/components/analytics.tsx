import { type ReactNode, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { dmy, today } from '../lib/format';
import { PrintPage, useToast } from './ui';
import { useAuth } from '../lib/auth';

/** Períodos rápidos das análises */
export const PRESETS: Array<[string, string]> = [
  ['mes', 'Este mês'],
  ['mes-ant', 'Mês anterior'],
  ['trim', 'Este trimestre'],
  ['ano', 'Este ano (até hoje)'],
  ['ano-ant', 'Ano anterior'],
  ['12m', 'Últimos 12 meses'],
  ['90d', 'Últimos 90 dias'],
  ['30d', 'Últimos 30 dias'],
  ['custom', 'Personalizado…'],
];

const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

export function presetRange(p: string): [string, string] {
  const t = today();
  const y = Number(t.slice(0, 4));
  const m = Number(t.slice(5, 7));
  switch (p) {
    case 'mes':
      return [t.slice(0, 8) + '01', t];
    case 'mes-ant': {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      return [`${py}-${String(pm).padStart(2, '0')}-01`, lastDay(py, pm)];
    }
    case 'trim': {
      const qm = Math.floor((m - 1) / 3) * 3 + 1;
      return [`${y}-${String(qm).padStart(2, '0')}-01`, t];
    }
    case 'ano-ant':
      return [`${y - 1}-01-01`, `${y - 1}-12-31`];
    case '12m': {
      const sy = m === 12 ? y : y - 1;
      const sm = m === 12 ? 1 : m + 1;
      return [`${sy}-${String(sm).padStart(2, '0')}-01`, t];
    }
    case '90d':
      return [addDays(t, -89), t];
    case '30d':
      return [addDays(t, -29), t];
    default:
      return [`${y}-01-01`, t];
  }
}

/** Estado das análises no endereço (período, comparação e filtros) — permite partilhar e voltar atrás */
export function useAnalyticsParams<K extends string>(filterKeys: readonly K[]) {
  const [sp, setSp] = useSearchParams();
  const preset = sp.get('p') ?? 'ano';
  const [pf, pt] = presetRange(preset);
  const from = preset === 'custom' ? (sp.get('from') ?? pf) : pf;
  const to = preset === 'custom' ? (sp.get('to') ?? pt) : pt;
  const compare = (sp.get('cmp') as 'yoy' | 'prev' | 'none') ?? 'yoy';
  const filters = useMemo(() => Object.fromEntries(filterKeys.map((k) => [k, sp.get(k) ?? ''])) as Record<K, string>, [sp, filterKeys]);
  const labels = useMemo(() => Object.fromEntries(filterKeys.map((k) => [k, sp.get(`${k}_l`) ?? ''])) as Record<K, string>, [sp, filterKeys]);
  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v == null || v === '') next.delete(k);
      else next.set(k, v);
    }
    setSp(next, { replace: true });
  };
  const setFilter = (k: K, id: string | null, label?: string) => update({ [k]: id, [`${k}_l`]: id ? (label ?? '') : null });
  const toggleFilter = (k: K, id: string, label?: string) => setFilter(k, filters[k] === id ? null : id, label);
  const query = { from, to, compare, ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) } as Record<string, string>;
  return { preset, from, to, compare, filters, labels, update, setFilter, toggleFilter, query, tab: sp.get('tab') ?? '' };
}
export type AnalyticsParams<K extends string> = ReturnType<typeof useAnalyticsParams<K>>;

export const CMP_LABEL: Record<string, string> = { yoy: 'período homólogo', prev: 'período anterior', none: 'sem comparação' };

/** Barra de período + comparação + filtros ativos */
export function PeriodBar<K extends string>({
  a,
  names,
  children,
  title,
  noCompare,
}: {
  a: AnalyticsParams<K>;
  names?: Partial<Record<K, string>>;
  children?: ReactNode;
  title?: string;
  noCompare?: boolean;
}) {
  const active = (Object.keys(a.filters) as K[]).filter((k) => a.filters[k]);
  return (
    <div className="card an-bar">
      <label>
        Período
        <select
          value={a.preset}
          onChange={(e) =>
            a.update({ p: e.target.value === 'ano' ? null : e.target.value, from: e.target.value === 'custom' ? a.from : null, to: e.target.value === 'custom' ? a.to : null })
          }
          aria-label="Período"
        >
          {PRESETS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
      {a.preset === 'custom' ? (
        <>
          <label>
            De
            <input type="date" value={a.from} onChange={(e) => a.update({ from: e.target.value })} />
          </label>
          <label>
            Até
            <input type="date" value={a.to} onChange={(e) => a.update({ to: e.target.value })} />
          </label>
        </>
      ) : (
        <span className="muted small" style={{ paddingBottom: 8 }}>
          {dmy(a.from)} a {dmy(a.to)}
        </span>
      )}
      {!noCompare && (
        <label>
          Comparar com
          <select value={a.compare} onChange={(e) => a.update({ cmp: e.target.value === 'yoy' ? null : e.target.value })} aria-label="Comparar com">
            <option value="yoy">Período homólogo (ano anterior)</option>
            <option value="prev">Período anterior</option>
          </select>
        </label>
      )}
      {children}
      <span className="grow" />
      <div className="no-print row" style={{ gap: 6 }}>
        <ExcelAll title={title} />
        <PrintPage title={title} />
      </div>
      {active.length > 0 && (
        <div className="an-chips" style={{ flexBasis: '100%' }}>
          <span className="muted small">Filtros:</span>
          {active.map((k) => (
            <span key={k} className="an-chip">
              {names?.[k] ?? k}: <strong>{a.labels[k] || a.filters[k]}</strong>
              <button onClick={() => a.setFilter(k, null)} aria-label={`Remover filtro ${names?.[k] ?? k}`}>
                ×
              </button>
            </span>
          ))}
          <button
            className="btn small ghost"
            onClick={() =>
              a.update(
                Object.fromEntries(
                  active.flatMap((k) => [
                    [k, null],
                    [`${k}_l`, null],
                  ]),
                ),
              )
            }
          >
            Limpar filtros
          </button>
        </div>
      )}
    </div>
  );
}

export function SectionTitle({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="an-section-title">
      <h2>{title}</h2>
      {sub && <span className="muted small">{sub}</span>}
      <span className="grow" />
      {children}
    </div>
  );
}

/** Pequenos textos automáticos com as conclusões principais */
export function Insights({ items }: { items: Array<{ icon: string; text: ReactNode } | null | false | undefined> }) {
  const list = items.filter(Boolean) as Array<{ icon: string; text: ReactNode }>;
  if (!list.length) return null;
  return (
    <div className="insights">
      {list.map((i, k) => (
        <div key={k} className="insight">
          <span className="ico" aria-hidden>
            {i.icon}
          </span>
          <span>{i.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Seletor simples para filtros de dimensão */
export function DimSelect({
  label,
  value,
  options,
  onChange,
  all = 'Todos',
}: {
  label: string;
  value: string;
  options: Array<{ id: string; name: string }>;
  onChange: (id: string, name: string) => void;
  all?: string;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value, options.find((o) => o.id === e.target.value)?.name ?? '')} aria-label={label}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Exporta a análise que está aberta (indicadores, dados de todos os gráficos e tabelas) para um livro Excel, uma folha por quadro */
export function ExcelAll({ title }: { title?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const { rights } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!rights.export) return null;
  const go = async () => {
    setBusy(true);
    try {
      const { readPage, toExcelBook } = await import('../lib/exportTable');
      const root = (ref.current?.closest('.main') as HTMLElement | null) ?? document.body;
      const sheets = readPage(root);
      if (!sheets.length) throw new Error('Não há dados para exportar');
      await toExcelBook(sheets, title || document.title);
      toast(`Excel com ${sheets.length} folhas`);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button ref={ref} type="button" className="btn small" disabled={busy} onClick={go} title="Exportar esta análise completa para Excel (uma folha por quadro)">
      {busy ? '…' : '⤓'} Excel
    </button>
  );
}
