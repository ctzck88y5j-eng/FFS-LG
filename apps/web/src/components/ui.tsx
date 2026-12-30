import { useLocation, useNavigate } from 'react-router-dom';
import { backTarget } from '../lib/trail';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { get, openFile, printFile, qs } from '../lib/api';
import { eur, qty } from '../lib/format';
import { useAuth } from '../lib/auth';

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
    async <T,>(fn: () => Promise<T>, ok?: string | ((r: T) => string)): Promise<T | undefined> => {
      setBusy(true);
      try {
        const r = await fn();
        const msg = typeof ok === 'function' ? ok(r) : ok;
        if (msg) toast(msg);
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
/** Botão «Voltar»: regressa ao ecrã anterior do MESMO menu (só aparece quando há um) */
export function BackButton() {
  const nav = useNavigate();
  const { pathname, search } = useLocation();
  const target = backTarget(pathname, pathname + search);
  if (!target) return null;
  return (
    <button type="button" className="btn small back-btn" onClick={() => nav(target)} aria-label="Voltar ao ecrã anterior">
      ← Voltar
    </button>
  );
}

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <BackButton />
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
  // iPad/iPhone: com o teclado aberto a janela visível encolhe; o modal acompanha para os botões não ficarem escondidos
  const [vvh, setVvh] = useState<number | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const upd = () => setVvh(Math.round(vv.height));
    upd();
    vv.addEventListener('resize', upd);
    return () => vv.removeEventListener('resize', upd);
  }, []);
  return (
    <div
      className="overlay"
      style={vvh ? ({ '--vvh': `${vvh}px`, top: window.visualViewport?.offsetTop ?? 0 } as CSSProperties) : undefined}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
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
  display,
}: ComboProps<T> & {
  endpoint: string;
  label: (t: T) => string;
  extra?: (t: T) => ReactNode;
  params?: Record<string, string | undefined>;
  group?: (t: T) => string;
  /** texto da caixa fechada (por omissão, o mesmo da lista) */
  display?: (t: T) => string;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // A lista abre por cima de tudo (fora da tabela), para não ficar cortada nem escondida
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number; up: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const below = vh - r.bottom - 8;
      const up = below < 200 && r.top > below;
      const width = Math.min(Math.max(r.width, 420), window.innerWidth - 16);
      setPos({
        left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
        top: up ? r.top - 2 : r.bottom + 2,
        width,
        maxHeight: Math.min(320, (up ? r.top : below) - 8),
        up,
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
    };
  }, [open]);
  const { data = [] } = useQuery<T[]>({ queryKey: [endpoint, q, params], queryFn: () => get(endpoint + qs({ q, ...params })), enabled: open, placeholderData: (prev) => prev });
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && !listRef.current?.contains(e.target as Node) && setOpen(false);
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
        value={open ? q : value ? (display ?? label)(value) : ''}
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
      {open &&
        pos &&
        createPortal(
          <div
            ref={listRef}
            className="combo-list floating"
            style={{
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
              ...(pos.up ? { top: 'auto', bottom: window.innerHeight - pos.top } : { top: pos.top, bottom: 'auto' }),
            }}
          >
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
          </div>,
          document.body,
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
  /** Peso bruto por unidade (kg) */
  weightKg?: string;
  /** Unidades alternativas (caixa, palete…) com a correspondência à unidade base */
  units?: { unit: string; name?: string; factor: string; barcode?: string }[];
  saleUnit?: string;
  purchaseUnit?: string;
  /** Histórico de compras do cliente escolhido (últimos 12 meses) */
  history?: { count: number; lastDate?: string; lastQty?: string; lastPrice?: string } | null;
}
const ddmm = (iso?: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
/** Artigos: a pesquisa filtra a cada letra; com cliente, os que ele compra aparecem primeiro. */
/** Unidades em que o artigo pode ser vendido/comprado: a base (fator 1) e as alternativas */
export function unitOptions(p?: Pick<ProductRef, 'unit' | 'units'> | null) {
  if (!p) return [];
  return [{ unit: p.unit, name: '', factor: 1 }, ...(p.units ?? []).map((u) => ({ unit: u.unit, name: u.name ?? '', factor: Number(u.factor) || 1 }))];
}
export const factorOf = (p: Pick<ProductRef, 'unit' | 'units'> | null | undefined, unit: string) => unitOptions(p).find((u) => u.unit === unit)?.factor ?? 1;

/** Escolha da unidade da linha (só aparece quando o artigo tem mais do que uma) */
export function UnitSelect({ product, value, onChange }: { product?: ProductRef | null; value: string; onChange: (unit: string, factor: number, prevFactor: number) => void }) {
  const opts = unitOptions(product);
  if (opts.length < 2) return <span className="muted">{value}</span>;
  return (
    <select aria-label="Unidade" value={value} onChange={(e) => onChange(e.target.value, factorOf(product, e.target.value), factorOf(product, value))} style={{ minWidth: 64 }}>
      {opts.map((u) => (
        <option key={u.unit} value={u.unit} title={u.name}>
          {u.unit}
          {u.factor !== 1 ? ` (${u.factor.toLocaleString('pt-PT')} ${product!.unit})` : ''}
        </option>
      ))}
    </select>
  );
}

export function ProductPicker(p: ComboProps<ProductRef> & { customerId?: string; codeOnly?: boolean; filters?: { partnerId?: string; brandId?: string; familyId?: string } }) {
  const { customerId, codeOnly, filters, ...rest } = p;
  const f = Object.fromEntries(Object.entries(filters ?? {}).filter(([, v]) => v));
  const params = customerId || Object.keys(f).length ? { ...(customerId ? { customerId } : {}), ...f } : undefined;
  return (
    <Combo<ProductRef>
      {...rest}
      endpoint="/products"
      params={params}
      group={customerId ? (x) => (x.history ? 'Este cliente costuma comprar' : 'Outros artigos') : undefined}
      label={(x) => `${x.code} · ${x.description}`}
      display={codeOnly ? (x) => x.code : undefined}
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
  exportTitle,
  noExport,
}: {
  rows: T[] | undefined;
  columns: Array<{ h: string; r: (t: T) => ReactNode; num?: boolean; w?: number }>;
  onRow?: (t: T) => void;
  rowClass?: (t: T) => string;
  empty?: string;
  footer?: ReactNode;
  /** título do ficheiro exportado (por omissão, o título da página) */
  exportTitle?: string;
  noExport?: boolean;
}) {
  if (!rows) return <Loading />;
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <Exportable title={exportTitle} disabled={noExport}>
      <div className="table-wrap">
        <table className="dt">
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
                  <td key={c.h} className={c.num ? 'num' : ''} data-label={c.h}>
                    {c.r(t)}
                  </td>
                ))}
              </tr>
            ))}
            {footer}
          </tbody>
        </table>
      </div>
    </Exportable>
  );
}

/** Botões "Excel" e "PDF" por cima de uma tabela: exportam o que está no ecrã (filtros e ordenação incluídos). */
export function Exportable({ title, children, disabled }: { title?: string; children: ReactNode; disabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const [busy, setBusy] = useState<'' | 'xlsx' | 'pdf'>('');
  const { rights } = useAuth();
  if (disabled || !rights.export) return <>{children}</>;
  const go = async (kind: 'xlsx' | 'pdf') => {
    if (!ref.current) return;
    setBusy(kind);
    try {
      const { readTable, toExcel, toPdf } = await import('../lib/exportTable');
      const d = readTable(ref.current, title);
      if (!d || !d.rows.length) throw new Error('Não há linhas para exportar');
      await (kind === 'xlsx' ? toExcel(d) : toPdf(d));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  return (
    <div ref={ref} className="exportable">
      <div className="export-bar no-print">
        <button type="button" className="export-btn" disabled={!!busy} onClick={() => go('xlsx')} title="Exportar para Excel">
          {busy === 'xlsx' ? '…' : '⤓'} Excel
        </button>
        <button type="button" className="export-btn" disabled={!!busy} onClick={() => go('pdf')} title="Exportar para PDF">
          {busy === 'pdf' ? '…' : '⤓'} PDF
        </button>
      </div>
      {children}
    </div>
  );
}

/** Par de botões para documentos em PDF: imprimir (escolhe a impressora) ou guardar o PDF. */
export function PrintPdf({ path, fileName, label = 'Imprimir', small, onDone }: { path: string; fileName: string; label?: string; small?: boolean; onDone?: () => void }) {
  const { run } = useAction();
  const cls = `btn${small ? ' small' : ''}`;
  return (
    <>
      <button type="button" className={cls} onClick={(e) => (e.stopPropagation(), run(async () => (await printFile(path), onDone?.())))} title="Imprimir numa impressora">
        🖨 {label}
      </button>
      <button type="button" className={cls} onClick={(e) => (e.stopPropagation(), run(async () => (await openFile(path, fileName), onDone?.())))} title="Guardar em PDF">
        ⤓ PDF
      </button>
    </>
  );
}

/** Imprimir a página (impressoras) ou guardar as tabelas da página em PDF. */
export function PrintPage({ title }: { title?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const pdf = async () => {
    setBusy(true);
    try {
      const { pagePdf } = await import('../lib/exportTable');
      await pagePdf(document.querySelector('main') ?? document.body, title);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="btn" onClick={() => window.print()}>
        🖨 Imprimir
      </button>
      <button type="button" className="btn" disabled={busy} onClick={pdf}>
        {busy ? '…' : '⤓'} PDF
      </button>
    </>
  );
}
