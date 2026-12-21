import { type ComponentType, lazy } from 'react';

/**
 * Componente carregado só quando é mostrado (divide o programa em partes pequenas: o arranque fica mais rápido).
 * `load` é o import() do módulo e `name` o componente exportado com esse nome; os tipos das props mantêm-se.
 * O mesmo módulo é descarregado uma única vez, mesmo que tenha vários componentes.
 */
export function lazyNamed<M extends Record<string, unknown>, K extends keyof M>(load: () => Promise<M>, name: K): M[K] {
  return lazy(async () => ({ default: (await load())[name] as ComponentType<any> })) as unknown as M[K];
}
