import { normalizePostalCode, PostalCodesService } from './postal-codes';

describe('códigos postais', () => {
  it('normaliza o formato', () => {
    expect(normalizePostalCode('1100420')).toBe('1100-420');
    expect(normalizePostalCode(' 4000-064 ')).toBe('4000-064');
    expect(normalizePostalCode('8000')).toBeNull();
  });

  it('encontra a localidade, incluindo extensões com designação própria', async () => {
    const svc = new PostalCodesService();
    expect(await svc.lookup('1100-420')).toEqual({ postalCode: '1100-420', city: 'Lisboa' });
    expect(await svc.lookup('3750011')).toEqual({ postalCode: '3750-011', city: 'Agadão' });
    expect(await svc.lookup('9500-150')).toEqual({ postalCode: '9500-150', city: 'Ponta Delgada' });
    expect(await svc.lookup('0000-000')).toBeNull();
  });
});
