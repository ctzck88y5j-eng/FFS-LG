/**
 * Motivos dos movimentos de stock.
 * Os automáticos (vendas, compras, anulações…) têm o motivo do tipo; os manuais escolhem-no da lista.
 * As perdas e ganhos de inventário ficam classificados para o resumo de quebras (contabilidade).
 */
import type { MovementType } from './inventory.service';

export const AUTO_REASON: Record<string, string> = {
  SALE: 'Venda',
  SHIP: 'Guia de transporte',
  PURCHASE: 'Compra a fornecedor',
  PRET: 'Devolução a fornecedor',
  RETURN: 'Devolução de cliente',
  CANCEL: 'Anulação de documento',
  TRANSFER: 'Transferência entre armazéns',
  ADJUST: 'Acerto de inventário',
  INV: 'Inventário',
  IN: 'Entrada manual',
  OUT: 'Saída manual',
};

export const MANUAL_REASONS: Record<'IN' | 'OUT' | 'ADJUST', string[]> = {
  IN: ['Devolução de cliente', 'Oferta de fornecedor', 'Produção / transformação', 'Stock inicial', 'Correção de registo', 'Outro'],
  OUT: ['Quebra', 'Validade expirada', 'Deterioração', 'Furto / roubo', 'Consumo interno', 'Oferta / amostra', 'Correção de registo', 'Outro'],
  ADJUST: ['Acerto de inventário', 'Correção de registo'],
};

/** Motivos de diferença numa contagem de inventário */
export const COUNT_REASONS = {
  loss: ['Quebra', 'Validade expirada', 'Deterioração', 'Furto / roubo', 'Erro de registo', 'Diferença de inventário'],
  gain: ['Erro de registo', 'Entrada não registada', 'Diferença de inventário'],
};

/**
 * Classificação para a contabilidade (SNC). As contas são uma sugestão a confirmar com o contabilista;
 * serão usadas quando existir o módulo de contabilidade.
 */
export const LOSS_CATEGORY: Record<string, { category: string; account: string }> = {
  Quebra: { category: 'Quebras', account: '6842' },
  'Validade expirada': { category: 'Quebras', account: '6842' },
  Deterioração: { category: 'Quebras', account: '6842' },
  'Furto / roubo': { category: 'Sinistros', account: '6841' },
  'Erro de registo': { category: 'Outras perdas', account: '6848' },
  'Diferença de inventário': { category: 'Outras perdas', account: '6848' },
  'Consumo interno': { category: 'Consumo interno', account: '' },
  'Oferta / amostra': { category: 'Ofertas e amostras', account: '' },
};
export const GAIN_CATEGORY = { category: 'Sobras', account: '7842' };

export const defaultReason = (type: MovementType | string) => AUTO_REASON[type] ?? '';
