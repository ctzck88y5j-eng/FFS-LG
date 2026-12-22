import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Badge, Field } from '../../../components/ui';
import { get, qs } from '../../../lib/api';
import { dmy, toDate } from '../../../lib/format';

/** Pedido GET ao TMS com cache por endereço e parâmetros */
export function useTms<T = any>(path: string, params: Record<string, string | number | boolean | undefined | null> = {}, enabled = true) {
  return useQuery<T>({ queryKey: ['tms', path, params], queryFn: () => get<T>(path + qs(params)), enabled });
}

/** Invalida todas as consultas do TMS (e da logística, que partilha viaturas e guias) */
export function useTmsRefresh() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['tms'] });
    qc.invalidateQueries({ queryKey: ['wms'] });
  };
}

export const useVehicles = () => useTms<any[]>('/tms/fleet/vehicles').data ?? [];
export const useDrivers = () => useTms<any[]>('/tms/fleet/drivers').data ?? [];
export const useCarriers = () => useQuery<any[]>({ queryKey: ['/carriers'], queryFn: () => get('/carriers') }).data ?? [];
export const useZones = () => useTms<any[]>('/tms/settings/zones').data ?? [];

export const ORDER_KINDS: Record<string, string> = {
  ENTREGA: 'Entrega a cliente',
  RECOLHA: 'Recolha em fornecedor',
  TRANSFERENCIA: 'Transferência entre armazéns',
  DEVOLUCAO: 'Devolução de cliente',
  EMBALAGENS: 'Recolha de embalagens / paletes',
};
export const KIND_ICON: Record<string, string> = { ENTREGA: '📦', RECOLHA: '🏭', TRANSFERENCIA: '🔄', DEVOLUCAO: '↩️', EMBALAGENS: '🪵' };

const LABELS: Record<string, string> = {
  PENDENTE: 'Pendente',
  PLANEADA: 'Planeada',
  ATRIBUIDA: 'Atribuída',
  CARREGADA: 'Carregada',
  EXECUCAO: 'Em execução',
  CONCLUIDA: 'Concluída',
  ENTREGUE: 'Entregue',
  PARCIAL: 'Entrega parcial',
  RECUSADA: 'Recusada',
  FALHADA: 'Falhada',
  ANULADA: 'Anulada',
  DISPONIVEL: 'Disponível',
  ROTA: 'Em rota',
  OFICINA: 'Na oficina',
  INATIVO: 'Inativo',
  ATIVA: 'Ativa',
  EM_UTILIZACAO: 'Em utilização',
  MANUTENCAO: 'Manutenção',
  IMOBILIZADA: 'Imobilizada',
  ABATIDA: 'Abatida',
  FOLGA: 'Folga',
  FERIAS: 'Férias',
  BAIXA: 'Baixa',
  ABERTO: 'Aberto',
  ADJUDICADO: 'Adjudicado',
  FECHADO: 'Fechado',
  RECEBIDA: 'Recebida',
  CONFERIDA: 'Conferida',
  DIVERGENTE: 'Divergente',
  RECLAMADA: 'Reclamada',
  LIQUIDADA: 'Liquidada',
};
const COLORS: Record<string, string> = {
  PENDENTE: 'orange',
  PLANEADA: 'blue',
  ATRIBUIDA: 'blue',
  CARREGADA: 'blue',
  EXECUCAO: 'purple',
  CONCLUIDA: 'green',
  ENTREGUE: 'green',
  PARCIAL: 'orange',
  RECUSADA: 'red',
  FALHADA: 'red',
  ANULADA: 'grey',
  DISPONIVEL: 'green',
  ROTA: 'purple',
  OFICINA: 'red',
  INATIVO: 'grey',
  ATIVA: 'blue',
  EM_UTILIZACAO: 'purple',
  MANUTENCAO: 'orange',
  IMOBILIZADA: 'red',
  ABATIDA: 'grey',
  FOLGA: 'grey',
  FERIAS: 'grey',
  BAIXA: 'red',
  ABERTO: 'orange',
  ADJUDICADO: 'green',
  FECHADO: 'grey',
  RECEBIDA: 'blue',
  CONFERIDA: 'green',
  DIVERGENTE: 'red',
  RECLAMADA: 'orange',
  LIQUIDADA: 'green',
};
export const tLabel = (s?: string | null) => LABELS[s ?? ''] ?? s ?? '';
export const TSt = ({ s }: { s?: string | null }) => (s ? <Badge value={s} label={tLabel(s)} color={COLORS[s] ?? ''} /> : null);

export const INCIDENTS: Record<string, string> = {
  DANO: 'Mercadoria danificada',
  FALTA: 'Falta de mercadoria',
  RECUSA: 'Recusada pelo cliente',
  AUSENTE: 'Cliente ausente',
  MORADA: 'Morada errada / incompleta',
  ATRASO: 'Atraso',
  OUTRA: 'Outra',
};

// ───── Classificação das viaturas (ficha da frota) ─────
export const VEHICLE_TYPES: Record<string, string> = {
  LIGEIRO: 'Ligeiro',
  COMERCIAL: 'Comercial',
  PESADO: 'Pesado',
  MOTOCICLO: 'Motociclo',
  REBOQUE: 'Reboque',
};
/** Categorias legais (Regulamento (UE) 2018/858): legenda, tipos a que se aplicam e peso bruto que as delimita */
export const LEGAL_CATEGORIES: Record<string, { label: string; types: string[]; min?: number; max?: number }> = {
  M1: { label: 'Passageiros, até 8 lugares além do condutor', types: ['LIGEIRO', 'COMERCIAL'] },
  N1: { label: 'Mercadorias, peso bruto até 3,5 t', types: ['COMERCIAL', 'LIGEIRO'], max: 3500 },
  N2: { label: 'Mercadorias, mais de 3,5 t e até 12 t', types: ['PESADO', 'COMERCIAL'], min: 3500, max: 12000 },
  N3: { label: 'Mercadorias, mais de 12 t', types: ['PESADO'], min: 12000 },
  O1: { label: 'Reboques até 0,75 t', types: ['REBOQUE'], max: 750 },
  O2: { label: 'Reboques de 0,75 t a 3,5 t', types: ['REBOQUE'], min: 750, max: 3500 },
  O3: { label: 'Reboques de 3,5 t a 10 t', types: ['REBOQUE'], min: 3500, max: 10000 },
  O4: { label: 'Reboques com mais de 10 t', types: ['REBOQUE'], min: 10000 },
  L: { label: 'Motociclos, ciclomotores e quadriciclos (L1e a L7e)', types: ['MOTOCICLO'] },
};
/** Categoria sugerida pelo tipo e pelo peso bruto */
export function suggestCategory(type: string, grossKg: number): string {
  const g = Number(grossKg) || 0;
  if (type === 'MOTOCICLO') return 'L';
  if (type === 'REBOQUE') return g > 10000 ? 'O4' : g > 3500 ? 'O3' : g > 750 ? 'O2' : 'O1';
  if (type === 'LIGEIRO') return 'M1';
  if (type === 'PESADO') return g > 12000 ? 'N3' : 'N2';
  return g > 3500 ? 'N2' : 'N1';
}
export const USAGES: Record<string, string> = { ADMINISTRACAO: 'Administração', COMERCIAL: 'Comercial', DISTRIBUICAO: 'Distribuição', SERVICO: 'Serviço', PRODUCAO: 'Produção' };
export const OWNERSHIPS: Record<string, string> = { PROPRIA: 'Própria', LEASING: 'Leasing', RENTING: 'Renting', ALUGUER: 'Aluguer' };
export const FUELS: Record<string, string> = { GASOLINA: 'Gasolina', GASOLEO: 'Gasóleo', ELETRICO: 'Elétrica', HIBRIDO: 'Híbrida', PLUGIN: 'Híbrida plug-in', GPL: 'GPL' };
export const BODIES: Record<string, string> = {
  PASSAGEIROS: 'Passageiros',
  FURGAO: 'Furgão',
  CAIXA_ABERTA: 'Caixa aberta',
  CAIXA_FECHADA: 'Caixa fechada',
  FRIGORIFICA: 'Frigorífica',
};
export const VEHICLE_STATUS: Record<string, string> = {
  ATIVA: 'Ativa',
  DISPONIVEL: 'Disponível',
  EM_UTILIZACAO: 'Em utilização',
  MANUTENCAO: 'Manutenção',
  IMOBILIZADA: 'Imobilizada',
  ABATIDA: 'Abatida',
};
export const ALLOCATIONS: Record<string, string> = { EMPRESA: 'Empresa', DEPARTAMENTO: 'Departamento', CENTRO_CUSTO: 'Centro de custo' };
export const USAGE_REGIMES: Record<string, string> = { EXCLUSIVA: 'Exclusiva', PARTILHADA: 'Partilhada', FROTA_COMUM: 'Frota comum' };
export const EVENT_KINDS: Record<string, string> = {
  ABASTECIMENTO: '⛽ Abastecimento / carregamento',
  MANUTENCAO: '🔧 Manutenção / revisão',
  INSPECAO: '📋 Inspeção periódica',
  SEGURO: '🛡️ Seguro',
  PNEUS: '🛞 Pneus',
  AVARIA: '⚠️ Avaria',
  PORTAGEM: '🛣️ Portagem',
  OUTRO: '📝 Outro',
};
export const LOG_KINDS: Record<string, string> = { CONDUCAO: 'Condução', TRABALHO: 'Outro trabalho', DISPONIBILIDADE: 'Disponibilidade', DESCANSO: 'Descanso' };
export const TARIFF_BASIS: Record<string, string> = { KG: 'Por kg', PALETE: 'Por palete', VOLUME: 'Por volume (m³)', ENTREGA: 'Por entrega', VIAGEM: 'Por viagem', KM: 'Por km' };
export const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/** Hora "14:05" a partir de uma data/hora */
export const hhmm = (v?: string | null) => (v ? toDate(v).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) : '—');
/** "21/12 14:05" */
export const dhm = (v?: string | null) => (v ? toDate(v).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export const dd = (v?: string | null) => (v ? dmy(String(v).slice(0, 10)) : '—');
export const kmf = (v?: number | null) => (v == null ? '—' : `${Math.round(v).toLocaleString('pt-PT')} km`);
export const kgf = (v?: number | null) => (v == null ? '—' : `${Math.round(v).toLocaleString('pt-PT')} kg`);
export const minf = (v?: number | null) => (v == null ? '—' : v >= 60 ? `${Math.floor(v / 60)} h ${String(Math.round(v % 60)).padStart(2, '0')}` : `${Math.round(v)} min`);
export const n1 = (v?: number | null) => (v == null ? '—' : v.toLocaleString('pt-PT', { maximumFractionDigits: 1 }));

/** Ligação para a viagem */
export const TripLink = ({ id, number }: { id?: string | null; number?: number | null }) =>
  id ? (
    <Link to={`/logistica/tms/viagens/${id}`} onClick={(e) => e.stopPropagation()}>
      V{number}
    </Link>
  ) : (
    <span className="muted">—</span>
  );

export function VehicleSelect({ value, onChange, label = 'Viatura', all }: { value: string; onChange: (v: string) => void; label?: string; all?: string }) {
  const vs = useVehicles();
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all ?? '—'}</option>
        {vs.map((v) => (
          <option key={v.id} value={v.id}>
            {v.plate} · {v.description} ({v.payloadKg} kg)
          </option>
        ))}
      </select>
    </Field>
  );
}

export function DriverSelect({ value, onChange, label = 'Motorista', all }: { value: string; onChange: (v: string) => void; label?: string; all?: string }) {
  const ds = useDrivers();
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all ?? '—'}</option>
        {ds
          .filter((d) => d.active)
          .map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
      </select>
    </Field>
  );
}

export function CarrierSelect({ value, onChange, label = 'Transportador', all }: { value: string; onChange: (v: string) => void; label?: string; all?: string }) {
  const cs = useCarriers();
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all ?? '—'}</option>
        {cs.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Alertas do TMS (nível bad/warn/info, com ligação) */
export function TmsAlerts({ items, empty = 'Sem alertas. 👍' }: { items: any[]; empty?: string }) {
  const nav = useNavigate();
  if (!items?.length) return <div className="muted">{empty}</div>;
  const icon: Record<string, string> = { bad: '🔴', warn: '🟠', info: '🔵' };
  const cls: Record<string, string> = { bad: 'error', warn: 'warn', info: 'info' };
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
            {a.sub && <span className="muted small"> — {a.sub}</span>}
          </span>
          {a.link && <span className="muted">›</span>}
        </div>
      ))}
    </div>
  );
}

/** Barra de progresso simples (0–100) */
export function Progress({ value, color }: { value: number; color?: string }) {
  return (
    <span style={{ display: 'inline-block', width: 90, height: 6, background: 'var(--line)', borderRadius: 3, overflow: 'hidden', verticalAlign: 'middle' }}>
      <span style={{ display: 'block', width: `${Math.min(100, Math.max(0, value))}%`, height: '100%', background: color ?? 'var(--primary)' }} />
    </span>
  );
}

/** Contorno simplificado de Portugal continental (lng, lat) para o mapa sem ligação externa */
const PT: Array<[number, number]> = [
  [-8.87, 41.87],
  [-8.2, 42.15],
  [-7.9, 41.86],
  [-7.2, 41.98],
  [-6.6, 41.95],
  [-6.2, 41.6],
  [-6.9, 41.0],
  [-6.8, 40.35],
  [-7.03, 39.67],
  [-7.5, 39.45],
  [-7.0, 38.9],
  [-7.3, 38.45],
  [-7.0, 38.0],
  [-7.5, 37.55],
  [-7.4, 37.18],
  [-7.9, 37.0],
  [-8.6, 37.1],
  [-8.99, 37.02],
  [-8.8, 37.6],
  [-8.79, 38.2],
  [-9.18, 38.42],
  [-9.0, 38.65],
  [-9.5, 38.72],
  [-9.42, 39.1],
  [-9.05, 39.7],
  [-8.8, 40.3],
  [-8.68, 40.95],
  [-8.87, 41.87],
];
export type MapPoint = { lat: number; lng: number; label?: string; color?: string; big?: boolean };

/** Mapa leve (SVG) com pontos e percursos — funciona sem internet e no iPad */
export function MiniMap({ points = [], paths = [], height = 360 }: { points?: MapPoint[]; paths?: Array<{ pts: Array<[number, number]>; color?: string }>; height?: number }) {
  const all = [...points.map((p) => [p.lat, p.lng] as [number, number]), ...paths.flatMap((p) => p.pts)].filter(([a, b]) => a && b);
  // enquadramento: Portugal inteiro, ou só a zona dos pontos (com margem) se estiverem concentrados
  let [minLat, maxLat, minLng, maxLng] = [36.9, 42.2, -9.6, -6.1];
  if (all.length) {
    const la = all.map((p) => p[0]);
    const ln = all.map((p) => p[1]);
    const [a, b, c, d] = [Math.min(...la), Math.max(...la), Math.min(...ln), Math.max(...ln)];
    if (b - a < 2.5 && d - c < 2.5) {
      const pad = Math.max(0.35, (b - a) * 0.25, (d - c) * 0.25);
      [minLat, maxLat, minLng, maxLng] = [a - pad, b + pad, c - pad, d + pad];
      // mantém a proporção do quadro (sem deformar o mapa)
      const kz = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180));
      const want = 1.4;
      const w = (maxLng - minLng) * kz;
      const h = maxLat - minLat;
      if (w / h < want) {
        const extra = (h * want - w) / kz / 2;
        [minLng, maxLng] = [minLng - extra, maxLng + extra];
      } else {
        const extra = (w / want - h) / 2;
        [minLat, maxLat] = [minLat - extra, maxLat + extra];
      }
    }
  }
  const W = 600;
  const kx = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180));
  const H = Math.round((W * (maxLat - minLat)) / ((maxLng - minLng) * kx));
  const x = (lng: number) => ((lng - minLng) / (maxLng - minLng)) * W;
  const y = (lat: number) => ((maxLat - lat) / (maxLat - minLat)) * H;
  return (
    <div style={{ width: '100%', height, background: 'var(--bg-soft, #f3f5ee)', borderRadius: 8, overflow: 'hidden' }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height: '100%' }} role="img" aria-label="Mapa">
        <polygon points={PT.map(([lng, lat]) => `${x(lng)},${y(lat)}`).join(' ')} fill="#fff" stroke="#c9cfbe" strokeWidth={1.5} />
        {paths.map((p, i) => (
          <polyline
            key={i}
            points={p.pts.map(([la, ln]) => `${x(ln)},${y(la)}`).join(' ')}
            fill="none"
            stroke={p.color ?? 'var(--primary)'}
            strokeWidth={2}
            strokeDasharray="6 4"
          />
        ))}
        {points.map((p, i) => (
          <g key={i}>
            <circle cx={x(p.lng)} cy={y(p.lat)} r={p.big ? 9 : 6} fill={p.color ?? 'var(--primary)'} stroke="#fff" strokeWidth={2} />
            {p.label && (
              <text x={x(p.lng) + 11} y={y(p.lat) + 4} fontSize={13} fill="#333" style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3 }}>
                {p.label}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card" style={{ marginBottom: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
