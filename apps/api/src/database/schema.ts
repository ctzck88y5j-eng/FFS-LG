/**
 * Esquema da base de dados (Drizzle ORM / PostgreSQL).
 *
 * Organização por módulo:
 *  - core:        empresas, utilizadores, permissões, auditoria
 *  - master-data: impostos, clientes, artigos, marcas/parceiros, vendedores
 *  - inventory:   armazéns, saldos e movimentos de stock
 *  - sales:       séries, documentos comerciais (FT, FS, FR, NC, ND, OR, NE), recibos
 *  - crm:         prospetos, visitas, pendentes
 *
 * Todas as tabelas de negócio têm company_id (multiempresa).
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const money = (name: string) => numeric(name, { precision: 18, scale: 2 }).notNull().default('0');
const qty = (name: string) => numeric(name, { precision: 18, scale: 4 }).notNull().default('0');
const price = (name: string) => numeric(name, { precision: 18, scale: 6 }).notNull().default('0');

// ───────────────────────────── core ─────────────────────────────

export const roleEnum = pgEnum('role', ['ADMIN', 'MANAGER', 'USER']);

export const companies = pgTable('companies', {
  id: id(),
  name: varchar('name', { length: 200 }).notNull(),
  taxId: varchar('tax_id', { length: 20 }).notNull(),
  address: varchar('address', { length: 200 }).notNull().default(''),
  postalCode: varchar('postal_code', { length: 20 }).notNull().default(''),
  city: varchar('city', { length: 100 }).notNull().default(''),
  country: varchar('country', { length: 2 }).notNull().default('PT'),
  /** Espaço fiscal: PT (continente), PT-AC (Açores), PT-MA (Madeira) */
  fiscalRegion: varchar('fiscal_region', { length: 5 }).notNull().default('PT'),
  email: varchar('email', { length: 200 }).notNull().default(''),
  phone: varchar('phone', { length: 50 }).notNull().default(''),
  website: varchar('website', { length: 200 }).notNull().default(''),
  iban: varchar('iban', { length: 50 }).notNull().default(''),
  shareCapital: varchar('share_capital', { length: 50 }).notNull().default(''),
  commercialRegistry: varchar('commercial_registry', { length: 200 }).notNull().default(''),
  currency: varchar('currency', { length: 3 }).notNull().default('EUR'),
  allowNegativeStock: boolean('allow_negative_stock').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable('users', {
  id: id(),
  email: varchar('email', { length: 200 }).notNull().unique(),
  name: varchar('name', { length: 200 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const companyUsers = pgTable(
  'company_users',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: roleEnum('role').notNull().default('USER'),
    /** Vendedor associado ao utilizador (opcional) */
    salespersonId: uuid('salesperson_id'),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId] })],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id'),
    action: varchar('action', { length: 50 }).notNull(),
    entity: varchar('entity', { length: 50 }).notNull(),
    entityId: varchar('entity_id', { length: 100 }),
    data: jsonb('data'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_company_idx').on(t.companyId, t.createdAt)],
);

// ─────────────────────────── master-data ───────────────────────────

/** Taxas de IVA (por espaço fiscal). Código SAF-T: NOR, INT, RED, ISE, OUT */
export const taxRates = pgTable(
  'tax_rates',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 3 }).notNull(),
    region: varchar('region', { length: 5 }).notNull().default('PT'),
    percentage: numeric('percentage', { precision: 5, scale: 2 }).notNull(),
    description: varchar('description', { length: 100 }).notNull(),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('tax_rates_uq').on(t.companyId, t.code, t.region)],
);

/** Motivos de isenção de IVA (tabela da AT, códigos M01..M99) — global */
export const exemptionReasons = pgTable('exemption_reasons', {
  code: varchar('code', { length: 3 }).primaryKey(),
  description: varchar('description', { length: 200 }).notNull(),
  legalReference: varchar('legal_reference', { length: 60 }).notNull(),
});

export const salespeople = pgTable(
  'salespeople',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    email: varchar('email', { length: 200 }).notNull().default(''),
    phone: varchar('phone', { length: 50 }).notNull().default(''),
    commissionPct: numeric('commission_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('salespeople_uq').on(t.companyId, t.code)],
);

/** Marcas / parceiros (ex.: fornecedores representados) */
export const brands = pgTable(
  'brands',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    /** Prefixo do código de artigo que identifica a marca (ex.: U81) */
    productCodePrefix: varchar('product_code_prefix', { length: 20 }).notNull().default(''),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('brands_uq').on(t.companyId, t.code)],
);

export const customers = pgTable(
  'customers',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 30 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    /** NIF. "999999990" = consumidor final */
    taxId: varchar('tax_id', { length: 20 }).notNull().default('999999990'),
    country: varchar('country', { length: 2 }).notNull().default('PT'),
    address: varchar('address', { length: 200 }).notNull().default(''),
    postalCode: varchar('postal_code', { length: 20 }).notNull().default(''),
    city: varchar('city', { length: 100 }).notNull().default(''),
    email: varchar('email', { length: 200 }).notNull().default(''),
    phone: varchar('phone', { length: 50 }).notNull().default(''),
    paymentTermsDays: integer('payment_terms_days').notNull().default(0),
    defaultDiscountPct: numeric('default_discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    creditLimit: money('credit_limit'),
    salespersonId: uuid('salesperson_id').references(() => salespeople.id),
    // CRM / comercial
    segment: varchar('segment', { length: 60 }).notNull().default(''),
    subsegment: varchar('subsegment', { length: 60 }).notNull().default(''),
    visitDay: varchar('visit_day', { length: 15 }).notNull().default(''),
    visitOrder: integer('visit_order'),
    /** Contactos: [{role:'Dono'|'Comprador', name, phone, email, birthday}] */
    contacts: jsonb('contacts').notNull().default(sql`'[]'::jsonb`),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('customers_code_uq').on(t.companyId, t.code),
    index('customers_taxid_idx').on(t.companyId, t.taxId),
  ],
);

/** Tipo de artigo SAF-T: P produto, S serviço, O outros, E impostos especiais, I impostos/taxas */
export const products = pgTable(
  'products',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 60 }).notNull(),
    description: varchar('description', { length: 200 }).notNull(),
    type: varchar('type', { length: 1 }).notNull().default('P'),
    unit: varchar('unit', { length: 10 }).notNull().default('UN'),
    barcode: varchar('barcode', { length: 60 }).notNull().default(''),
    family: varchar('family', { length: 60 }).notNull().default(''),
    brandId: uuid('brand_id').references(() => brands.id),
    price: price('price'),
    taxRateId: uuid('tax_rate_id').references(() => taxRates.id),
    exemptionCode: varchar('exemption_code', { length: 3 }),
    trackStock: boolean('track_stock').notNull().default(true),
    minStock: qty('min_stock'),
    /** Custo médio ponderado, atualizado nas entradas de stock */
    averageCost: price('average_cost'),
    lastCost: price('last_cost'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('products_code_uq').on(t.companyId, t.code)],
);

/** Preço especial por cliente e artigo */
export const customerPrices = pgTable(
  'customer_prices',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    price: price('price'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
  },
  (t) => [uniqueIndex('customer_prices_uq').on(t.customerId, t.productId)],
);

// ─────────────────────────── inventory ───────────────────────────

export const warehouses = pgTable(
  'warehouses',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    address: varchar('address', { length: 200 }).notNull().default(''),
    isDefault: boolean('is_default').notNull().default(false),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('warehouses_uq').on(t.companyId, t.code)],
);

export const stockLevels = pgTable(
  'stock_levels',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id, { onDelete: 'cascade' }),
    quantity: qty('quantity'),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.warehouseId] })],
);

/**
 * Movimentos de stock. quantity é sempre com sinal (+ entrada, − saída).
 * type: IN (entrada manual/compra), OUT (saída manual), ADJUST (inventário),
 *       TRANSFER (transferência), SALE (venda), RETURN (devolução de cliente),
 *       CANCEL (estorno por anulação de documento)
 */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').notNull().references(() => products.id),
    warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
    date: date('date').notNull(),
    type: varchar('type', { length: 10 }).notNull(),
    quantity: qty('quantity'),
    unitCost: price('unit_cost'),
    documentId: uuid('document_id'),
    transferId: uuid('transfer_id'),
    reference: varchar('reference', { length: 100 }).notNull().default(''),
    notes: text('notes').notNull().default(''),
    userId: uuid('user_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('stock_mov_product_idx').on(t.companyId, t.productId, t.date),
    index('stock_mov_doc_idx').on(t.documentId),
  ],
);

// ───────────────────────────── sales ─────────────────────────────

/**
 * Séries de documentos. Cada série é de um tipo de documento.
 * validationCode = código de validação atribuído pela AT na comunicação da série (ATCUD).
 */
export const documentSeries = pgTable(
  'document_series',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    documentType: varchar('document_type', { length: 2 }).notNull(),
    code: varchar('code', { length: 20 }).notNull(),
    description: varchar('description', { length: 100 }).notNull().default(''),
    validationCode: varchar('validation_code', { length: 20 }),
    nextNumber: integer('next_number').notNull().default(1),
    lastHash: text('last_hash').notNull().default(''),
    lastDate: date('last_date'),
    lastSystemEntry: timestamp('last_system_entry', { withTimezone: true }),
    isDefault: boolean('is_default').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('series_uq').on(t.companyId, t.documentType, t.code)],
);

/**
 * Documentos comerciais.
 *  Faturação (SalesInvoices): FT, FS, FR, NC, ND
 *  Documentos de conferência (WorkingDocuments): OR (orçamento), NE (nota de encomenda)
 * Depois de emitido, um documento não pode ser alterado nem apagado; apenas anulado (status 'A').
 */
export const documents = pgTable(
  'documents',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id').notNull().references(() => documentSeries.id),
    documentType: varchar('document_type', { length: 2 }).notNull(),
    number: integer('number').notNull(),
    fullNumber: varchar('full_number', { length: 60 }).notNull(),
    atcud: varchar('atcud', { length: 100 }).notNull(),
    /** N normal, A anulado, F faturado (para OR/NE convertidos) */
    status: varchar('status', { length: 1 }).notNull().default('N'),
    date: date('date').notNull(),
    dueDate: date('due_date'),
    systemEntryDate: timestamp('system_entry_date', { withTimezone: true }).notNull(),
    customerId: uuid('customer_id').notNull().references(() => customers.id),
    customerName: varchar('customer_name', { length: 200 }).notNull(),
    customerTaxId: varchar('customer_tax_id', { length: 20 }).notNull(),
    customerAddress: varchar('customer_address', { length: 200 }).notNull().default(''),
    customerPostalCode: varchar('customer_postal_code', { length: 20 }).notNull().default(''),
    customerCity: varchar('customer_city', { length: 100 }).notNull().default(''),
    customerCountry: varchar('customer_country', { length: 2 }).notNull().default('PT'),
    salespersonId: uuid('salesperson_id').references(() => salespeople.id),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    /** Documento de origem (NC/ND → fatura; FT → OR/NE convertidos) */
    originDocumentId: uuid('origin_document_id'),
    reason: varchar('reason', { length: 200 }).notNull().default(''),
    /** Meio de pagamento (FR/FS): NU, CC, CD, MB, TB, CH, OU */
    paymentMethod: varchar('payment_method', { length: 2 }),
    netTotal: money('net_total'),
    taxTotal: money('tax_total'),
    grossTotal: money('gross_total'),
    discountTotal: money('discount_total'),
    /** Valor em dívida (FT/ND); recibos abatem este valor */
    openAmount: money('open_amount'),
    hash: text('hash').notNull().default(''),
    hashControl: varchar('hash_control', { length: 40 }).notNull().default(''),
    qrCode: text('qr_code').notNull().default(''),
    notes: text('notes').notNull().default(''),
    cancelReason: varchar('cancel_reason', { length: 200 }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('documents_number_uq').on(t.seriesId, t.number),
    index('documents_company_date_idx').on(t.companyId, t.date),
    index('documents_customer_idx').on(t.companyId, t.customerId),
  ],
);

export const documentLines = pgTable(
  'document_lines',
  {
    id: id(),
    documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
    lineNumber: integer('line_number').notNull(),
    productId: uuid('product_id').references(() => products.id),
    productCode: varchar('product_code', { length: 60 }).notNull(),
    description: varchar('description', { length: 200 }).notNull(),
    quantity: qty('quantity'),
    unit: varchar('unit', { length: 10 }).notNull().default('UN'),
    unitPrice: price('unit_price'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    grossAmount: money('gross_amount'),
    discountAmount: money('discount_amount'),
    netAmount: money('net_amount'),
    taxCode: varchar('tax_code', { length: 3 }).notNull(),
    taxRegion: varchar('tax_region', { length: 5 }).notNull().default('PT'),
    taxPercentage: numeric('tax_percentage', { precision: 5, scale: 2 }).notNull(),
    taxAmount: money('tax_amount'),
    exemptionCode: varchar('exemption_code', { length: 3 }),
    exemptionReason: varchar('exemption_reason', { length: 200 }),
    originLineId: uuid('origin_line_id'),
  },
  (t) => [index('doc_lines_doc_idx').on(t.documentId)],
);

/** Recibos (RC) — SAF-T Payments */
export const receipts = pgTable(
  'receipts',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id').notNull().references(() => documentSeries.id),
    number: integer('number').notNull(),
    fullNumber: varchar('full_number', { length: 60 }).notNull(),
    atcud: varchar('atcud', { length: 100 }).notNull(),
    status: varchar('status', { length: 1 }).notNull().default('N'),
    date: date('date').notNull(),
    systemEntryDate: timestamp('system_entry_date', { withTimezone: true }).notNull(),
    customerId: uuid('customer_id').notNull().references(() => customers.id),
    customerName: varchar('customer_name', { length: 200 }).notNull(),
    customerTaxId: varchar('customer_tax_id', { length: 20 }).notNull(),
    paymentMethod: varchar('payment_method', { length: 2 }).notNull().default('NU'),
    amount: money('amount'),
    notes: text('notes').notNull().default(''),
    cancelReason: varchar('cancel_reason', { length: 200 }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('receipts_number_uq').on(t.seriesId, t.number)],
);

export const receiptLines = pgTable('receipt_lines', {
  id: id(),
  receiptId: uuid('receipt_id').notNull().references(() => receipts.id, { onDelete: 'cascade' }),
  documentId: uuid('document_id').notNull().references(() => documents.id),
  amount: money('amount'),
});

// ────────────────────────────── crm ──────────────────────────────

/** Prospetos (potenciais clientes) */
export const leads = pgTable('leads', {
  id: id(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 200 }).notNull(),
  taxId: varchar('tax_id', { length: 20 }).notNull().default(''),
  segment: varchar('segment', { length: 60 }).notNull().default(''),
  subsegment: varchar('subsegment', { length: 60 }).notNull().default(''),
  city: varchar('city', { length: 100 }).notNull().default(''),
  address: varchar('address', { length: 200 }).notNull().default(''),
  phone: varchar('phone', { length: 50 }).notNull().default(''),
  email: varchar('email', { length: 200 }).notNull().default(''),
  salespersonId: uuid('salesperson_id').references(() => salespeople.id),
  visitDay: varchar('visit_day', { length: 15 }).notNull().default(''),
  /** Novo, Contactado, Em negociação, Convertido, Perdido */
  status: varchar('status', { length: 20 }).notNull().default('Novo'),
  /** Potencial de compra mensal estimado (€) */
  potential: money('potential'),
  nextAction: varchar('next_action', { length: 200 }).notNull().default(''),
  nextActionDate: date('next_action_date'),
  contacts: jsonb('contacts').notNull().default(sql`'[]'::jsonb`),
  notes: text('notes').notNull().default(''),
  convertedCustomerId: uuid('converted_customer_id').references(() => customers.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Visitas a clientes ou prospetos */
export const visits = pgTable(
  'visits',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    salespersonId: uuid('salesperson_id').references(() => salespeople.id),
    date: date('date').notNull(),
    ordered: boolean('ordered').notNull().default(false),
    reason: varchar('reason', { length: 100 }).notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('visits_company_date_idx').on(t.companyId, t.date)],
);

/** Pendentes / tarefas associadas a clientes ou prospetos */
export const tasks = pgTable('tasks', {
  id: id(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
  customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
  leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 200 }).notNull(),
  notes: text('notes').notNull().default(''),
  dueDate: date('due_date'),
  done: boolean('done').notNull().default(false),
  doneAt: timestamp('done_at', { withTimezone: true }),
  assignedTo: uuid('assigned_to'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
});
