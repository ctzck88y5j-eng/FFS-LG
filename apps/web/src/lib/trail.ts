/**
 * Percurso por menu para o botão «Voltar».
 * Cada menu principal (Vendas, Recursos humanos, …) tem o seu próprio percurso: o «Voltar» regressa ao ecrã
 * anterior DENTRO do menu em que está, e não ao último ecrã visto noutro menu.
 * Ex.: Clientes → RH › Colaboradores → ficha do colaborador; «Voltar» leva a Colaboradores, não a Clientes.
 */
const KEY = 'erp.trail';
const MAX = 40;
type Trails = Record<string, string[]>;

let resolver: (path: string) => string = (p) => p.split('/')[1] ?? '';
/** O Layout indica a que menu pertence cada endereço */
export function setAreaResolver(fn: (path: string) => string) {
  resolver = fn;
}
export const areaOf = (path: string) => resolver(path) || path.split('/')[1] || '';

function load(): Trails {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Trails;
  } catch {
    return {};
  }
}

/** Percurso depois de chegar a `url`: repete → igual; é o ecrã anterior → recua; senão acrescenta */
function step(s: string[], url: string): string[] {
  if (s[s.length - 1] === url) return s;
  if (s[s.length - 2] === url) return s.slice(0, -1);
  return [...s, url].slice(-MAX);
}

/** Regista a visita (chamado a cada mudança de endereço) */
export function recordVisit(path: string, url: string) {
  const a = areaOf(path);
  const t = load();
  t[a] = step(t[a] ?? [], url);
  sessionStorage.setItem(KEY, JSON.stringify(t));
}

/** Ecrã anterior no mesmo menu, ou null */
export function backTarget(path: string, url: string): string | null {
  const s = step(load()[areaOf(path)] ?? [], url);
  return s.length > 1 ? s[s.length - 2] : null;
}
