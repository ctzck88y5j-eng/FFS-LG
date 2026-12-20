/** Exportação para Excel e PDF a partir da tabela que está no ecrã (com os filtros e a ordenação já aplicados). */

export interface TableData {
  title: string;
  subtitle: string;
  headers: string[];
  /** valores em texto, tal como se veem */
  rows: string[][];
  /** colunas numéricas (alinhadas à direita; no Excel ficam como números) */
  numeric: boolean[];
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
/** As letras do PDF só têm o alfabeto latino (com acentos e €): retira emojis e símbolos */
const pdfSafe = (s: string) =>
  s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^\x20-\x7e\u00a0-\u00ff\u20ac\u2013\u2014\u2022]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Texto visível de uma célula; nos campos de edição usa o valor escrito. Ignora botões e o que não se imprime. */
function cellText(td: Element): string {
  const clone = td.cloneNode(true) as HTMLElement;
  // valores de inputs/selects (as linhas dos documentos são campos editáveis)
  const live = td.querySelectorAll('input, select, textarea');
  clone.querySelectorAll('input, select, textarea').forEach((el, i) => {
    const src = live[i] as HTMLInputElement | HTMLSelectElement;
    let v = '';
    if (src instanceof HTMLSelectElement) v = src.selectedOptions[0]?.textContent ?? '';
    else if ((src as HTMLInputElement).type === 'checkbox') v = (src as HTMLInputElement).checked ? 'Sim' : '';
    else if ((src as HTMLInputElement).type !== 'file') v = src.value || '';
    el.replaceWith(document.createTextNode(` ${v} `));
  });
  clone.querySelectorAll('button, .btn, .no-print, .no-export').forEach((el) => el.remove());
  // linhas dentro da célula (ex.: nome e, por baixo, a localidade) ficam separadas por " · "
  clone.querySelectorAll('div, p, br').forEach((el) => el.before(document.createTextNode(' · ')));
  return clean((clone.textContent ?? '').replace(/[\u25b8\u25be\u25b6\u25bc]/g, ''))
    .replace(/^(\s*·\s*)+/, '')
    .replace(/(\s*·\s*){2,}/g, ' · ')
    .replace(/\s*·\s*$/, '');
}

/** Converte "1.234,56 €", "23%", "-5,00" em número; devolve null se não for número */
export function ptNumber(s: string): number | null {
  const t = s.replace(/[€%\s]/g, '').replace(/\u00a0/g, '');
  if (!/^[-+]?\d{1,3}(\.\d{3})*(,\d+)?$|^[-+]?\d+(,\d+)?$/.test(t)) return null;
  return Number(t.replace(/\./g, '').replace(',', '.'));
}

/** Título: o título da caixa (h2) ou, se não houver, o da página (h1) */
function findTitle(el: HTMLElement) {
  const page = clean(document.querySelector('.page-head h1')?.textContent ?? '') || clean(document.querySelector('.modal-head h2')?.textContent ?? '');
  const box = clean(el.closest('.card, .modal')?.querySelector('h2, h3')?.textContent ?? '');
  const title = page || box || document.title;
  return { title, subtitle: box && box !== title ? box : '' };
}

export function readTable(container: HTMLElement, title?: string): TableData | null {
  const table = container.querySelector('table');
  return table ? readTableEl(table, container, title) : null;
}

function readTableEl(table: HTMLTableElement, container: HTMLElement, title?: string): TableData {
  const headRow = table.querySelector('thead tr');
  const headers = headRow ? Array.from(headRow.children).map((th) => clean(th.textContent ?? '')) : [];
  const numericHead = headRow ? Array.from(headRow.children).map((th) => th.classList.contains('num')) : [];
  const rows: string[][] = [];
  table.querySelectorAll('tbody tr').forEach((tr) => {
    if (tr.classList.contains('no-export')) return;
    const cells: string[] = [];
    Array.from(tr.children).forEach((td) => {
      const t = cellText(td);
      cells.push(t);
      // colspan: mantém as colunas alinhadas
      for (let i = 1; i < ((td as HTMLTableCellElement).colSpan || 1); i++) cells.push('');
    });
    if (cells.some((c) => c)) rows.push(cells);
  });
  const width = Math.max(headers.length, ...rows.map((r) => r.length));
  // descarta colunas sem cabeçalho e sem conteúdo (botões, setas)
  const keep = Array.from({ length: width }, (_, i) => !!headers[i] || rows.some((r) => r[i]));
  const pick = <T>(a: T[]) => a.filter((_, i) => keep[i]);
  const H = pick(Array.from({ length: width }, (_, i) => headers[i] ?? ''));
  const R = rows.map((r) => pick(Array.from({ length: width }, (_, i) => r[i] ?? '')));
  const numeric = pick(Array.from({ length: width }, (_, i) => numericHead[i] ?? false)).map(
    (n, i) => n || (R.length > 0 && R.every((r) => !r[i] || ptNumber(r[i]) !== null) && R.some((r) => /[,€%]/.test(r[i]))),
  );
  const t = findTitle(container);
  return { title: title || t.title, subtitle: title ? '' : t.subtitle, headers: H, rows: R, numeric };
}

const fileBase = (d: TableData) =>
  `${
    (d.subtitle ? `${d.title} - ${d.subtitle}` : d.title)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w\- ]+/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 60) || 'lista'
  }_${new Date().toISOString().slice(0, 10)}`;

function company() {
  const sel = document.querySelector('select[aria-label="Empresa"]') as HTMLSelectElement | null;
  return clean(sel?.selectedOptions[0]?.textContent ?? '');
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function toExcel(d: TableData) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const head = d.headers.map((h) => ({ value: h, fontWeight: 'bold' as const, backgroundColor: '#E6EBD6' }));
  const body = d.rows.map((r) =>
    r.map((v, i) => {
      const n = d.numeric[i] ? ptNumber(v) : null;
      if (n !== null) return { value: n, type: Number, format: /€/.test(v) ? '#,##0.00 €' : /,\d{2}$/.test(v) ? '#,##0.00' : undefined };
      return { value: v, type: String };
    }),
  );
  const top = [
    [{ value: d.subtitle ? `${d.title} — ${d.subtitle}` : d.title, fontWeight: 'bold' as const, fontSize: 14 }],
    [{ value: `${company()} · ${new Date().toLocaleString('pt-PT')}` }],
    [],
  ];
  const widths = d.headers.map((h, i) => ({ width: Math.min(50, Math.max(8, h.length + 2, ...d.rows.map((r) => (r[i] ?? '').length + 2))) }));
  const blob = await writeXlsxFile([...top, head, ...body] as never, { sheet: 'Lista', columns: widths, stickyRowsCount: 4 }).toBlob();
  download(blob, fileBase(d) + '.xlsx');
}

export async function toPdf(d: TableData) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const wide = d.headers.length > 6;
  const doc = new jsPDF({ orientation: wide ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold').setFontSize(14).setTextColor('#2f3a1a').text(d.title, 12, 14);
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor('#5c6670');
  doc.text([d.subtitle, company()].filter(Boolean).join(' · '), 12, 19.5);
  doc.text(new Date().toLocaleString('pt-PT'), pageW - 12, 14, { align: 'right' });
  autoTable(doc, {
    head: [d.headers.map(pdfSafe)],
    body: d.rows.map((r) => r.map(pdfSafe)),
    startY: 24,
    margin: { left: 12, right: 12, bottom: 14 },
    styles: { font: 'helvetica', fontSize: d.headers.length > 9 ? 7 : 8, cellPadding: 1.6, overflow: 'linebreak' },
    headStyles: { fillColor: '#5f6f2a', textColor: '#ffffff', fontStyle: 'bold' },
    alternateRowStyles: { fillColor: '#f6f7f0' },
    didParseCell: (h) => {
      if (d.numeric[h.column.index]) h.cell.styles.halign = 'right';
    },
  });
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5).setTextColor('#5c6670');
    doc.text(`To Mate · página ${i} de ${n}`, pageW / 2, doc.internal.pageSize.getHeight() - 6, { align: 'center' });
  }
  download(doc.output('blob'), fileBase(d) + '.pdf');
}

/** PDF de uma página inteira: todas as tabelas visíveis, cada uma com o título da sua caixa. */
export async function pagePdf(root: HTMLElement, title?: string) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const tables = Array.from(root.querySelectorAll('table')).filter((t) => !t.closest('.no-print, .modal'));
  const sections = tables
    .map((t) => {
      const d = readTableEl(t, t.parentElement as HTMLElement);
      const box = t.closest('.card');
      const head = clean(box?.querySelector('h2, h3')?.textContent ?? '');
      return { ...d, section: head };
    })
    .filter((d) => d.rows.length);
  if (!sections.length) throw new Error('Não há linhas para exportar');
  const pageTitle = title || clean(document.querySelector('.page-head h1')?.textContent ?? '') || document.title;
  const sub = clean(document.querySelector('.page-head .sub')?.textContent ?? '');
  const wide = sections.some((d) => d.headers.length > 6);
  const doc = new jsPDF({ orientation: wide ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold').setFontSize(14).setTextColor('#2f3a1a').text(pageTitle, 12, 14);
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor('#5c6670');
  doc.text(doc.splitTextToSize([sub, company()].filter(Boolean).join(' · '), pageW - 70), 12, 19.5);
  doc.text(new Date().toLocaleString('pt-PT'), pageW - 12, 14, { align: 'right' });
  let y = 26;
  for (const d of sections) {
    if (d.section && d.section !== pageTitle) {
      if (y > doc.internal.pageSize.getHeight() - 30) {
        doc.addPage();
        y = 14;
      }
      doc
        .setFont('helvetica', 'bold')
        .setFontSize(10.5)
        .setTextColor('#2f3a1a')
        .text(d.section, 12, y + 2);
      y += 5;
    }
    autoTable(doc, {
      head: [d.headers.map(pdfSafe)],
      body: d.rows.map((r) => r.map(pdfSafe)),
      startY: y,
      margin: { left: 12, right: 12, bottom: 14 },
      styles: { font: 'helvetica', fontSize: d.headers.length > 9 ? 7 : 8, cellPadding: 1.6, overflow: 'linebreak' },
      headStyles: { fillColor: '#5f6f2a', textColor: '#ffffff', fontStyle: 'bold' },
      alternateRowStyles: { fillColor: '#f6f7f0' },
      didParseCell: (h) => {
        if (d.numeric[h.column.index]) h.cell.styles.halign = 'right';
      },
    });
    y = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY ?? y) + 8;
  }
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFontSize(7.5).setTextColor('#5c6670');
    doc.text(`To Mate · página ${i} de ${n}`, pageW / 2, doc.internal.pageSize.getHeight() - 6, { align: 'center' });
  }
  download(doc.output('blob'), fileBase({ title: pageTitle, subtitle: '', headers: [], rows: [], numeric: [] }) + '.pdf');
}

/** Lê a página de análise inteira: indicadores (KPI) e todas as tabelas, incluindo os dados dos gráficos */
export function readPage(root: HTMLElement): TableData[] {
  const sheets: TableData[] = [];
  const page = clean(document.querySelector('.page-head h1')?.textContent ?? '') || document.title;
  const period = clean((root.querySelector('.an-bar .muted') as HTMLElement | null)?.textContent ?? '');
  const filters = Array.from(root.querySelectorAll('.an-chip')).map((c) => clean((c.textContent ?? '').replace('×', '')));
  const kpis = Array.from(root.querySelectorAll('.kpi'));
  if (kpis.length) {
    sheets.push({
      title: 'Indicadores',
      subtitle: [period, ...filters].filter(Boolean).join(' · '),
      headers: ['Indicador', 'Valor', 'Variação', 'Nota'],
      rows: kpis.map((k) => {
        const foot = k.querySelector('.kpi-foot');
        const delta = clean(foot?.querySelector('.delta, [class*="delta"]')?.textContent ?? '');
        const note = clean(foot?.querySelector('.muted')?.textContent ?? '');
        return [clean(k.querySelector('.kpi-label')?.textContent ?? ''), clean(k.querySelector('.kpi-value')?.textContent ?? ''), delta, note];
      }),
      numeric: [false, true, false, false],
    });
  }
  const seen = new Set<string>();
  root.querySelectorAll('table').forEach((t) => {
    const src = t.closest('[data-xl-title]') as HTMLElement | null;
    const card = t.closest('.card, section');
    const prev = card?.previousElementSibling;
    const section = prev?.classList.contains('an-section-title') ? clean(prev.querySelector('h2')?.textContent ?? '') : '';
    const title = src?.dataset.xlTitle || clean(card?.querySelector('h3, h2')?.textContent ?? '') || section || page;
    const d = readTableEl(t as HTMLTableElement, (card as HTMLElement) ?? root, title);
    if (!d.rows.length) return;
    const key = title + '|' + d.headers.join('|') + '|' + d.rows.length;
    if (seen.has(key)) return;
    seen.add(key);
    sheets.push({ ...d, subtitle: [period, ...filters].filter(Boolean).join(' · ') });
  });
  return sheets;
}

/** Livro Excel com uma folha por tabela */
export async function toExcelBook(sheets: TableData[], name: string) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const used = new Set<string>();
  const sheetName = (t: string) => {
    const base =
      t
        .replace(/[[\]:*?/\\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 28) || 'Folha';
    let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base.slice(0, 26)} ${i}`;
    used.add(n.toLowerCase());
    return n;
  };
  const datas = sheets.map((d) => {
    const head = d.headers.map((h) => ({ value: h, fontWeight: 'bold' as const, backgroundColor: '#E6EBD6' }));
    const body = d.rows.map((r) =>
      r.map((v, i) => {
        const n = d.numeric[i] ? ptNumber(v) : null;
        if (n !== null)
          return {
            value: /%$/.test(v.trim()) ? n / 100 : n,
            type: Number,
            format: /€/.test(v) ? '#,##0.00 €' : /%$/.test(v.trim()) ? '0.0%' : /,\d{2}$/.test(v) ? '#,##0.00' : undefined,
          };
        return { value: v, type: String };
      }),
    );
    return [
      [{ value: `${name} — ${d.title}`, fontWeight: 'bold' as const, fontSize: 13 }],
      [{ value: [d.subtitle, company(), new Date().toLocaleString('pt-PT')].filter(Boolean).join(' · ') }],
      [],
      head,
      ...body,
    ];
  });
  const columns = sheets.map((d) => d.headers.map((h, i) => ({ width: Math.min(50, Math.max(8, h.length + 2, ...d.rows.map((r) => (r[i] ?? '').length + 2))) })));
  const blob = await writeXlsxFile(datas.map((data, i) => ({ sheet: sheetName(sheets[i].title), data, columns: columns[i], stickyRowsCount: 4 })) as never).toBlob();
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '_');
  download(blob, `${base || 'analise'}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
