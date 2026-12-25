/** Dias da semana como estão guardados nas fichas (visita e fecho) — índice JS: domingo = 0 */
const DAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Dia ótimo de entrega: o dia a seguir ao dia da visita (visita à segunda → entrega à terça).
 * Se o cliente fecha nesse dia, passa para o dia seguinte (dia + 2). Ao domingo não se entrega.
 * Devolve o dia da semana e a próxima data com esse dia a partir do dia seguinte à encomenda
 * (ou de hoje, se a encomenda já é antiga).
 */
export function optimalDelivery(visitDay: string | null | undefined, closingDay: string | null | undefined, orderDate: string, today: string) {
  const v = DAYS.indexOf((visitDay ?? '').trim());
  if (v < 0) return null;
  const closed = DAYS.indexOf((closingDay ?? '').trim());
  let w = (v + 1) % 7;
  if (w === closed) w = (w + 1) % 7;
  if (w === 0) w = 1; // domingo → segunda
  if (w === closed) w = (w + 1) % 7;
  const from = new Date(`${orderDate > today ? orderDate : today}T12:00:00Z`);
  if (orderDate >= today) from.setUTCDate(from.getUTCDate() + 1);
  while (from.getUTCDay() !== w) from.setUTCDate(from.getUTCDate() + 1);
  return { weekday: DAYS[w], date: iso(from) };
}
