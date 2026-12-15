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
};
export const PAYMENT: Record<string, string> = {
  NU: 'Numerário',
  CC: 'Cartão de crédito',
  CD: 'Cartão de débito',
  MB: 'Referência MB / MB Way',
  TB: 'Transferência bancária',
  CH: 'Cheque',
  OU: 'Outro',
};
export const STATUS: Record<string, string> = { N: 'Normal', A: 'Anulado', F: 'Faturado' };
export const WEEK_DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const SEGMENTS = ['Restaurante', 'Bar', 'Café', 'Hotel', 'Garrafeira', 'Supermercado', 'Mercearia', 'Distribuidor', 'Particular', 'Outro'];
