import Decimal from 'decimal.js';
import { buildAtcud, buildFullNumber, isValidSeriesCode, isValidValidationCode } from './atcud';
import { isValidPortugueseNif } from './nif';
import { buildQrCodeString, parseQrCodeString } from './qrcode';
import { buildHashMessage, formatSystemEntryDate, generateKeyPair, hashExcerpt, signMessage, verifySignature } from './signature';
import { computeTotals } from './totals';

describe('NIF', () => {
  it('aceita NIF válidos', () => {
    expect(isValidPortugueseNif('599900016')).toBe(true);
    expect(isValidPortugueseNif('999999990')).toBe(true);
  });
  it('rejeita NIF inválidos', () => {
    expect(isValidPortugueseNif('599900017')).toBe(false);
    expect(isValidPortugueseNif('12345')).toBe(false);
    expect(isValidPortugueseNif('abcdefghi')).toBe(false);
  });
});

describe('Totais', () => {
  it('calcula IVA por taxa sobre a soma das bases', () => {
    const t = computeTotals([
      { quantity: 3, unitPrice: '0.333', taxPercentage: 23, taxCode: 'NOR', taxRegion: 'PT' },
      { quantity: 1, unitPrice: '10', discountPct: 10, taxPercentage: 23, taxCode: 'NOR', taxRegion: 'PT' },
      { quantity: 2, unitPrice: '6.50', taxPercentage: 13, taxCode: 'INT', taxRegion: 'PT' },
    ]);
    expect(t.lines[0].netAmount.toFixed(2)).toBe('1.00');
    expect(t.lines[1].discountAmount.toFixed(2)).toBe('1.00');
    expect(t.netTotal.toFixed(2)).toBe('23.00');
    // 10.00 × 23% = 2.30 ; 13.00 × 13% = 1.69
    expect(t.taxTotal.toFixed(2)).toBe('3.99');
    expect(t.grossTotal.toFixed(2)).toBe('26.99');
    expect(t.taxes.map((x) => x.taxCode)).toEqual(['INT', 'NOR']);
  });
});

describe('Assinatura', () => {
  const d = new Date('2026-03-15T10:20:30Z');
  it('formata a data de sistema em hora de Lisboa', () => {
    expect(formatSystemEntryDate(d)).toBe('2026-03-15T10:20:30');
    expect(formatSystemEntryDate(new Date('2026-07-01T10:00:00Z'))).toBe('2026-07-01T11:00:00');
  });
  it('monta a mensagem e assina/verifica com RSA-SHA1', () => {
    const msg = buildHashMessage({ date: '2026-03-15', systemEntryDate: d, fullNumber: 'FT 2026A/1', grossTotal: '123.45', previousHash: '' });
    expect(msg).toBe('2026-03-15;2026-03-15T10:20:30;FT 2026A/1;123.45;');
    const { privateKey, publicKey } = generateKeyPair();
    const sig = signMessage(msg, privateKey);
    expect(sig).toHaveLength(172); // 1024 bits em Base64
    expect(verifySignature(msg, sig, publicKey)).toBe(true);
    expect(verifySignature(msg + 'x', sig, publicKey)).toBe(false);
  });
  it('extrai os carateres 1, 11, 21 e 31', () => {
    expect(hashExcerpt('abcdefghijKlmnopqrstUvwxyz0123Z56789')).toBe('aKUZ');
  });
});

describe('ATCUD e numeração', () => {
  it('constrói ATCUD e número', () => {
    expect(buildAtcud('CSDF7T5H', 42)).toBe('CSDF7T5H-42');
    expect(buildFullNumber('FT', '2026A', 7)).toBe('FT 2026A/7');
  });
  it('valida códigos', () => {
    expect(isValidSeriesCode('2026A')).toBe(true);
    expect(isValidSeriesCode('20 26')).toBe(false);
    expect(isValidSeriesCode('A/1')).toBe(false);
    expect(isValidValidationCode('CSDF7T5H')).toBe(true);
    expect(isValidValidationCode('ABC')).toBe(false);
  });
});

describe('QR code', () => {
  it('gera a string segundo a especificação da AT', () => {
    const t = computeTotals([
      { quantity: 1, unitPrice: 100, taxPercentage: 23, taxCode: 'NOR', taxRegion: 'PT' },
      { quantity: 1, unitPrice: 50, taxPercentage: 6, taxCode: 'RED', taxRegion: 'PT' },
      { quantity: 1, unitPrice: 20, taxPercentage: 0, taxCode: 'ISE', taxRegion: 'PT' },
    ]);
    const qr = buildQrCodeString({
      issuerTaxId: '599900016',
      customerTaxId: '599900024',
      customerCountry: 'PT',
      documentType: 'FT',
      status: 'N',
      date: '2026-03-15',
      fullNumber: 'FT 2026A/1',
      atcud: 'CSDF7T5H-1',
      taxes: t.taxes,
      taxTotal: t.taxTotal,
      grossTotal: t.grossTotal,
      hashExcerpt: 'aKUZ',
      certificateNumber: '0',
    });
    expect(qr).toBe(
      'A:599900016*B:599900024*C:PT*D:FT*E:N*F:20260315*G:FT 2026A/1*H:CSDF7T5H-1*I1:PT*I2:20.00*I3:50.00*I4:3.00*I7:100.00*I8:23.00*N:26.00*O:196.00*Q:aKUZ*R:0',
    );
  });
  it('documento sem IVA usa I1:0', () => {
    const qr = buildQrCodeString({
      issuerTaxId: '1', customerTaxId: '', customerCountry: 'PT', documentType: 'FT', status: 'N', date: '2026-01-01',
      fullNumber: 'FT A/1', atcud: '0-1', taxes: [], taxTotal: new Decimal(0), grossTotal: new Decimal(0), hashExcerpt: '', certificateNumber: '0',
    });
    expect(qr).toContain('B:999999990');
    expect(qr).toContain('I1:0*N:0.00');
  });
});

describe('Leitura do QR code (faturas de fornecedores)', () => {
  it('lê o QR da especificação AT', () => {
    const q = parseQrCodeString('A:599900016*B:599900024*C:PT*D:FT*E:N*F:20260315*G:FT 2026A/1*H:CSDF7T5H-1*I1:PT*I2:20.00*I3:50.00*I4:3.00*I7:100.00*I8:23.00*N:26.00*O:196.00*Q:aKUZ*R:0');
    expect(q).not.toBeNull();
    expect(q!.issuerTaxId).toBe('599900016');
    expect(q!.date).toBe('2026-03-15');
    expect(q!.fullNumber).toBe('FT 2026A/1');
    expect(q!.taxes).toEqual([
      { region: 'PT', code: 'ISE', base: '20.00', tax: '0.00' },
      { region: 'PT', code: 'RED', base: '50.00', tax: '3.00' },
      { region: 'PT', code: 'NOR', base: '100.00', tax: '23.00' },
    ]);
    expect(q!.grossTotal).toBe('196.00');
  });
  it('lê Açores e Madeira no mesmo documento', () => {
    const q = parseQrCodeString('A:1*B:2*C:PT*D:FT*E:N*F:20260101*G:FT A/9*H:0*J1:PT-AC*J7:10.00*J8:1.60*K1:PT-MA*K5:10*K6:1.2*N:2.80*O:22.80*Q:0*R:0');
    expect(q!.taxes.map((t) => `${t.region}/${t.code}/${t.base}/${t.tax}`)).toEqual(['PT-AC/NOR/10.00/1.60', 'PT-MA/INT/10.00/1.20']);
  });
  it('recusa texto que não é QR da AT', () => {
    expect(parseQrCodeString('https://exemplo.pt')).toBeNull();
    expect(parseQrCodeString('A:1*B:2')).toBeNull();
  });
});

describe('2.º desconto em cascata', () => {
  it('aplica o 2.º desconto sobre o valor já descontado', () => {
    // 10 × 10,00 = 100,00; −10% = 90,00; −5% = 85,50 → desconto 14,50
    const t = computeTotals([{ quantity: 10, unitPrice: 10, discountPct: 10, discount2Pct: 5, taxPercentage: 23, taxCode: 'NOR', taxRegion: 'PT' }]);
    expect(t.lines[0].discountAmount.toFixed(2)).toBe('14.50');
    expect(t.netTotal.toFixed(2)).toBe('85.50');
    expect(t.taxTotal.toFixed(2)).toBe('19.67');
  });
  it('sem 2.º desconto fica igual ao cálculo anterior', () => {
    const t = computeTotals([{ quantity: 3, unitPrice: 1.99, discountPct: 7.5, taxPercentage: 6, taxCode: 'RED', taxRegion: 'PT' }]);
    expect(t.lines[0].discountAmount.toFixed(2)).toBe('0.45');
  });
});
