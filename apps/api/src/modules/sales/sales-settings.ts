import { eq } from 'drizzle-orm';
import type { Database, Tx } from '../../database/database.module';
import { salesSettings } from '../../database/schema';

/** Políticas comerciais (valores por omissão) */
export const DEFAULT_SALES_POLICIES = {
  /** Desconto máximo sem aprovação (%): acima disto o desconto é excecional */
  maxDiscountPct: '15',
  /** Margem mínima por linha (%): abaixo disto a venda vai a aprovação */
  minMarginPct: '10',
  /** Controlo de crédito: NONE (sem controlo), WARN (avisa) ou BLOCK (impede faturas e encomendas) */
  creditControl: 'WARN',
  /** Percentagem do limite de crédito a partir da qual o cliente entra em alerta */
  creditAlertPct: 90,
  /** Dias de atraso nos pagamentos que bloqueiam o cliente (0 = não bloqueia) */
  overdueBlockDays: 60,
  /** Validade das propostas e orçamentos (dias) */
  quoteValidityDays: 30,
  /** Dias sem compras a partir dos quais um cliente está inativo */
  inactiveDays: 90,
  /** Pré-aviso do fim de contratos comerciais (dias) */
  contractNoticeDays: 30,
  /** Encomendas pendentes há mais de X dias são alerta */
  lateOrderDays: 3,
};
export type SalesPolicies = typeof DEFAULT_SALES_POLICIES;

/** Automatismos comerciais (valores por omissão) */
export const DEFAULT_SALES_AUTOMATIONS = {
  /** Propõe nos documentos o preço da tabela, campanha ou contrato do cliente */
  applyPriceRules: true,
  /** Bloqueia automaticamente clientes com dívida vencida há mais de X dias */
  autoBlockOverdue: false,
  /** Envia para aprovação as vendas com desconto acima do máximo */
  flagExceptionalDiscounts: true,
  /** Envia para aprovação as vendas com margem abaixo do mínimo */
  flagLowMargins: true,
  /** Cria uma reclamação quando uma entrega falha */
  claimOnFailedDelivery: true,
  /** Avisa o vendedor quando um cliente deixa de comprar no ritmo habitual */
  riskAlerts: true,
  /** Calcula o rappel dos clientes em cada fecho de mês */
  rappelAccrual: true,
};
export type SalesAutomations = typeof DEFAULT_SALES_AUTOMATIONS;

/** Tipos de documento de venda geridos no menu Vendas */
export const SALES_DOC_TYPES: Array<{ code: string; name: string; group: string; description: string }> = [
  { code: 'OR', name: 'Orçamento', group: 'Encomendas', description: 'Proposta de preço ao cliente; converte-se em encomenda ou fatura' },
  { code: 'NE', name: 'Nota de encomenda', group: 'Encomendas', description: 'Encomenda do cliente; reserva stock e segue para preparação (picking)' },
  { code: 'FT', name: 'Fatura', group: 'Faturação', description: 'Venda a prazo; entra na conta corrente do cliente' },
  { code: 'FS', name: 'Fatura simplificada', group: 'Faturação', description: 'Venda a consumidor final até ao limite legal' },
  { code: 'FR', name: 'Fatura-recibo', group: 'Faturação', description: 'Venda paga no momento' },
  { code: 'NC', name: 'Nota de crédito', group: 'Faturação', description: 'Devoluções, descontos e acertos sobre uma fatura' },
  { code: 'ND', name: 'Nota de débito', group: 'Faturação', description: 'Valores acrescentados a uma fatura' },
  { code: 'GT', name: 'Guia de transporte', group: 'Transporte', description: 'Acompanha a mercadoria até ao cliente' },
  { code: 'GR', name: 'Guia de remessa', group: 'Transporte', description: 'Envio de mercadoria a faturar depois' },
  { code: 'GA', name: 'Guia de movimentação de ativos', group: 'Transporte', description: 'Transferências entre armazéns próprios' },
  { code: 'GD', name: 'Guia de devolução', group: 'Transporte', description: 'Devolução de mercadoria' },
  { code: 'RC', name: 'Recibo', group: 'Recebimentos', description: 'Quitação de faturas pagas pelo cliente' },
];

/** Cópias impressas por omissão: 1 Original, 2 + Duplicado, 3 + Triplicado (as guias acompanham a mercadoria em duplicado e o triplicado fica no emitente) */
export const DEFAULT_COPIES: Record<string, number> = { OR: 1, NE: 1, FT: 2, FS: 1, FR: 2, NC: 2, ND: 2, GT: 3, GR: 3, GA: 3, GD: 3, RC: 2 };

export async function loadSalesSettings(db: Database | Tx, companyId: string) {
  const [s] = await db.select().from(salesSettings).where(eq(salesSettings.companyId, companyId));
  return {
    policies: { ...DEFAULT_SALES_POLICIES, ...((s?.policies ?? {}) as Partial<SalesPolicies>) } as SalesPolicies,
    automations: { ...DEFAULT_SALES_AUTOMATIONS, ...((s?.automations ?? {}) as Partial<SalesAutomations>) } as SalesAutomations,
    types: (s?.types ?? {}) as Record<string, { enabled?: boolean; copies?: number }>,
    growthPlan: (s?.growthPlan ?? []) as Array<Record<string, unknown>>,
  };
}
