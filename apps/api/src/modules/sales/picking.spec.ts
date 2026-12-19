import { distribute } from './picking-calc';

describe('Picking por quantidade total', () => {
  it('distribui pelas encomendas mais antigas primeiro', () => {
    expect(distribute('8', ['7', '2', '3']).map(String)).toEqual(['7', '1', '0']);
  });
  it('tudo encontrado: cada encomenda fica com o reservado', () => {
    expect(distribute('12', ['7', '2', '3']).map(String)).toEqual(['7', '2', '3']);
  });
  it('nada encontrado', () => {
    expect(distribute('0', ['7', '2']).map(String)).toEqual(['0', '0']);
  });
});
