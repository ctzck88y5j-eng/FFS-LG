import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Field } from '../../components/ui';
import { get, qs } from '../../lib/api';
import { dmy, qty, toDate } from '../../lib/format';

/** Pedido GET ao WMS com cache por endereço e parâmetros */
export function useWms<T = any>(path: string, params: Record<string, string | number | boolean | undefined | null> = {}, enabled = true) {
  return useQuery<T>({ queryKey: ['wms', path, params], queryFn: () => get<T>(path + qs(params)), enabled });
}

/** Invalida todas as consultas do WMS (depois de uma operação) */
export function useWmsRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['wms'] });
}

export function useWarehouses() {
  return useWms<any[]>('/wms/warehouses').data ?? [];
}

export function WhSelect({ value, onChange, all = true, label = 'Armazém' }: { value: string; onChange: (v: string) => void; all?: boolean; label?: string }) {
  const whs = useWarehouses();
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {all && <option value="">Todos</option>}
        {whs.map((w) => (
          <option key={w.id} value={w.id}>
            {w.code} · {w.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Barra de filtros (cartão em linha) */
export function Bar({ children }: { children: ReactNode }) {
  return (
    <div className="card row" style={{ marginBottom: 16, gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
      {children}
    </div>
  );
}

const COLORS: Record<string, string> = {
  // receções
  PREVISTA: '',
  AGENDADA: 'blue',
  DESCARGA: 'orange',
  CONFERIDA: 'teal',
  QUALIDADE: 'orange',
  ARRUMACAO: 'blue',
  FECHADA: 'green',
  ANULADA: 'red',
  // tarefas
  PENDENTE: 'orange',
  ATRIBUIDA: 'blue',
  CURSO: 'teal',
  CONCLUIDA: 'green',
  // transferências / expedições
  PREPARACAO: 'orange',
  TRANSITO: 'blue',
  RECEBIDA: 'green',
  PLANEADA: '',
  CARGA: 'orange',
  CARREGADA: 'teal',
  EXPEDIDA: 'green',
  // devoluções
  ABERTA: 'orange',
  INSPECAO: 'blue',
  // parque
  PARQUE: 'orange',
  CAIS: 'teal',
  SAIU: 'green',
  FALTOU: 'red',
  // lotes / equipamentos
  LIBERADO: 'green',
  QUARENTENA: 'orange',
  BLOQUEADO: 'red',
  DISPONIVEL: 'green',
  USO: 'blue',
  AVARIA: 'red',
  MANUTENCAO: 'orange',
  INATIVO: '',
  // alertas
  CRITICO: 'red',
  ALTO: 'orange',
  MEDIO: 'blue',
  BAIXO: '',
  RUTURA: 'red',
  URGENTE: 'red',
  NORMAL: '',
};
const LABELS: Record<string, string> = {
  PREVISTA: 'Prevista',
  AGENDADA: 'Agendada',
  DESCARGA: 'Em descarga',
  CONFERIDA: 'Conferida',
  QUALIDADE: 'Controlo de qualidade',
  ARRUMACAO: 'Em arrumação',
  FECHADA: 'Fechada',
  ANULADA: 'Anulada',
  PENDENTE: 'Por atribuir',
  ATRIBUIDA: 'Atribuída',
  CURSO: 'Em curso',
  CONCLUIDA: 'Concluída',
  PREPARACAO: 'Em preparação',
  TRANSITO: 'Em trânsito',
  RECEBIDA: 'Recebida',
  PLANEADA: 'Planeada',
  CARGA: 'Em carga',
  CARREGADA: 'Carregada',
  EXPEDIDA: 'Expedida',
  ABERTA: 'Aberta',
  INSPECAO: 'Em inspeção',
  PARQUE: 'No parque',
  CAIS: 'No cais',
  SAIU: 'Saiu',
  FALTOU: 'Faltou',
  LIBERADO: 'Liberado',
  QUARENTENA: 'Quarentena',
  BLOQUEADO: 'Bloqueado',
  DISPONIVEL: 'Disponível',
  USO: 'Em uso',
  AVARIA: 'Avariado',
  MANUTENCAO: 'Em manutenção',
  INATIVO: 'Inativo',
  CRITICO: 'Crítico',
  ALTO: 'Alto',
  MEDIO: 'Médio',
  BAIXO: 'Baixo',
};
export const stLabel = (s?: string | null) => LABELS[s ?? ''] ?? s ?? '';
export const St = ({ s }: { s?: string | null }) => (s ? <Badge value={s} label={stLabel(s)} color={COLORS[s] ?? ''} /> : null);

export const TASK_KINDS: Record<string, string> = {
  ARRUMACAO: '📥 Arrumação',
  PICKING: '🛒 Picking',
  REPOSICAO: '🔁 Reposição',
  CONTAGEM: '🔢 Contagem',
  CARGA: '🚛 Carga',
  DESCARGA: '📦 Descarga',
  CONFERENCIA: '✅ Conferência',
  EMBALAGEM: '🎁 Embalagem',
  MOVIMENTO: '↔️ Movimento',
  OUTRA: '📝 Outra',
};
export const ZONE_TYPES: Record<string, string> = {
  RECECAO: 'Receção',
  RESERVA: 'Reserva (paletes)',
  PICKING: 'Picking',
  EXPEDICAO: 'Expedição',
  QUARENTENA: 'Quarentena',
  DEVOLUCOES: 'Devoluções',
  FRIO: 'Frio',
};
export const MOVE_KINDS: Record<string, string> = {
  ENTRADA: 'Entrada',
  SAIDA: 'Saída',
  ARRUMACAO: 'Arrumação',
  MOVIMENTO: 'Movimento',
  REPOSICAO: 'Reposição',
  CROSSDOCK: 'Cross-docking',
  QUARENTENA: 'Quarentena',
  ABATE: 'Abate',
  REINTEGRACAO: 'Reintegração',
  AJUSTE: 'Ajuste',
};

export const q2 = (v: unknown) => (v == null ? '—' : qty(v));
export const d2 = (v?: string | null) => (v ? dmy(String(v).slice(0, 10)) : '—');
export const hm = (v?: string | null) => (v ? toDate(v).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const mins = (v?: number | null) => (v == null ? '—' : v >= 60 ? `${Math.floor(v / 60)} h ${v % 60} min` : `${v} min`);

/** Lista de alertas do WMS (com nível) */
export function WmsAlerts({ items, empty = 'Sem alertas. 👍' }: { items: any[]; empty?: string }) {
  const nav = useNavigate();
  if (!items.length) return <div className="muted">{empty}</div>;
  const icon: Record<string, string> = { CRITICO: '🔴', ALTO: '🟠', MEDIO: '🔵', BAIXO: '⚪' };
  const cls: Record<string, string> = { CRITICO: 'error', ALTO: 'warn', MEDIO: 'info', BAIXO: 'info' };
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {items.map((a, i) => (
        <div
          key={i}
          className={`alert ${cls[a.level] ?? 'info'}`}
          style={{ margin: 0, cursor: a.link ? 'pointer' : undefined, display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}
          onClick={() => a.link && nav(a.link)}
        >
          <span aria-hidden>{icon[a.level] ?? '🔵'}</span>
          <span style={{ flex: 1 }}>
            <strong>{a.title}</strong>
            {a.detail && <span className="muted small"> — {a.detail}</span>}
          </span>
          {a.link && <span className="muted">›</span>}
        </div>
      ))}
    </div>
  );
}

/** Pequena barra de percentagem */
export function PctBar({ value, warn = 80, bad = 95 }: { value: number | null | undefined; warn?: number; bad?: number }) {
  if (value == null) return <span className="muted">—</span>;
  const color = value >= bad ? '#c62828' : value >= warn ? '#f2a600' : 'var(--primary)';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 90 }}>
      <span style={{ flex: 1, height: 6, background: 'var(--line)', borderRadius: 3, overflow: 'hidden', minWidth: 50 }}>
        <span style={{ display: 'block', width: `${Math.min(100, Math.max(0, value))}%`, height: '100%', background: color }} />
      </span>
      <span className="small">{value.toLocaleString('pt-PT', { maximumFractionDigits: 1 })}%</span>
    </span>
  );
}
