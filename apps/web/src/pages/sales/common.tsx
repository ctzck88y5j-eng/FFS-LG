import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { get } from '../../lib/api';
import { eur } from '../../lib/format';

/** Canais de venda */
export const CHANNELS: Array<[string, string]> = [
  ['HORECA', 'Horeca'],
  ['RETALHO', 'Retalho'],
  ['DISTRIBUICAO', 'Distribuição / grossista'],
  ['ONLINE', 'Online'],
  ['EXPORTACAO', 'Exportação'],
  ['INSTITUCIONAL', 'Institucional'],
];
export const channelName = (c?: string | null) => CHANNELS.find(([k]) => k === c)?.[1] ?? (c || '—');

/** Listas de referência do comercial (grupos, tabelas, territórios, vendedores), com cache partilhada */
export function useSalesRefs() {
  const opt = { staleTime: 60_000 };
  const groups = useQuery<any[]>({ queryKey: ['commercial', 'groups'], queryFn: () => get('/commercial/groups'), ...opt }).data ?? [];
  const priceLists = useQuery<any[]>({ queryKey: ['commercial', 'price-lists'], queryFn: () => get('/commercial/price-lists'), ...opt }).data ?? [];
  const territories = useQuery<any[]>({ queryKey: ['commercial', 'territories'], queryFn: () => get('/commercial/territories'), ...opt }).data ?? [];
  const salespeople = useQuery<any[]>({ queryKey: ['salespeople'], queryFn: () => get('/salespeople'), ...opt }).data ?? [];
  return { groups, priceLists, territories, salespeople };
}

/** <select> simples a partir de uma lista {id, name} */
export function RefSelect({
  items,
  value,
  onChange,
  empty = '—',
  label = (i: any) => i.name,
}: {
  items: any[];
  value: string | null | undefined;
  onChange: (v: string) => void;
  empty?: string;
  label?: (i: any) => string;
}) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {items.map((i) => (
        <option key={i.id} value={i.id}>
          {label(i)}
        </option>
      ))}
    </select>
  );
}

const LEVEL: Record<string, [string, string]> = { bad: ['🔴', 'error'], warn: ['🟠', 'warn'], info: ['🔵', 'info'] };

/** Lista de alertas clicáveis */
export function AlertList({
  items,
  empty,
}: {
  items: Array<{ level: string; area: string; title: string; detail?: string; count?: number; value?: number; link: string }>;
  empty: ReactNode;
}) {
  const nav = useNavigate();
  if (!items.length) return <div className="muted">{empty}</div>;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {items.map((a, i) => (
        <div
          key={i}
          className={`alert ${LEVEL[a.level]?.[1] ?? 'info'}`}
          style={{ margin: 0, cursor: 'pointer', display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}
          onClick={() => nav(a.link)}
        >
          <span aria-hidden>{LEVEL[a.level]?.[0]}</span>
          <strong style={{ minWidth: 110 }}>{a.area}</strong>
          <span style={{ flex: 1 }}>
            {a.title}
            {a.count != null && <strong> · {a.count}</strong>}
            {a.detail && <span className="muted small"> — {a.detail}</span>}
          </span>
          {a.value != null && <strong style={{ whiteSpace: 'nowrap' }}>{eur(a.value)}</strong>}
          <span className="muted">›</span>
        </div>
      ))}
    </div>
  );
}

/** Lê o corpo de um pedido com confirmação e motivo opcional */
export const ask = (text: string, def = '') => window.prompt(text, def);
