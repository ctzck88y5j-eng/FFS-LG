import { apiCostUsd, billable } from './ai-usage';

describe('contador de leituras automáticas', () => {
  it('estima o custo da API pelo modelo', () => {
    // 5 000 tokens de entrada e 2 000 de saída no Opus 5.5 ($4 / $20 por milhão)
    expect(apiCostUsd('claude-opus-5-5', 5000, 2000)).toBe('0.060000');
    expect(apiCostUsd('claude-haiku-5-5', 5000, 2000)).toBe('0.001500');
  });
  it('debita só as leituras acima das incluídas', () => {
    expect(billable(130, 100, '0.2000')).toEqual({ billable: 30, amount: '6.00' });
    expect(billable(40, 100, '0.2000')).toEqual({ billable: 0, amount: '0.00' });
    expect(billable(7, 0, '0.25')).toEqual({ billable: 7, amount: '1.75' });
  });
});
