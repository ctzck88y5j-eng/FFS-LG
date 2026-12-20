import { eq } from 'drizzle-orm';
import type { Tx } from '../../database/database.module';
import { purchaseSettings } from '../../database/schema';

/** Políticas de compra (valores por omissão) */
export const DEFAULT_POLICIES = {
  /** As encomendas acima do limiar precisam de aprovação */
  approvalEnabled: true,
  /** Valor (com IVA) a partir do qual a encomenda precisa de aprovação */
  approvalThreshold: '2500',
  /** Faturas sem encomenda nem receção ficam por conferir */
  requireOrderForInvoice: false,
  /** Tolerância de preço na conferência de faturas (%) */
  priceTolerancePct: '2',
  /** Tolerância de quantidade na conferência de faturas (%) */
  qtyTolerancePct: '0',
  /** Dias de atraso a partir dos quais uma encomenda é alerta */
  lateOrderDays: 2,
  /** Subida de preço que gera alerta (%) */
  priceIncreaseAlertPct: '5',
  /** Prazo de resposta por omissão dos pedidos de cotação (dias) */
  rfqDays: 7,
  /** Pré-aviso do fim de contratos (dias) */
  contractNoticeDays: 30,
};
export type PurchasePolicies = typeof DEFAULT_POLICIES;

/** Automatismos (valores por omissão) */
export const DEFAULT_AUTOMATIONS = {
  /** Abre uma não conformidade em cada diferença registada na receção */
  ncOnReceptionDifferences: true,
  /** Atualiza a tabela de preços do fornecedor com o preço e desconto das faturas */
  updateCatalogFromInvoices: true,
  /** Propõe o preço e o desconto da tabela do fornecedor nas novas linhas */
  applyCatalogPrices: true,
  /** Dá por conferidas as faturas cujas diferenças estejam dentro da tolerância */
  autoCheckInvoices: true,
  /** Marca a encomenda como enviada quando é aprovada (ou quando não precisa de aprovação) */
  markOrdersSent: true,
  /** Encomendas de valor até ao limite de autorização do utilizador ficam aprovadas automaticamente */
  approveWithinUserLimit: true,
};
export type PurchaseAutomations = typeof DEFAULT_AUTOMATIONS;

/** Tipos de documento de compra */
export const PURCHASE_DOC_TYPES = [
  { code: 'ECF', name: 'Encomenda a fornecedor', stock: 'Não mexe', payable: 'Não', group: 'Encomendas' },
  { code: 'VGR', name: 'Receção de mercadoria (guia de remessa)', stock: 'Entrada', payable: 'Não', group: 'Receção' },
  { code: 'VFT', name: 'Fatura de fornecedor', stock: 'Entrada (se não houver receção)', payable: 'Sim', group: 'Documentos' },
  { code: 'VFR', name: 'Fatura-recibo de fornecedor', stock: 'Entrada (se não houver receção)', payable: 'Paga no ato', group: 'Documentos' },
  { code: 'VND', name: 'Nota de débito de fornecedor', stock: 'Não mexe', payable: 'Sim', group: 'Documentos' },
  { code: 'VNC', name: 'Nota de crédito de fornecedor', stock: 'Saída (devolução) ou não mexe', payable: 'Crédito', group: 'Documentos' },
  { code: 'VDF', name: 'Devolução a fornecedor', stock: 'Saída', payable: 'Crédito pendente', group: 'Devoluções' },
] as const;

export async function loadPurchaseSettings(tx: Tx, companyId: string) {
  const [s] = await tx.select().from(purchaseSettings).where(eq(purchaseSettings.companyId, companyId));
  return {
    policies: { ...DEFAULT_POLICIES, ...((s?.policies ?? {}) as Partial<PurchasePolicies>) } as PurchasePolicies,
    automations: { ...DEFAULT_AUTOMATIONS, ...((s?.automations ?? {}) as Partial<PurchaseAutomations>) } as PurchaseAutomations,
    types: Object.fromEntries(PURCHASE_DOC_TYPES.map((t) => [t.code, { enabled: true, requireFile: false, ...(s?.types?.[t.code] ?? {}) }])) as Record<
      string,
      { enabled: boolean; requireFile: boolean }
    >,
    approvalLimits: s?.approvalLimits ?? [],
  };
}
export type LoadedPurchaseSettings = Awaited<ReturnType<typeof loadPurchaseSettings>>;

/** Limite de autorização do utilizador (ADMIN sem limite; sem limite definido: gestores até ao limiar, restantes 0) */
export function userApprovalLimit(s: LoadedPurchaseSettings, userId: string, role: string) {
  if (role === 'ADMIN') return Infinity;
  const l = s.approvalLimits.find((x) => x.userId === userId);
  if (l) return Number(l.limit);
  return role === 'MANAGER' ? Number(s.policies.approvalThreshold) * 4 : 0;
}
