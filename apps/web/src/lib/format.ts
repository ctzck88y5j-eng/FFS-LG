const nf2 = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nfq = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 3 });
const nfc = new Intl.NumberFormat('pt-PT', { notation: 'compact', maximumFractionDigits: 1 });

export const eur = (v: unknown) => `${nf2.format(Number(v ?? 0))} €`;
export const n2 = (v: unknown) => nf2.format(Number(v ?? 0));
export const qty = (v: unknown) => nfq.format(Number(v ?? 0));
export const compact = (v: unknown) => nfc.format(Number(v ?? 0));
export const dmy = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
export const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const monthName = (ym: string) => new Date(ym + '-15').toLocaleDateString('pt-PT', { month: 'short' }).replace('.', '');
export const pct = (v: number) => `${v >= 0 ? '+' : ''}${nf2.format(v)}%`;

export const DOC_NAMES: Record<string, string> = {
  FT: 'Fatura',
  FS: 'Fatura simplificada',
  FR: 'Fatura-recibo',
  NC: 'Nota de crédito',
  ND: 'Nota de débito',
  OR: 'Orçamento',
  NE: 'Nota de encomenda',
  RC: 'Recibo',
  GT: 'Guia de transporte',
  GR: 'Guia de remessa',
  GA: 'Guia de ativos próprios',
  GD: 'Guia de devolução',
  ECF: 'Encomenda a fornecedor',
  VGR: 'Receção de mercadoria',
  VFT: 'Fatura de fornecedor',
  VNC: 'Nota de crédito de fornecedor',
  VFR: 'Fatura-recibo de fornecedor',
  VND: 'Nota de débito de fornecedor',
  VDF: 'Devolução a fornecedor',
};
/** Código visível de um documento de compra (VFR e VND são gravados como VFT com série própria) */
export const pcode = (d: { documentType?: string; subtype?: string | null }) => d.subtype || d.documentType || '';
export const MOVEMENT_TYPES = ['GT', 'GR', 'GA', 'GD'];
export const DELIVERY: Record<string, string> = { PENDING: 'Por expedir', IN_TRANSIT: 'Em trânsito', DELIVERED: 'Entregue', FAILED: 'Não entregue' };
/** Data/hora vinda da BD ("2026-12-21 14:40:19.18+00") → Date. O Safari não aceita o espaço nem o fuso "+00". */
export const toDate = (v: string | number | Date) => {
  if (v instanceof Date || typeof v === 'number') return new Date(v);
  const raw = String(v).trim();
  const s = /\d:\d{2}/.test(raw)
    ? raw
        .replace(' ', 'T')
        .replace(/([+-]\d{2})$/, '$1:00')
        .replace(/([+-]\d{2})(\d{2})$/, '$1:$2')
    : raw;
  const d = new Date(s);
  return isNaN(d.getTime()) ? new Date(String(v)) : d;
};
export const dmyhm = (v?: string | null) => (v ? toDate(v).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : '');
/** datetime-local (hora local) a partir de um Date */
export const localDateTime = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export const PAYMENT: Record<string, string> = {
  NU: 'Numerário',
  CC: 'Cartão de crédito (Multibanco)',
  CD: 'Cartão de débito (Multibanco)',
  MB: 'Multibanco',
  TB: 'Transferência bancária',
  CH: 'Cheque',
  CS: 'Compensação de saldos',
  OU: 'Outro',
};
export const STATUS: Record<string, string> = { N: 'Normal', A: 'Anulado', F: 'Faturado' };
export const PURCHASE_STATUS: Record<string, string> = { N: 'Em aberto', A: 'Anulado', F: 'Concluído' };
/** Rótulo do estado de um documento de compra, tendo em conta o tipo e o valor em aberto. */
export function purchaseStatus(d: { type?: string; documentType?: string; subtype?: string | null; approvalStatus?: string; status: string; openAmount?: string | number | null }) {
  const t = d.type ?? d.documentType;
  if (t === 'VDF') return d.status === 'F' ? 'Creditada' : d.status === 'N' ? 'Por creditar' : PURCHASE_STATUS[d.status];
  if (d.status !== 'N') return PURCHASE_STATUS[d.status];
  if (t === 'ECF' && d.approvalStatus === 'P') return 'Por aprovar';
  if (t === 'ECF' && d.approvalStatus === 'R') return 'Recusada';
  if (t === 'VNC') return 'Emitida';
  if (t === 'VFT' && d.openAmount != null && Number(d.openAmount) === 0) return 'Paga';
  return PURCHASE_STATUS.N;
}
export const WEEK_DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

/** Dia ótimo de entrega: dia a seguir à visita; se o cliente fecha nesse dia, dia + 2 (domingo → segunda). Igual ao da API. */
export function deliveryWeekday(visitDay?: string, closingDay?: string): string {
  const D = ['Domingo', ...WEEK_DAYS];
  const v = D.indexOf((visitDay ?? '').trim());
  if (v < 0) return '';
  const c = D.indexOf((closingDay ?? '').trim());
  let w = (v + 1) % 7;
  if (w === c) w = (w + 1) % 7;
  if (w === 0) w = 1;
  if (w === c) w = (w + 1) % 7;
  return D[w];
}
export const SEGMENTS = ['Restaurante', 'Bar', 'Café', 'Hotel', 'Garrafeira', 'Supermercado', 'Mercearia', 'Distribuidor', 'Particular', 'Outro'];
