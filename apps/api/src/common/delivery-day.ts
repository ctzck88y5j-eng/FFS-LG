import { sql } from 'drizzle-orm';
import type { Tx } from '../database/database.module';

/** Dias da semana como estão guardados nas fichas (visita, fecho, entrega) — índice JS: domingo = 0 */
const DAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Dia ótimo de entrega calculado: o dia a seguir à visita (visita à segunda → entrega à terça).
 * Se o cliente fecha nesse dia, passa para o seguinte (dia + 2). Ao domingo não se entrega.
 */
export function deliveryWeekday(visitDay: string | null | undefined, closingDay: string | null | undefined): string {
  const v = DAYS.indexOf((visitDay ?? '').trim());
  if (v < 0) return '';
  const closed = DAYS.indexOf((closingDay ?? '').trim());
  let w = (v + 1) % 7;
  if (w === closed) w = (w + 1) % 7;
  if (w === 0) w = 1; // domingo → segunda
  if (w === closed) w = (w + 1) % 7;
  return DAYS[w];
}

/**
 * Dia ótimo de entrega e a próxima data com esse dia, a partir do dia seguinte à encomenda
 * (ou de hoje, se a encomenda já é antiga). Se a ficha tem o dia de entrega definido, prevalece.
 */
export function optimalDelivery(visitDay: string | null | undefined, closingDay: string | null | undefined, orderDate: string, today: string, fixedDay?: string | null) {
  const day = (fixedDay ?? '').trim() || deliveryWeekday(visitDay, closingDay);
  const w = DAYS.indexOf(day);
  if (w < 0) return null;
  const from = new Date(`${orderDate > today ? orderDate : today}T12:00:00Z`);
  if (orderDate >= today) from.setUTCDate(from.getUTCDate() + 1);
  while (from.getUTCDay() !== w) from.setUTCDate(from.getUTCDate() + 1);
  return { weekday: DAYS[w], date: iso(from), auto: !(fixedDay ?? '').trim() };
}

export interface DeliveryInfo {
  visitDay: string;
  closingDay: string;
  deliveryDay: string;
  windowStart: string;
  windowEnd: string;
  window2Start: string;
  window2End: string;
  notes: string;
}

/** Texto das janelas horárias: «09:00–11:00 · 15:00–17:00» */
export function windowsText(d: Pick<DeliveryInfo, 'windowStart' | 'windowEnd' | 'window2Start' | 'window2End'>) {
  const w = (a: string, b: string) => (a || b ? `${a || '…'}–${b || '…'}` : '');
  return [w(d.windowStart, d.windowEnd), w(d.window2Start, d.window2End)].filter(Boolean).join(' · ');
}

/**
 * Dados de entrega de um cliente, lidos da ficha: o estabelecimento prevalece campo a campo sobre a ficha
 * do cliente. É a fonte única para o picking, o transporte e as restantes tarefas de entrega.
 */
export async function customerDelivery(db: Tx, customerId: string | null, siteId: string | null): Promise<DeliveryInfo | null> {
  if (!customerId) return null;
  const r = await db.execute(sql`select
      coalesce(nullif(s.visit_day, ''), c.visit_day) "visitDay",
      coalesce(nullif(s.closing_day, ''), c.closing_day) "closingDay",
      coalesce(nullif(s.delivery_day, ''), c.delivery_day) "deliveryDay",
      case when s.delivery_window_start <> '' or s.delivery_window_end <> '' then s.delivery_window_start else c.delivery_window_start end "windowStart",
      case when s.delivery_window_start <> '' or s.delivery_window_end <> '' then s.delivery_window_end else c.delivery_window_end end "windowEnd",
      case when s.delivery_window_start <> '' or s.delivery_window_end <> '' then s.delivery_window2_start else c.delivery_window2_start end "window2Start",
      case when s.delivery_window_start <> '' or s.delivery_window_end <> '' then s.delivery_window2_end else c.delivery_window2_end end "window2End",
      coalesce(nullif(s.delivery_notes, ''), c.delivery_notes) notes
    from customers c left join customer_sites s on s.id = ${siteId} and s.customer_id = c.id where c.id = ${customerId}`);
  return (r.rows[0] as unknown as DeliveryInfo) ?? null;
}
