/** Cores da interface. A escolha fica guardada neste dispositivo (cada pessoa escolhe a sua). */
export const THEMES = [
  { id: 'verde', name: 'Verde seco', desc: 'A cor original: calma e natural.', primary: '#5f6f2a', dark: '#2f3a1a', bg: '#eef1e4' },
  { id: 'azul', name: 'Azul petróleo', desc: 'Sóbria e profissional, descansa a vista.', primary: '#1f5f7a', dark: '#12313f', bg: '#e6f0f4' },
  { id: 'vinho', name: 'Vinho', desc: 'Quente e elegante, a combinar com garrafeiras.', primary: '#7a2e3a', dark: '#3a161c', bg: '#f6eaec' },
  { id: 'grafite', name: 'Grafite', desc: 'Neutra, sem cor dominante.', primary: '#3f4a5a', dark: '#1f242b', bg: '#eceff3' },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

const KEY = 'erp.theme';

export function currentTheme(): ThemeId {
  const t = localStorage.getItem(KEY);
  return THEMES.some((x) => x.id === t) ? (t as ThemeId) : 'verde';
}

export function applyTheme(id: ThemeId = currentTheme()) {
  const t = THEMES.find((x) => x.id === id) ?? THEMES[0];
  if (t.id === 'verde') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t.id);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.dark);
}

export function setTheme(id: ThemeId) {
  localStorage.setItem(KEY, id);
  applyTheme(id);
}
