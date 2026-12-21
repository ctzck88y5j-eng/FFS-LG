import { parseViesAddress, titleCase, ViesService } from './vies';

describe('VIES', () => {
  it('separa morada, código postal e localidade', () => {
    expect(parseViesAddress('RUA DA PRATA 120 2 ESQ\nLISBOA\n1100-420 LISBOA')).toEqual({ address: 'Rua da Prata 120 2 Esq', postalCode: '1100-420', city: 'Lisboa' });
    expect(parseViesAddress('AV. DOS ALIADOS, 10, 4000-064 PORTO')).toEqual({ address: 'Av. dos Aliados, 10', postalCode: '4000-064', city: 'Porto' });
    expect(parseViesAddress('---')).toEqual({ address: '', postalCode: '', city: '' });
  });

  it('põe o nome em maiúsculas e minúsculas', () => {
    expect(titleCase('VINHOS DO NORTE, LDA')).toBe('Vinhos do Norte, Lda');
    expect(titleCase('ADEGA EXEMPLO S.A.')).toBe('Adega Exemplo S.A.');
  });

  describe('consulta', () => {
    const db: any = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) };
    const svc = new ViesService(db);
    const real = global.fetch;
    afterEach(() => (global.fetch = real));

    it('recusa NIF português com dígito de controlo errado sem ir ao VIES', async () => {
      global.fetch = jest.fn();
      await expect(svc.lookup('c', '123456780')).rejects.toThrow('NIF inválido');
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('devolve os dados tratados e aceita o prefixo do país', async () => {
      global.fetch = jest.fn(async () => ({ json: async () => ({ isValid: true, name: 'ADEGA EXEMPLO, LDA', address: 'RUA DO VINHO 5\n5000-100 VILA REAL' }) })) as any;
      const r = await svc.lookup('c', 'PT 123 456 789');
      expect((global.fetch as jest.Mock).mock.calls[0][0]).toContain('/ms/PT/vat/123456789');
      expect(r).toMatchObject({ valid: true, vatNumber: '123456789', name: 'Adega Exemplo, Lda', address: 'Rua do Vinho 5', postalCode: '5000-100', city: 'Vila Real' });
    });

    it('explica quando o serviço do país está em baixo', async () => {
      global.fetch = jest.fn(async () => ({ json: async () => ({ isValid: false, userError: 'MS_UNAVAILABLE' }) })) as any;
      await expect(svc.lookup('c', 'ESB12345678')).rejects.toThrow('indisponível');
    });
  });
});
