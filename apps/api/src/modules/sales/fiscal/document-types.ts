/** Tipos de documento suportados e respetivas regras. */
export type DocumentType = 'FT' | 'FS' | 'FR' | 'NC' | 'ND' | 'OR' | 'NE';
export type SeriesType = DocumentType | 'RC';

export interface DocumentTypeInfo {
  code: DocumentType;
  name: string;
  /** invoice → SAF-T SalesInvoices; working → SAF-T WorkingDocuments */
  category: 'invoice' | 'working';
  /** Fica em dívida (conta corrente) e pode ser liquidado por recibo */
  receivable: boolean;
  /** Já inclui o pagamento (FR, FS) */
  paid: boolean;
  /** Efeito no stock: -1 saída, +1 entrada, 0 nenhum */
  stockEffect: -1 | 0 | 1;
  /** Exige documento de origem */
  requiresOrigin: boolean;
}

export const DOCUMENT_TYPES: Record<DocumentType, DocumentTypeInfo> = {
  FT: { code: 'FT', name: 'Fatura', category: 'invoice', receivable: true, paid: false, stockEffect: -1, requiresOrigin: false },
  FS: { code: 'FS', name: 'Fatura simplificada', category: 'invoice', receivable: false, paid: true, stockEffect: -1, requiresOrigin: false },
  FR: { code: 'FR', name: 'Fatura-recibo', category: 'invoice', receivable: false, paid: true, stockEffect: -1, requiresOrigin: false },
  ND: { code: 'ND', name: 'Nota de débito', category: 'invoice', receivable: true, paid: false, stockEffect: 0, requiresOrigin: true },
  NC: { code: 'NC', name: 'Nota de crédito', category: 'invoice', receivable: false, paid: false, stockEffect: 1, requiresOrigin: true },
  OR: { code: 'OR', name: 'Orçamento', category: 'working', receivable: false, paid: false, stockEffect: 0, requiresOrigin: false },
  NE: { code: 'NE', name: 'Nota de encomenda', category: 'working', receivable: false, paid: false, stockEffect: 0, requiresOrigin: false },
};

export const SERIES_TYPES: Record<SeriesType, string> = {
  ...Object.fromEntries(Object.values(DOCUMENT_TYPES).map((d) => [d.code, d.name])),
  RC: 'Recibo',
} as Record<SeriesType, string>;

export const PAYMENT_METHODS: Record<string, string> = {
  NU: 'Numerário',
  CC: 'Cartão de crédito',
  CD: 'Cartão de débito',
  MB: 'Referência MB / MB Way',
  TB: 'Transferência bancária',
  CH: 'Cheque',
  OU: 'Outro',
};

/** Limite da fatura simplificada (art. 40.º CIVA) para retalhistas */
export const FS_LIMIT = 1000;

export const FINAL_CONSUMER_TAX_ID = '999999990';
