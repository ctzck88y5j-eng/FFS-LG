import { purchaseTotals } from './purchases.service';

describe('purchaseTotals com IVA da fatura', () => {
  it('aceita o IVA do fornecedor com diferença de arredondamento', () => {
    const t = purchaseTotals([
      { quantity: 1, unitCost: '2290.92', discountPct: 0, taxPercentage: 13, taxAmount: '297.81' },
      { quantity: 1, unitCost: '1101.78', discountPct: 0, taxPercentage: 23, taxAmount: '253.40' },
    ]);
    expect(t.grossTotal.toFixed(2)).toBe('3943.91');
  });
  it('ignora um IVA muito diferente do calculado', () => {
    const t = purchaseTotals([{ quantity: 1, unitCost: '100', discountPct: 0, taxPercentage: 23, taxAmount: '10' }]);
    expect(t.taxTotal.toFixed(2)).toBe('23.00');
  });
});
