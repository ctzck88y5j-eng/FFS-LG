import { matchProduct, similarity } from './invoice-reader';

const catalog = [
  { id: '1', code: 'MA001', description: 'Vinho Tinto Reserva 75cl', supplierCode: 'VT-RES-75' },
  { id: '2', code: 'MA002', description: 'Vinho Branco Colheita 75cl', supplierCode: null },
  { id: '3', code: 'MB001', description: 'Gin Premium 70cl', supplierCode: null },
];

describe('Associação das linhas lidas aos artigos', () => {
  it('usa primeiro o código do fornecedor', () => {
    expect(matchProduct({ code: 'vt-res-75', description: 'qualquer' }, catalog)).toEqual({ item: catalog[0], match: 'codigo-fornecedor' });
  });
  it('depois o código do artigo', () => {
    expect(matchProduct({ code: 'MB001', description: '' }, catalog)?.item.id).toBe('3');
  });
  it('depois a descrição, sem acentos nem maiúsculas', () => {
    const m = matchProduct({ code: null, description: 'VINHO BRANCO COLHEITA 0,75 cl' }, catalog);
    expect(m?.item.id).toBe('2');
    expect(m?.match).toBe('descricao');
  });
  it('não associa descrições pouco parecidas', () => {
    expect(matchProduct({ code: 'X9', description: 'Água mineral 1,5L' }, catalog)).toBeNull();
    expect(similarity('Gin', 'Vinho Tinto')).toBe(0);
  });
});
