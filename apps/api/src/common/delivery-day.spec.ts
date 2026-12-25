import { optimalDelivery } from './delivery-day';

describe('optimalDelivery', () => {
  // 2026-12-28 é segunda-feira
  it('visita à segunda → entrega à terça', () => expect(optimalDelivery('Segunda', '', '2026-12-28', '2026-12-28')).toMatchObject({ weekday: 'Terça', date: '2026-12-29' }));
  it('fecha à terça → entrega à quarta', () => expect(optimalDelivery('Segunda', 'Terça', '2026-12-28', '2026-12-28')).toMatchObject({ weekday: 'Quarta', date: '2026-12-30' }));
  it('visita ao sábado → segunda', () => expect(optimalDelivery('Sábado', '', '2027-01-02', '2027-01-02')?.weekday).toBe('Segunda'));
  it('encomenda antiga → próxima terça a partir de hoje', () =>
    expect(optimalDelivery('Segunda', '', '2026-12-01', '2026-12-29')).toMatchObject({ weekday: 'Terça', date: '2026-12-29' }));
  it('sem dia de visita', () => expect(optimalDelivery('', '', '2026-12-28', '2026-12-28')).toBeNull());
});

describe('dia de entrega fixado na ficha', () => {
  it('prevalece sobre o cálculo', () =>
    expect(optimalDelivery('Segunda', '', '2026-12-28', '2026-12-28', 'Quinta')).toMatchObject({ weekday: 'Quinta', date: '2026-12-31', auto: false }));
});
