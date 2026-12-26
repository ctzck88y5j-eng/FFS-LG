/**
 * Tecla Tab: salta sempre para o campo seguinte (Shift+Tab para o anterior), incluindo listas de escolha e caixas
 * de seleção. O Safari (iPad e Mac) por omissão só salta entre caixas de texto e passa por cima das listas.
 * Dentro de uma janela (modal) aberta, o Tab fica nessa janela.
 */
const FIELDS = 'input:not([type=hidden]):not([type=file]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])';

function visible(el: HTMLElement) {
  if (el.tabIndex < 0) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
}

export function installTabOrder() {
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    const cur = document.activeElement as HTMLElement | null;
    if (!cur || !cur.matches(FIELDS)) return;
    const scope = (cur.closest('.modal') as HTMLElement | null) ?? document.body;
    const list = Array.from(scope.querySelectorAll<HTMLElement>(FIELDS)).filter(visible);
    const i = list.indexOf(cur);
    if (i < 0 || list.length < 2) return;
    const next = list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length];
    e.preventDefault();
    next.focus();
    if (next instanceof HTMLInputElement && /^(text|search|number|tel|email|)$/.test(next.type)) next.select();
  });
}
