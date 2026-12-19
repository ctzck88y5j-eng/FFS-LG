import { buildTree, subtreeIds } from './families';

const f = (id: string, name: string, parentId: string | null = null) => ({ id, name, parentId, companyId: 'c', code: '', active: true });

describe('árvore de famílias', () => {
  const rows = [f('v', 'Vinhos', 'b'), f('b', 'Bebidas'), f('t', 'Tintos', 'v'), f('a', 'Águas', 'b'), f('m', 'Mercearia')];
  const tree = buildTree(rows, new Map([['t', 3], ['a', 2], ['m', 1]]));

  it('ordena pai antes dos filhos e calcula caminho e nível', () => {
    expect(tree.map((n) => n.path)).toEqual(['Bebidas', 'Bebidas > Águas', 'Bebidas > Vinhos', 'Bebidas > Vinhos > Tintos', 'Mercearia']);
    expect(tree.find((n) => n.id === 't')!.level).toBe(2);
  });

  it('soma os artigos das subfamílias', () => {
    expect(tree.find((n) => n.id === 'b')!.total).toBe(5);
    expect(tree.find((n) => n.id === 'v')!.total).toBe(3);
    expect(tree.find((n) => n.id === 'b')!.children).toBe(2);
  });

  it('subtreeIds inclui todos os níveis abaixo', () => {
    expect(subtreeIds(tree, 'b').sort()).toEqual(['a', 'b', 't', 'v']);
  });

  it('não entra em ciclo', () => {
    expect(buildTree([f('x', 'X', 'y'), f('y', 'Y', 'x')]).length).toBe(0);
  });
});
