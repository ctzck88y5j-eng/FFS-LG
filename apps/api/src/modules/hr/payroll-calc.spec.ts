import { allowanceWarnings, computePayslip, easterSunday, ihtMinimum, irsWithholding, nationalHolidays, type PayrollEmployee, type PayrollSettings } from './payroll-calc';

const settings: PayrollSettings = { mealExemptCash: '6.00', mealExemptCard: '10.20', holidaySubsidyMonth: 6, christmasSubsidyMonth: 11, extraHolidays: [] };
const emp = (o: Partial<PayrollEmployee> = {}): PayrollEmployee => ({
  baseSalary: '1200.00',
  mealAllowanceDaily: '10.00',
  mealAllowanceType: 'CARD',
  irsDependents: 0,
  irsFixedRate: null,
  socialSecurityRate: '11',
  employerSocialSecurityRate: '23.75',
  subsidyMode: 'FULL',
  hireDate: '2020-01-01',
  terminationDate: null,
  ...o,
});
// tabela fictícia de teste (não é a tabela oficial)
const brackets = [
  { upTo: '1000', rate: '0', deduction: '0', dependentDeduction: '0' },
  { upTo: '2000', rate: '20', deduction: '150', dependentDeduction: '20' },
  { upTo: null, rate: '30', deduction: '350', dependentDeduction: '20' },
];

describe('calendário', () => {
  it('calcula a Páscoa', () => {
    expect(easterSunday(2024)).toBe('2024-03-31');
    expect(easterSunday(2025)).toBe('2025-04-20');
    expect(easterSunday(2026)).toBe('2026-04-05');
  });
  it('inclui Sexta-feira Santa e Corpo de Deus', () => {
    const h = nationalHolidays(2026);
    expect(h).toContain('2026-04-03');
    expect(h).toContain('2026-06-04');
    expect(h).toHaveLength(13);
  });
});

describe('IRS', () => {
  it('aplica a fórmula R × taxa − parcela − dependentes', () => {
    expect(irsWithholding('900', brackets, 0).toFixed(2)).toBe('0.00');
    expect(irsWithholding('1200', brackets, 0).toFixed(2)).toBe('90.00');
    expect(irsWithholding('1200', brackets, 2).toFixed(2)).toBe('50.00');
    expect(irsWithholding('2500', brackets, 0).toFixed(2)).toBe('400.00');
  });
});

describe('recibo de vencimento', () => {
  it('mês completo sem ausências (março 2026: 22 dias úteis)', () => {
    const r = computePayslip({ year: 2026, month: 3, employee: emp(), absences: [], settings, brackets })!;
    expect(r.workedDays).toBe(22);
    expect(r.grossTotal).toBe('1420.00'); // 1200 + 22 × 10
    expect(r.ssBase).toBe('1200.00'); // refeição abaixo do limite isento
    expect(r.ss).toBe('132.00');
    expect(r.irs).toBe('90.00');
    expect(r.net).toBe('1198.00');
    expect(r.employerSs).toBe('285.00');
  });

  it('refeição em dinheiro acima do limite é tributada', () => {
    const r = computePayslip({ year: 2026, month: 3, employee: emp({ mealAllowanceType: 'CASH' }), absences: [], settings, brackets })!;
    expect(r.ssBase).toBe('1288.00'); // 1200 + 22 × 4
    expect(r.ss).toBe('141.68');
  });

  it('faltas injustificadas e baixa descontam base/30', () => {
    const r = computePayslip({
      year: 2026,
      month: 3,
      employee: emp(),
      absences: [
        { type: 'FALTA_INJUSTIFICADA', startDate: '2026-03-02', endDate: '2026-03-03' },
        { type: 'BAIXA', startDate: '2026-03-14', endDate: '2026-03-16' }, // sáb, dom, seg
      ],
      settings,
      brackets,
    })!;
    // 5 dias × 40 € = 200 €; dias úteis trabalhados 22 − 2 − 1 = 19
    expect(r.workedDays).toBe(19);
    expect(r.ssBase).toBe('1000.00');
    expect(r.grossTotal).toBe('1190.00');
  });

  it('subsídio de férias em junho com retenção autónoma', () => {
    const r = computePayslip({ year: 2026, month: 6, employee: emp(), absences: [], settings, brackets })!;
    expect(r.items.find((i) => i.code === 'SFER')?.amount).toBe('1200.00');
    expect(r.irs).toBe('180.00'); // 90 + 90
    expect(r.ssBase).toBe('2400.00');
  });

  it('duodécimos', () => {
    const r = computePayslip({ year: 2026, month: 3, employee: emp({ subsidyMode: 'TWELFTHS' }), absences: [], settings, brackets })!;
    expect(r.items.filter((i) => i.code.endsWith('12')).map((i) => i.amount)).toEqual(['100.00', '100.00']);
    expect(r.irs).toBe('105.00'); // 90 + 200 × 90/1200
  });

  it('admissão a meio do mês e proporcional de Natal', () => {
    const r = computePayslip({ year: 2026, month: 11, employee: emp({ hireDate: '2026-11-16' }), absences: [], settings, brackets })!;
    expect(r.items[0].amount).toBe('600.00'); // 15 dias × 40
    expect(r.items.find((i) => i.code === 'SNAT')?.amount).toBe('200.00'); // 2/12
  });

  it('sem contrato no mês devolve null; sem tabela gera aviso', () => {
    expect(computePayslip({ year: 2026, month: 1, employee: emp({ hireDate: '2026-02-01' }), absences: [], settings, brackets })).toBeNull();
    const r = computePayslip({ year: 2026, month: 3, employee: emp(), absences: [], settings, brackets: [] })!;
    expect(r.irs).toBe('0.00');
    expect(r.warnings[0]).toMatch(/Sem tabela/);
  });

  it('ajustes: prémio tributável e adiantamento', () => {
    const r = computePayslip({
      year: 2026,
      month: 3,
      employee: emp(),
      absences: [],
      settings,
      brackets,
      adjustments: [
        { description: 'Prémio', amount: '100', irs: true, ss: true },
        { description: 'Adiantamento', amount: '-50', irs: false, ss: false },
      ],
    })!;
    expect(r.ssBase).toBe('1300.00');
    expect(r.otherDeductions).toBe('50.00');
    expect(r.irs).toBe('110.00');
  });
});

describe('subsídios e abonos (CCT)', () => {
  it('abono para falhas: isento de IRS até 5% do vencimento, TSU sobre o total', () => {
    const r = computePayslip({ year: 2026, month: 3, employee: emp({ allowances: [{ code: 'FALHAS', amount: '80' }] }), absences: [], settings, brackets })!;
    expect(r.grossTotal).toBe('1500.00');
    expect(r.ssBase).toBe('1280.00');
    expect(r.irs).toBe('94.00'); // R = 1200 + 20 (excedente a 60)
  });

  it('mínimo legal da isenção de horário (art. 265.º CT)', () => {
    expect(ihtMinimum('1200', '40').toFixed(2)).toBe('187.50');
    expect(ihtMinimum('1200', '40', 'ACORDADO').toFixed(2)).toBe('75.00');
    const w = allowanceWarnings({ baseSalary: '1200', weeklyHours: '40', allowances: [{ code: 'IHT', amount: '100' }] });
    expect(w[0]).toContain('inferior ao mínimo legal');
  });

  it('diuturnidades e IHT entram no subsídio de férias; só as diuturnidades no de Natal', () => {
    const allowances = [
      { code: 'DIUT', amount: '20', quantity: 2 },
      { code: 'IHT', amount: '200' },
    ];
    const jun = computePayslip({ year: 2026, month: 6, employee: emp({ allowances }), absences: [], settings, brackets })!;
    expect(jun.items.find((i) => i.code === 'SFER')!.amount).toBe('1440.00');
    const nov = computePayslip({ year: 2026, month: 11, employee: emp({ allowances }), absences: [], settings, brackets })!;
    expect(nov.items.find((i) => i.code === 'SNAT')!.amount).toBe('1240.00');
    expect(nov.items.find((i) => i.code === 'SUB_DIUT')!.amount).toBe('40.00');
  });

  it('prémio de assiduidade perde-se com faltas injustificadas', () => {
    const e = emp({ allowances: [{ code: 'ASSID', amount: '50', lostOnUnjustified: true }] });
    const ok = computePayslip({ year: 2026, month: 3, employee: e, absences: [], settings, brackets })!;
    expect(ok.items.find((i) => i.code === 'SUB_ASSID')!.amount).toBe('50.00');
    const lost = computePayslip({
      year: 2026,
      month: 3,
      employee: e,
      absences: [{ type: 'FALTA_INJUSTIFICADA', startDate: '2026-03-10', endDate: '2026-03-10' }],
      settings,
      brackets,
    })!;
    expect(lost.items.find((i) => i.code === 'SUB_ASSID')!.amount).toBe('0.00');
  });
});
