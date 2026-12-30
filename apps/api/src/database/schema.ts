/**
 * Esquema da base de dados (Drizzle ORM / PostgreSQL).
 *
 * Organização por módulo:
 *  - core:        empresas, utilizadores, permissões, auditoria
 *  - master-data: impostos, clientes, artigos, marcas/parceiros, vendedores
 *  - inventory:   armazéns, saldos e movimentos de stock
 *  - sales:       séries, documentos comerciais (FT, FS, FR, NC, ND, OR, NE), recibos
 *  - crm:         prospetos, visitas, pendentes
 *  - purchases:   fornecedores, encomendas, receções, faturas e pagamentos a fornecedores
 *  - logistics:   guias de transporte (GT, GR, GA, GD) — na tabela documents
 *  - treasury:    contas bancárias/caixa, movimentos, extratos e conciliação
 *  - hr:          colaboradores, ausências, tabelas de IRS, processamento salarial
 *
 * Todas as tabelas de negócio têm company_id (multiempresa).
 */
import { sql } from 'drizzle-orm';
import type { EmployeeAllowance } from '../modules/hr/payroll-calc';
import {
  type AnyPgColumn,
  customType,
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
  /** BIC/SWIFT do banco da empresa (impresso nas faturas por cima do IBAN) */
  swift: varchar('swift', { length: 11 }).notNull().default(''),
  shareCapital: varchar('share_capital', { length: 50 }).notNull().default(''),
  commercialRegistry: varchar('commercial_registry', { length: 200 }).notNull().default(''),
  currency: varchar('currency', { length: 3 }).notNull().default('EUR'),
  /** Empresa de testes (formação): cópia de outra empresa, documentos sem valor fiscal */
  isSandbox: boolean('is_sandbox').notNull().default(false),
  /** Empresa para os documentos de teste do pedido de certificação à AT */
  certTest: boolean('cert_test').notNull().default(false),
  sandboxOfId: uuid('sandbox_of_id'),
  /** Estado na plataforma: ACTIVE ou SUSPENDED (suspensa pelo administrador da plataforma) */
  status: varchar('status', { length: 12 }).notNull().default('ACTIVE'),
  suspendedReason: varchar('suspended_reason', { length: 200 }).notNull().default(''),
  /** Limite de utilizadores (0 = sem limite) */
  maxUsers: integer('max_users').notNull().default(0),
  /** Notas internas do administrador da plataforma (plano, contrato, contactos) */
  platformNotes: text('platform_notes').notNull().default(''),
  /** Logótipo para os documentos (data URL PNG/JPEG) */
  logo: text('logo'),
  /** Impressão: layout dos documentos e textos (RGPD, bens à disposição) */
  printSettings: jsonb('print_settings').notNull().default({}),
  /** Leituras automáticas de faturas (Claude): preço e leituras incluídas próprios (null = valores da plataforma) */
  aiPricePerRead: numeric('ai_price_per_read', { precision: 10, scale: 4 }),
  aiIncludedReads: integer('ai_included_reads'),
  /** Máximo de leituras automáticas por mês (0 = sem limite) */
  aiMonthlyLimit: integer('ai_monthly_limit').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable('users', {
  id: id(),
  email: varchar('email', { length: 200 }).notNull().unique(),
  name: varchar('name', { length: 200 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  active: boolean('active').notNull().default(true),
  /** Administrador da plataforma (produtor do software): cria e suspende empresas-cliente */
  isPlatformAdmin: boolean('is_platform_admin').notNull().default(false),
  createdAt: createdAt(),
});

/** Convites: a entrada de utilizadores novos é só por convite (ligação com validade) */
export const invites = pgTable('invites', {
  id: id(),
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  email: varchar('email', { length: 200 }).notNull(),
  name: varchar('name', { length: 200 }).notNull().default(''),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  role: roleEnum('role').notNull().default('USER'),
  profileId: uuid('profile_id'),
  jobTitle: varchar('job_title', { length: 60 }).notNull().default(''),
  salespersonId: uuid('salesperson_id'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
});

/** Dados do produtor do software (uma só linha): aparecem no SAF-T, nos documentos e na comunicação de séries */
export const platformSettings = pgTable('platform_settings', {
  id: integer('id').primaryKey().default(1),
  softwareName: varchar('software_name', { length: 100 }).notNull().default(''),
  producerName: varchar('producer_name', { length: 200 }).notNull().default(''),
  producerTaxId: varchar('producer_tax_id', { length: 20 }).notNull().default(''),
  certificateNumber: varchar('certificate_number', { length: 20 }).notNull().default(''),
  /** Preço por leitura automática de fatura (€, sem IVA) e leituras incluídas por mês, para todas as empresas */
  aiPricePerRead: numeric('ai_price_per_read', { precision: 10, scale: 4 }).notNull().default('0.20'),
  aiIncludedReads: integer('ai_included_reads').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Cada leitura de fatura/guia pelo Claude: base do débito mensal a cada empresa-cliente */
export const aiUsage = pgTable('ai_usage', {
  id: id(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  /** Empresa a debitar (a empresa principal, quando a leitura foi feita na empresa de testes) */
  billingCompanyId: uuid('billing_company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  userId: uuid('user_id'),
  kind: varchar('kind', { length: 12 }).notNull(),
  mediaType: varchar('media_type', { length: 40 }).notNull().default(''),
  model: varchar('model', { length: 60 }).notNull().default(''),
  /** false = a leitura falhou (não é debitada) */
  ok: boolean('ok').notNull().default(true),
  error: varchar('error', { length: 200 }).notNull().default(''),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  /** Custo estimado na API (USD), para controlo da margem */
  costUsd: numeric('cost_usd', { precision: 12, scale: 6 }).notNull().default('0'),
  reference: varchar('reference', { length: 100 }).notNull().default(''),
  createdAt: createdAt(),
});

export const companyUsers = pgTable(
  'company_users',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: roleEnum('role').notNull().default('USER'),
    /** Vendedor associado ao utilizador (opcional) */
    salespersonId: uuid('salesperson_id'),
    /** Perfil de permissões (sem perfil: permissões do papel) */
    profileId: uuid('profile_id'),
    /** Função na empresa (Vendedor, Armazém, Motorista, …) */
    jobTitle: varchar('job_title', { length: 60 }).notNull().default(''),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId] })],
);

/** Perfis de permissões: nível por módulo e direitos especiais (ver common/permissions.ts) */
export const accessProfiles = pgTable(
  'access_profiles',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 60 }).notNull(),
    description: varchar('description', { length: 200 }).notNull().default(''),
    /** Papel equivalente (ADMIN/MANAGER/USER), mantido no utilizador para compatibilidade */
    baseRole: roleEnum('base_role').notNull().default('USER'),
    permissions: jsonb('permissions').notNull(),
    systemKey: varchar('system_key', { length: 30 }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('access_profiles_name_uq').on(t.companyId, t.name)],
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
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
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
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    email: varchar('email', { length: 200 }).notNull().default(''),
    phone: varchar('phone', { length: 50 }).notNull().default(''),
    /** (obsoleto: as comissões vêm do plano de comissões do colaborador) */
    commissionPct: numeric('commission_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    active: boolean('active').notNull().default(true),
    /** Colaborador (Recursos humanos) de onde vem o vendedor: os vendedores criam-se na ficha do colaborador */
    employeeId: uuid('employee_id'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('salespeople_uq').on(t.companyId, t.code), uniqueIndex('salespeople_employee_uq').on(t.employeeId)],
);

/** Marcas dos artigos */
export const brands = pgTable(
  'brands',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    /** Prefixo do código de artigo que identifica a marca (ex.: U81) */
    productCodePrefix: varchar('product_code_prefix', { length: 20 }).notNull().default(''),
    /** Sub-marca: marca-mãe (ex.: Marca X > Linha Premium) */
    parentId: uuid('parent_id'),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('brands_uq').on(t.companyId, t.code)],
);

export const customers = pgTable(
  'customers',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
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
    /** Grupo de clientes (condições comuns) */
    groupId: uuid('group_id'),
    /** Tabela de preços atribuída ao cliente (sobrepõe-se à do grupo) */
    priceListId: uuid('price_list_id'),
    /** Território comercial */
    territoryId: uuid('territory_id'),
    /** Canal de venda: HORECA, RETALHO, DISTRIBUICAO, ONLINE, EXPORTACAO… */
    channel: varchar('channel', { length: 20 }).notNull().default(''),
    /** Cliente bloqueado por crédito (só gestor desbloqueia) */
    creditBlocked: boolean('credit_blocked').notNull().default(false),
    // CRM / comercial
    segment: varchar('segment', { length: 60 }).notNull().default(''),
    subsegment: varchar('subsegment', { length: 60 }).notNull().default(''),
    visitDay: varchar('visit_day', { length: 15 }).notNull().default(''),
    /** Dia de fecho (descanso semanal): não se entrega nesse dia */
    closingDay: varchar('closing_day', { length: 15 }).notNull().default(''),
    /** Entregas: dia ótimo (vazio = automático: dia a seguir à visita, + 1 se fecha) e janelas horárias HH:MM */
    deliveryDay: varchar('delivery_day', { length: 15 }).notNull().default(''),
    deliveryWindowStart: varchar('delivery_window_start', { length: 5 }).notNull().default(''),
    deliveryWindowEnd: varchar('delivery_window_end', { length: 5 }).notNull().default(''),
    deliveryWindow2Start: varchar('delivery_window2_start', { length: 5 }).notNull().default(''),
    deliveryWindow2End: varchar('delivery_window2_end', { length: 5 }).notNull().default(''),
    deliveryNotes: text('delivery_notes').notNull().default(''),
    visitOrder: integer('visit_order'),
    /** Contactos: [{role:'Dono'|'Comprador', name, phone, email, birthday}] */
    contacts: jsonb('contacts')
      .notNull()
      .default(sql`'[]'::jsonb`),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('customers_code_uq').on(t.companyId, t.code), index('customers_taxid_idx').on(t.companyId, t.taxId)],
);

/**
 * Estabelecimentos do cliente (locais de entrega / pontos de venda). O cliente é a entidade de faturação
 * (NIF, condições, crédito); cada estabelecimento tem morada, tipo, contactos, vendedor e rota próprios.
 */
export const customerSites = pgTable(
  'customer_sites',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    /** Tipo de estabelecimento (ex.: Restaurante, Bar, Hotel, Garrafeira) */
    type: varchar('type', { length: 60 }).notNull().default(''),
    subtype: varchar('subtype', { length: 60 }).notNull().default(''),
    address: varchar('address', { length: 200 }).notNull().default(''),
    postalCode: varchar('postal_code', { length: 20 }).notNull().default(''),
    city: varchar('city', { length: 100 }).notNull().default(''),
    country: varchar('country', { length: 2 }).notNull().default('PT'),
    phone: varchar('phone', { length: 50 }).notNull().default(''),
    email: varchar('email', { length: 200 }).notNull().default(''),
    contacts: jsonb('contacts')
      .notNull()
      .default(sql`'[]'::jsonb`),
    salespersonId: uuid('salesperson_id').references(() => salespeople.id),
    visitDay: varchar('visit_day', { length: 15 }).notNull().default(''),
    /** Dia de fecho (descanso semanal): não se entrega nesse dia */
    closingDay: varchar('closing_day', { length: 15 }).notNull().default(''),
    /** Entregas: dia ótimo (vazio = automático: dia a seguir à visita, + 1 se fecha) e janelas horárias HH:MM */
    deliveryDay: varchar('delivery_day', { length: 15 }).notNull().default(''),
    deliveryWindowStart: varchar('delivery_window_start', { length: 5 }).notNull().default(''),
    deliveryWindowEnd: varchar('delivery_window_end', { length: 5 }).notNull().default(''),
    deliveryWindow2Start: varchar('delivery_window2_start', { length: 5 }).notNull().default(''),
    deliveryWindow2End: varchar('delivery_window2_end', { length: 5 }).notNull().default(''),
    visitOrder: integer('visit_order'),
    /** Horário / instruções de entrega */
    deliveryNotes: text('delivery_notes').notNull().default(''),
    isDefault: boolean('is_default').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('customer_sites_code_uq').on(t.customerId, t.code), index('customer_sites_company_idx').on(t.companyId)],
);

/** Viaturas da frota: tara (peso em vazio), peso bruto máximo e carga útil disponível */
export const vehicles = pgTable(
  'vehicles',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    plate: varchar('plate', { length: 20 }).notNull(),
    description: varchar('description', { length: 100 }).notNull().default(''),
    tareKg: numeric('tare_kg', { precision: 12, scale: 2 }).notNull().default('0'),
    grossKg: numeric('gross_kg', { precision: 12, scale: 2 }).notNull().default('0'),
    /** Carga útil (kg): o máximo que pode levar. Por omissão: peso bruto − tara */
    payloadKg: numeric('payload_kg', { precision: 12, scale: 2 }).notNull().default('0'),
    volumeM3: numeric('volume_m3', { precision: 10, scale: 2 }).notNull().default('0'),
    driver: varchar('driver', { length: 100 }).notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('vehicles_plate_uq').on(t.companyId, t.plate)],
);

/** Parceiros (ex.: fornecedores ou casas representadas), em separado das marcas */
export const partners = pgTable(
  'partners',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    taxId: varchar('tax_id', { length: 20 }).notNull().default(''),
    /** Prefixo do código de artigo que identifica o parceiro (ex.: U81) */
    productCodePrefix: varchar('product_code_prefix', { length: 20 }).notNull().default(''),
    /** Fornecedor marcado como parceiro (os artigos desse fornecedor ficam com este parceiro) */
    supplierId: uuid('supplier_id'),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('partners_uq').on(t.companyId, t.code), uniqueIndex('partners_supplier_uq').on(t.supplierId)],
);

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/** Ações comerciais dos parceiros (promoções, lançamentos, incentivos), por mês */
export const partnerActions = pgTable(
  'partner_actions',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id, { onDelete: 'cascade' }),
    month: varchar('month', { length: 7 }).notNull(),
    kind: varchar('kind', { length: 30 }).notNull().default('Promoção'),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description').notNull().default(''),
    products: text('products').notNull().default(''),
    startDate: date('start_date'),
    endDate: date('end_date'),
    attachmentName: varchar('attachment_name', { length: 200 }).notNull().default(''),
    attachmentMime: varchar('attachment_mime', { length: 100 }).notNull().default(''),
    attachmentData: bytea('attachment_data'),
    /** Apresentação de venda e sugestões por segmento (geradas a partir do PDF do parceiro) */
    presentation: jsonb('presentation'),
    /** manual | pdf */
    source: varchar('source', { length: 10 }).notNull().default('manual'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('partner_actions_month_idx').on(t.companyId, t.month)],
);

/** Resumo mensal escrito por parceiro: pontos positivos, negativos e próximos passos */
export const partnerMonthNotes = pgTable(
  'partner_month_notes',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id, { onDelete: 'cascade' }),
    month: varchar('month', { length: 7 }).notNull(),
    positives: text('positives').notNull().default(''),
    negatives: text('negatives').notNull().default(''),
    nextSteps: text('next_steps').notNull().default(''),
    updatedBy: uuid('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('partner_month_notes_uq').on(t.companyId, t.partnerId, t.month)],
);

/** Famílias de artigos em árvore: família > subfamília > ... (sem limite de níveis) */
export const productFamilies = pgTable(
  'product_families',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id').references((): AnyPgColumn => productFamilies.id),
    code: varchar('code', { length: 20 }).notNull().default(''),
    name: varchar('name', { length: 60 }).notNull(),
    active: boolean('active').notNull().default(true),
  },
  (t) => [index('product_families_parent_idx').on(t.companyId, t.parentId)],
);

/** Tipo de artigo SAF-T: P produto, S serviço, O outros, E impostos especiais, I impostos/taxas */
/** Unidade alternativa de um artigo: `factor` unidades base por cada uma desta unidade */
export type ProductUnit = { unit: string; name?: string; factor: string; barcode?: string };

export const products = pgTable(
  'products',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 60 }).notNull(),
    description: varchar('description', { length: 200 }).notNull(),
    type: varchar('type', { length: 1 }).notNull().default('P'),
    unit: varchar('unit', { length: 10 }).notNull().default('UN'),
    barcode: varchar('barcode', { length: 60 }).notNull().default(''),
    /**
     * Unidades alternativas com a correspondência à unidade base (a de stock), ex.:
     * [{ unit: 'CX', name: 'Caixa', factor: '6', barcode: '' }, { unit: 'PAL', name: 'Palete', factor: '600' }]
     */
    units: jsonb('units').$type<ProductUnit[]>().notNull().default([]),
    /** Unidade predefinida nas vendas e nas compras (vazio = unidade base) */
    saleUnit: varchar('sale_unit', { length: 10 }).notNull().default(''),
    purchaseUnit: varchar('purchase_unit', { length: 10 }).notNull().default(''),
    /** Caminho completo da família (ex.: "Bebidas > Vinhos > Tintos"), mantido a partir de familyId */
    family: varchar('family', { length: 250 }).notNull().default(''),
    familyId: uuid('family_id').references(() => productFamilies.id, { onDelete: 'set null' }),
    brandId: uuid('brand_id').references(() => brands.id),
    partnerId: uuid('partner_id').references(() => partners.id),
    /** Fornecedor principal (o parceiro deriva do fornecedor, se este for parceiro) */
    supplierId: uuid('supplier_id').references((): AnyPgColumn => suppliers.id, { onDelete: 'set null' }),
    price: price('price'),
    taxRateId: uuid('tax_rate_id').references(() => taxRates.id),
    exemptionCode: varchar('exemption_code', { length: 3 }),
    trackStock: boolean('track_stock').notNull().default(true),
    /** Peso bruto por unidade (kg), para a carga das viaturas */
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }).notNull().default('0'),
    minStock: qty('min_stock'),
    /** WMS: stock máximo e de segurança (unidade base) */
    maxStock: qty('max_stock'),
    safetyStock: qty('safety_stock'),
    /** WMS: dimensões da unidade base (cm) e unidades por palete */
    lengthCm: numeric('length_cm', { precision: 10, scale: 2 }).notNull().default('0'),
    widthCm: numeric('width_cm', { precision: 10, scale: 2 }).notNull().default('0'),
    heightCm: numeric('height_cm', { precision: 10, scale: 2 }).notNull().default('0'),
    unitsPerPallet: numeric('units_per_pallet', { precision: 12, scale: 2 }).notNull().default('0'),
    /** WMS: controlo por lote/colheita, número de série e validade; regra de rotação (vazio = a da empresa) */
    lotControl: boolean('lot_control').notNull().default(false),
    serialControl: boolean('serial_control').notNull().default(false),
    expiryControl: boolean('expiry_control').notNull().default(false),
    shelfLifeDays: integer('shelf_life_days').notNull().default(0),
    rotation: varchar('rotation', { length: 4 }).notNull().default(''),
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
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    price: price('price'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    /** PRICE = preço fixo (com o desconto indicado); DISCOUNT = só o Desc. 1 sobre o preço normal */
    mode: varchar('mode', { length: 10 }).notNull().default('PRICE'),
    /** Validade: do dia em que é carregado ao fim do ano em curso; sem fim = sem validade */
    startDate: date('start_date'),
    endDate: date('end_date'),
  },
  (t) => [uniqueIndex('customer_prices_uq').on(t.customerId, t.productId)],
);

// ─────────────────────────── inventory ───────────────────────────

export const warehouses = pgTable(
  'warehouses',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    address: varchar('address', { length: 200 }).notNull().default(''),
    isDefault: boolean('is_default').notNull().default(false),
    active: boolean('active').notNull().default(true),
    /** Armazém gerido por um operador logístico (expedições saem por ele) */
    carrierId: uuid('carrier_id'),
  },
  (t) => [uniqueIndex('warehouses_uq').on(t.companyId, t.code)],
);

/** Transportadores e operadores logísticos (terceiros que fazem o transporte/armazenagem) */
export const carriers = pgTable(
  'carriers',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    taxId: varchar('tax_id', { length: 20 }).notNull().default(''),
    /** Operador logístico (armazena e expede) ou só transportador */
    isOperator: boolean('is_operator').notNull().default(false),
    email: varchar('email', { length: 200 }).notNull().default(''),
    phone: varchar('phone', { length: 40 }).notNull().default(''),
    address: varchar('address', { length: 200 }).notNull().default(''),
    /** Código de cliente da empresa no operador */
    accountCode: varchar('account_code', { length: 40 }).notNull().default(''),
    /** URL de seguimento, com {tracking} no lugar do código */
    trackingUrl: varchar('tracking_url', { length: 300 }).notNull().default(''),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('carriers_name_uq').on(t.companyId, t.name)],
);

export const stockLevels = pgTable(
  'stock_levels',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'cascade' }),
    quantity: qty('quantity'),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.warehouseId] })],
);

/** Localização do artigo em cada armazém (ex.: corredor 1, rack 3, nível 2) — ordena o percurso do picking */
export const productLocations = pgTable(
  'product_locations',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'cascade' }),
    aisle: varchar('aisle', { length: 20 }).notNull().default(''),
    rack: varchar('rack', { length: 20 }).notNull().default(''),
    level: varchar('level', { length: 20 }).notNull().default(''),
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
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    date: date('date').notNull(),
    type: varchar('type', { length: 10 }).notNull(),
    quantity: qty('quantity'),
    unitCost: price('unit_cost'),
    documentId: uuid('document_id'),
    transferId: uuid('transfer_id'),
    reference: varchar('reference', { length: 100 }).notNull().default(''),
    /** Motivo do movimento (Venda, Compra, Quebra, Inventário…) */
    reason: varchar('reason', { length: 40 }).notNull().default(''),
    notes: text('notes').notNull().default(''),
    /** Saídas por quebra/acerto negativo: colaborador responsável */
    responsibleId: uuid('responsible_id'),
    responsibleName: varchar('responsible_name', { length: 200 }).notNull().default(''),
    /** O valor da quebra é imputado ao responsável (fica a dever: conta 278) em vez de perda da empresa (684) */
    chargeResponsible: boolean('charge_responsible').notNull().default(false),
    userId: uuid('user_id'),
    createdAt: createdAt(),
    /** WMS: movimento já refletido nas posições do armazém */
    wmsDone: boolean('wms_done').notNull().default(false),
  },
  (t) => [
    index('stock_mov_product_idx').on(t.companyId, t.productId, t.date),
    index('stock_mov_doc_idx').on(t.documentId),
    index('stock_mov_wms_idx')
      .on(t.companyId)
      .where(sql`not ${t.wmsDone}`),
  ],
);

/** Inventários (contagens físicas): fichas de contagem → registo → acerto do stock */
export const stockCounts = pgTable(
  'stock_counts',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    number: integer('number').notNull(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    date: date('date').notNull(),
    description: varchar('description', { length: 200 }).notNull().default(''),
    /** Âmbito: família (e subfamílias) e/ou corredor; vazio = todos */
    familyId: uuid('family_id'),
    aisle: varchar('aisle', { length: 20 }).notNull().default(''),
    /** GERAL ou ROTATIVO (contagem cíclica); contagem cega esconde o stock do sistema até fechar */
    kind: varchar('kind', { length: 10 }).notNull().default('GERAL'),
    blind: boolean('blind').notNull().default(false),
    /** Aberto · Fechado · Anulado */
    status: varchar('status', { length: 10 }).notNull().default('Aberto'),
    lossValue: money('loss_value'),
    gainValue: money('gain_value'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by'),
  },
  (t) => [uniqueIndex('stock_counts_number_uq').on(t.companyId, t.year, t.number)],
);

export const stockCountLines = pgTable(
  'stock_count_lines',
  {
    id: id(),
    countId: uuid('count_id')
      .notNull()
      .references(() => stockCounts.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    productCode: varchar('product_code', { length: 60 }).notNull(),
    description: varchar('description', { length: 200 }).notNull(),
    unit: varchar('unit', { length: 10 }).notNull().default('UN'),
    location: varchar('location', { length: 80 }).notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    /** Stock no sistema quando a ficha foi criada */
    systemQty: qty('system_qty'),
    /** Quantidade contada (vazio = ainda não contado) */
    countedQty: numeric('counted_qty', { precision: 14, scale: 4 }),
    difference: numeric('difference', { precision: 14, scale: 4 }),
    unitCost: numeric('unit_cost', { precision: 14, scale: 6 }),
    reason: varchar('reason', { length: 40 }).notNull().default(''),
    notes: varchar('notes', { length: 200 }).notNull().default(''),
  },
  (t) => [index('stock_count_lines_count_idx').on(t.countId)],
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
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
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
    /** Série de outro programa (documentos importados): não serve para emitir */
    external: boolean('external').notNull().default(false),
    /** Tipo de série na AT: N normal, F formação, R recuperação */
    seriesKind: varchar('series_kind', { length: 1 }).notNull().default('N'),
    /** Primeiro número da série e data prevista de início de utilização (comunicados à AT) */
    startNumber: integer('start_number').notNull().default(1),
    startDate: date('start_date', { mode: 'string' }),
    /** Estado na AT: POR_COMUNICAR, ATIVA, FINALIZADA, ANULADA, EXTERNA (série de outro programa) */
    atStatus: varchar('at_status', { length: 14 }).notNull().default('POR_COMUNICAR'),
    /** Como foi obtido o código de validação: WS (webservice), PORTAL (introduzido à mão), SIMULACAO */
    communicatedVia: varchar('communicated_via', { length: 10 }),
    communicatedAt: timestamp('communicated_at', { withTimezone: true }),
    finalizedAt: timestamp('finalized_at', { withTimezone: true }),
    finalLastNumber: integer('final_last_number'),
    finalJustification: text('final_justification'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('series_uq').on(t.companyId, t.documentType, t.code)],
);

/** Histórico das comunicações de séries à AT (registo, finalização, anulação, consulta, código manual) */
export const atSeriesEvents = pgTable(
  'at_series_events',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id').references(() => documentSeries.id, { onDelete: 'cascade' }),
    /** REGISTAR, FINALIZAR, ANULAR, CONSULTAR, MANUAL */
    action: varchar('action', { length: 10 }).notNull(),
    environment: varchar('environment', { length: 12 }).notNull(),
    /** OK, ERRO, SIMULADO */
    status: varchar('status', { length: 10 }).notNull(),
    code: varchar('code', { length: 40 }).notNull().default(''),
    message: text('message').notNull().default(''),
    request: text('request').notNull().default(''),
    response: text('response').notNull().default(''),
    userId: uuid('user_id'),
    createdAt: createdAt(),
  },
  (t) => [index('at_series_events_idx').on(t.companyId, t.createdAt)],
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
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => documentSeries.id),
    documentType: varchar('document_type', { length: 2 }).notNull(),
    number: integer('number').notNull(),
    fullNumber: varchar('full_number', { length: 60 }).notNull(),
    atcud: varchar('atcud', { length: 100 }).notNull(),
    /** N normal, A anulado, F faturado (para OR/NE convertidos) */
    status: varchar('status', { length: 1 }).notNull().default('N'),
    date: date('date').notNull(),
    dueDate: date('due_date'),
    systemEntryDate: timestamp('system_entry_date', { withTimezone: true }).notNull(),
    /** Cliente (nulo em guias de movimentação de ativos próprios GA e devoluções a fornecedor GD) */
    customerId: uuid('customer_id').references(() => customers.id),
    /** Fornecedor destinatário (GD — guia de devolução) */
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    /** Snapshot do destinatário (cliente, fornecedor ou a própria empresa) */
    customerName: varchar('customer_name', { length: 200 }).notNull(),
    customerTaxId: varchar('customer_tax_id', { length: 20 }).notNull(),
    customerAddress: varchar('customer_address', { length: 200 }).notNull().default(''),
    customerPostalCode: varchar('customer_postal_code', { length: 20 }).notNull().default(''),
    customerCity: varchar('customer_city', { length: 100 }).notNull().default(''),
    customerCountry: varchar('customer_country', { length: 2 }).notNull().default('PT'),
    /** Estabelecimento do cliente (local de entrega) */
    siteId: uuid('site_id').references(() => customerSites.id),
    siteName: varchar('site_name', { length: 200 }).notNull().default(''),
    salespersonId: uuid('salesperson_id').references(() => salespeople.id),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    /** Documento de origem (NC/ND → fatura; FT → OR/NE convertidos) */
    originDocumentId: uuid('origin_document_id'),
    /** NC emitida a partir de uma guia de devolução do cliente (a origem fiscal continua a ser a fatura) */
    sourceGuideId: uuid('source_guide_id'),
    reason: varchar('reason', { length: 200 }).notNull().default(''),
    /** Meio de pagamento (FR/FS): NU, CC, CD, MB, TB, CH, OU */
    paymentMethod: varchar('payment_method', { length: 2 }),
    netTotal: money('net_total'),
    taxTotal: money('tax_total'),
    grossTotal: money('gross_total'),
    discountTotal: money('discount_total'),
    /** Valor em dívida (FT/ND); recibos abatem este valor */
    openAmount: money('open_amount'),
    /**
     * Importado de outro programa (histórico de vendas / documentos em aberto): já foi certificado e comunicado
     * por esse programa — não entra no SAF-T nem nas comunicações à AT, não pode ser anulado e não movimenta stock.
     */
    imported: boolean('imported').notNull().default(false),
    hash: text('hash').notNull().default(''),
    hashControl: varchar('hash_control', { length: 80 }).notNull().default(''),
    qrCode: text('qr_code').notNull().default(''),
    notes: text('notes').notNull().default(''),
    /** Origem (SAF-T SourceBilling): P produzido no programa, M documento manual recuperado (série de recuperação) */
    sourceBilling: varchar('source_billing', { length: 1 }).notNull().default('P'),
    /** Documento manual recuperado: tipo + M/D + série/número do original (ex.: «FTM abc/00995») */
    manualRef: varchar('manual_ref', { length: 60 }),
    /** N.º da ordem de compra / encomenda do cliente (referência do cliente) */
    customerOrderRef: varchar('customer_order_ref', { length: 60 }).notNull().default(''),
    /** Impressões: a primeira é o original; as seguintes levam «2.ª via» */
    printCount: integer('print_count').notNull().default(0),
    firstPrintedAt: timestamp('first_printed_at', { withTimezone: true }),
    // ── documentos de transporte (GT, GR, GA, GD) ──
    /** Local de carga / descarga: {address, postalCode, city, country} */
    shipFrom: jsonb('ship_from'),
    shipTo: jsonb('ship_to'),
    movementStartTime: timestamp('movement_start_time', { withTimezone: true }),
    movementEndTime: timestamp('movement_end_time', { withTimezone: true }),
    vehiclePlate: varchar('vehicle_plate', { length: 20 }).notNull().default(''),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    /** Transporte por terceiros: transportador / operador logístico (dados fixados na emissão) */
    carrierId: uuid('carrier_id').references(() => carriers.id),
    carrierName: varchar('carrier_name', { length: 200 }).notNull().default(''),
    carrierTaxId: varchar('carrier_tax_id', { length: 20 }).notNull().default(''),
    trackingNumber: varchar('tracking_number', { length: 60 }).notNull().default(''),
    /** Quando a guia foi enviada (exportada) ao operador */
    sentToCarrierAt: timestamp('sent_to_carrier_at', { withTimezone: true }),
    /** Peso bruto da carga (kg), calculado pelas linhas */
    weightKg: numeric('weight_kg', { precision: 12, scale: 2 }).notNull().default('0'),
    /** Código de identificação atribuído pela AT na comunicação do documento de transporte */
    atDocCodeId: varchar('at_doc_code_id', { length: 200 }),
    /** PENDING, IN_TRANSIT, DELIVERED, FAILED */
    deliveryStatus: varchar('delivery_status', { length: 12 }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    deliveryNotes: text('delivery_notes').notNull().default(''),
    /** Comprovativo de entrega: quem recebeu e assinatura (data URL PNG) */
    receivedBy: varchar('received_by', { length: 120 }).notNull().default(''),
    deliverySignature: text('delivery_signature'),
    /** Estado de preparação da encomenda (NE): '', PREP (em preparação), READY (pronta) */
    prepStatus: varchar('prep_status', { length: 8 }).notNull().default(''),
    /** Armazém de destino (GA — transferência entre armazéns próprios) */
    toWarehouseId: uuid('to_warehouse_id').references(() => warehouses.id),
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
    // ligações entre documentos (faturas de encomendas, notas de crédito, devoluções) e vendas por tipo/vendedor
    index('documents_origin_idx').on(t.originDocumentId),
    index('documents_type_date_idx').on(t.companyId, t.documentType, t.date),
    index('documents_salesperson_idx').on(t.salespersonId),
  ],
);

export const documentLines = pgTable(
  'document_lines',
  {
    id: id(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    lineNumber: integer('line_number').notNull(),
    productId: uuid('product_id').references(() => products.id),
    productCode: varchar('product_code', { length: 60 }).notNull(),
    description: varchar('description', { length: 200 }).notNull(),
    quantity: qty('quantity'),
    unit: varchar('unit', { length: 10 }).notNull().default('UN'),
    /** Unidades base (de stock) por cada unidade da linha (ex.: caixa de 6 → 6) */
    unitFactor: numeric('unit_factor', { precision: 14, scale: 6 }).notNull().default('1'),
    unitPrice: price('unit_price'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    /** 2.º desconto, aplicado em cascata sobre o valor já com o 1.º desconto */
    discount2Pct: numeric('discount2_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    grossAmount: money('gross_amount'),
    discountAmount: money('discount_amount'),
    netAmount: money('net_amount'),
    taxCode: varchar('tax_code', { length: 3 }).notNull(),
    taxRegion: varchar('tax_region', { length: 5 }).notNull().default('PT'),
    taxPercentage: numeric('tax_percentage', { precision: 5, scale: 2 }).notNull(),
    taxAmount: money('tax_amount'),
    exemptionCode: varchar('exemption_code', { length: 3 }),
    exemptionReason: varchar('exemption_reason', { length: 200 }),
    /** Quantidade cancelada (em unidades base): falta no picking que não fica pendente */
    cancelledQuantity: numeric('cancelled_quantity', { precision: 18, scale: 4 }).notNull().default('0'),
    cancelReason: varchar('cancel_reason', { length: 200 }).notNull().default(''),
    originLineId: uuid('origin_line_id'),
    /** Custo unitário (custo médio do artigo na data da venda) — base da margem */
    /** Oferta (bónus) do mesmo artigo: linha a 100% de desconto, reposta pelo parceiro do artigo */
    isOffer: boolean('is_offer').notNull().default(false),
    unitCost: numeric('unit_cost', { precision: 14, scale: 6 }).notNull().default('0'),
  },
  (t) => [index('doc_lines_doc_idx').on(t.documentId), index('doc_lines_product_idx').on(t.productId), index('doc_lines_origin_idx').on(t.originLineId)],
);

/**
 * Reservas de stock das notas de encomenda (NE). O stock reservado fica bloqueado: outras vendas,
 * guias e saídas não o podem usar. A reserva desaparece quando a encomenda é convertida (guia/fatura)
 * ou anulada. pickedQuantity é preenchida ao concluir o picking.
 */
export const stockReservations = pgTable(
  'stock_reservations',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    lineId: uuid('line_id')
      .notNull()
      .references(() => documentLines.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    /** Quantidade encomendada (da linha) e quantidade reservada (≤ encomendada) */
    ordered: qty('ordered'),
    quantity: qty('quantity'),
    pickedQuantity: numeric('picked_quantity', { precision: 18, scale: 4 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('stock_res_line_uq').on(t.lineId), index('stock_res_product_idx').on(t.productId, t.warehouseId), index('stock_res_doc_idx').on(t.documentId)],
);

/**
 * Listas de picking. mode: TOTAL (quantidade total das encomendas, por artigo) ou ORDER (encomenda a encomenda).
 * status: OPEN (em preparação), DONE (concluída), CANCELLED.
 */
export const pickingLists = pgTable(
  'picking_lists',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    mode: varchar('mode', { length: 5 }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('OPEN'),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    notes: text('notes').notNull().default(''),
    /** WMS: estratégia (INDIVIDUAL, LOTE, ZONA, ONDA, ROTA), onda, zona, operador e tempos */
    strategy: varchar('strategy', { length: 10 }).notNull().default(''),
    waveCode: varchar('wave_code', { length: 30 }).notNull().default(''),
    zoneId: uuid('zone_id'),
    operatorId: uuid('operator_id'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    packedAt: timestamp('packed_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('picking_number_uq').on(t.companyId, t.number)],
);

export const pickingListOrders = pgTable(
  'picking_list_orders',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    pickingId: uuid('picking_id')
      .notNull()
      .references(() => pickingLists.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.pickingId, t.documentId] }), index('picking_orders_doc_idx').on(t.documentId)],
);

/** Registo das quantidades de cada lista de picking concluída (por linha de encomenda). */
export const pickingLines = pgTable(
  'picking_lines',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    pickingId: uuid('picking_id')
      .notNull()
      .references(() => pickingLists.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    lineId: uuid('line_id')
      .notNull()
      .references(() => documentLines.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    /** Quantidade em falta na encomenda quando se fez o picking, reservada e separada */
    ordered: qty('ordered'),
    reserved: qty('reserved'),
    picked: qty('picked'),
    /** Falta no picking (encomendado − separado) e o que se decidiu: KEEP (fica pendente) ou CANCEL */
    shortage: numeric('shortage', { precision: 18, scale: 4 }).notNull().default('0'),
    shortageAction: varchar('shortage_action', { length: 8 }).notNull().default(''),
  },
  (t) => [uniqueIndex('picking_lines_uq').on(t.pickingId, t.lineId)],
);

/** Recibos (RC) — SAF-T Payments */
export const receipts = pgTable(
  'receipts',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    seriesId: uuid('series_id')
      .notNull()
      .references(() => documentSeries.id),
    number: integer('number').notNull(),
    fullNumber: varchar('full_number', { length: 60 }).notNull(),
    atcud: varchar('atcud', { length: 100 }).notNull(),
    status: varchar('status', { length: 1 }).notNull().default('N'),
    date: date('date').notNull(),
    systemEntryDate: timestamp('system_entry_date', { withTimezone: true }).notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    customerName: varchar('customer_name', { length: 200 }).notNull(),
    customerTaxId: varchar('customer_tax_id', { length: 20 }).notNull(),
    paymentMethod: varchar('payment_method', { length: 2 }).notNull().default('NU'),
    /** Conta de tesouraria onde entrou o valor (banco da transferência / Multibanco; caixa no numerário e cheques) */
    accountId: uuid('account_id'),
    amount: money('amount'),
    /** Valor recebido a mais (fica como crédito do cliente em conta corrente, sem IVA) */
    excessAmount: money('excess_amount'),
    /** Parte do recibo paga por compensação com créditos anteriores do cliente */
    creditUsed: money('credit_used'),
    notes: text('notes').notNull().default(''),
    cancelReason: varchar('cancel_reason', { length: 200 }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    printCount: integer('print_count').notNull().default(0),
    firstPrintedAt: timestamp('first_printed_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('receipts_number_uq').on(t.seriesId, t.number)],
);

/** Créditos do cliente: valores recebidos a mais, à espera de compensação ou devolução */
export const customerCredits = pgTable(
  'customer_credits',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    receiptId: uuid('receipt_id').references(() => receipts.id),
    date: date('date').notNull(),
    amount: money('amount'),
    openAmount: money('open_amount'),
    status: varchar('status', { length: 1 }).notNull().default('N'),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('customer_credits_customer_idx').on(t.companyId, t.customerId)],
);

/** Utilização (USE, num recibo por compensação) ou devolução (REFUND) de um crédito do cliente */
export const customerCreditMoves = pgTable(
  'customer_credit_moves',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    creditId: uuid('credit_id')
      .notNull()
      .references(() => customerCredits.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    kind: varchar('kind', { length: 10 }).notNull(),
    receiptId: uuid('receipt_id').references(() => receipts.id),
    date: date('date').notNull(),
    amount: money('amount'),
    paymentMethod: varchar('payment_method', { length: 2 }),
    accountId: uuid('account_id'),
    notes: text('notes').notNull().default(''),
    status: varchar('status', { length: 1 }).notNull().default('N'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('customer_credit_moves_credit_idx').on(t.creditId)],
);

export const receiptLines = pgTable('receipt_lines', {
  id: id(),
  receiptId: uuid('receipt_id')
    .notNull()
    .references(() => receipts.id, { onDelete: 'cascade' }),
  documentId: uuid('document_id')
    .notNull()
    .references(() => documents.id),
  amount: money('amount'),
});

// ────────────────────────────── crm ──────────────────────────────

/** Prospetos (potenciais clientes) */
export const leads = pgTable('leads', {
  id: id(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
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
  contacts: jsonb('contacts')
    .notNull()
    .default(sql`'[]'::jsonb`),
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
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id').references(() => customerSites.id, { onDelete: 'set null' }),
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
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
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

/** Conteúdo binário de ficheiros (guardado na base de dados: funciona em qualquer alojamento) */

/**
 * Anexos de clientes e prospetos, por pasta: "documentos" (ex.: certidão do registo comercial)
 * ou "propostas" (propostas recebidas/enviadas em ficheiro).
 */
export const attachments = pgTable(
  'attachments',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    folder: varchar('folder', { length: 20 }).notNull().default('documentos'),
    name: varchar('name', { length: 200 }).notNull(),
    mimeType: varchar('mime_type', { length: 100 }).notNull().default('application/octet-stream'),
    size: integer('size').notNull().default(0),
    description: varchar('description', { length: 200 }).notNull().default(''),
    /** Validade (ex.: certidão permanente válida 1 ano) */
    expiresAt: date('expires_at'),
    data: bytea('data').notNull(),
    uploadedBy: uuid('uploaded_by'),
    createdAt: createdAt(),
  },
  (t) => [index('attachments_customer_idx').on(t.companyId, t.customerId), index('attachments_lead_idx').on(t.companyId, t.leadId)],
);

/** Propostas comerciais a clientes ou prospetos (documento comercial, sem valor fiscal) */
export const proposals = pgTable(
  'proposals',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    number: integer('number').notNull(),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    /** Nome e morada do destinatário no momento da proposta */
    recipientName: varchar('recipient_name', { length: 200 }).notNull(),
    recipientInfo: varchar('recipient_info', { length: 400 }).notNull().default(''),
    date: date('date').notNull(),
    validUntil: date('valid_until'),
    title: varchar('title', { length: 200 }).notNull().default(''),
    intro: text('intro').notNull().default(''),
    conditions: text('conditions').notNull().default(''),
    closing: text('closing').notNull().default(''),
    /** Rascunho, Enviada, Aceite, Recusada */
    status: varchar('status', { length: 20 }).notNull().default('Rascunho'),
    lines: jsonb('lines')
      .notNull()
      .default(sql`'[]'::jsonb`),
    netTotal: money('net_total'),
    taxTotal: money('tax_total'),
    grossTotal: money('gross_total'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('proposals_number_uq').on(t.companyId, t.year, t.number)],
);

/** Formulário-tipo das propostas (textos por omissão da empresa) */
export const proposalTemplates = pgTable('proposal_templates', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 200 }).notNull().default('Proposta comercial'),
  intro: text('intro').notNull().default(''),
  conditions: text('conditions').notNull().default(''),
  closing: text('closing').notNull().default(''),
  validityDays: integer('validity_days').notNull().default(30),
});

// ─────────────────────────── purchases ───────────────────────────

export const suppliers = pgTable(
  'suppliers',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 30 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    taxId: varchar('tax_id', { length: 20 }).notNull().default(''),
    country: varchar('country', { length: 2 }).notNull().default('PT'),
    address: varchar('address', { length: 200 }).notNull().default(''),
    postalCode: varchar('postal_code', { length: 20 }).notNull().default(''),
    city: varchar('city', { length: 100 }).notNull().default(''),
    email: varchar('email', { length: 200 }).notNull().default(''),
    phone: varchar('phone', { length: 50 }).notNull().default(''),
    iban: varchar('iban', { length: 50 }).notNull().default(''),
    paymentTermsDays: integer('payment_terms_days').notNull().default(30),
    /** Prazo de entrega habitual (dias) — usado na sugestão de encomenda */
    leadTimeDays: integer('lead_time_days').notNull().default(7),
    /** Marca associada (os artigos da marca são sugeridos a este fornecedor) */
    brandId: uuid('brand_id').references(() => brands.id),
    /** Também é parceiro: os artigos deste fornecedor entram no mapa de reposições e nos filtros por parceiro */
    isPartner: boolean('is_partner').notNull().default(false),
    /** Condições comerciais: desconto, pronto pagamento, encomenda mínima, portes… */
    conditions: jsonb('conditions').$type<SupplierConditions>().notNull().default({}),
    contacts: jsonb('contacts')
      .notNull()
      .default(sql`'[]'::jsonb`),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('suppliers_code_uq').on(t.companyId, t.code), index('suppliers_taxid_idx').on(t.companyId, t.taxId)],
);

/** Referência de compra por fornecedor e artigo (código e último preço do fornecedor) */
export const supplierProducts = pgTable(
  'supplier_products',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    supplierCode: varchar('supplier_code', { length: 60 }).notNull().default(''),
    lastPrice: price('last_price'),
    lastDate: date('last_date'),
    /** Tabela de preços do fornecedor (por unidade base) */
    listPrice: price('list_price'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    minQty: qty('min_qty'),
    packQty: qty('pack_qty'),
    leadTimeDays: integer('lead_time_days'),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    preferred: boolean('preferred').notNull().default(false),
  },
  (t) => [uniqueIndex('supplier_products_uq').on(t.supplierId, t.productId)],
);

/**
 * Documentos de compra (numeração interna, não certificada):
 *  ECF encomenda a fornecedor · VGR receção de mercadoria · VFT fatura de fornecedor (VFR fatura-recibo, VND nota de débito)
 *  VNC nota de crédito de fornecedor · VDF devolução a fornecedor
 * status: N normal, A anulado, F concluído (encomenda totalmente recebida / receção faturada)
 */
export const purchaseDocuments = pgTable(
  'purchase_documents',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    documentType: varchar('document_type', { length: 3 }).notNull(),
    /** Série dentro do tipo: VFT pode ser VFR (fatura-recibo) ou VND (nota de débito) */
    subtype: varchar('subtype', { length: 3 }).notNull().default(''),
    year: integer('year').notNull(),
    number: integer('number').notNull(),
    fullNumber: varchar('full_number', { length: 60 }).notNull(),
    /** Encomendas: '' sem aprovação, P por aprovar, A aprovada, R recusada */
    approvalStatus: varchar('approval_status', { length: 1 }).notNull().default(''),
    approvedBy: uuid('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvalNote: varchar('approval_note', { length: 200 }).notNull().default(''),
    /** Encomendas: '' por enviar, SENT enviada, CONFIRMED confirmada, SHIPPED em trânsito */
    stage: varchar('stage', { length: 10 }).notNull().default(''),
    stageDate: date('stage_date'),
    tracking: varchar('tracking', { length: 100 }).notNull().default(''),
    /** Faturas: conferência (contra encomenda/receção) */
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    checkedBy: uuid('checked_by'),
    checkNote: varchar('check_note', { length: 200 }).notNull().default(''),
    /** Número do documento do fornecedor (fatura, guia) */
    supplierReference: varchar('supplier_reference', { length: 60 }).notNull().default(''),
    status: varchar('status', { length: 1 }).notNull().default('N'),
    date: date('date').notNull(),
    dueDate: date('due_date'),
    /** Data prevista de entrega (encomendas) */
    expectedDate: date('expected_date'),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    supplierName: varchar('supplier_name', { length: 200 }).notNull(),
    supplierTaxId: varchar('supplier_tax_id', { length: 20 }).notNull().default(''),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id),
    originId: uuid('origin_id'),
    netTotal: money('net_total'),
    taxTotal: money('tax_total'),
    grossTotal: money('gross_total'),
    discountTotal: money('discount_total'),
    /** Em dívida ao fornecedor (VFT positivo; VNC negativo = crédito disponível) */
    openAmount: money('open_amount'),
    notes: text('notes').notNull().default(''),
    cancelReason: varchar('cancel_reason', { length: 200 }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('purchase_docs_number_uq').on(t.companyId, t.documentType, t.subtype, t.year, t.number),
    index('purchase_docs_supplier_idx').on(t.companyId, t.supplierId),
    index('purchase_docs_date_idx').on(t.companyId, t.date),
  ],
);

export const purchaseLines = pgTable(
  'purchase_lines',
  {
    id: id(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => purchaseDocuments.id, { onDelete: 'cascade' }),
    lineNumber: integer('line_number').notNull(),
    productId: uuid('product_id').references(() => products.id),
    productCode: varchar('product_code', { length: 60 }).notNull(),
    description: varchar('description', { length: 200 }).notNull(),
    quantity: qty('quantity'),
    /** Quantidade já recebida/faturada (linhas de encomenda) */
    receivedQty: qty('received_qty'),
    unit: varchar('unit', { length: 10 }).notNull().default('UN'),
    /** Unidades base (de stock) por cada unidade da linha */
    unitFactor: numeric('unit_factor', { precision: 14, scale: 6 }).notNull().default('1'),
    unitCost: price('unit_cost'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    netAmount: money('net_amount'),
    taxPercentage: numeric('tax_percentage', { precision: 5, scale: 2 }).notNull().default('0'),
    taxAmount: money('tax_amount'),
    originLineId: uuid('origin_line_id'),
    /** Receção: quantidade que vinha no documento de transporte (a recebida é `quantity`) */
    documentQuantity: numeric('document_quantity', { precision: 14, scale: 4 }),
    /** Motivo da diferença: Partida, Em falta, A mais, Recusada, Outro */
    differenceReason: varchar('difference_reason', { length: 20 }).notNull().default(''),
    differenceNote: varchar('difference_note', { length: 200 }).notNull().default(''),
  },
  (t) => [index('purchase_lines_doc_idx').on(t.documentId)],
);

/** Documento digitalizado (guia de transporte, fatura…) associado a um documento de compra */
export const purchaseFiles = pgTable(
  'purchase_files',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    documentId: uuid('document_id')
      .notNull()
      .references(() => purchaseDocuments.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    mimeType: varchar('mime_type', { length: 100 }).notNull(),
    size: integer('size').notNull(),
    data: bytea('data').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('purchase_files_doc_idx').on(t.documentId)],
);

/** Pagamentos a fornecedores */
export const supplierPayments = pgTable(
  'supplier_payments',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    number: integer('number').notNull(),
    fullNumber: varchar('full_number', { length: 60 }).notNull(),
    status: varchar('status', { length: 1 }).notNull().default('N'),
    date: date('date').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    supplierName: varchar('supplier_name', { length: 200 }).notNull(),
    paymentMethod: varchar('payment_method', { length: 2 }).notNull().default('TB'),
    accountId: uuid('account_id'),
    amount: money('amount'),
    notes: text('notes').notNull().default(''),
    cancelReason: varchar('cancel_reason', { length: 200 }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('supplier_payments_uq').on(t.companyId, t.year, t.number)],
);

export const supplierPaymentLines = pgTable('supplier_payment_lines', {
  id: id(),
  paymentId: uuid('payment_id')
    .notNull()
    .references(() => supplierPayments.id, { onDelete: 'cascade' }),
  documentId: uuid('document_id')
    .notNull()
    .references(() => purchaseDocuments.id),
  amount: money('amount'),
});

// ─────────────────────────── treasury ───────────────────────────

/** Contas de tesouraria: bancos (BANK) e caixa (CASH) */
export const treasuryAccounts = pgTable(
  'treasury_accounts',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    type: varchar('type', { length: 4 }).notNull().default('BANK'),
    iban: varchar('iban', { length: 50 }).notNull().default(''),
    swift: varchar('swift', { length: 20 }).notNull().default(''),
    openingBalance: money('opening_balance'),
    openingDate: date('opening_date'),
    isDefault: boolean('is_default').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('treasury_accounts_uq').on(t.companyId, t.code)],
);

/**
 * Movimentos de tesouraria (valor com sinal: + recebimento, − pagamento).
 * originType: RECEIPT, SALE (FR/FS), SUPPLIER_PAYMENT, PAYROLL, TRANSFER, MANUAL, STATEMENT
 */
export const treasuryMovements = pgTable(
  'treasury_movements',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => treasuryAccounts.id),
    date: date('date').notNull(),
    description: varchar('description', { length: 200 }).notNull(),
    amount: money('amount'),
    category: varchar('category', { length: 60 }).notNull().default(''),
    paymentMethod: varchar('payment_method', { length: 2 }),
    originType: varchar('origin_type', { length: 20 }).notNull().default('MANUAL'),
    originId: uuid('origin_id'),
    reference: varchar('reference', { length: 100 }).notNull().default(''),
    transferId: uuid('transfer_id'),
    /** Folha de caixa / depósito em que este numerário ou cheque foi depositado */
    depositId: uuid('deposit_id'),
    reconciled: boolean('reconciled').notNull().default(false),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('treasury_mov_account_idx').on(t.accountId, t.date), index('treasury_mov_origin_idx').on(t.originType, t.originId)],
);

/**
 * Cheques recebidos de clientes. Estado: C em carteira (a depositar; pré-datado se a data do cheque for futura),
 * D depositado, A anulado (recibo ou fatura anulados).
 */
export const cheques = pgTable(
  'cheques',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    originType: varchar('origin_type', { length: 10 }).notNull(),
    originId: uuid('origin_id').notNull(),
    originNumber: varchar('origin_number', { length: 60 }).notNull().default(''),
    movementId: uuid('movement_id'),
    customerId: uuid('customer_id'),
    customerName: varchar('customer_name', { length: 200 }).notNull().default(''),
    bank: varchar('bank', { length: 100 }).notNull(),
    number: varchar('number', { length: 40 }).notNull(),
    chequeDate: date('cheque_date').notNull(),
    receivedDate: date('received_date').notNull(),
    amount: money('amount'),
    status: varchar('status', { length: 1 }).notNull().default('C'),
    depositId: uuid('deposit_id'),
    createdAt: createdAt(),
  },
  (t) => [index('cheques_status_idx').on(t.companyId, t.status, t.chequeDate), index('cheques_origin_idx').on(t.originId)],
);

/** Folhas de caixa para depósito: numerário e cheques levados ao banco */
export const cashDeposits = pgTable(
  'cash_deposits',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    fullNumber: varchar('full_number', { length: 30 }).notNull(),
    date: date('date').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => treasuryAccounts.id),
    cashAccountId: uuid('cash_account_id')
      .notNull()
      .references(() => treasuryAccounts.id),
    cashAmount: money('cash_amount'),
    chequesAmount: money('cheques_amount'),
    total: money('total'),
    status: varchar('status', { length: 1 }).notNull().default('N'),
    bankReference: varchar('bank_reference', { length: 100 }).notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('cash_deposits_number_uq').on(t.companyId, t.fullNumber)],
);

/** Linhas de extrato bancário importadas, para conciliação */
export const bankStatementLines = pgTable(
  'bank_statement_lines',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => treasuryAccounts.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    description: varchar('description', { length: 300 }).notNull(),
    amount: money('amount'),
    balance: numeric('balance', { precision: 18, scale: 2 }),
    matchedMovementId: uuid('matched_movement_id').references(() => treasuryMovements.id, { onDelete: 'set null' }),
    importBatch: uuid('import_batch'),
    createdAt: createdAt(),
  },
  (t) => [index('bank_lines_account_idx').on(t.accountId, t.date)],
);

// ────────────────────────────── hr ──────────────────────────────

export const employees = pgTable(
  'employees',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    number: varchar('number', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    taxId: varchar('tax_id', { length: 20 }).notNull().default(''),
    socialSecurityNumber: varchar('social_security_number', { length: 20 }).notNull().default(''),
    birthDate: date('birth_date'),
    address: varchar('address', { length: 200 }).notNull().default(''),
    postalCode: varchar('postal_code', { length: 20 }).notNull().default(''),
    city: varchar('city', { length: 100 }).notNull().default(''),
    email: varchar('email', { length: 200 }).notNull().default(''),
    phone: varchar('phone', { length: 50 }).notNull().default(''),
    iban: varchar('iban', { length: 50 }).notNull().default(''),
    jobTitle: varchar('job_title', { length: 100 }).notNull().default(''),
    department: varchar('department', { length: 100 }).notNull().default(''),
    /** SEM_TERMO, TERMO_CERTO, TERMO_INCERTO, ESTAGIO, OUTRO */
    contractType: varchar('contract_type', { length: 20 }).notNull().default('SEM_TERMO'),
    hireDate: date('hire_date').notNull(),
    contractEndDate: date('contract_end_date'),
    terminationDate: date('termination_date'),
    baseSalary: money('base_salary'),
    weeklyHours: numeric('weekly_hours', { precision: 5, scale: 2 }).notNull().default('40'),
    mealAllowanceDaily: money('meal_allowance_daily'),
    /** CASH (dinheiro) ou CARD (cartão/vale) — limites de isenção diferentes */
    mealAllowanceType: varchar('meal_allowance_type', { length: 4 }).notNull().default('CARD'),
    /** Tabela de retenção na fonte de IRS (ex.: I, II, III, ...) */
    irsTable: varchar('irs_table', { length: 10 }).notNull().default('I'),
    irsDependents: integer('irs_dependents').notNull().default(0),
    /** Taxa fixa de retenção (sobrepõe a tabela, ex.: taxa pedida pelo trabalhador) */
    irsFixedRate: numeric('irs_fixed_rate', { precision: 5, scale: 2 }),
    socialSecurityRate: numeric('social_security_rate', { precision: 5, scale: 2 }).notNull().default('11'),
    employerSocialSecurityRate: numeric('employer_social_security_rate', { precision: 5, scale: 2 }).notNull().default('23.75'),
    /** FULL: subsídios pagos por inteiro; TWELFTHS: em duodécimos */
    subsidyMode: varchar('subsidy_mode', { length: 10 }).notNull().default('FULL'),
    vacationDays: integer('vacation_days').notNull().default(22),
    /** Subsídios e abonos fixos (abono para falhas, isenção de horário, diuturnidades, turno…) — ver ALLOWANCE_TYPES */
    allowances: jsonb('allowances').$type<EmployeeAllowance[]>().notNull().default([]),
    /** Vendedor: fica disponível em clientes, documentos, CRM, análises… */
    isSalesperson: boolean('is_salesperson').notNull().default(false),
    /** Código de vendedor (por omissão V + n.º do colaborador) */
    salesCode: varchar('sales_code', { length: 20 }).notNull().default(''),
    commissionPlanId: uuid('commission_plan_id'),
    /** Chefia direta (organograma) e centro de custo */
    managerId: uuid('manager_id'),
    costCenterId: uuid('cost_center_id'),
    /** M, F ou vazio (Relatório Único, igualdade salarial) */
    gender: varchar('gender', { length: 1 }).notNull().default(''),
    /** Motivo de saída: DENUNCIA, MUTUO_ACORDO, FIM_CONTRATO, DESPEDIMENTO, PERIODO_EXPERIMENTAL, REFORMA, OUTRO */
    exitReason: varchar('exit_reason', { length: 20 }).notNull().default(''),
    /** Objetivo mensal de vendas recebidas (s/ IVA), para os aceleradores das comissões */
    monthlySalesTarget: money('monthly_sales_target'),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('employees_number_uq').on(t.companyId, t.number)],
);

/** Ausências: FERIAS, FALTA_JUSTIFICADA, FALTA_INJUSTIFICADA, BAIXA, LICENCA_PARENTAL, OUTRA */
export const absences = pgTable(
  'absences',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 20 }).notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [index('absences_emp_idx').on(t.employeeId, t.startDate)],
);

/**
 * Tabelas de retenção na fonte de IRS (configuradas pelo utilizador a partir do despacho anual).
 * Retenção = R × taxa − parcela a abater − dependentes × parcela por dependente
 */
export const irsBrackets = pgTable(
  'irs_brackets',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    table: varchar('table', { length: 10 }).notNull(),
    upTo: numeric('up_to', { precision: 18, scale: 2 }),
    rate: numeric('rate', { precision: 6, scale: 3 }).notNull(),
    deduction: money('deduction'),
    dependentDeduction: money('dependent_deduction'),
  },
  (t) => [index('irs_brackets_idx').on(t.companyId, t.year, t.table)],
);

/** Parâmetros de RH por empresa */
export const hrSettings = pgTable('hr_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  /** Limite diário de isenção do subsídio de refeição (dinheiro / cartão) */
  mealExemptCash: money('meal_exempt_cash'),
  mealExemptCard: money('meal_exempt_card'),
  holidaySubsidyMonth: integer('holiday_subsidy_month').notNull().default(6),
  christmasSubsidyMonth: integer('christmas_subsidy_month').notNull().default(11),
  /** Feriados adicionais (municipais, etc.): ['2026-06-13', ...] */
  extraHolidays: jsonb('extra_holidays')
    .notNull()
    .default(sql`'[]'::jsonb`),
  updatedAt: updatedAt(),
});

/** Processamento salarial mensal. status: DRAFT, CLOSED, PAID */
export const payrollRuns = pgTable(
  'payroll_runs',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    month: integer('month').notNull(),
    status: varchar('status', { length: 6 }).notNull().default('DRAFT'),
    paymentDate: date('payment_date'),
    accountId: uuid('account_id').references(() => treasuryAccounts.id),
    grossTotal: money('gross_total'),
    irsTotal: money('irs_total'),
    ssTotal: money('ss_total'),
    netTotal: money('net_total'),
    employerSsTotal: money('employer_ss_total'),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('payroll_runs_uq').on(t.companyId, t.year, t.month)],
);

/** Recibo de vencimento */
export const payslips = pgTable(
  'payslips',
  {
    id: id(),
    runId: uuid('run_id')
      .notNull()
      .references(() => payrollRuns.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    employeeName: varchar('employee_name', { length: 200 }).notNull(),
    /** Linhas: [{code, description, kind:'EARNING'|'DEDUCTION'|'INFO', quantity, amount, irs, ss}] */
    items: jsonb('items')
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Ajustes manuais: [{description, amount, irs, ss}] (prémios, horas extra, adiantamentos...) */
    adjustments: jsonb('adjustments')
      .notNull()
      .default(sql`'[]'::jsonb`),
    workedDays: integer('worked_days').notNull().default(0),
    grossTotal: money('gross_total'),
    irsBase: money('irs_base'),
    ssBase: money('ss_base'),
    irs: money('irs'),
    ss: money('ss'),
    otherDeductions: money('other_deductions'),
    net: money('net'),
    employerSs: money('employer_ss'),
    warnings: jsonb('warnings')
      .notNull()
      .default(sql`'[]'::jsonb`),
  },
  (t) => [uniqueIndex('payslips_uq').on(t.runId, t.employeeId)],
);

/**
 * Comunicação com a AT, por empresa. Faturas: na hora (webservice), no fim do mês (SAF-T mensal) ou manual.
 * Documentos de transporte: na hora (antes do início do transporte) ou manual. Segredos cifrados (AES-256-GCM).
 */
export const atSettings = pgTable('at_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  /** REALTIME, MONTHLY, MANUAL */
  invoiceMode: varchar('invoice_mode', { length: 10 }).notNull().default('MANUAL'),
  /** REALTIME, MANUAL */
  transportMode: varchar('transport_mode', { length: 10 }).notNull().default('MANUAL'),
  /** Dia do mês em que se gera e envia o SAF-T do mês anterior */
  monthlyDay: integer('monthly_day').notNull().default(5),
  /** SIMULATION (nada sai do programa), TEST (ambiente de testes da AT), PRODUCTION */
  environment: varchar('environment', { length: 12 }).notNull().default('SIMULATION'),
  /** Subutilizador do Portal das Finanças: NIF/n.º */
  username: varchar('username', { length: 30 }).notNull().default(''),
  passwordEnc: text('password_enc').notNull().default(''),
  /** Chave pública da AT (PEM) para cifrar a autenticação */
  atPublicKey: text('at_public_key').notNull().default(''),
  /** Certificado SSL de cliente (PFX em base64, cifrado) e a sua senha */
  clientCertEnc: text('client_cert_enc').notNull().default(''),
  clientCertPassEnc: text('client_cert_pass_enc').notNull().default(''),
  invoiceUrl: varchar('invoice_url', { length: 200 }).notNull().default(''),
  transportUrl: varchar('transport_url', { length: 200 }).notNull().default(''),
  /** Só se comunicam automaticamente os documentos emitidos depois de ativar o modo */
  invoiceSince: timestamp('invoice_since', { withTimezone: true }),
  transportSince: timestamp('transport_since', { withTimezone: true }),
  updatedAt: updatedAt(),
});

/** Fila e histórico das comunicações à AT */
export const atSubmissions = pgTable(
  'at_submissions',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    /** INVOICE, TRANSPORT, SAFT */
    kind: varchar('kind', { length: 10 }).notNull(),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'cascade' }),
    reference: varchar('reference', { length: 60 }).notNull().default(''),
    /** SAF-T mensal: AAAA-MM */
    period: varchar('period', { length: 7 }),
    environment: varchar('environment', { length: 12 }).notNull(),
    /** PENDING, OK, ERROR, SIMULATED, READY (ficheiro pronto a submeter) */
    status: varchar('status', { length: 10 }).notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    nextTryAt: timestamp('next_try_at', { withTimezone: true }).notNull().defaultNow(),
    message: text('message').notNull().default(''),
    atCode: varchar('at_code', { length: 200 }),
    fileName: varchar('file_name', { length: 120 }),
    file: bytea('file'),
    createdAt: createdAt(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    index('at_sub_company_idx').on(t.companyId, t.createdAt),
    index('at_sub_pending_idx').on(t.status, t.nextTryAt),
    uniqueIndex('at_sub_doc_uq').on(t.documentId, t.kind),
    uniqueIndex('at_sub_period_uq').on(t.companyId, t.kind, t.period),
  ],
);

/**
 * Mapas de entregas: junta uma ou mais listas de picking concluídas e ordena as faturas/guias
 * pela rota de entrega. status: OPEN (em preparação/em rota), DONE (concluído), CANCELLED.
 * optimizedBy: GOOGLE (rota otimizada pelo Google Maps), POSTAL (aproximação pelo código postal), MANUAL.
 */
export const deliveryRoutes = pgTable(
  'delivery_routes',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    status: varchar('status', { length: 10 }).notNull().default('OPEN'),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    driver: varchar('driver', { length: 100 }).notNull().default(''),
    /** Ponto de partida (e de regresso) da rota: morada do armazém ou da empresa */
    origin: varchar('origin', { length: 300 }).notNull().default(''),
    optimizedBy: varchar('optimized_by', { length: 10 }).notNull().default(''),
    distanceKm: numeric('distance_km', { precision: 10, scale: 1 }),
    durationMin: integer('duration_min'),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('delivery_routes_number_uq').on(t.companyId, t.number)],
);

export const deliveryRoutePickings = pgTable(
  'delivery_route_pickings',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    routeId: uuid('route_id')
      .notNull()
      .references(() => deliveryRoutes.id, { onDelete: 'cascade' }),
    pickingId: uuid('picking_id')
      .notNull()
      .references(() => pickingLists.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.routeId, t.pickingId] }), index('delivery_route_pickings_pk_idx').on(t.pickingId)],
);

/** Paragens do mapa: uma por fatura/guia, pela ordem de entrega (seq). status: PENDING, DELIVERED, FAILED */
export const deliveryRouteStops = pgTable(
  'delivery_route_stops',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    routeId: uuid('route_id')
      .notNull()
      .references(() => deliveryRoutes.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull().default(0),
    address: varchar('address', { length: 200 }).notNull().default(''),
    postalCode: varchar('postal_code', { length: 20 }).notNull().default(''),
    city: varchar('city', { length: 100 }).notNull().default(''),
    status: varchar('status', { length: 10 }).notNull().default('PENDING'),
    notes: text('notes').notNull().default(''),
  },
  (t) => [uniqueIndex('delivery_route_stops_uq').on(t.routeId, t.documentId)],
);

/**
 * Planos de comissões de vendas. A comissão só é devida depois do recebimento: cada recibo (ou venda
 * a pronto) gera comissão na proporção do valor recebido de cada fatura.
 * basis: NET (valor de venda s/ IVA) ou MARGIN (margem bruta). rate: taxa base (%).
 * rules: { categoryRates: [{kind:'family'|'brand'|'product', id, label, rate}],
 *          tiers: [{fromPct, multiplier}] (aceleradores pelo cumprimento do objetivo mensal),
 *          late: [{afterDays, factorPct}] (redução por recebimento depois do vencimento),
 *          newCustomerBonusPct, newCustomerMonths, minMarginPct }
 */
export const commissionPlans = pgTable('commission_plans', {
  id: id(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  basis: varchar('basis', { length: 6 }).notNull().default('NET'),
  rate: numeric('rate', { precision: 6, scale: 3 }).notNull().default('0'),
  rules: jsonb('rules')
    .notNull()
    .default(sql`'{}'::jsonb`),
  notes: text('notes').notNull().default(''),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/**
 * Fecho mensal das comissões de um vendedor (mapa de comissões). status: CLOSED (fechado, a pagar) ou PAID.
 * payrollRunId: processamento salarial em que foi pago.
 */
export const commissionStatements = pgTable(
  'commission_statements',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    month: integer('month').notNull(),
    salespersonId: uuid('salesperson_id')
      .notNull()
      .references(() => salespeople.id),
    employeeId: uuid('employee_id').references(() => employees.id),
    planName: varchar('plan_name', { length: 100 }).notNull().default(''),
    status: varchar('status', { length: 6 }).notNull().default('CLOSED'),
    received: money('received'),
    base: money('base'),
    commission: money('commission'),
    target: money('target'),
    attainmentPct: numeric('attainment_pct', { precision: 8, scale: 2 }).notNull().default('0'),
    multiplier: numeric('multiplier', { precision: 6, scale: 2 }).notNull().default('100'),
    clawback: money('clawback'),
    total: money('total'),
    payrollRunId: uuid('payroll_run_id').references(() => payrollRuns.id, { onDelete: 'set null' }),
    closedBy: uuid('closed_by'),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('commission_statements_uq').on(t.companyId, t.year, t.month, t.salespersonId)],
);

/**
 * Linhas do fecho: cada recebimento (linha de recibo ou venda a pronto) que deu comissão.
 * sourceKey: RL:<linha do recibo> ou DOC:<venda a pronto>. kind: NORMAL ou CLAWBACK (estorno de um recebimento anulado).
 */
export const commissionLines = pgTable(
  'commission_lines',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    statementId: uuid('statement_id')
      .notNull()
      .references(() => commissionStatements.id, { onDelete: 'cascade' }),
    sourceKey: varchar('source_key', { length: 60 }).notNull(),
    kind: varchar('kind', { length: 8 }).notNull().default('NORMAL'),
    documentId: uuid('document_id').references(() => documents.id),
    receiptId: uuid('receipt_id').references(() => receipts.id),
    date: date('date').notNull(),
    customerName: varchar('customer_name', { length: 200 }).notNull().default(''),
    documentNumber: varchar('document_number', { length: 60 }).notNull().default(''),
    receiptNumber: varchar('receipt_number', { length: 60 }).notNull().default(''),
    received: money('received'),
    base: money('base'),
    rate: numeric('rate', { precision: 8, scale: 3 }).notNull().default('0'),
    daysLate: integer('days_late').notNull().default(0),
    factorPct: numeric('factor_pct', { precision: 6, scale: 2 }).notNull().default('100'),
    commission: money('commission'),
    notes: varchar('notes', { length: 200 }).notNull().default(''),
  },
  (t) => [index('commission_lines_stmt_idx').on(t.statementId), index('commission_lines_src_idx').on(t.companyId, t.sourceKey)],
);

/**
 * Objetivos de compra e de vendas (por ano, repartidos por mês).
 * Âmbito: fornecedores, famílias (com subfamílias), marcas (com sub-marcas) e artigos — vazio = todos;
 * dimensões diferentes combinam-se (E), vários valores na mesma dimensão somam-se (OU).
 * Um objetivo de vendas pode nascer de um de compra (sourceTargetId) com incremento.
 */
export type TargetGoal = { measure: 'VALUE' | 'QTY' | 'CUSTOMERS'; amount: string; monthly: string[]; quarterly?: string[] };

export const targets = pgTable(
  'targets',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    /** PURCHASE ou SALES */
    kind: varchar('kind', { length: 10 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    year: integer('year').notNull(),
    /** VALUE (€ s/ IVA) ou QTY (unidades base) */
    measure: varchar('measure', { length: 10 }).notNull().default('VALUE'),
    amount: money('amount'),
    /** Repartição mensal (12 valores) */
    monthly: jsonb('monthly').$type<string[]>().notNull().default([]),
    /** EQUAL, LAST_YEAR (sazonalidade do ano anterior) ou MANUAL */
    split: varchar('split', { length: 10 }).notNull().default('EQUAL'),
    supplierIds: jsonb('supplier_ids').$type<string[]>().notNull().default([]),
    familyIds: jsonb('family_ids').$type<string[]>().notNull().default([]),
    brandIds: jsonb('brand_ids').$type<string[]>().notNull().default([]),
    productIds: jsonb('product_ids').$type<string[]>().notNull().default([]),
    /** Objetivos individuais: vendedores (só vendas) */
    salespersonIds: jsonb('salesperson_ids').$type<string[]>().notNull().default([]),
    /** Parceiros (artigos com esse parceiro na ficha) */
    partnerIds: jsonb('partner_ids').$type<string[]>().notNull().default([]),
    /** Como foi definido: M (mês a mês), Q (por trimestre) ou Y (anual, repartido pelos meses) */
    period: varchar('period', { length: 1 }).notNull().default('Y'),
    /** Unidade da quantidade (ex.: CX); vazio = unidade base do artigo */
    qtyUnit: varchar('qty_unit', { length: 10 }).notNull().default(''),
    /**
     * Medidas do objetivo (uma ou mais): VALUE (€ s/ IVA), QTY (quantidade na qtyUnit), CUSTOMERS (n.º de clientes compradores).
     * VALUE e QTY: 12 valores mensais (os trimestres e o ano são a soma). CUSTOMERS: clientes diferentes não se somam,
     * por isso guarda o valor de cada período definido (meses e/ou trimestres) e o do ano.
     * A primeira medida é espelhada em measure/amount/monthly.
     */
    goals: jsonb('goals').$type<TargetGoal[]>().notNull().default([]),
    sourceTargetId: uuid('source_target_id'),
    incrementPct: numeric('increment_pct', { precision: 7, scale: 2 }),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('targets_company_idx').on(t.companyId, t.kind, t.year)],
);

// ───────────── Financeiro ─────────────

export type SupplierConditions = {
  discountPct?: string;
  promptPaymentPct?: string;
  promptPaymentDays?: number;
  minOrderValue?: string;
  freeShippingFrom?: string;
  shippingCost?: string;
  deliveryDays?: string;
  incoterm?: string;
  notes?: string;
};

const companyRef = () =>
  uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' });

/** Plano de contas (SNC). As contas base são criadas automaticamente; pode acrescentar subcontas. */
export const chartAccounts = pgTable(
  'chart_accounts',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 12 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    /** % do gasto que é variável (controlo de gestão / ponto de equilíbrio) */
    variablePct: numeric('variable_pct', { precision: 5, scale: 2 }),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('chart_accounts_uq').on(t.companyId, t.code)],
);

/** Parâmetros financeiros da empresa */
export const financeSettings = pgTable('finance_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  /** Categoria de tesouraria → conta SNC */
  categoryAccounts: jsonb('category_accounts').$type<Record<string, string>>().notNull().default({}),
  /** MONTHLY ou QUARTERLY */
  vatPeriod: varchar('vat_period', { length: 10 }).notNull().default('QUARTERLY'),
  isSme: boolean('is_sme').notNull().default(true),
  ircRate: numeric('irc_rate', { precision: 5, scale: 2 }).notNull().default('19'),
  smeRate: numeric('sme_rate', { precision: 5, scale: 2 }).notNull().default('15'),
  smeLimit: money('sme_limit').default('50000'),
  derramaPct: numeric('derrama_pct', { precision: 5, scale: 2 }).notNull().default('1.5'),
  /** IRC liquidado do ano anterior (base dos pagamentos por conta) */
  lastYearIrc: money('last_year_irc'),
  updatedAt: updatedAt(),
});

/** Lançamentos contabilísticos manuais (os documentos geram os seus automaticamente) */
export const journalEntries = pgTable(
  'journal_entries',
  {
    id: id(),
    companyId: companyRef(),
    /** OPD operações diversas, ABE abertura, CXB caixa e bancos, VND, CMP, SAL */
    journal: varchar('journal', { length: 4 }).notNull().default('OPD'),
    number: integer('number').notNull(),
    date: date('date').notNull(),
    description: varchar('description', { length: 300 }).notNull(),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('journal_entries_company_idx').on(t.companyId, t.date)],
);

export const journalLines = pgTable('journal_lines', {
  id: id(),
  entryId: uuid('entry_id')
    .notNull()
    .references(() => journalEntries.id, { onDelete: 'cascade' }),
  account: varchar('account', { length: 12 }).notNull(),
  debit: money('debit'),
  credit: money('credit'),
  description: varchar('description', { length: 300 }).notNull().default(''),
  costCenterId: uuid('cost_center_id'),
});

/** Centros de custo / lucro e as regras de imputação automática */
export const costCenters = pgTable(
  'cost_centers',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    /** COST (centro de custo) ou PROFIT (centro de lucro / unidade de negócio) */
    type: varchar('type', { length: 6 }).notNull().default('PROFIT'),
    familyIds: jsonb('family_ids').$type<string[]>().notNull().default([]),
    departments: jsonb('departments').$type<string[]>().notNull().default([]),
    supplierIds: jsonb('supplier_ids').$type<string[]>().notNull().default([]),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('cost_centers_uq').on(t.companyId, t.code)],
);

export const budgets = pgTable(
  'budgets',
  {
    id: id(),
    companyId: companyRef(),
    year: integer('year').notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('budgets_company_idx').on(t.companyId, t.year)],
);

/** Linha do orçamento: conta (classe 6 ou 7) e os 12 valores mensais */
export const budgetLines = pgTable('budget_lines', {
  id: id(),
  budgetId: uuid('budget_id')
    .notNull()
    .references(() => budgets.id, { onDelete: 'cascade' }),
  account: varchar('account', { length: 12 }).notNull(),
  monthly: jsonb('monthly').$type<string[]>().notNull().default([]),
});

/** Financiamentos e empréstimos */
export const loans = pgTable('loans', {
  id: id(),
  companyId: companyRef(),
  name: varchar('name', { length: 200 }).notNull(),
  lender: varchar('lender', { length: 200 }).notNull().default(''),
  /** Conta de tesouraria onde entra o dinheiro e saem as prestações */
  accountId: uuid('account_id').references(() => treasuryAccounts.id),
  principal: money('principal'),
  /** Taxa anual nominal (%) */
  annualRate: numeric('annual_rate', { precision: 8, scale: 4 }).notNull().default('0'),
  startDate: date('start_date').notNull(),
  firstPaymentDate: date('first_payment_date').notNull(),
  termMonths: integer('term_months').notNull(),
  /** FRENCH (prestação constante) ou CONSTANT (capital constante) */
  method: varchar('method', { length: 10 }).notNull().default('FRENCH'),
  /** Movimento de tesouraria do recebimento do empréstimo */
  disbursementMovementId: uuid('disbursement_movement_id'),
  notes: text('notes').notNull().default(''),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const loanPayments = pgTable(
  'loan_payments',
  {
    id: id(),
    loanId: uuid('loan_id')
      .notNull()
      .references(() => loans.id, { onDelete: 'cascade' }),
    n: integer('n').notNull(),
    date: date('date').notNull(),
    principal: money('principal'),
    interest: money('interest'),
    movementId: uuid('movement_id'),
  },
  (t) => [uniqueIndex('loan_payments_uq').on(t.loanId, t.n)],
);

/** Contratos de leasing e renting */
export const leases = pgTable('leases', {
  id: id(),
  companyId: companyRef(),
  /** LEASING ou RENTING */
  kind: varchar('kind', { length: 8 }).notNull().default('RENTING'),
  description: varchar('description', { length: 200 }).notNull(),
  lessor: varchar('lessor', { length: 200 }).notNull().default(''),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  startDate: date('start_date').notNull(),
  months: integer('months').notNull(),
  monthly: money('monthly'),
  residual: money('residual'),
  costCenterId: uuid('cost_center_id'),
  notes: text('notes').notNull().default(''),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/** Imobilizado (ativos fixos) com depreciação em linha reta (quotas constantes) */
export const fixedAssets = pgTable(
  'fixed_assets',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 20 }).notNull(),
    description: varchar('description', { length: 200 }).notNull(),
    /** Conta SNC: 432 edifícios, 433 equipamento básico, 434 transporte, 435 administrativo, 437 outros, 442 intangíveis */
    account: varchar('account', { length: 12 }).notNull().default('433'),
    acquisitionDate: date('acquisition_date').notNull(),
    value: money('value'),
    residual: money('residual'),
    /** Vida útil em anos */
    lifeYears: numeric('life_years', { precision: 5, scale: 2 }).notNull(),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    costCenterId: uuid('cost_center_id'),
    /** Fatura de compra (Compras) onde foi registado: reclassifica de gasto para ativo */
    purchaseDocumentId: uuid('purchase_document_id'),
    supplierName: varchar('supplier_name', { length: 200 }).notNull().default(''),
    disposalDate: date('disposal_date'),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('fixed_assets_uq').on(t.companyId, t.code)],
);

/** Obrigações fiscais marcadas como cumpridas */
export const fiscalObligations = pgTable(
  'fiscal_obligations',
  {
    id: id(),
    companyId: companyRef(),
    key: varchar('key', { length: 40 }).notNull(),
    period: varchar('period', { length: 10 }).notNull(),
    doneAt: timestamp('done_at', { withTimezone: true }).notNull().defaultNow(),
    note: varchar('note', { length: 300 }).notNull().default(''),
    userId: uuid('user_id'),
  },
  (t) => [uniqueIndex('fiscal_obligations_uq').on(t.companyId, t.key, t.period)],
);

// ─────────────────────────── compras: negociação, qualidade e controlo ───────────────────────────

/** Políticas, automatismos, tipos de documento e limites de autorização das compras */
export const purchaseSettings = pgTable('purchase_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  policies: jsonb('policies').$type<Record<string, unknown>>().notNull().default({}),
  automations: jsonb('automations').$type<Record<string, unknown>>().notNull().default({}),
  types: jsonb('types').$type<Record<string, { enabled?: boolean; requireFile?: boolean }>>().notNull().default({}),
  approvalLimits: jsonb('approval_limits').$type<Array<{ userId: string; limit: string }>>().notNull().default([]),
  updatedAt: updatedAt(),
});

/** Não conformidades (NC) e reclamações a fornecedores (CLAIM) */
export const purchaseIssues = pgTable(
  'purchase_issues',
  {
    id: id(),
    companyId: companyRef(),
    kind: varchar('kind', { length: 5 }).notNull().default('NC'),
    year: integer('year').notNull(),
    number: integer('number').notNull(),
    date: date('date').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    documentId: uuid('document_id').references(() => purchaseDocuments.id, { onDelete: 'set null' }),
    lineId: uuid('line_id'),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    issueId: uuid('issue_id'),
    reason: varchar('reason', { length: 40 }).notNull().default(''),
    description: text('description').notNull().default(''),
    quantity: qty('quantity'),
    value: money('value'),
    /** OPEN, PROGRESS, RESOLVED, REJECTED */
    status: varchar('status', { length: 10 }).notNull().default('OPEN'),
    /** CREDIT, REPLACE, RETURN, DISCOUNT, NONE */
    resolutionType: varchar('resolution_type', { length: 10 }).notNull().default(''),
    resolution: text('resolution').notNull().default(''),
    creditDocumentId: uuid('credit_document_id').references(() => purchaseDocuments.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('purchase_issues_uq').on(t.companyId, t.kind, t.year, t.number), index('purchase_issues_supplier_idx').on(t.companyId, t.supplierId)],
);

/** Pedidos de cotação (RFQ) */
export const purchaseRfqs = pgTable(
  'purchase_rfqs',
  {
    id: id(),
    companyId: companyRef(),
    year: integer('year').notNull(),
    number: integer('number').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    date: date('date').notNull(),
    deadline: date('deadline'),
    /** OPEN, CLOSED, AWARDED, CANCELLED */
    status: varchar('status', { length: 10 }).notNull().default('OPEN'),
    notes: text('notes').notNull().default(''),
    awardedSupplierId: uuid('awarded_supplier_id').references(() => suppliers.id),
    orderId: uuid('order_id').references(() => purchaseDocuments.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('purchase_rfqs_uq').on(t.companyId, t.year, t.number)],
);

export const purchaseRfqLines = pgTable(
  'purchase_rfq_lines',
  {
    id: id(),
    companyId: companyRef(),
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => purchaseRfqs.id, { onDelete: 'cascade' }),
    lineNumber: integer('line_number').notNull(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    description: varchar('description', { length: 200 }).notNull(),
    quantity: qty('quantity'),
    unit: varchar('unit', { length: 10 }).notNull().default('UN'),
  },
  (t) => [index('purchase_rfq_lines_idx').on(t.rfqId)],
);

/** Proposta de um fornecedor a um pedido de cotação */
export const purchaseRfqQuotes = pgTable(
  'purchase_rfq_quotes',
  {
    id: id(),
    companyId: companyRef(),
    rfqId: uuid('rfq_id')
      .notNull()
      .references(() => purchaseRfqs.id, { onDelete: 'cascade' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    /** INVITED, RECEIVED, DECLINED */
    status: varchar('status', { length: 10 }).notNull().default('INVITED'),
    receivedDate: date('received_date'),
    leadTimeDays: integer('lead_time_days'),
    paymentTermsDays: integer('payment_terms_days'),
    validUntil: date('valid_until'),
    shippingCost: money('shipping_cost'),
    notes: text('notes').notNull().default(''),
  },
  (t) => [uniqueIndex('purchase_rfq_quotes_uq').on(t.rfqId, t.supplierId)],
);

export const purchaseRfqQuoteLines = pgTable(
  'purchase_rfq_quote_lines',
  {
    id: id(),
    companyId: companyRef(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => purchaseRfqQuotes.id, { onDelete: 'cascade' }),
    rfqLineId: uuid('rfq_line_id')
      .notNull()
      .references(() => purchaseRfqLines.id, { onDelete: 'cascade' }),
    unitCost: price('unit_cost'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    available: boolean('available').notNull().default(true),
  },
  (t) => [uniqueIndex('purchase_rfq_quote_lines_uq').on(t.quoteId, t.rfqLineId)],
);

/** Contratos, acordos comerciais e rappel com fornecedores */
export const purchaseContracts = pgTable(
  'purchase_contracts',
  {
    id: id(),
    companyId: companyRef(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    reference: varchar('reference', { length: 60 }).notNull().default(''),
    title: varchar('title', { length: 200 }).notNull(),
    /** CONTRACT, AGREEMENT, RAPPEL */
    kind: varchar('kind', { length: 10 }).notNull().default('AGREEMENT'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    paymentTermsDays: integer('payment_terms_days'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    /** Compromisso de compra (valor líquido no período) */
    minValue: money('min_value'),
    /** Escalões de rappel: [{ from: '10000', pct: '1' }, …] sobre as compras líquidas do período */
    rappelTiers: jsonb('rappel_tiers').$type<Array<{ from: string; pct: string }>>().notNull().default([]),
    familyId: uuid('family_id').references(() => productFamilies.id, { onDelete: 'set null' }),
    brandId: uuid('brand_id').references(() => brands.id, { onDelete: 'set null' }),
    rebateReceived: money('rebate_received'),
    autoRenew: boolean('auto_renew').notNull().default(false),
    active: boolean('active').notNull().default(true),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('purchase_contracts_supplier_idx').on(t.companyId, t.supplierId)],
);

/** Avaliações periódicas de fornecedores (1 a 5) */
export const supplierEvaluations = pgTable(
  'supplier_evaluations',
  {
    id: id(),
    companyId: companyRef(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    quality: integer('quality').notNull(),
    service: integer('service').notNull(),
    price: integer('price').notNull(),
    notes: text('notes').notNull().default(''),
    userId: uuid('user_id'),
    createdAt: createdAt(),
  },
  (t) => [index('supplier_evaluations_idx').on(t.companyId, t.supplierId)],
);

// ═══════════════════════════ VENDAS ═══════════════════════════

/** Grupos de clientes */
export const customerGroups = pgTable(
  'customer_groups',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    priceListId: uuid('price_list_id'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    paymentTermsDays: integer('payment_terms_days'),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('customer_groups_uq').on(t.companyId, t.code)],
);

/** Tabelas de preços de venda */
export const priceLists = pgTable(
  'price_lists',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    /** Preços indicados com IVA incluído? (informativo: o ERP trabalha sem IVA) */
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    /** Ajuste global sobre o PVP do artigo quando o artigo não tem linha (ex.: -5) */
    adjustPct: numeric('adjust_pct', { precision: 7, scale: 2 }).notNull().default('0'),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('price_lists_uq').on(t.companyId, t.code)],
);

export const priceListItems = pgTable(
  'price_list_items',
  {
    id: id(),
    companyId: companyRef(),
    priceListId: uuid('price_list_id')
      .notNull()
      .references(() => priceLists.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    price: numeric('price', { precision: 18, scale: 6 }).notNull(),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    minQty: qty('min_qty'),
  },
  (t) => [uniqueIndex('price_list_items_uq').on(t.priceListId, t.productId, t.minQty)],
);

/** Campanhas e promoções */
export const salesPromotions = pgTable(
  'sales_promotions',
  {
    id: id(),
    companyId: companyRef(),
    name: varchar('name', { length: 160 }).notNull(),
    /** PERCENT (desconto %), PRICE (preço fixo), OFFER (leve X ofereça Y) */
    kind: varchar('kind', { length: 8 }).notNull().default('PERCENT'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    productIds: jsonb('product_ids').$type<string[]>().notNull().default([]),
    familyIds: jsonb('family_ids').$type<string[]>().notNull().default([]),
    brandIds: jsonb('brand_ids').$type<string[]>().notNull().default([]),
    groupIds: jsonb('group_ids').$type<string[]>().notNull().default([]),
    channels: jsonb('channels').$type<string[]>().notNull().default([]),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    price: numeric('price', { precision: 18, scale: 6 }),
    buyQty: qty('buy_qty'),
    freeQty: qty('free_qty'),
    budget: money('budget'),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('sales_promotions_idx').on(t.companyId, t.startDate)],
);

/** Contratos comerciais, acordos e rappel com clientes */
export const customerContracts = pgTable(
  'customer_contracts',
  {
    id: id(),
    companyId: companyRef(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    reference: varchar('reference', { length: 60 }).notNull().default(''),
    title: varchar('title', { length: 200 }).notNull(),
    /** CONTRACT, AGREEMENT, RAPPEL */
    kind: varchar('kind', { length: 10 }).notNull().default('AGREEMENT'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    paymentTermsDays: integer('payment_terms_days'),
    discountPct: numeric('discount_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    /** Compromisso de compra do cliente no período */
    minValue: money('min_value'),
    rappelTiers: jsonb('rappel_tiers').$type<Array<{ from: string; pct: string }>>().notNull().default([]),
    familyId: uuid('family_id').references(() => productFamilies.id, { onDelete: 'set null' }),
    brandId: uuid('brand_id').references(() => brands.id, { onDelete: 'set null' }),
    rappelPaid: money('rappel_paid'),
    /** Rappel só sobre os artigos deste parceiro */
    partnerId: uuid('partner_id').references(() => partners.id, { onDelete: 'set null' }),
    /** TIERS = escalões; PCT = x% sobre as vendas líquidas; STEP = x% por cada y € de vendas líquidas */
    rappelMode: varchar('rappel_mode', { length: 10 }).notNull().default('TIERS'),
    rappelPct: numeric('rappel_pct', { precision: 5, scale: 2 }).notNull().default('0'),
    rappelStep: money('rappel_step'),
    /** Condições ao artigo: Desc. 1 acordado para artigos concretos */
    items: jsonb('items').$type<Array<{ productId: string; discountPct: string }>>().notNull().default([]),
    autoRenew: boolean('auto_renew').notNull().default(false),
    active: boolean('active').notNull().default(true),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('customer_contracts_customer_idx').on(t.companyId, t.customerId)],
);

/** Devoluções (RET), reclamações (CLAIM) e não conformidades (NC) de clientes */
export const salesIssues = pgTable(
  'sales_issues',
  {
    id: id(),
    companyId: companyRef(),
    kind: varchar('kind', { length: 5 }).notNull().default('CLAIM'),
    year: integer('year').notNull(),
    number: integer('number').notNull(),
    date: date('date').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    reason: varchar('reason', { length: 40 }).notNull().default(''),
    description: text('description').notNull().default(''),
    quantity: qty('quantity'),
    value: money('value'),
    /** OPEN, PROGRESS, RESOLVED, REJECTED */
    status: varchar('status', { length: 10 }).notNull().default('OPEN'),
    /** CREDIT, REPLACE, DISCOUNT, NONE */
    resolutionType: varchar('resolution_type', { length: 10 }).notNull().default(''),
    resolution: text('resolution').notNull().default(''),
    creditDocumentId: uuid('credit_document_id').references(() => documents.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('sales_issues_uq').on(t.companyId, t.kind, t.year, t.number), index('sales_issues_customer_idx').on(t.companyId, t.customerId)],
);

/** Oportunidades de negócio (pipeline) */
export const opportunities = pgTable(
  'opportunities',
  {
    id: id(),
    companyId: companyRef(),
    title: varchar('title', { length: 200 }).notNull(),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    salespersonId: uuid('salesperson_id').references(() => salespeople.id, { onDelete: 'set null' }),
    /** QUALIFY, PROPOSAL, NEGOTIATION, WON, LOST */
    stage: varchar('stage', { length: 12 }).notNull().default('QUALIFY'),
    value: money('value'),
    probability: integer('probability').notNull().default(20),
    expectedClose: date('expected_close'),
    proposalId: uuid('proposal_id').references(() => proposals.id, { onDelete: 'set null' }),
    source: varchar('source', { length: 40 }).notNull().default(''),
    lostReason: varchar('lost_reason', { length: 200 }).notNull().default(''),
    notes: text('notes').notNull().default(''),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('opportunities_idx').on(t.companyId, t.stage)],
);

/** Territórios comerciais */
export const territories = pgTable(
  'territories',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    salespersonId: uuid('salesperson_id').references(() => salespeople.id, { onDelete: 'set null' }),
    /** Localidades e prefixos de código postal abrangidos */
    cities: jsonb('cities').$type<string[]>().notNull().default([]),
    postalPrefixes: jsonb('postal_prefixes').$type<string[]>().notNull().default([]),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('territories_uq').on(t.companyId, t.code)],
);

/** Configurações comerciais (políticas, automatismos, tipos de documento, plano de crescimento) */
export const salesSettings = pgTable('sales_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  policies: jsonb('policies').$type<Record<string, unknown>>().notNull().default({}),
  automations: jsonb('automations').$type<Record<string, unknown>>().notNull().default({}),
  types: jsonb('types').$type<Record<string, { enabled?: boolean }>>().notNull().default({}),
  growthPlan: jsonb('growth_plan').$type<Array<Record<string, unknown>>>().notNull().default([]),
  updatedAt: updatedAt(),
});

/** Aprovações comerciais: descontos excecionais, margens abaixo do mínimo, limites de crédito */
export const salesApprovals = pgTable(
  'sales_approvals',
  {
    id: id(),
    companyId: companyRef(),
    /** DISCOUNT, MARGIN, CREDIT */
    kind: varchar('kind', { length: 8 }).notNull(),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    /** Valor pedido (desconto %, margem %, novo limite €) e referência (máximo permitido / mínimo) */
    requested: numeric('requested', { precision: 18, scale: 2 }).notNull().default('0'),
    reference: numeric('reference', { precision: 18, scale: 2 }).notNull().default('0'),
    reason: text('reason').notNull().default(''),
    /** P (pendente), A (aprovado), R (recusado) */
    status: varchar('status', { length: 1 }).notNull().default('P'),
    requestedBy: uuid('requested_by'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [index('sales_approvals_idx').on(t.companyId, t.status)],
);

// ═════════════════════════════ WMS — gestão de armazém ═════════════════════════════

/** Zonas do armazém: RECECAO, RESERVA, PICKING, EXPEDICAO, QUARENTENA, FRIO, DEVOLUCOES */
export const wmsZones = pgTable(
  'wms_zones',
  {
    id: id(),
    companyId: companyRef(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    type: varchar('type', { length: 12 }).notNull().default('RESERVA'),
    /** Classe ABC preferida (slotting) e temperatura */
    abc: varchar('abc', { length: 1 }).notNull().default(''),
    temperature: varchar('temperature', { length: 20 }).notNull().default(''),
    color: varchar('color', { length: 9 }).notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('wms_zones_uq').on(t.warehouseId, t.code)],
);

/** Posições (localizações): corredor · estante · nível · posição */
export const wmsBins = pgTable(
  'wms_bins',
  {
    id: id(),
    companyId: companyRef(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'cascade' }),
    zoneId: uuid('zone_id').references(() => wmsZones.id, { onDelete: 'set null' }),
    code: varchar('code', { length: 30 }).notNull(),
    aisle: varchar('aisle', { length: 20 }).notNull().default(''),
    rack: varchar('rack', { length: 20 }).notNull().default(''),
    level: varchar('level', { length: 20 }).notNull().default(''),
    position: varchar('position', { length: 20 }).notNull().default(''),
    /** PICKING, PALETE, PRATELEIRA, CHAO, ESPECIAL (receção, expedição, quarentena) */
    type: varchar('type', { length: 10 }).notNull().default('PALETE'),
    capacityL: numeric('capacity_l', { precision: 12, scale: 2 }).notNull().default('0'),
    maxWeightKg: numeric('max_weight_kg', { precision: 12, scale: 2 }).notNull().default('0'),
    maxPallets: integer('max_pallets').notNull().default(0),
    /** Ordem no percurso de picking e coordenadas no mapa */
    pickSeq: integer('pick_seq').notNull().default(0),
    x: integer('x').notNull().default(0),
    y: integer('y').notNull().default(0),
    blocked: boolean('blocked').notNull().default(false),
    blockReason: varchar('block_reason', { length: 120 }).notNull().default(''),
    /** Artigo fixo da posição (picking) e limites de reposição */
    fixedProductId: uuid('fixed_product_id').references(() => products.id, { onDelete: 'set null' }),
    minQty: qty('min_qty'),
    maxQty: qty('max_qty'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wms_bins_uq').on(t.warehouseId, t.code), index('wms_bins_zone_idx').on(t.zoneId)],
);

/** Lotes, colheitas e validades */
export const wmsLots = pgTable(
  'wms_lots',
  {
    id: id(),
    companyId: companyRef(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 40 }).notNull(),
    harvest: varchar('harvest', { length: 10 }).notNull().default(''),
    productionDate: date('production_date'),
    expiryDate: date('expiry_date'),
    supplierId: uuid('supplier_id'),
    receiptId: uuid('receipt_id'),
    /** LIBERADO, QUARENTENA, BLOQUEADO */
    status: varchar('status', { length: 10 }).notNull().default('LIBERADO'),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wms_lots_uq').on(t.companyId, t.productId, t.code), index('wms_lots_expiry_idx').on(t.companyId, t.expiryDate)],
);

/** Números de série */
export const wmsSerials = pgTable(
  'wms_serials',
  {
    id: id(),
    companyId: companyRef(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    serial: varchar('serial', { length: 60 }).notNull(),
    lotId: uuid('lot_id').references(() => wmsLots.id, { onDelete: 'set null' }),
    /** STOCK, EXPEDIDO, DEVOLVIDO, ABATIDO */
    status: varchar('status', { length: 10 }).notNull().default('STOCK'),
    receiptId: uuid('receipt_id'),
    documentId: uuid('document_id'),
    notes: varchar('notes', { length: 200 }).notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wms_serials_uq').on(t.companyId, t.productId, t.serial)],
);

/** Stock por posição e lote (o total por armazém continua em stock_levels) */
export const wmsBinStock = pgTable(
  'wms_bin_stock',
  {
    id: id(),
    companyId: companyRef(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'cascade' }),
    binId: uuid('bin_id')
      .notNull()
      .references(() => wmsBins.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    lotId: uuid('lot_id').references(() => wmsLots.id, { onDelete: 'set null' }),
    quantity: qty('quantity'),
    receivedAt: date('received_at').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [index('wms_bin_stock_prod_idx').on(t.companyId, t.productId, t.warehouseId), index('wms_bin_stock_bin_idx').on(t.binId)],
);

/** Histórico de movimentos físicos no armazém (arrumação, reposição, saídas, abates…) */
export const wmsMoves = pgTable(
  'wms_moves',
  {
    id: id(),
    companyId: companyRef(),
    warehouseId: uuid('warehouse_id').notNull(),
    /** ENTRADA, SAIDA, ARRUMACAO, MOVIMENTO, REPOSICAO, CROSSDOCK, QUARENTENA, ABATE, REINTEGRACAO, AJUSTE */
    kind: varchar('kind', { length: 12 }).notNull(),
    productId: uuid('product_id').notNull(),
    lotId: uuid('lot_id'),
    fromBinId: uuid('from_bin_id'),
    toBinId: uuid('to_bin_id'),
    quantity: qty('quantity'),
    reference: varchar('reference', { length: 120 }).notNull().default(''),
    documentId: uuid('document_id'),
    stockMovementId: uuid('stock_movement_id'),
    taskId: uuid('task_id'),
    operatorId: uuid('operator_id'),
    userId: uuid('user_id'),
    createdAt: createdAt(),
  },
  (t) => [index('wms_moves_idx').on(t.companyId, t.createdAt), index('wms_moves_lot_idx').on(t.lotId), index('wms_moves_prod_idx').on(t.companyId, t.productId)],
);

/** Receções (inbound): previstas, ASN, agendadas, em descarga, conferidas, arrumadas */
export const wmsReceipts = pgTable(
  'wms_receipts',
  {
    id: id(),
    companyId: companyRef(),
    number: integer('number').notNull(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    supplierId: uuid('supplier_id'),
    /** Encomenda a fornecedor (ECF) e documento de entrada gerado (VGR) */
    orderId: uuid('order_id'),
    entryId: uuid('entry_id'),
    /** Aviso de expedição (ASN) do fornecedor */
    asnRef: varchar('asn_ref', { length: 60 }).notNull().default(''),
    carrier: varchar('carrier', { length: 120 }).notNull().default(''),
    plate: varchar('plate', { length: 20 }).notNull().default(''),
    expectedDate: date('expected_date'),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    dockId: uuid('dock_id'),
    /** PREVISTA, AGENDADA, DESCARGA, CONFERIDA, QUALIDADE, ARRUMACAO, FECHADA, ANULADA */
    status: varchar('status', { length: 10 }).notNull().default('PREVISTA'),
    pallets: integer('pallets').notNull().default(0),
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    qcNotes: text('qc_notes').notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wms_receipts_uq').on(t.companyId, t.number), index('wms_receipts_status_idx').on(t.companyId, t.status)],
);
export const wmsReceiptLines = pgTable(
  'wms_receipt_lines',
  {
    id: id(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => wmsReceipts.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    orderLineId: uuid('order_line_id'),
    expectedQty: qty('expected_qty'),
    receivedQty: numeric('received_qty', { precision: 18, scale: 4 }),
    damagedQty: qty('damaged_qty'),
    lotCode: varchar('lot_code', { length: 40 }).notNull().default(''),
    harvest: varchar('harvest', { length: 10 }).notNull().default(''),
    expiryDate: date('expiry_date'),
    lotId: uuid('lot_id'),
    /** OK, QUARENTENA, REJEITADO (controlo de qualidade) */
    qcStatus: varchar('qc_status', { length: 10 }).notNull().default(''),
    qcNote: varchar('qc_note', { length: 200 }).notNull().default(''),
    putawayQty: qty('putaway_qty'),
    crossDockQty: qty('cross_dock_qty'),
    labels: integer('labels').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('wms_receipt_lines_idx').on(t.receiptId)],
);

/** Cais de carga e descarga */
export const wmsDocks = pgTable(
  'wms_docks',
  {
    id: id(),
    companyId: companyRef(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouses.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    /** IN, OUT, MISTO */
    type: varchar('type', { length: 5 }).notNull().default('MISTO'),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('wms_docks_uq').on(t.warehouseId, t.code)],
);

/** Parque (YMS): agendamentos de veículos, entradas, cais e saídas */
export const wmsYardVisits = pgTable(
  'wms_yard_visits',
  {
    id: id(),
    companyId: companyRef(),
    warehouseId: uuid('warehouse_id').notNull(),
    /** DESCARGA ou CARGA */
    kind: varchar('kind', { length: 8 }).notNull().default('DESCARGA'),
    plate: varchar('plate', { length: 20 }).notNull().default(''),
    trailer: varchar('trailer', { length: 30 }).notNull().default(''),
    container: varchar('container', { length: 30 }).notNull().default(''),
    carrier: varchar('carrier', { length: 120 }).notNull().default(''),
    driver: varchar('driver', { length: 120 }).notNull().default(''),
    phone: varchar('phone', { length: 30 }).notNull().default(''),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    durationMin: integer('duration_min').notNull().default(60),
    dockId: uuid('dock_id'),
    receiptId: uuid('receipt_id'),
    shipmentId: uuid('shipment_id'),
    /** AGENDADA, PARQUE, CAIS, SAIU, FALTOU, ANULADA */
    status: varchar('status', { length: 8 }).notNull().default('AGENDADA'),
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    dockedAt: timestamp('docked_at', { withTimezone: true }),
    leftAt: timestamp('left_at', { withTimezone: true }),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [index('wms_yard_idx').on(t.companyId, t.scheduledAt)],
);

/** Transferências entre armazéns (com stock em trânsito) */
export const wmsTransfers = pgTable(
  'wms_transfers',
  {
    id: id(),
    companyId: companyRef(),
    number: integer('number').notNull(),
    fromWarehouseId: uuid('from_warehouse_id').notNull(),
    toWarehouseId: uuid('to_warehouse_id').notNull(),
    /** PREPARACAO, TRANSITO, RECEBIDA, ANULADA */
    status: varchar('status', { length: 10 }).notNull().default('PREPARACAO'),
    expectedDate: date('expected_date'),
    vehicleId: uuid('vehicle_id'),
    shippedAt: timestamp('shipped_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    lines: jsonb('lines').$type<Array<{ productId: string; quantity: string; received?: string }>>().notNull().default([]),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wms_transfers_uq').on(t.companyId, t.number)],
);

/** Operadores de armazém */
export const wmsOperators = pgTable(
  'wms_operators',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    employeeId: uuid('employee_id'),
    userId: uuid('user_id'),
    /** OPERADOR, CHEFE_EQUIPA, EMPILHADOR, CONFERENTE, MOTORISTA */
    role: varchar('role', { length: 14 }).notNull().default('OPERADOR'),
    shift: varchar('shift', { length: 10 }).notNull().default('MANHA'),
    skills: jsonb('skills').$type<string[]>().notNull().default([]),
    warehouseId: uuid('warehouse_id'),
    costPerHour: numeric('cost_per_hour', { precision: 10, scale: 2 }).notNull().default('0'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wms_operators_uq').on(t.companyId, t.code)],
);

/** Tarefas de armazém (arrumação, picking, reposição, contagem, carga, descarga…) */
export const wmsTasks = pgTable(
  'wms_tasks',
  {
    id: id(),
    companyId: companyRef(),
    warehouseId: uuid('warehouse_id'),
    kind: varchar('kind', { length: 12 }).notNull(),
    /** PENDENTE, ATRIBUIDA, CURSO, CONCLUIDA, ANULADA */
    status: varchar('status', { length: 10 }).notNull().default('PENDENTE'),
    priority: integer('priority').notNull().default(2),
    title: varchar('title', { length: 200 }).notNull(),
    operatorId: uuid('operator_id'),
    refType: varchar('ref_type', { length: 12 }).notNull().default(''),
    refId: uuid('ref_id'),
    productId: uuid('product_id'),
    lotId: uuid('lot_id'),
    fromBinId: uuid('from_bin_id'),
    toBinId: uuid('to_bin_id'),
    quantity: qty('quantity'),
    lines: integer('lines').notNull().default(1),
    dueAt: timestamp('due_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('wms_tasks_idx').on(t.companyId, t.status), index('wms_tasks_ref_idx').on(t.refType, t.refId)],
);

/** Equipamentos (empilhadores, porta-paletes, terminais, balanças) e manutenção */
export const wmsEquipment = pgTable(
  'wms_equipment',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    type: varchar('type', { length: 14 }).notNull().default('EMPILHADOR'),
    warehouseId: uuid('warehouse_id'),
    operatorId: uuid('operator_id'),
    /** DISPONIVEL, USO, AVARIA, MANUTENCAO, INATIVO */
    status: varchar('status', { length: 10 }).notNull().default('DISPONIVEL'),
    serial: varchar('serial', { length: 60 }).notNull().default(''),
    hours: numeric('hours', { precision: 12, scale: 1 }).notNull().default('0'),
    maintenanceEveryDays: integer('maintenance_every_days').notNull().default(180),
    lastMaintenance: date('last_maintenance'),
    nextMaintenance: date('next_maintenance'),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wms_equipment_uq').on(t.companyId, t.code)],
);
export const wmsMaintenance = pgTable(
  'wms_maintenance',
  {
    id: id(),
    companyId: companyRef(),
    equipmentId: uuid('equipment_id')
      .notNull()
      .references(() => wmsEquipment.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    /** PREVENTIVA, CORRETIVA, INSPECAO */
    kind: varchar('kind', { length: 10 }).notNull().default('PREVENTIVA'),
    description: text('description').notNull().default(''),
    cost: money('cost'),
    supplier: varchar('supplier', { length: 120 }).notNull().default(''),
    done: boolean('done').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index('wms_maint_idx').on(t.equipmentId)],
);

/** Volumes (caixas e paletes) do embalamento */
export const wmsPackages = pgTable(
  'wms_packages',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 30 }).notNull(),
    pickingId: uuid('picking_id'),
    documentId: uuid('document_id'),
    customerId: uuid('customer_id'),
    /** CAIXA, PALETE */
    type: varchar('type', { length: 6 }).notNull().default('CAIXA'),
    palletId: uuid('pallet_id'),
    contents: jsonb('contents').$type<Array<{ productId: string; quantity: string }>>().notNull().default([]),
    expectedWeightKg: numeric('expected_weight_kg', { precision: 12, scale: 3 }).notNull().default('0'),
    weightKg: numeric('weight_kg', { precision: 12, scale: 3 }),
    lengthCm: numeric('length_cm', { precision: 10, scale: 1 }).notNull().default('0'),
    widthCm: numeric('width_cm', { precision: 10, scale: 1 }).notNull().default('0'),
    heightCm: numeric('height_cm', { precision: 10, scale: 1 }).notNull().default('0'),
    shipmentId: uuid('shipment_id'),
    loaded: boolean('loaded').notNull().default(false),
    labelPrinted: boolean('label_printed').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wms_packages_uq').on(t.companyId, t.code), index('wms_packages_doc_idx').on(t.documentId)],
);

/** Expedições (cargas) */
export const wmsShipments = pgTable(
  'wms_shipments',
  {
    id: id(),
    companyId: companyRef(),
    number: integer('number').notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    date: date('date').notNull(),
    dockId: uuid('dock_id'),
    vehicleId: uuid('vehicle_id'),
    carrierId: uuid('carrier_id'),
    routeId: uuid('route_id'),
    destination: varchar('destination', { length: 120 }).notNull().default(''),
    /** PLANEADA, CARGA, CARREGADA, EXPEDIDA, ANULADA */
    status: varchar('status', { length: 10 }).notNull().default('PLANEADA'),
    /** Encomendas (documentos) pela ordem de carga */
    documentIds: jsonb('document_ids').$type<string[]>().notNull().default([]),
    loadedIds: jsonb('loaded_ids').$type<string[]>().notNull().default([]),
    departedAt: timestamp('departed_at', { withTimezone: true }),
    checkedBy: uuid('checked_by'),
    notes: text('notes').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('wms_shipments_uq').on(t.companyId, t.number)],
);

/** Logística inversa: devoluções de clientes e a fornecedores, danos, quebras, abates */
export const wmsReturns = pgTable(
  'wms_returns',
  {
    id: id(),
    companyId: companyRef(),
    number: integer('number').notNull(),
    /** CLIENTE, FORNECEDOR, DANO (mercadoria danificada no armazém) */
    kind: varchar('kind', { length: 10 }).notNull(),
    warehouseId: uuid('warehouse_id').notNull(),
    customerId: uuid('customer_id'),
    supplierId: uuid('supplier_id'),
    documentId: uuid('document_id'),
    /** Nota de crédito ao cliente emitida por esta devolução */
    creditDocumentId: uuid('credit_document_id'),
    /** Devolução ao fornecedor (VDF) criada a partir desta devolução */
    purchaseDocumentId: uuid('purchase_document_id'),
    date: date('date').notNull(),
    /** ABERTA, INSPECAO, FECHADA, ANULADA */
    status: varchar('status', { length: 10 }).notNull().default('ABERTA'),
    reason: varchar('reason', { length: 120 }).notNull().default(''),
    lines: jsonb('lines')
      .$type<
        Array<{
          productId: string;
          lotId?: string | null;
          quantity: string;
          condition: string;
          decision: string;
          done?: boolean;
          value?: number;
          binId?: string | null;
          originLineId?: string | null;
        }>
      >()
      .notNull()
      .default([]),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('wms_returns_uq').on(t.companyId, t.number)],
);

/** Configurações do WMS: regras, estratégias, automatismos, turnos, custos e integrações */
export const wmsSettings = pgTable('wms_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  rules: jsonb('rules').$type<Record<string, unknown>>().notNull().default({}),
  picking: jsonb('picking').$type<Record<string, unknown>>().notNull().default({}),
  putaway: jsonb('putaway').$type<Record<string, unknown>>().notNull().default({}),
  automations: jsonb('automations').$type<Record<string, unknown>>().notNull().default({}),
  shifts: jsonb('shifts').$type<Array<Record<string, unknown>>>().notNull().default([]),
  costs: jsonb('costs').$type<Record<string, unknown>>().notNull().default({}),
  integrations: jsonb('integrations').$type<Record<string, unknown>>().notNull().default({}),
  /** Já se distribuiu o stock inicial pelas posições */
  initialized: boolean('initialized').notNull().default(false),
  updatedAt: updatedAt(),
});

// ───────────────────────────── TMS — gestão de transportes ─────────────────────────────

/** Viaturas: dados de frota (o resto está em vehicles) */
export const tmsVehicles = pgTable('tms_vehicles', {
  vehicleId: uuid('vehicle_id')
    .primaryKey()
    .references(() => vehicles.id, { onDelete: 'cascade' }),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  /** Tipo de viatura: LIGEIRO, COMERCIAL, PESADO, MOTOCICLO, REBOQUE */
  type: varchar('type', { length: 12 }).notNull().default('COMERCIAL'),
  /** Categoria legal (Regulamento (UE) 2018/858): M1, N1, N2, N3, O1 a O4, L */
  legalCategory: varchar('legal_category', { length: 3 }).notNull().default('N1'),
  /** Utilização: ADMINISTRACAO, COMERCIAL, DISTRIBUICAO, SERVICO, PRODUCAO */
  usage: varchar('usage', { length: 14 }).notNull().default('DISTRIBUICAO'),
  /** Propriedade: PROPRIA, LEASING, RENTING, ALUGUER */
  ownership: varchar('ownership', { length: 10 }).notNull().default('PROPRIA'),
  /** Motorização: GASOLINA, GASOLEO, ELETRICO, HIBRIDO, PLUGIN, GPL */
  fuel: varchar('fuel', { length: 10 }).notNull().default('GASOLEO'),
  /** Carroçaria: PASSAGEIROS, FURGAO, CAIXA_ABERTA, CAIXA_FECHADA, FRIGORIFICA */
  body: varchar('body', { length: 14 }).notNull().default('FURGAO'),
  /** Afetação: EMPRESA, DEPARTAMENTO, CENTRO_CUSTO (+ qual) */
  allocation: varchar('allocation', { length: 14 }).notNull().default('EMPRESA'),
  allocationRef: varchar('allocation_ref', { length: 120 }).notNull().default(''),
  /** Regime de utilização: EXCLUSIVA, PARTILHADA, FROTA_COMUM */
  usageRegime: varchar('usage_regime', { length: 12 }).notNull().default('FROTA_COMUM'),
  /** Consumo médio: L/100 km (ou kWh/100 km nos elétricos) */
  consumption: numeric('consumption', { precision: 6, scale: 2 }).notNull().default('0'),
  pallets: integer('pallets').notNull().default(0),
  odometer: integer('odometer').notNull().default(0),
  /** Estado: ATIVA, DISPONIVEL, EM_UTILIZACAO, MANUTENCAO, IMOBILIZADA, ABATIDA */
  status: varchar('status', { length: 14 }).notNull().default('DISPONIVEL'),
  costPerKm: numeric('cost_per_km', { precision: 8, scale: 3 }).notNull().default('0'),
  /** Validade do seguro, IPO, IUC, tacógrafo, licença comunitária */
  insuranceExpiry: date('insurance_expiry', { mode: 'string' }),
  inspectionExpiry: date('inspection_expiry', { mode: 'string' }),
  taxExpiry: date('tax_expiry', { mode: 'string' }),
  tachographExpiry: date('tachograph_expiry', { mode: 'string' }),
  licenseExpiry: date('license_expiry', { mode: 'string' }),
  nextServiceKm: integer('next_service_km'),
  nextServiceDate: date('next_service_date', { mode: 'string' }),
  serviceEveryKm: integer('service_every_km').notNull().default(30000),
  /** Pneus: [{position, brand, mountedAt, mountedKm, treadMm}] */
  tyres: jsonb('tyres').$type<Array<Record<string, unknown>>>().notNull().default([]),
  notes: text('notes').notNull().default(''),
  updatedAt: updatedAt(),
});

/** Registo da viatura: abastecimentos, manutenções, inspeções, seguros, pneus, avarias, portagens */
export const tmsVehicleEvents = pgTable(
  'tms_vehicle_events',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => vehicles.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    kind: varchar('kind', { length: 16 }).notNull(),
    odometer: integer('odometer'),
    liters: numeric('liters', { precision: 10, scale: 2 }).notNull().default('0'),
    amount: money('amount'),
    description: text('description').notNull().default(''),
    tripId: uuid('trip_id'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('tms_vehicle_events_idx').on(t.vehicleId, t.date)],
);

/** Motoristas */
export const tmsDrivers = pgTable(
  'tms_drivers',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    employeeId: uuid('employee_id').references(() => employees.id, { onDelete: 'set null' }),
    userId: uuid('user_id'),
    phone: varchar('phone', { length: 30 }).notNull().default(''),
    licenseNumber: varchar('license_number', { length: 30 }).notNull().default(''),
    licenseCategories: varchar('license_categories', { length: 30 }).notNull().default('B'),
    licenseExpiry: date('license_expiry', { mode: 'string' }),
    /** Cartão de condutor (tacógrafo), CAM/CQM, exame médico, ADR */
    cardExpiry: date('card_expiry', { mode: 'string' }),
    cqmExpiry: date('cqm_expiry', { mode: 'string' }),
    medicalExpiry: date('medical_expiry', { mode: 'string' }),
    adrExpiry: date('adr_expiry', { mode: 'string' }),
    /** DISPONIVEL, ROTA, FOLGA, FERIAS, BAIXA */
    status: varchar('status', { length: 10 }).notNull().default('DISPONIVEL'),
    shiftStart: varchar('shift_start', { length: 5 }).notNull().default('08:00'),
    shiftEnd: varchar('shift_end', { length: 5 }).notNull().default('17:00'),
    costPerHour: numeric('cost_per_hour', { precision: 8, scale: 2 }).notNull().default('0'),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    /** Formações: [{name, date, expiry}] */
    trainings: jsonb('trainings').$type<Array<Record<string, unknown>>>().notNull().default([]),
    notes: text('notes').notNull().default(''),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('tms_drivers_code_uq').on(t.companyId, t.code)],
);

/** Tempos de condução, trabalho e descanso */
export const tmsDriverLogs = pgTable(
  'tms_driver_logs',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    driverId: uuid('driver_id')
      .notNull()
      .references(() => tmsDrivers.id, { onDelete: 'cascade' }),
    /** CONDUCAO, TRABALHO, DISPONIBILIDADE, DESCANSO */
    kind: varchar('kind', { length: 16 }).notNull(),
    startAt: timestamp('start_at', { withTimezone: true }).notNull(),
    endAt: timestamp('end_at', { withTimezone: true }).notNull(),
    tripId: uuid('trip_id'),
    notes: varchar('notes', { length: 300 }).notNull().default(''),
  },
  (t) => [index('tms_driver_logs_idx').on(t.driverId, t.startAt)],
);

/** Zonas de distribuição (por códigos postais) com dias de entrega */
export const tmsZones = pgTable(
  'tms_zones',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    /** Prefixos ou intervalos de código postal: ["4000-4499", "45"] */
    postalRanges: jsonb('postal_ranges').$type<string[]>().notNull().default([]),
    /** Dias de entrega (1 = segunda … 7 = domingo) */
    weekdays: jsonb('weekdays').$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
    cutoff: varchar('cutoff', { length: 5 }).notNull().default('16:00'),
    leadDays: integer('lead_days').notNull().default(1),
    color: varchar('color', { length: 9 }).notNull().default('#a9b58a'),
    active: boolean('active').notNull().default(true),
  },
  (t) => [uniqueIndex('tms_zones_code_uq').on(t.companyId, t.code)],
);

/** Viagens (rotas planeadas): viatura, motorista ou transportador, ordens por ordem de entrega */
export const tmsTrips = pgTable(
  'tms_trips',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    /** PLANEADA, ATRIBUIDA, CARREGADA, EXECUCAO, CONCLUIDA, ANULADA */
    status: varchar('status', { length: 10 }).notNull().default('PLANEADA'),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    driverId: uuid('driver_id').references(() => tmsDrivers.id, { onDelete: 'set null' }),
    /** Subcontratada a um transportador */
    carrierId: uuid('carrier_id').references(() => carriers.id, { onDelete: 'set null' }),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id, { onDelete: 'set null' }),
    zoneId: uuid('zone_id').references(() => tmsZones.id, { onDelete: 'set null' }),
    origin: varchar('origin', { length: 300 }).notNull().default(''),
    originPostalCode: varchar('origin_postal_code', { length: 20 }).notNull().default(''),
    originCity: varchar('origin_city', { length: 100 }).notNull().default(''),
    plannedStart: timestamp('planned_start', { withTimezone: true }),
    plannedEnd: timestamp('planned_end', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    plannedKm: numeric('planned_km', { precision: 10, scale: 1 }).notNull().default('0'),
    emptyKm: numeric('empty_km', { precision: 10, scale: 1 }).notNull().default('0'),
    startOdometer: integer('start_odometer'),
    endOdometer: integer('end_odometer'),
    weightKg: numeric('weight_kg', { precision: 12, scale: 2 }).notNull().default('0'),
    volumeM3: numeric('volume_m3', { precision: 10, scale: 2 }).notNull().default('0'),
    pallets: integer('pallets').notNull().default(0),
    fuelL: numeric('fuel_l', { precision: 10, scale: 2 }).notNull().default('0'),
    fuelCost: money('fuel_cost'),
    tolls: money('tolls'),
    otherCosts: money('other_costs'),
    carrierCost: money('carrier_cost'),
    co2Kg: numeric('co2_kg', { precision: 10, scale: 2 }).notNull().default('0'),
    /** Mapa de entregas de onde veio (mapas existentes) */
    deliveryRouteId: uuid('delivery_route_id').references(() => deliveryRoutes.id, { onDelete: 'set null' }),
    /** Última posição GPS conhecida */
    lastLat: numeric('last_lat', { precision: 9, scale: 6 }),
    lastLng: numeric('last_lng', { precision: 9, scale: 6 }),
    lastPositionAt: timestamp('last_position_at', { withTimezone: true }),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('tms_trips_number_uq').on(t.companyId, t.number), index('tms_trips_date_idx').on(t.companyId, t.date)],
);

/** Ordens de transporte: entregas, recolhas, transferências, devoluções e retorno de embalagens */
export const tmsOrders = pgTable(
  'tms_orders',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    /** ENTREGA, RECOLHA, TRANSFERENCIA, DEVOLUCAO, EMBALAGENS */
    kind: varchar('kind', { length: 14 }).notNull().default('ENTREGA'),
    /** PENDENTE, PLANEADA, ATRIBUIDA, EXECUCAO, ENTREGUE, PARCIAL, RECUSADA, FALHADA, ANULADA */
    status: varchar('status', { length: 10 }).notNull().default('PENDENTE'),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    supplierId: uuid('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    purchaseId: uuid('purchase_id').references(() => purchaseDocuments.id, { onDelete: 'set null' }),
    warehouseId: uuid('warehouse_id').references(() => warehouses.id, { onDelete: 'set null' }),
    toWarehouseId: uuid('to_warehouse_id').references(() => warehouses.id, { onDelete: 'set null' }),
    reference: varchar('reference', { length: 60 }).notNull().default(''),
    originName: varchar('origin_name', { length: 200 }).notNull().default(''),
    originAddress: varchar('origin_address', { length: 200 }).notNull().default(''),
    originPostalCode: varchar('origin_postal_code', { length: 20 }).notNull().default(''),
    originCity: varchar('origin_city', { length: 100 }).notNull().default(''),
    destName: varchar('dest_name', { length: 200 }).notNull().default(''),
    destAddress: varchar('dest_address', { length: 200 }).notNull().default(''),
    destPostalCode: varchar('dest_postal_code', { length: 20 }).notNull().default(''),
    destCity: varchar('dest_city', { length: 100 }).notNull().default(''),
    contact: varchar('contact', { length: 120 }).notNull().default(''),
    phone: varchar('phone', { length: 30 }).notNull().default(''),
    date: date('date', { mode: 'string' }).notNull(),
    windowStart: varchar('window_start', { length: 5 }).notNull().default(''),
    windowEnd: varchar('window_end', { length: 5 }).notNull().default(''),
    /** 1 urgente … 3 normal */
    priority: integer('priority').notNull().default(3),
    weightKg: numeric('weight_kg', { precision: 12, scale: 2 }).notNull().default('0'),
    volumeM3: numeric('volume_m3', { precision: 10, scale: 3 }).notNull().default('0'),
    pallets: integer('pallets').notNull().default(0),
    packages: integer('packages').notNull().default(0),
    value: money('value'),
    zoneId: uuid('zone_id').references(() => tmsZones.id, { onDelete: 'set null' }),
    tripId: uuid('trip_id').references(() => tmsTrips.id, { onDelete: 'set null' }),
    seq: integer('seq').notNull().default(0),
    eta: timestamp('eta', { withTimezone: true }),
    legKm: numeric('leg_km', { precision: 10, scale: 1 }).notNull().default('0'),
    /** Comprovativo de entrega (ePOD) */
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    receivedBy: varchar('received_by', { length: 120 }).notNull().default(''),
    signature: text('signature'),
    photo: text('photo'),
    podLat: numeric('pod_lat', { precision: 9, scale: 6 }),
    podLng: numeric('pod_lng', { precision: 9, scale: 6 }),
    deliveredQtyPct: integer('delivered_qty_pct'),
    /** Incidência: DANO, FALTA, RECUSA, AUSENTE, MORADA, ATRASO, OUTRA */
    incident: varchar('incident', { length: 10 }).notNull().default(''),
    incidentNotes: text('incident_notes').notNull().default(''),
    attempts: integer('attempts').notNull().default(0),
    /** Retorno de paletes e embalagens recolhidas */
    returnPallets: integer('return_pallets').notNull().default(0),
    returnPackages: integer('return_packages').notNull().default(0),
    /** Reentrega de uma ordem falhada */
    parentId: uuid('parent_id'),
    carrierId: uuid('carrier_id').references(() => carriers.id, { onDelete: 'set null' }),
    trackingNumber: varchar('tracking_number', { length: 60 }).notNull().default(''),
    carrierCost: money('carrier_cost'),
    /** Valor de transporte cobrado ao cliente */
    price: money('price'),
    notes: text('notes').notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('tms_orders_number_uq').on(t.companyId, t.number),
    index('tms_orders_status_idx').on(t.companyId, t.status, t.date),
    index('tms_orders_trip_idx').on(t.tripId),
    index('tms_orders_doc_idx').on(t.documentId),
  ],
);

/** Tracking: posições GPS e acontecimentos (partida, chegada, entrega, falha, desvio, atraso, geofence) */
export const tmsEvents = pgTable(
  'tms_events',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    tripId: uuid('trip_id').references(() => tmsTrips.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id').references(() => tmsOrders.id, { onDelete: 'cascade' }),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    kind: varchar('kind', { length: 14 }).notNull(),
    lat: numeric('lat', { precision: 9, scale: 6 }),
    lng: numeric('lng', { precision: 9, scale: 6 }),
    speedKmh: integer('speed_kmh'),
    notes: varchar('notes', { length: 500 }).notNull().default(''),
  },
  (t) => [index('tms_events_trip_idx').on(t.tripId, t.at)],
);

/** Tarifários: dos transportadores (carrierId) ou próprios, cobrados aos clientes (carrierId nulo) */
export const tmsTariffs = pgTable('tms_tariffs', {
  id: id(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  carrierId: uuid('carrier_id').references(() => carriers.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  zoneId: uuid('zone_id').references(() => tmsZones.id, { onDelete: 'set null' }),
  /** KG, PALETE, VOLUME, ENTREGA, VIAGEM, KM */
  basis: varchar('basis', { length: 8 }).notNull().default('KG'),
  minQty: numeric('min_qty', { precision: 12, scale: 2 }).notNull().default('0'),
  maxQty: numeric('max_qty', { precision: 12, scale: 2 }).notNull().default('0'),
  price: numeric('price', { precision: 12, scale: 4 }).notNull().default('0'),
  fixed: money('fixed'),
  minCharge: money('min_charge'),
  fuelPct: numeric('fuel_pct', { precision: 6, scale: 2 }).notNull().default('0'),
  transitDays: integer('transit_days').notNull().default(1),
  validFrom: date('valid_from', { mode: 'string' }),
  validTo: date('valid_to', { mode: 'string' }),
  /** Contrato: referência, nível de serviço, prazo de pagamento */
  contractRef: varchar('contract_ref', { length: 60 }).notNull().default(''),
  slaPct: numeric('sla_pct', { precision: 5, scale: 2 }).notNull().default('0'),
  paymentDays: integer('payment_days').notNull().default(30),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/** Pedidos de cotação a transportadores, com as respostas para comparar */
export const tmsQuotes = pgTable(
  'tms_quotes',
  {
    id: id(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    /** ABERTO, ADJUDICADO, ANULADO */
    status: varchar('status', { length: 10 }).notNull().default('ABERTO'),
    description: varchar('description', { length: 300 }).notNull().default(''),
    orderIds: jsonb('order_ids').$type<string[]>().notNull().default([]),
    weightKg: numeric('weight_kg', { precision: 12, scale: 2 }).notNull().default('0'),
    pallets: integer('pallets').notNull().default(0),
    origin: varchar('origin', { length: 200 }).notNull().default(''),
    destination: varchar('destination', { length: 200 }).notNull().default(''),
    neededBy: date('needed_by', { mode: 'string' }),
    /** [{carrierId, price, transitDays, notes, receivedAt}] */
    responses: jsonb('responses').$type<Array<Record<string, unknown>>>().notNull().default([]),
    chosenCarrierId: uuid('chosen_carrier_id').references(() => carriers.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('tms_quotes_number_uq').on(t.companyId, t.number)],
);

/** Faturas de transportadores: conferência contra o esperado e liquidação */
export const tmsCarrierInvoices = pgTable('tms_carrier_invoices', {
  id: id(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  carrierId: uuid('carrier_id')
    .notNull()
    .references(() => carriers.id, { onDelete: 'cascade' }),
  reference: varchar('reference', { length: 60 }).notNull(),
  date: date('date', { mode: 'string' }).notNull(),
  periodFrom: date('period_from', { mode: 'string' }),
  periodTo: date('period_to', { mode: 'string' }),
  amount: money('amount'),
  expected: money('expected'),
  /** PENDENTE, CONFERIDA, DIVERGENTE, LIQUIDADA */
  status: varchar('status', { length: 10 }).notNull().default('PENDENTE'),
  orderIds: jsonb('order_ids').$type<string[]>().notNull().default([]),
  tripIds: jsonb('trip_ids').$type<string[]>().notNull().default([]),
  notes: text('notes').notNull().default(''),
  paidAt: date('paid_at', { mode: 'string' }),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
});

/** Configurações do TMS */
export const tmsSettings = pgTable('tms_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  rules: jsonb('rules').$type<Record<string, unknown>>().notNull().default({}),
  calendar: jsonb('calendar').$type<Record<string, unknown>>().notNull().default({}),
  automations: jsonb('automations').$type<Record<string, unknown>>().notNull().default({}),
  costs: jsonb('costs').$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: updatedAt(),
});

// ────────────────────────────── RH (People) ──────────────────────────────
// Organização, contratos, documentos, recrutamento, tempos, férias, prémios e benefícios, desempenho, formação,
// bem-estar, despesas e equipamentos, orçamento e compliance. O processamento salarial continua em payroll_runs/payslips.

const empRef = () =>
  uuid('employee_id')
    .notNull()
    .references(() => employees.id, { onDelete: 'cascade' });
const empOpt = () => uuid('employee_id').references(() => employees.id, { onDelete: 'set null' });
const vc = (name: string, length: number) => varchar(name, { length }).notNull().default('');
const txt = (name: string) => text(name).notNull().default('');
const day = (name: string) => date(name, { mode: 'string' });
const dec2 = (name: string) => numeric(name, { precision: 12, scale: 2 }).notNull().default('0');

export const hrCostCenters = pgTable(
  'hr_cost_centers',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 20 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    /** Orçamento anual de pessoal */
    budget: money('budget'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('hr_cost_centers_uq').on(t.companyId, t.code)],
);

export const hrDepartments = pgTable(
  'hr_departments',
  {
    id: id(),
    companyId: companyRef(),
    code: vc('code', 20),
    name: varchar('name', { length: 100 }).notNull(),
    parentId: uuid('parent_id'),
    managerId: uuid('manager_id').references(() => employees.id, { onDelete: 'set null' }),
    costCenterId: uuid('cost_center_id').references(() => hrCostCenters.id, { onDelete: 'set null' }),
    color: vc('color', 7),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('hr_departments_uq').on(t.companyId, t.name)],
);

/** Funções (cargos): nível, banda salarial, efetivo previsto, próxima função na carreira e competências exigidas */
export const hrPositions = pgTable(
  'hr_positions',
  {
    id: id(),
    companyId: companyRef(),
    name: varchar('name', { length: 100 }).notNull(),
    department: vc('department', 100),
    level: integer('level').notNull().default(1),
    grade: vc('grade', 20),
    minSalary: money('min_salary'),
    maxSalary: money('max_salary'),
    headcount: integer('headcount').notNull().default(1),
    nextPositionId: uuid('next_position_id'),
    keyRole: boolean('key_role').notNull().default(false),
    description: txt('description'),
    /** [{competencyId, level}] */
    competencies: jsonb('competencies').$type<Array<{ competencyId: string; level: number }>>().notNull().default([]),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('hr_positions_uq').on(t.companyId, t.name)],
);

/** Contratos de trabalho (histórico: admissão, renovações, alterações e cessação) */
export const hrContracts = pgTable(
  'hr_contracts',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    /** SEM_TERMO, TERMO_CERTO, TERMO_INCERTO, ESTAGIO, TEMPO_PARCIAL, OUTRO */
    kind: varchar('kind', { length: 20 }).notNull(),
    startDate: day('start_date').notNull(),
    endDate: day('end_date'),
    trialDays: integer('trial_days').notNull().default(0),
    jobTitle: vc('job_title', 100),
    department: vc('department', 100),
    baseSalary: money('base_salary'),
    weeklyHours: numeric('weekly_hours', { precision: 5, scale: 2 }).notNull().default('40'),
    renewals: integer('renewals').notNull().default(0),
    /** ATIVO, TERMINADO */
    status: varchar('status', { length: 10 }).notNull().default('ATIVO'),
    reason: vc('reason', 200),
    notes: txt('notes'),
    /** Contrato assinado (PDF) */
    file: bytea('file'),
    fileName: vc('file_name', 200),
    fileMime: vc('file_mime', 100),
    fileSize: integer('file_size').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('hr_contracts_emp_idx').on(t.employeeId, t.startDate)],
);

/** Documentos do colaborador (cartão de cidadão, contrato assinado, ficha de aptidão médica, CV, certificados…) */
export const hrDocuments = pgTable(
  'hr_documents',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    kind: varchar('kind', { length: 20 }).notNull(),
    name: varchar('name', { length: 200 }).notNull(),
    issued: day('issued'),
    expires: day('expires'),
    fileName: vc('file_name', 200),
    mime: vc('mime', 100),
    size: integer('size').notNull().default(0),
    file: bytea('file'),
    notes: txt('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_documents_emp_idx').on(t.employeeId)],
);

/** Vagas de recrutamento. status: ABERTA, EM_CURSO, PREENCHIDA, SUSPENSA, CANCELADA */
export const hrJobs = pgTable(
  'hr_jobs',
  {
    id: id(),
    companyId: companyRef(),
    number: integer('number').notNull(),
    title: varchar('title', { length: 150 }).notNull(),
    department: vc('department', 100),
    positionId: uuid('position_id').references(() => hrPositions.id, { onDelete: 'set null' }),
    openings: integer('openings').notNull().default(1),
    status: varchar('status', { length: 10 }).notNull().default('ABERTA'),
    openedAt: day('opened_at').notNull(),
    targetDate: day('target_date'),
    contractType: vc('contract_type', 20),
    location: vc('location', 100),
    salaryMin: money('salary_min'),
    salaryMax: money('salary_max'),
    channels: vc('channels', 300),
    description: txt('description'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('hr_jobs_number_uq').on(t.companyId, t.number)],
);

/** Candidatos. stage: NOVO, TRIAGEM, ENTREVISTA, PROPOSTA, CONTRATADO, REJEITADO, DESISTIU */
export const hrCandidates = pgTable(
  'hr_candidates',
  {
    id: id(),
    companyId: companyRef(),
    jobId: uuid('job_id').references(() => hrJobs.id, { onDelete: 'set null' }),
    name: varchar('name', { length: 150 }).notNull(),
    email: vc('email', 200),
    phone: vc('phone', 50),
    city: vc('city', 100),
    source: vc('source', 30),
    stage: varchar('stage', { length: 12 }).notNull().default('NOVO'),
    rating: integer('rating').notNull().default(0),
    expectedSalary: money('expected_salary'),
    availableFrom: day('available_from'),
    notes: txt('notes'),
    employeeId: empOpt(),
    cvName: vc('cv_name', 200),
    cvMime: vc('cv_mime', 100),
    cv: bytea('cv'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('hr_candidates_job_idx').on(t.companyId, t.jobId)],
);

/** Entrevistas. status: AGENDADA, REALIZADA, CANCELADA */
export const hrInterviews = pgTable('hr_interviews', {
  id: id(),
  companyId: companyRef(),
  candidateId: uuid('candidate_id')
    .notNull()
    .references(() => hrCandidates.id, { onDelete: 'cascade' }),
  at: timestamp('at', { withTimezone: true }).notNull(),
  kind: varchar('kind', { length: 12 }).notNull().default('PRESENCIAL'),
  interviewer: vc('interviewer', 100),
  score: integer('score').notNull().default(0),
  status: varchar('status', { length: 10 }).notNull().default('AGENDADA'),
  notes: txt('notes'),
  createdAt: createdAt(),
});

/** Tarefas de acolhimento (ONBOARDING) e de saída (OFFBOARDING) */
export const hrTasks = pgTable(
  'hr_tasks',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    kind: varchar('kind', { length: 12 }).notNull().default('ONBOARDING'),
    seq: integer('seq').notNull().default(0),
    title: varchar('title', { length: 200 }).notNull(),
    owner: vc('owner', 100),
    dueDate: day('due_date'),
    doneAt: timestamp('done_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('hr_tasks_emp_idx').on(t.employeeId, t.kind)],
);

/** Turnos (horários-tipo) */
export const hrShifts = pgTable(
  'hr_shifts',
  {
    id: id(),
    companyId: companyRef(),
    code: varchar('code', { length: 10 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    startTime: varchar('start_time', { length: 5 }).notNull(),
    endTime: varchar('end_time', { length: 5 }).notNull(),
    breakMin: integer('break_min').notNull().default(60),
    color: vc('color', 7),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('hr_shifts_uq').on(t.companyId, t.code)],
);

/** Escalas: turno de cada colaborador em cada dia (sem turno = folga) */
export const hrRosters = pgTable(
  'hr_rosters',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    date: day('date').notNull(),
    shiftId: uuid('shift_id').references(() => hrShifts.id, { onDelete: 'cascade' }),
    note: vc('note', 100),
  },
  (t) => [uniqueIndex('hr_rosters_uq').on(t.employeeId, t.date), index('hr_rosters_date_idx').on(t.companyId, t.date)],
);

/** Assiduidade: registo de entradas e saídas (picagens). status: OK, ATRASO, INCOMPLETO, FALTA */
export const hrAttendance = pgTable(
  'hr_attendance',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    date: day('date').notNull(),
    clockIn: vc('clock_in', 5),
    clockOut: vc('clock_out', 5),
    breakMin: integer('break_min').notNull().default(0),
    workedMin: integer('worked_min').notNull().default(0),
    expectedMin: integer('expected_min').notNull().default(0),
    lateMin: integer('late_min').notNull().default(0),
    source: varchar('source', { length: 10 }).notNull().default('MANUAL'),
    status: varchar('status', { length: 10 }).notNull().default('OK'),
    notes: vc('notes', 300),
  },
  (t) => [uniqueIndex('hr_attendance_uq').on(t.employeeId, t.date), index('hr_attendance_date_idx').on(t.companyId, t.date)],
);

/** Trabalho suplementar. kind: DIA_UTIL, DESCANSO, FERIADO. status: PEDIDO, APROVADO, REJEITADO, PROCESSADO */
export const hrOvertime = pgTable(
  'hr_overtime',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    date: day('date').notNull(),
    hours: numeric('hours', { precision: 6, scale: 2 }).notNull(),
    kind: varchar('kind', { length: 10 }).notNull().default('DIA_UTIL'),
    reason: vc('reason', 300),
    amount: money('amount'),
    status: varchar('status', { length: 10 }).notNull().default('PEDIDO'),
    payrollRunId: uuid('payroll_run_id').references(() => payrollRuns.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('hr_overtime_emp_idx').on(t.companyId, t.date)],
);

/** Pedidos de férias e ausências (ao aprovar cria a ausência). status: PEDIDO, APROVADO, REJEITADO, CANCELADO */
export const hrLeaveRequests = pgTable(
  'hr_leave_requests',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    type: varchar('type', { length: 20 }).notNull(),
    startDate: day('start_date').notNull(),
    endDate: day('end_date').notNull(),
    days: integer('days').notNull().default(0),
    status: varchar('status', { length: 10 }).notNull().default('PEDIDO'),
    notes: txt('notes'),
    decisionNotes: vc('decision_notes', 300),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    absenceId: uuid('absence_id').references(() => absences.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('hr_leave_requests_idx').on(t.companyId, t.status)],
);

/** Prémios. status: PROPOSTO, APROVADO, PROCESSADO, REJEITADO */
export const hrBonuses = pgTable(
  'hr_bonuses',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    period: varchar('period', { length: 7 }).notNull(),
    kind: varchar('kind', { length: 15 }).notNull().default('DESEMPENHO'),
    description: vc('description', 100),
    amount: money('amount'),
    irs: boolean('irs').notNull().default(true),
    ss: boolean('ss').notNull().default(true),
    status: varchar('status', { length: 10 }).notNull().default('PROPOSTO'),
    payrollRunId: uuid('payroll_run_id').references(() => payrollRuns.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('hr_bonuses_idx').on(t.companyId, t.period)],
);

/** Benefícios (seguro de saúde, telemóvel, viatura, creche, formação, plano de pensões…) */
export const hrBenefits = pgTable(
  'hr_benefits',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    kind: varchar('kind', { length: 15 }).notNull(),
    description: vc('description', 150),
    provider: vc('provider', 100),
    monthlyCost: money('monthly_cost'),
    employeeShare: money('employee_share'),
    taxable: boolean('taxable').notNull().default(false),
    startDate: day('start_date').notNull(),
    endDate: day('end_date'),
    notes: txt('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_benefits_emp_idx').on(t.employeeId)],
);

/** Histórico de remunerações (alterações do vencimento base) */
export const hrSalaryChanges = pgTable(
  'hr_salary_changes',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    date: day('date').notNull(),
    oldSalary: money('old_salary'),
    newSalary: money('new_salary'),
    /** ADMISSAO, PROMOCAO, MERITO, ATUALIZACAO, SALARIO_MINIMO, REVISAO, OUTRO */
    reason: varchar('reason', { length: 15 }).notNull().default('ATUALIZACAO'),
    notes: vc('notes', 300),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_salary_changes_emp_idx').on(t.employeeId, t.date)],
);

/** Objetivos (individuais ou, sem colaborador, da empresa/departamento). status: ABERTO, CUMPRIDO, PARCIAL, FALHADO */
export const hrGoals = pgTable(
  'hr_goals',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empOpt(),
    department: vc('department', 100),
    year: integer('year').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    metric: vc('metric', 100),
    target: dec2('target'),
    actual: dec2('actual'),
    weight: integer('weight').notNull().default(0),
    dueDate: day('due_date'),
    status: varchar('status', { length: 10 }).notNull().default('ABERTO'),
    notes: txt('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_goals_idx').on(t.companyId, t.year)],
);

/** Avaliações de desempenho. performance/potential 1-3 (Talent Matrix 9-box). status: RASCUNHO, CONCLUIDA */
export const hrReviews = pgTable(
  'hr_reviews',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    year: integer('year').notNull(),
    period: vc('period', 20),
    reviewer: vc('reviewer', 100),
    /** {criterio: 1-5} */
    scores: jsonb('scores').$type<Record<string, number>>().notNull().default({}),
    overall: numeric('overall', { precision: 3, scale: 2 }).notNull().default('0'),
    performance: integer('performance').notNull().default(2),
    potential: integer('potential').notNull().default(2),
    strengths: txt('strengths'),
    improvements: txt('improvements'),
    status: varchar('status', { length: 10 }).notNull().default('RASCUNHO'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_reviews_idx').on(t.companyId, t.year)],
);

/** Plano de sucessão das funções-chave. readiness: PRONTO, 1_2_ANOS, 3_ANOS. risk (de saída do titular): BAIXO, MEDIO, ALTO */
export const hrSuccession = pgTable('hr_succession', {
  id: id(),
  companyId: companyRef(),
  positionId: uuid('position_id').references(() => hrPositions.id, { onDelete: 'cascade' }),
  holderId: uuid('holder_id').references(() => employees.id, { onDelete: 'set null' }),
  successorId: uuid('successor_id').references(() => employees.id, { onDelete: 'cascade' }),
  readiness: varchar('readiness', { length: 10 }).notNull().default('1_2_ANOS'),
  risk: varchar('risk', { length: 6 }).notNull().default('MEDIO'),
  notes: txt('notes'),
  createdAt: createdAt(),
});

export const hrCompetencies = pgTable(
  'hr_competencies',
  {
    id: id(),
    companyId: companyRef(),
    name: varchar('name', { length: 100 }).notNull(),
    /** TECNICA, COMPORTAMENTAL, LIDERANCA, IDIOMA, DIGITAL, SEGURANCA */
    category: varchar('category', { length: 15 }).notNull().default('TECNICA'),
    description: txt('description'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('hr_competencies_uq').on(t.companyId, t.name)],
);

/** Nível de cada colaborador em cada competência (0-5) */
export const hrEmployeeCompetencies = pgTable(
  'hr_employee_competencies',
  {
    companyId: companyRef(),
    employeeId: empRef(),
    competencyId: uuid('competency_id')
      .notNull()
      .references(() => hrCompetencies.id, { onDelete: 'cascade' }),
    level: integer('level').notNull().default(0),
    assessedAt: day('assessed_at'),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.competencyId] })],
);

/** Plano de formação. status: PLANEADA, EM_CURSO, CONCLUIDA, CANCELADA */
export const hrTrainings = pgTable(
  'hr_trainings',
  {
    id: id(),
    companyId: companyRef(),
    title: varchar('title', { length: 200 }).notNull(),
    area: vc('area', 60),
    provider: vc('provider', 100),
    /** INTERNA, EXTERNA, ELEARNING */
    kind: varchar('kind', { length: 10 }).notNull().default('INTERNA'),
    hours: dec2('hours'),
    cost: money('cost'),
    startDate: day('start_date'),
    endDate: day('end_date'),
    status: varchar('status', { length: 10 }).notNull().default('PLANEADA'),
    mandatory: boolean('mandatory').notNull().default(false),
    competencyId: uuid('competency_id').references(() => hrCompetencies.id, { onDelete: 'set null' }),
    notes: txt('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_trainings_idx').on(t.companyId, t.startDate)],
);

/** Participantes. status: INSCRITO, CONCLUIU, FALTOU */
export const hrTrainingAttendees = pgTable(
  'hr_training_attendees',
  {
    id: id(),
    companyId: companyRef(),
    trainingId: uuid('training_id')
      .notNull()
      .references(() => hrTrainings.id, { onDelete: 'cascade' }),
    employeeId: empRef(),
    status: varchar('status', { length: 10 }).notNull().default('INSCRITO'),
    hours: dec2('hours'),
    score: dec2('score'),
    certificate: boolean('certificate').notNull().default(false),
  },
  (t) => [uniqueIndex('hr_training_attendees_uq').on(t.trainingId, t.employeeId)],
);

export const hrCertifications = pgTable(
  'hr_certifications',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    name: varchar('name', { length: 150 }).notNull(),
    issuer: vc('issuer', 100),
    number: vc('number', 60),
    issued: day('issued'),
    expires: day('expires'),
    notes: txt('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_certifications_emp_idx').on(t.employeeId)],
);

/** Inquéritos de satisfação (eNPS, clima, pulso). As respostas são anónimas. status: ABERTO, FECHADO */
export const hrSurveys = pgTable('hr_surveys', {
  id: id(),
  companyId: companyRef(),
  title: varchar('title', { length: 150 }).notNull(),
  kind: varchar('kind', { length: 10 }).notNull().default('CLIMA'),
  status: varchar('status', { length: 10 }).notNull().default('ABERTO'),
  openedAt: day('opened_at').notNull(),
  closedAt: day('closed_at'),
  questions: jsonb('questions').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
});

export const hrSurveyResponses = pgTable(
  'hr_survey_responses',
  {
    id: id(),
    companyId: companyRef(),
    surveyId: uuid('survey_id')
      .notNull()
      .references(() => hrSurveys.id, { onDelete: 'cascade' }),
    department: vc('department', 100),
    /** 0-10: recomendaria a empresa como local de trabalho? */
    enps: integer('enps'),
    /** respostas 1-5, pela ordem das perguntas */
    scores: jsonb('scores').$type<number[]>().notNull().default([]),
    comment: txt('comment'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_survey_responses_idx').on(t.surveyId)],
);

/** Comunicação interna */
export const hrAnnouncements = pgTable('hr_announcements', {
  id: id(),
  companyId: companyRef(),
  title: varchar('title', { length: 200 }).notNull(),
  body: txt('body'),
  audience: vc('audience', 100),
  pinned: boolean('pinned').notNull().default(false),
  author: vc('author', 100),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  expires: day('expires'),
});

/** Reconhecimento entre colegas */
export const hrRecognitions = pgTable(
  'hr_recognitions',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    fromName: vc('from_name', 100),
    value: vc('value', 40),
    message: txt('message'),
    points: integer('points').notNull().default(10),
    date: day('date').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('hr_recognitions_idx').on(t.companyId, t.date)],
);

/** Segurança e saúde no trabalho: ACIDENTE, INCIDENTE, EXAME_MEDICO, FORMACAO_SST, EPI, AVALIACAO_RISCO */
export const hrSafety = pgTable(
  'hr_safety',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empOpt(),
    kind: varchar('kind', { length: 15 }).notNull(),
    date: day('date').notNull(),
    /** LEVE, MODERADO, GRAVE */
    severity: vc('severity', 10),
    daysLost: integer('days_lost').notNull().default(0),
    nextDate: day('next_date'),
    status: varchar('status', { length: 10 }).notNull().default('ABERTO'),
    description: txt('description'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_safety_idx').on(t.companyId, t.date)],
);

/**
 * Danos e acidentes com bens da empresa (viaturas, telemóveis, impressoras, tablets…) por colaborador.
 * Indicador para a avaliação. fault: A_APURAR, CULPA, SEM_CULPA · status: ABERTO, RESOLVIDO
 */
export const hrDamages = pgTable(
  'hr_damages',
  {
    id: id(),
    companyId: companyRef(),
    employeeId: empRef(),
    date: day('date').notNull(),
    kind: varchar('kind', { length: 15 }).notNull(),
    assetId: uuid('asset_id').references(() => hrAssets.id, { onDelete: 'set null' }),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    description: vc('description', 200),
    cost: money('cost'),
    insurance: money('insurance'),
    fault: varchar('fault', { length: 10 }).notNull().default('A_APURAR'),
    status: varchar('status', { length: 10 }).notNull().default('ABERTO'),
    notes: txt('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_damages_idx').on(t.companyId, t.employeeId, t.date)],
);

/** Despesas dos colaboradores. status: SUBMETIDA, APROVADA, REJEITADA, PAGA */
export const hrExpenses = pgTable(
  'hr_expenses',
  {
    id: id(),
    companyId: companyRef(),
    number: integer('number').notNull(),
    employeeId: empRef(),
    date: day('date').notNull(),
    category: varchar('category', { length: 12 }).notNull(),
    description: vc('description', 200),
    amount: money('amount'),
    vat: money('vat'),
    km: dec2('km'),
    status: varchar('status', { length: 10 }).notNull().default('SUBMETIDA'),
    receiptName: vc('receipt_name', 200),
    receiptMime: vc('receipt_mime', 100),
    receipt: bytea('receipt'),
    decisionNotes: vc('decision_notes', 300),
    decidedBy: uuid('decided_by'),
    paidAt: day('paid_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('hr_expenses_number_uq').on(t.companyId, t.number)],
);

/** Equipamentos e viaturas atribuídos. status: DISPONIVEL, ATRIBUIDO, REPARACAO, ABATIDO */
export const hrAssets = pgTable(
  'hr_assets',
  {
    id: id(),
    companyId: companyRef(),
    /** VIATURA, PORTATIL, TELEMOVEL, TABLET, CARTAO, FARDAMENTO, EPI, CHAVE, OUTRO */
    kind: varchar('kind', { length: 12 }).notNull(),
    description: varchar('description', { length: 150 }).notNull(),
    serial: vc('serial', 60),
    plate: vc('plate', 20),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
    value: money('value'),
    employeeId: empOpt(),
    assignedAt: day('assigned_at'),
    returnedAt: day('returned_at'),
    privateUse: boolean('private_use').notNull().default(false),
    status: varchar('status', { length: 10 }).notNull().default('DISPONIVEL'),
    notes: txt('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('hr_assets_idx').on(t.companyId, t.kind)],
);

/** Deslocações em serviço: ajudas de custo e quilómetros em viatura própria. status: PEDIDO, APROVADO, PAGO, REJEITADO */
export const hrTravel = pgTable(
  'hr_travel',
  {
    id: id(),
    companyId: companyRef(),
    number: integer('number').notNull(),
    employeeId: empRef(),
    purpose: vc('purpose', 200),
    destination: vc('destination', 150),
    international: boolean('international').notNull().default(false),
    startDate: day('start_date').notNull(),
    endDate: day('end_date').notNull(),
    days: dec2('days'),
    dailyRate: dec2('daily_rate'),
    allowance: money('allowance'),
    km: dec2('km'),
    kmRate: numeric('km_rate', { precision: 6, scale: 3 }).notNull().default('0'),
    kmAmount: money('km_amount'),
    status: varchar('status', { length: 10 }).notNull().default('PEDIDO'),
    payrollRunId: uuid('payroll_run_id').references(() => payrollRuns.id, { onDelete: 'set null' }),
    notes: txt('notes'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('hr_travel_number_uq').on(t.companyId, t.number)],
);

/** Políticas internas (regulamento interno, teletrabalho, assédio, proteção de dados…) */
export const hrPolicies = pgTable('hr_policies', {
  id: id(),
  companyId: companyRef(),
  title: varchar('title', { length: 200 }).notNull(),
  category: vc('category', 40),
  version: vc('version', 10),
  effective: day('effective'),
  body: txt('body'),
  requiresAck: boolean('requires_ack').notNull().default(true),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const hrPolicyAcks = pgTable(
  'hr_policy_acks',
  {
    companyId: companyRef(),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => hrPolicies.id, { onDelete: 'cascade' }),
    employeeId: empRef(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.policyId, t.employeeId] })],
);

/** Orçamento de pessoal por ano (e centro de custo / departamento) */
export const hrBudget = pgTable(
  'hr_budget',
  {
    id: id(),
    companyId: companyRef(),
    year: integer('year').notNull(),
    costCenterId: uuid('cost_center_id').references(() => hrCostCenters.id, { onDelete: 'cascade' }),
    department: vc('department', 100),
    headcount: dec2('headcount'),
    amount: money('amount'),
    notes: vc('notes', 300),
  },
  (t) => [index('hr_budget_idx').on(t.companyId, t.year)],
);

/** Obrigações legais já cumpridas (chave: código:período, ex.: DMR:2026-11) */
export const hrObligationsDone = pgTable(
  'hr_obligations_done',
  {
    companyId: companyRef(),
    key: varchar('key', { length: 40 }).notNull(),
    doneAt: timestamp('done_at', { withTimezone: true }).notNull().defaultNow(),
    userId: uuid('user_id'),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.key] })],
);

/** Regras e automatismos de RH (People) */
export const hrPeopleSettings = pgTable('hr_people_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  rules: jsonb('rules').$type<Record<string, unknown>>().notNull().default({}),
  automations: jsonb('automations').$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: updatedAt(),
});

// ───────────── Executive (Enterprise Performance Management) ─────────────

/**
 * Registos de gestão do Executive (empresas, unidades, objetivos, KPIs, riscos, projetos, decisões, contratos…).
 * Um só armazenamento com os campos em JSON: cada área (entity) tem as suas regras de validação no código.
 */
export const execRecords = pgTable(
  'exec_records',
  {
    id: id(),
    companyId: companyRef(),
    entity: varchar('entity', { length: 40 }).notNull(),
    number: integer('number'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    fileName: varchar('file_name', { length: 200 }),
    fileMime: varchar('file_mime', { length: 100 }),
    file: bytea('file'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('exec_records_idx').on(t.companyId, t.entity)],
);

/** Obrigações societárias marcadas como cumpridas */
export const execObligationsDone = pgTable(
  'exec_obligations_done',
  {
    companyId: companyRef(),
    key: varchar('key', { length: 40 }).notNull(),
    doneAt: timestamp('done_at', { withTimezone: true }).notNull().defaultNow(),
    userId: uuid('user_id'),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.key] })],
);

/** Parâmetros do Executive: custo do capital, referências do setor, fatores de emissão… */
export const execSettings = pgTable('exec_settings', {
  companyId: uuid('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: updatedAt(),
});

/** Unidades de medida e embalagens criadas pela empresa (além das habituais: UN, CX, PAL…) */
export const unitTypes = pgTable(
  'unit_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 10 }).notNull(),
    name: varchar('name', { length: 60 }).notNull(),
    /** 'unidade' (medida) ou 'embalagem' (caixa, palete…) */
    kind: varchar('kind', { length: 10 }).notNull().default('embalagem'),
    lengthCm: numeric('length_cm', { precision: 10, scale: 2 }),
    widthCm: numeric('width_cm', { precision: 10, scale: 2 }),
    heightCm: numeric('height_cm', { precision: 10, scale: 2 }),
    tareKg: numeric('tare_kg', { precision: 10, scale: 3 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('unit_types_company_code_idx').on(t.companyId, t.code)],
);

// ────────────────────────────── extratores para parceiros ──────────────────────────────

export const extractors = pgTable('extractors', {
  id: id(),
  companyId: uuid('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  partnerId: uuid('partner_id').references(() => partners.id, { onDelete: 'set null' }),
  name: varchar('name', { length: 120 }).notNull(),
  format: varchar('format', { length: 30 }).notNull().default('vendas_sogrape'),
  /** daily | weekly | monthly */
  frequency: varchar('frequency', { length: 10 }).notNull().default('weekly'),
  /** 0 = domingo … 6 = sábado (semanal) ou dia do mês (mensal) */
  weekday: integer('weekday').notNull().default(0),
  hour: integer('hour').notNull().default(22),
  periodDays: integer('period_days').notNull().default(7),
  recipients: text('recipients').notNull().default(''),
  active: boolean('active').notNull().default(true),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const extractorRuns = pgTable(
  'extractor_runs',
  {
    id: id(),
    extractorId: uuid('extractor_id')
      .notNull()
      .references(() => extractors.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    periodFrom: date('period_from').notNull(),
    periodTo: date('period_to').notNull(),
    fileName: varchar('file_name', { length: 120 }).notNull(),
    rows: integer('rows').notNull().default(0),
    content: text('content').notNull().default(''),
    /** gerado | enviado | erro */
    status: varchar('status', { length: 20 }).notNull().default('gerado'),
    message: text('message').notNull().default(''),
    sentTo: text('sent_to').notNull().default(''),
    automatic: boolean('automatic').notNull().default(false),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('extractor_runs_extractor_idx').on(t.extractorId, t.createdAt)],
);
