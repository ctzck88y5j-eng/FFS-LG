import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, qs } from '../lib/api';
import { eur, qty } from '../lib/format';

// ───────────── Avisos ─────────────
type Toast = { id: number; text: string; error?: boolean };
const ToastCtx = createContext<(text: string, error?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, error = false) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, text, error }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), error ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-wrap" role="status">
        {items.map((t) => (
          <div key={t.id} className={`toast${t.error ? ' error' : ''}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Executa uma ação assíncrona mostrando sucesso/erro. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const r = await fn();
        if (ok) toast(ok);
        return r;
      } catch (e) {
        toast((e as Error).message, true);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { run, busy };
}

// ───────────── Estrutura ─────────────
export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<[T, string]>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, label]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'active' : ''} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="btn icon" onClick={onClose} aria-label="Fechar">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`field ${className ?? ''}`}>
      {label}
      {children}
    </label>
  );
}

export function Empty({ children = 'Sem registos.' }: { children?: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Loading() {
  return <div className="empty">A carregar…</div>;
}

const STATUS_COLORS: Record<string, string> = {
  N: 'green',
  A: 'red',
  F: 'blue',
  PENDING: 'orange',
  IN_TRANSIT: 'blue',
  DELIVERED: 'green',
  FAILED: 'red',
  DRAFT: 'orange',
  CLOSED: 'blue',
  PAID: 'green',
  Rutura: 'red',
  'Falta próxima': 'orange',
  'Abaixo do mínimo': 'orange',
  Excesso: 'purple',
  Parado: '',
  OK: 'green',
  Novo: 'blue',
  Contactado: 'teal',
  'Em negociação': 'orange',
  Convertido: 'green',
  Perdido: 'red',
};
export function Badge({ value, label, color }: { value?: string; label?: string; color?: string }) {
  return <span className={`badge ${color ?? STATUS_COLORS[value ?? ''] ?? ''}`}>{label ?? value}</span>;
}

/** Formulário controlado simples */
export function useForm<T extends Record<string, any>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const bind = (k: keyof T) => ({
    value: (values[k] ?? '') as string,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setValues((v) => ({ ...v, [k]: e.target.value })),
  });
  const check = (k: keyof T) => ({ checked: !!values[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [k]: e.target.checked })) });
  return { values, setValues, bind, check, set: (k: keyof T, v: unknown) => setValues((x) => ({ ...x, [k]: v })) };
}

// ───────────── Pesquisa de clientes e artigos ─────────────
interface ComboProps<T> {
  value: T | null;
  onChange: (v: T | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
}

function Combo<T extends { id: string }>({
  value,
  onChange,
  placeholder,
  autoFocus,
  endpoint,
  label,
  extra,
  params,
  group,
}: ComboProps<T> & { endpoint: string; label: (t: T) => string; extra?: (t: T) => ReactNode; params?: Record<string, string | undefined>; group?: (t: T) => string }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const { data = [] } = useQuery<T[]>({ queryKey: [endpoint, q, params], queryFn: () => get(endpoint + qs({ q, ...params })), enabled: open, placeholderData: (prev) => prev });
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const choose = (t: T) => {
    onChange(t);
    setOpen(false);
    setQ('');
  };
  const list = data.slice(0, 50);
  return (
    <div className="combo" ref={ref}>
      <input
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={open ? q : value ? label(value) : ''}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setHl(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setHl((h) => Math.min(h + 1, list.length - 1));
          else if (e.key === 'ArrowUp') setHl((h) => Math.max(h - 1, 0));
          else if (e.key === 'Enter' && list[hl]) {
            e.preventDefault();
            choose(list[hl]);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && (
        <div className="combo-list">
          {list.length === 0 && <div className="combo-item muted">Sem resultados</div>}
          {list.map((t, i) => (
            <div key={t.id}>
              {group && (i === 0 || group(list[i - 1]) !== group(t)) && <div className="combo-group">{group(t)}</div>}
              <div className={`combo-item${i === hl ? ' hl' : ''}`} onMouseDown={() => choose(t)} onMouseEnter={() => setHl(i)}>
                <span>{label(t)}</span>
                {extra && <span className="muted small">{extra(t)}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface CustomerRef {
  id: string;
  code: string;
  name: string;
  taxId: string;
  city: string;
  salespersonId: string | null;
  defaultDiscountPct: string;
}
export function CustomerPicker(p: ComboProps<CustomerRef>) {
  return <Combo<CustomerRef> {...p} endpoint="/customers" label={(c) => `${c.name}`} extra={(c) => `${c.taxId === '999999990' ? 'Consumidor final' : c.taxId} · ${c.city}`} />;
}

export interface SupplierRef {
  id: string;
  code: string;
  name: string;
  taxId: string;
  city: string;
  paymentTermsDays: number;
}
export function SupplierPicker(p: ComboProps<SupplierRef>) {
  return <Combo<SupplierRef> {...p} endpoint="/suppliers" label={(c) => c.name} extra={(c) => `${c.taxId || 'sem NIF'} · ${c.city}`} />;
}

export interface ProductRef {
  id: string;
  code: string;
  description: string;
  price: string;
  unit: string;
  taxPercentage: string;
  taxRateId: string;
  trackStock: boolean;
  stock: string;
  exemptionCode: string | null;
  /** Histórico de compras do cliente escolhido (últimos 12 meses) */
  history?: { count: number; lastDate?: string; lastQty?: string; lastPrice?: string } | null;
}
const ddmm = (iso?: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
/** Artigos: a pesquisa filtra a cada letra; com cliente, os que ele compra aparecem primeiro. */
export function ProductPicker(p: ComboProps<ProductRef> & { customerId?: string }) {
  const { customerId, ...rest } = p;
  return (
    <Combo<ProductRef>
      {...rest}
      endpoint="/products"
      params={customerId ? { customerId } : undefined}
      group={customerId ? (x) => (x.history ? 'Este cliente costuma comprar' : 'Outros artigos') : undefined}
      label={(x) => `${x.code} · ${x.description}`}
      extra={(x) =>
        x.history
          ? `últ. ${ddmm(x.history.lastDate)}: ${qty(x.history.lastQty)} × ${eur(x.history.lastPrice)}${x.trackStock ? ` · stock ${qty(x.stock)}` : ''}`
          : `${eur(x.price)}${x.trackStock ? ` · stock ${qty(x.stock)}` : ''}`
      }
    />
  );
}

/** Tabela genérica com linhas clicáveis */
export function DataTable<T>({
  rows,
  columns,
  onRow,
  rowClass,
  empty,
  footer,
}: {
  rows: T[] | undefined;
  columns: Array<{ h: string; r: (t: T) => ReactNode; num?: boolean; w?: number }>;
  onRow?: (t: T) => void;
  rowClass?: (t: T) => string;
  empty?: string;
  footer?: ReactNode;
}) {
  if (!rows) return <Loading />;
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.h} className={c.num ? 'num' : ''} style={c.w ? { width: c.w } : undefined}>
                {c.h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((t, i) => (
            <tr key={(t as { id?: string }).id ?? i} className={`${onRow ? 'click' : ''} ${rowClass?.(t) ?? ''}`} onClick={onRow ? () => onRow(t) : undefined}>
              {columns.map((c) => (
                <td key={c.h} className={c.num ? 'num' : ''}>
                  {c.r(t)}
                </td>
              ))}
            </tr>
          ))}
          {footer}
        </tbody>
      </table>
    </div>
  );
}
