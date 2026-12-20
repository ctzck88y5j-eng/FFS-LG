import { type ReactNode, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, qs } from '../../lib/api';
import { eur, today } from '../../lib/format';
import { Field, PageHead } from '../../components/ui';

export const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const n = (v: unknown) => Number(v) || 0;
export const thisYear = () => Number(today().slice(0, 4));

/** Valor com sinal: negativo a vermelho */
export const Money = ({ v, strong }: { v: unknown; strong?: boolean }) => {
  const x = Math.round(n(v) * 100) / 100 || 0;
  const s = <span style={{ color: x < 0 ? 'var(--red)' : undefined, whiteSpace: 'nowrap' }}>{eur(x)}</span>;
  return strong ? <strong>{s}</strong> : s;
};
export const pctTxt = (v: number | null | undefined, d = 1) => (v == null ? '—' : `${v.toLocaleString('pt-PT', { maximumFractionDigits: d, minimumFractionDigits: d })}%`);
export const numTxt = (v: number | null | undefined, d = 2) => (v == null ? '—' : v.toLocaleString('pt-PT', { maximumFractionDigits: d, minimumFractionDigits: d }));
export const change = (a: number, b: number) => (b ? ((a - b) / Math.abs(b)) * 100 : null);
export const Change = ({ cur, prev, invert }: { cur: number; prev: number; invert?: boolean }) => {
  const c = change(cur, prev);
  if (c == null) return <span className="muted">—</span>;
  const good = invert ? c <= 0 : c >= 0;
  return <span style={{ color: good ? 'var(--green, #2e7d32)' : 'var(--red)' }}>{`${c >= 0 ? '+' : ''}${pctTxt(c)}`}</span>;
};

/** Título + subtítulo de uma página do Financeiro */
export function FinHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <PageHead title={title} sub={sub}>
      {children}
    </PageHead>
  );
}

export function YearSelect({ value, onChange, back = 3, ahead = 1 }: { value: number; onChange: (y: number) => void; back?: number; ahead?: number }) {
  const y = thisYear();
  const years: number[] = [];
  for (let k = y + ahead; k >= y - back; k--) years.push(k);
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label="Ano">
      {years.map((k) => (
        <option key={k}>{k}</option>
      ))}
    </select>
  );
}

/** Intervalo de datas (por omissão: início do ano até hoje) */
export function usePeriod(initialFrom?: string) {
  const [from, setFrom] = useState(initialFrom ?? `${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today());
  const bar = (
    <div className="card row" style={{ marginBottom: 16, gap: 12, flexWrap: 'wrap' }}>
      <Field label="De">
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <Field label="Até">
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </Field>
      <div className="row" style={{ gap: 6, alignSelf: 'flex-end' }}>
        {[
          ['Este mês', `${today().slice(0, 7)}-01`, today()],
          ['Este ano', `${today().slice(0, 4)}-01-01`, today()],
          ['Ano anterior', `${thisYear() - 1}-01-01`, `${thisYear() - 1}-12-31`],
        ].map(([l, f, t]) => (
          <button
            key={l}
            className={`btn small${from === f && to === t ? ' primary' : ''}`}
            onClick={() => {
              setFrom(f);
              setTo(t);
            }}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
  return { from, to, setFrom, setTo, bar };
}

export function useFin<T = any>(path: string, params: Record<string, string | number | boolean | undefined | null> = {}, enabled = true) {
  return useQuery({ queryKey: ['fin', path, params], queryFn: () => get<T>(path + qs(params)), enabled });
}

/** Tabela simples de linhas fixas (rótulo, valores) */
export function KeyTable({ rows, head }: { rows: Array<[ReactNode, ...ReactNode[]] | null | false>; head?: ReactNode[] }) {
  return (
    <div className="table-wrap">
      <table>
        {head && (
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i} className={i ? 'num' : ''}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.filter(Boolean).map((r, i) => (
            <tr key={i}>
              {(r as ReactNode[]).map((c, k) => (
                <td key={k} className={k ? 'num' : ''}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const Note = ({ children }: { children: ReactNode }) => (
  <div className="alert info" style={{ marginBottom: 16 }}>
    {children}
  </div>
);
