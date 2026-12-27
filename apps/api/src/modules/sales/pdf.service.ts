import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { companies } from '../../database/schema';
import { DOCUMENT_TYPES, type DocumentType, PAYMENT_METHODS } from './fiscal/document-types';
import { hashExcerpt } from './fiscal/signature';
import type { DocumentsService } from './documents.service';
import type { ReceiptsService } from './receipts.service';
import { software } from '../../common/software';
import { DEFAULT_GOODS_TEXT, DEFAULT_RGPD_TEXT, fillText, type PrintSettings, printSettingsOf } from '../../core/print-settings';

type Company = typeof companies.$inferSelect;
type Doc = Awaited<ReturnType<DocumentsService['get']>>;
type Receipt = Awaited<ReturnType<ReceiptsService['get']>>;

/** Dados que o documento não tem e que entram na impressão (peso dos artigos, conta bancária principal) */
export interface DocExtras {
  weightKg?: string;
  bank?: { name: string; iban: string; swift: string } | null;
}

const BLUE = '#5f6f2a'; // verde seco (oliva)
const NAVY = '#2f3a1a';
const GREY = '#5c6670';
const LIGHT = '#eef1e4';

/** Mistura duas cores #rrggbb (r = parte da segunda) */
function mix(a: string, b: string, r: number) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return (
    '#' +
    x
      .map((v, i) =>
        Math.round(v + (y[i] - v) * r)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

interface Theme {
  layout: PrintSettings['layout'];
  accent: string;
  dark: string;
  /** fundo das caixas (null = só contorno) */
  box: string | null;
  stripe: string | null;
}

export function themeFor(ps: PrintSettings): Theme {
  if (ps.layout === 'simples') return { layout: 'simples', accent: '#111111', dark: '#111111', box: null, stripe: null };
  const custom = /^#[0-9a-fA-F]{6}$/.test(ps.color) ? ps.color.toLowerCase() : '';
  if (ps.layout === 'moderno') {
    const accent = custom || '#0f5c8c';
    return { layout: 'moderno', accent, dark: mix(accent, '#000000', 0.55), box: mix(accent, '#ffffff', 0.92), stripe: mix(accent, '#ffffff', 0.96) };
  }
  if (!custom) return { layout: 'classico', accent: BLUE, dark: NAVY, box: LIGHT, stripe: '#f8f9f4' };
  return { layout: 'classico', accent: custom, dark: mix(custom, '#000000', 0.5), box: mix(custom, '#ffffff', 0.9), stripe: mix(custom, '#ffffff', 0.96) };
}

/** Imagem do logótipo (data URL PNG/JPEG) */
function logoBuffer(c: Company): Buffer | null {
  const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(c.logo ?? '');
  return m ? Buffer.from(m[2], 'base64') : null;
}

const eur = (v: Decimal.Value) => new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(new Decimal(v).toNumber()) + ' €';
const num = (v: Decimal.Value, d = 2) => new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 0, maximumFractionDigits: d }).format(new Decimal(v).toNumber());
const price = (v: Decimal.Value) => new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(new Decimal(v).toNumber());
const dmy = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '');

export function certificationText(hash: string) {
  const excerpt = hashExcerpt(hash);
  const cert = software().certificateNumber;
  return cert && cert !== '0' ? `${excerpt}-Processado por programa certificado n.º ${cert}/AT` : `${excerpt}-Processado por programa não certificado (${software().name})`;
}

/** Recibos (sem assinatura no SAF-T): só a menção do programa */
export function certificationNote() {
  const cert = software().certificateNumber;
  return cert && cert !== '0' ? `Processado por programa certificado n.º ${cert}/AT` : `Processado por programa não certificado (${software().name})`;
}

export const TRAINING_TEXT = 'Documento emitido para fins de formação — sem valor fiscal';

/** Marca de água das empresas de testes (modo de formação), em todas as páginas. */
export function trainingMark(doc: PDFKit.PDFDocument) {
  doc
    .save()
    .rotate(-30, { origin: [300, 420] })
    .fillColor('#5f6f2a')
    .opacity(0.13)
    .font('Helvetica-Bold')
    .fontSize(70)
    .text('FORMAÇÃO', 90, 360, { lineBreak: false })
    .restore();
  doc.opacity(1);
  doc.font('Helvetica-Bold').fontSize(8).fillColor('#b3261e').text(TRAINING_TEXT.toUpperCase(), 40, 22, { width: 515, align: 'center', lineBreak: false });
}

@Injectable()
export class PdfService {
  /** Tema do documento em construção (as construções são síncronas, uma de cada vez) */
  private t: Theme = themeFor(printSettingsOf({}));

  /** Cabeçalho de tabela: barra de cor (clássico/moderno) ou linhas (simples). Deixa a cor do texto pronta. */
  private bar(doc: PDFKit.PDFDocument, x: number, y: number, w: number, h: number) {
    if (this.t.layout === 'simples') {
      doc
        .moveTo(x, y)
        .lineTo(x + w, y)
        .moveTo(x, y + h)
        .lineTo(x + w, y + h)
        .lineWidth(0.8)
        .strokeColor('#111111')
        .stroke();
      doc.fillColor('#111111');
    } else {
      doc.rect(x, y, w, h).fill(this.t.layout === 'moderno' ? this.t.accent : this.t.dark);
      doc.fillColor('#fff');
    }
  }

  /** Caixa do total: cheia (clássico/moderno) ou com contorno (simples) */
  private totalBox(doc: PDFKit.PDFDocument, x: number, y: number, w: number, h: number) {
    if (this.t.layout === 'simples') {
      doc.rect(x, y, w, h).lineWidth(1.2).strokeColor('#111111').stroke();
      doc.fillColor('#111111');
    } else {
      doc.rect(x, y, w, h).fill(this.t.accent);
      doc.fillColor('#fff');
    }
  }

  /** Textos legais no fim do documento: bens colocados à disposição, RGPD e texto livre */
  private legalTexts(doc: PDFKit.PDFDocument, c: Company, y: number, opts: { customer: boolean; goodsDate?: string | null }) {
    const ps = printSettingsOf(c);
    const vars = { empresa: c.name, nif: c.taxId, email: c.email || 'os contactos da empresa', telefone: c.phone, data: dmy(opts.goodsDate ?? '') };
    const parts: Array<{ text: string; bold?: boolean }> = [];
    if (opts.goodsDate && ps.showGoods) parts.push({ text: fillText(ps.goodsText.trim() || DEFAULT_GOODS_TEXT, vars), bold: true });
    if (opts.customer && ps.showRgpd) parts.push({ text: fillText(ps.rgpdText.trim() || DEFAULT_RGPD_TEXT, vars) });
    if (ps.footerText.trim()) parts.push({ text: fillText(ps.footerText.trim(), vars) });
    if (!parts.length) return;
    doc.fontSize(6.8);
    const h = parts.reduce((a, p) => a + doc.font(p.bold ? 'Helvetica-Bold' : 'Helvetica').heightOfString(p.text, { width: 515 }) + 3, 6);
    // no rodapé da última página, por cima da linha de certificação
    if (y + h > 794) doc.addPage();
    y = 794 - h;
    doc.moveTo(40, y).lineTo(555, y).lineWidth(0.5).strokeColor('#d8dde6').stroke();
    y += 5;
    for (const p of parts) {
      doc
        .font(p.bold ? 'Helvetica-Bold' : 'Helvetica')
        .fillColor(p.bold ? '#222' : GREY)
        .text(p.text, 40, y, { width: 515 });
      y = doc.y + 3;
    }
  }
  private toBuffer(build: (doc: PDFKit.PDFDocument) => Promise<void> | void): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Producer: software().name, Creator: software().name } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      Promise.resolve(build(doc))
        .then(() => doc.end())
        .catch(reject);
    });
  }

  /**
   * Cabeçalho: dados da empresa (com capital social, registo e IBAN) e, à direita, título e número.
   * Com código QR, este fica no canto superior direito com o ATCUD imediatamente acima (Portaria 195/2020).
   * Devolve a posição onde acabam os dados da empresa.
   */
  private header(
    doc: PDFKit.PDFDocument,
    c: Company,
    title: string,
    fullNumber: string,
    copy: string,
    atcud: string,
    status: string,
    opts: { qr?: Buffer | null; iban?: boolean } = {},
  ): number {
    const extra = [
      [c.shareCapital && `Capital social: ${c.shareCapital}`, c.commercialRegistry].filter(Boolean).join(' · '),
      opts.iban && c.iban ? [(c as { swift?: string }).swift ? `BIC/SWIFT: ${(c as { swift?: string }).swift}` : '', `IBAN: ${c.iban}`].filter(Boolean).join(' · ') : '',
    ].filter(Boolean);
    const qr = opts.qr ?? null;
    this.t = themeFor(printSettingsOf(c));
    const T = this.t;
    if (T.layout === 'moderno') doc.rect(0, 0, doc.page.width, 10).fill(T.accent);
    const logo = logoBuffer(c);
    if (logo) {
      // logótipo por cima dos dados da empresa (mais compactos, para caberem antes do cliente)
      try {
        doc.image(logo, 40, 34, { fit: [190, 46] });
      } catch {
        /* imagem inválida: segue sem logótipo */
      }
      doc.fillColor(T.dark).font('Helvetica-Bold').fontSize(11).text(c.name, 40, 84, { width: 280, height: 14, ellipsis: true, lineBreak: false });
      doc.font('Helvetica').fontSize(7.5).fillColor(GREY);
      const lines = [
        [c.address, [c.postalCode, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
        `NIF ${c.taxId}`,
        [c.phone, c.email, c.website].filter(Boolean).join(' · '),
        ...extra,
      ].filter(Boolean);
      doc.text(lines.join('\n'), 40, 99, { width: 280, height: 56, ellipsis: true });
    } else {
      doc.fillColor(T.dark).font('Helvetica-Bold').fontSize(16).text(c.name, 40, 40, { width: 280 });
      doc.font('Helvetica').fontSize(8.5).fillColor(GREY);
      const lines = [c.address, [c.postalCode, c.city].filter(Boolean).join(' '), `NIF ${c.taxId}`, [c.phone, c.email].filter(Boolean).join(' · '), c.website].filter(Boolean);
      doc.text(lines.join('\n'), 40, doc.y + 4, { width: 280 });
      if (extra.length) doc.text(extra.join('\n'), 40, doc.y + 3, { width: 280 });
    }
    const leftEnd = doc.y;
    // Código QR no canto superior direito (30 × 30 mm), com o ATCUD imediatamente acima
    const qx = 470;
    const tw = qr ? 125 : 225; // largura do bloco do título
    if (qr) {
      doc.font('Helvetica').fontSize(7.5).fillColor(GREY).text(`ATCUD: ${atcud}`, 400, 34, { width: 155, align: 'right', lineBreak: false });
      doc.image(qr, qx, 44, { width: 85 });
    }

    if (T.layout === 'moderno') {
      // bloco de cor com o título, o número e o ATCUD
      doc.roundedRect(330, qr ? 44 : 32, tw - (qr ? 5 : 0), qr ? 85 : 76, 5).fill(T.accent);
      doc
        .fillColor('#fff')
        .font('Helvetica-Bold')
        .fontSize(qr ? 12 : 14)
        .text(title, 338, qr ? 52 : 40, { width: tw - 21, align: 'right' });
      doc.fontSize(11).text(fullNumber, 338, doc.y + 2, { width: tw - 21, align: 'right' });
      if (!qr)
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .text(`ATCUD: ${atcud}`, 338, doc.y + 2, { width: tw - 21, align: 'right' });
      doc
        .font(copy.includes('2.ª via') ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8.5)
        .text(copy, 338, doc.y + 2, { width: tw - 21, align: 'right' });
    } else {
      doc
        .fillColor(T.accent)
        .font('Helvetica-Bold')
        .fontSize(15)
        .text(title, 330, qr ? 46 : 40, { width: tw - (qr ? 10 : 0), align: 'right' });
      doc
        .fillColor(T.dark)
        .fontSize(11)
        .text(fullNumber, 330, doc.y + 2, { width: tw - (qr ? 10 : 0), align: 'right' });
      doc.font('Helvetica').fontSize(8.5).fillColor(GREY);
      if (!qr) doc.text(`ATCUD: ${atcud}`, 330, doc.y + 2, { width: 225, align: 'right' });
      if (copy.includes('2.ª via')) doc.font('Helvetica-Bold').fillColor(T.dark);
      doc.text(copy, 330, doc.y + 2, { width: tw - (qr ? 10 : 0), align: 'right' });
      if (T.layout === 'simples' && !qr) doc.moveTo(330, 114).lineTo(555, 114).lineWidth(0.8).strokeColor('#111111').stroke();
    }
    doc.font('Helvetica').fillColor(GREY);
    if (status === 'A') {
      doc
        .save()
        .rotate(-30, { origin: [300, 420] })
        .fillColor('#e3066a')
        .opacity(0.18)
        .font('Helvetica-Bold')
        .fontSize(90)
        .text('ANULADO', 60, 380)
        .restore();
      doc.opacity(1);
    }
    return leftEnd;
  }

  private customerBox(
    doc: PDFKit.PDFDocument,
    y: number,
    d: { label?: string; customerName: string; customerTaxId: string; customerAddress?: string; customerPostalCode?: string; customerCity?: string; customerCountry?: string },
  ) {
    if (this.t.box) doc.roundedRect(330, y, 225, 78, 4).fillAndStroke(this.t.box, this.t.box);
    else doc.roundedRect(330, y, 225, 78, 4).lineWidth(0.8).strokeColor('#111111').stroke();
    doc
      .fillColor(GREY)
      .font('Helvetica')
      .fontSize(7.5)
      .text(d.label ?? 'CLIENTE', 340, y + 8);
    doc
      .fillColor(this.t.dark)
      .font('Helvetica-Bold')
      .fontSize(10)
      .text(d.customerName, 340, y + 19, { width: 205 });
    doc.font('Helvetica').fontSize(8.5).fillColor('#222');
    const addr = [
      d.customerAddress,
      [d.customerPostalCode, d.customerCity].filter(Boolean).join(' '),
      `NIF ${d.customerTaxId === '999999990' ? 'Consumidor final' : d.customerTaxId}`,
    ]
      .filter(Boolean)
      .join('\n');
    doc.text(addr, 340, doc.y + 2, { width: 205 });
  }

  private meta(doc: PDFKit.PDFDocument, y: number, items: Array<[string, string]>) {
    let x = 40;
    const w = 280 / Math.max(items.length, 1);
    for (const [k, v] of items) {
      doc
        .fillColor(GREY)
        .font('Helvetica')
        .fontSize(7.5)
        .text(k.toUpperCase(), x, y, { width: w - 6 });
      doc
        .fillColor('#222')
        .font('Helvetica-Bold')
        .fontSize(9)
        .text(v || '—', x, y + 11, { width: w - 6 });
      x += w;
    }
  }

  /** Quadro de dados do documento (3 colunas) à esquerda do cliente; devolve o y onde acaba */
  private metaGrid(doc: PDFKit.PDFDocument, y: number, items: Array<[string, string, boolean?]>) {
    const cols = 3;
    const w = 280 / cols;
    items.forEach(([k, v, strong], i) => {
      const x = 40 + (i % cols) * w;
      const yy = y + Math.floor(i / cols) * 25;
      doc
        .fillColor(strong ? this.t.accent : GREY)
        .font(strong ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(7)
        .text(k.toUpperCase(), x, yy, { width: w - 6, lineBreak: false });
      // texto longo (nome do vendedor, várias encomendas): a letra encolhe antes de cortar
      let size = strong ? 9.5 : 8.5;
      doc.font('Helvetica-Bold').fontSize(size);
      while (size > 6.5 && doc.widthOfString(v || '—') > w - 6) doc.fontSize((size -= 0.5));
      doc.fillColor(strong ? this.t.accent : '#222').text(v || '—', x, yy + 9, { width: w - 6, height: 12, ellipsis: true, lineBreak: false });
    });
    return y + Math.ceil(items.length / cols) * 25;
  }

  private footer(doc: PDFKit.PDFDocument, hashText: string, training = false) {
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      if (training) trainingMark(doc);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // escrever no rodapé sem criar página nova
      doc.font('Helvetica').fontSize(7.5).fillColor(GREY);
      doc.text(hashText, 40, 800, { width: 380, lineBreak: false });
      doc.text(`Página ${i + 1} de ${range.count}`, 455, 800, { width: 100, align: 'right', lineBreak: false });
      doc.page.margins.bottom = bottom;
    }
  }

  /**
   * Faturas, notas de crédito/débito, guias e documentos de trabalho.
   * Cabeçalho com a empresa, o código QR ao centro e o título à direita; faturado a / local de entrega;
   * faixa com os dados do documento; linhas com o espaço da página preenchido; resumo de IVA e financeiro,
   * instruções de pagamento e observações; e, no rodapé, os textos completos (bens à disposição e RGPD).
   */
  async document(company: Company, d: Doc, copy = 'Original', extra: DocExtras = {}) {
    const info = DOCUMENT_TYPES[d.documentType as DocumentType];
    const imported = !!(d as any).imported;
    const qr = !imported && d.qrCode ? await QRCode.toBuffer(d.qrCode, { errorCorrectionLevel: 'M', margin: 0, width: 260 }) : null;
    if (imported) copy = 'Cópia informativa';
    const x = d as Doc & { salespersonName?: string; customerCode?: string; orderNumbers?: string[]; guideNumbers?: string[]; customerOrderRefs?: string[] };

    return this.toBuffer((doc) => {
      this.t = themeFor(printSettingsOf(company));
      const T = this.t;
      const ps = printSettingsOf(company);
      const isMov = info?.category === 'movement';
      const receivable = !!info?.receivable && !d.supplierId;
      const title = info?.name ?? d.documentType;
      const qrTop = !company.isSandbox && qr ? qr : null;
      const INK = '#1f2528';
      const RULE = '#dfe3e6';
      const band = T.box ?? null;

      // ── cabeçalho ──
      if (T.layout === 'moderno') doc.rect(0, 0, doc.page.width, 8).fill(T.accent);
      let ly = 42;
      const logo = logoBuffer(company);
      if (logo) {
        try {
          // logótipos mais quadrados ganham altura (até 64 pt) para o texto deles se ler; os compridos ficam até 200 pt de largura
          const img = (doc as unknown as { openImage: (b: Buffer) => { width: number; height: number } }).openImage(logo);
          const h = Math.min(64, Math.max(42, 200 / (img.width / img.height)));
          doc.image(logo, 40, 34, { fit: [200, h] });
          ly = 34 + h + 6;
        } catch {
          /* imagem inválida: segue sem logótipo */
        }
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5).text(company.name, 40, ly, { width: 250, height: 12, ellipsis: true, lineBreak: false });
        ly += 13;
      } else {
        doc.font('Helvetica-Bold').fontSize(20);
        let size = 20;
        while (size > 11 && doc.widthOfString(company.name) > 238) doc.fontSize((size -= 1));
        doc.fillColor(T.dark).text(company.name, 40, ly, { width: 240, height: size + 4, ellipsis: true, lineBreak: false });
        ly += size + 6;
      }
      const cl = [
        [company.address, [company.postalCode, company.city].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
        [`NIF: ${company.taxId}`, company.commercialRegistry && `CRC: ${company.commercialRegistry}`].filter(Boolean).join(' · '),
        [company.shareCapital && `Capital social: ${company.shareCapital}`, company.email].filter(Boolean).join(' · '),
        [company.phone && `Tel. ${company.phone}`, company.website].filter(Boolean).join(' · '),
      ].filter(Boolean);
      doc.font('Helvetica').fontSize(7.6).fillColor('#3c4449');
      for (const l of cl) {
        doc.text(l, 40, ly, { width: 245, height: 10, ellipsis: true, lineBreak: false });
        ly += 10;
      }
      // título e número à direita
      doc.font('Helvetica-Bold').fontSize(20);
      let ts = 20;
      while (ts > 12 && doc.widthOfString(title.toUpperCase()) > 165) doc.fontSize((ts -= 1));
      doc.fillColor(T.dark).text(title.toUpperCase(), 390, 46, { width: 165, align: 'right', lineBreak: false });
      doc
        .fontSize(12)
        .fillColor(INK)
        .text(d.fullNumber, 390, 46 + ts + 6, { width: 165, align: 'right', lineBreak: false });
      let ry = 46 + ts + 22;
      doc
        .font(copy.includes('2.ª via') ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8.5)
        .fillColor(copy.includes('2.ª via') ? T.dark : GREY)
        .text(`${copy} · ${company.currency || 'EUR'}`, 390, ry, { width: 165, align: 'right' });
      ry = doc.y;
      // código QR (30 × 30 mm) ao centro do cabeçalho, com o ATCUD imediatamente acima (Portaria 195/2020)
      if (qrTop) {
        doc
          .font('Helvetica-Bold')
          .fontSize(6.5)
          .fillColor(INK)
          .text(`ATCUD: ${d.atcud || '—'}`, 285, 34, { width: 105, align: 'center', lineBreak: false });
        doc.image(qrTop, 295, 44, { width: 85 });
      } else {
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor(GREY)
          .text(`ATCUD: ${d.atcud || '—'}`, 390, ry + 1, { width: 165, align: 'right' });
        ry = doc.y;
      }
      let y = Math.max(ly, ry, qrTop ? 129 : 0) + 10;
      doc.moveTo(40, y).lineTo(555, y).lineWidth(1).strokeColor(T.dark).stroke();
      y += 12;

      // ── faturado a / local de entrega ──
      const party = (label: string, name: string, lines: string[], px: number) => {
        doc.font('Helvetica-Bold').fontSize(7).fillColor(T.accent).text(label, px, y, { width: 245, lineBreak: false });
        doc
          .font('Helvetica-Bold')
          .fontSize(11)
          .fillColor(INK)
          .text(name || '—', px, y + 10, { width: 245, height: 14, ellipsis: true, lineBreak: false });
        doc.font('Helvetica').fontSize(8).fillColor('#3c4449');
        let yy = y + 25;
        for (const l of lines.filter(Boolean)) {
          doc.text(l, px, yy, { width: 245, height: 10, ellipsis: true, lineBreak: false });
          yy += 10;
        }
        return yy;
      };
      const ctaxId = d.customerTaxId === '999999990' ? 'Consumidor final' : d.customerTaxId;
      const leftEnd = party(
        d.supplierId ? 'FORNECEDOR' : isMov ? 'DESTINATÁRIO' : 'FATURADO A',
        d.customerName,
        [
          [d.customerAddress, [d.customerPostalCode, d.customerCity].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
          [`NIF: ${ctaxId}`, x.customerCode && !d.supplierId ? `Cliente: ${x.customerCode}` : ''].filter(Boolean).join(' · '),
        ],
        40,
      );
      const site = (d.site ?? null) as { address?: string; postalCode?: string; city?: string; country?: string; phone?: string } | null;
      const shipTo = (d.shipTo ?? null) as { address?: string; postalCode?: string; city?: string; country?: string } | null;
      const fmt = (a: { address?: string; postalCode?: string; city?: string; country?: string } | null) =>
        a ? [a.address, [a.postalCode, a.city].filter(Boolean).join(' '), a.country && a.country !== 'PT' ? a.country : ''].filter(Boolean).join(' · ') : '';
      let rightEnd = y;
      if (!d.supplierId) {
        if (d.siteName)
          rightEnd = party(isMov ? 'LOCAL DE DESCARGA' : 'LOCAL DE ENTREGA', d.siteName, [fmt(site) || fmt(shipTo), site?.phone ? `Contacto de entrega: ${site.phone}` : ''], 305);
        else if (fmt(shipTo)) rightEnd = party(isMov ? 'LOCAL DE DESCARGA' : 'LOCAL DE ENTREGA', d.customerName, [fmt(shipTo)], 305);
        else if (!isMov) rightEnd = party('LOCAL DE ENTREGA', d.customerName, ['Na morada de faturação'], 305);
      }
      y = Math.max(leftEnd, rightEnd) + 8;

      // ── faixa com os dados do documento ──
      const termsDays = d.dueDate && d.date ? Math.round((Date.parse(d.dueDate) - Date.parse(d.date)) / 86_400_000) : 0;
      const payLabel = d.paymentMethod ? (PAYMENT_METHODS[d.paymentMethod] ?? d.paymentMethod) : '';
      const goodsDate =
        !d.supplierId && !imported && (['FT', 'FS', 'FR', 'ND'].includes(d.documentType) || (isMov && ps.goodsOnGuides))
          ? d.movementStartTime
            ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Lisbon' }).format(new Date(d.movementStartTime))
            : d.date
          : null;
      // grelha fixa de 4 colunas: os campos ficam sempre no mesmo sítio (— quando não há valor)
      const meta: Array<[string, string]> = [
        ['Emissão', dmy(d.date)],
        ['Vencimento', d.dueDate ? dmy(d.dueDate) : ''],
        ['Pagamento', [termsDays > 0 ? `${termsDays} dias` : '', payLabel].filter(Boolean).join(' · ')],
        ['Comercial', x.salespersonName ?? ''],
        [x.orderNumbers && x.orderNumbers.length > 1 ? 'Encomendas' : 'Encomenda', d.documentType !== 'NE' ? (x.orderNumbers ?? []).join(', ') : ''],
        ['Ref. cliente', (x.customerOrderRefs ?? []).join(', ')],
        [
          isMov ? 'Início do transporte' : x.guideNumbers && x.guideNumbers.length > 1 ? 'Guias de transporte' : 'Guia de transporte',
          isMov ? '' : (x.guideNumbers ?? []).join(', '),
        ],
        ['Data da operação', goodsDate ? dmy(goodsDate) : ''],
      ];
      if (isMov && d.movementStartTime)
        meta[6][1] = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', dateStyle: 'short', timeStyle: 'short' }).format(new Date(d.movementStartTime));
      if (d.origin && !x.orderNumbers?.includes(d.origin.fullNumber) && !x.guideNumbers?.includes(d.origin.fullNumber)) meta.push(['Documento de origem', d.origin.fullNumber]);
      // compacta: rótulo e valor na mesma linha, 4 colunas
      const rows = Math.ceil(meta.length / 4);
      const RH = 12;
      const bh = rows * RH + 6;
      const cw = 515 / 4;
      if (band) doc.roundedRect(40, y, 515, bh, 2).fill(band);
      else doc.roundedRect(40, y, 515, bh, 2).lineWidth(0.6).strokeColor('#111111').stroke();
      doc.lineWidth(0.5).strokeColor(band ? '#ffffff' : '#c9ced2');
      for (let c = 1; c < 4; c++)
        doc
          .moveTo(40 + c * cw, y + 3)
          .lineTo(40 + c * cw, y + bh - 3)
          .stroke();
      meta.forEach(([k, v], i) => {
        const mx = 40 + (i % 4) * cw + 6;
        const my = y + 4.5 + Math.floor(i / 4) * RH;
        const w = cw - 12;
        doc.font('Helvetica-Bold').fontSize(5.6).fillColor(T.accent);
        const label = k.toUpperCase();
        const lw = doc.widthOfString(label) + 4;
        doc.text(label, mx, my + 1.2, { lineBreak: false });
        let size = 7.5;
        doc.font('Helvetica-Bold').fontSize(size);
        while (size > 5.5 && doc.widthOfString(v || '—') > w - lw) doc.fontSize((size -= 0.5));
        doc.fillColor(v ? INK : '#9aa3a8').text(v || '—', mx + lw, my, { width: w - lw, height: 9, ellipsis: true, lineBreak: false });
      });
      y += bh + 8;
      if (d.reason) {
        doc.font('Helvetica').fontSize(8).fillColor(GREY).text(`Motivo: ${d.reason}`, 40, y, { width: 515, height: 20, ellipsis: true });
        y = doc.y + 4;
      }

      // ── dados do transporte (guias) ──
      if (isMov) {
        const start = d.movementStartTime ? new Date(d.movementStartTime) : null;
        const startTxt = start ? new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', dateStyle: 'short', timeStyle: 'short' }).format(start) : '—';
        doc.roundedRect(40, y, 515, 54, 3).lineWidth(0.6).strokeColor(RULE).stroke();
        const cell = (k: string, v: string, cx: number, cy: number, w: number) => {
          doc.fillColor(T.dark).font('Helvetica-Bold').fontSize(6.2).text(k.toUpperCase(), cx, cy, { width: w, lineBreak: false });
          doc
            .fillColor(INK)
            .font('Helvetica')
            .fontSize(8)
            .text(v || '—', cx, cy + 9, { width: w, height: 11, ellipsis: true, lineBreak: false });
        };
        cell('Local de carga', fmt(d.shipFrom as any), 48, y + 6, 250);
        cell('Local de descarga', fmt(shipTo), 305, y + 6, 245);
        cell('Início do transporte', startTxt, 48, y + 30, 120);
        cell('Matrícula', d.vehiclePlate, 175, y + 30, 60);
        cell('Peso bruto', new Decimal(d.weightKg || 0).gt(0) ? `${num(d.weightKg, 0)} kg` : '', 240, y + 30, 60);
        cell('Código AT', d.atDocCodeId ?? 'Por comunicar', 305, y + 30, d.carrierName ? 115 : 245);
        if (d.carrierName)
          cell(
            'Transportador',
            [d.carrierName, d.carrierTaxId && `NIF ${d.carrierTaxId}`, d.trackingNumber && `Exp. ${d.trackingNumber}`].filter(Boolean).join(' · '),
            425,
            y + 30,
            125,
          );
        y += 62;
      }

      // ── zona fixa do fim da última página (de baixo para cima) ──
      const vars = { empresa: company.name, nif: company.taxId, email: company.email || 'os contactos da empresa', telefone: company.phone, data: dmy(goodsDate ?? '') };
      const legal: Array<{ text: string; bold?: boolean }> = [];
      if (goodsDate && ps.showGoods) legal.push({ text: fillText(ps.goodsText.trim() || DEFAULT_GOODS_TEXT, vars), bold: true });
      if (!d.supplierId && ps.showRgpd) legal.push({ text: fillText(ps.rgpdText.trim() || DEFAULT_RGPD_TEXT, vars) });
      if (ps.footerText.trim()) legal.push({ text: fillText(ps.footerText.trim(), vars) });
      doc.fontSize(7);
      const legalH = legal.reduce((a, p) => a + doc.font(p.bold ? 'Helvetica-Bold' : 'Helvetica').heightOfString(p.text, { width: 515 }) + 3, 0);
      const legalTop = 782 - legalH;
      // conta bancária principal da tesouraria ou, na falta, o IBAN da ficha da empresa
      const cs = (company as { swift?: string }).swift ?? '';
      // o BIC da ficha só acompanha o IBAN da ficha: noutro banco ficaria o BIC errado ao lado do IBAN
      const sameIban = (x: string, y: string) => x.replace(/\s+/g, '').toUpperCase() === y.replace(/\s+/g, '').toUpperCase();
      const bank =
        extra.bank && extra.bank.iban
          ? { ...extra.bank, swift: extra.bank.swift || (company.iban && sameIban(extra.bank.iban, company.iban) ? cs : '') }
          : company.iban
            ? { name: '', iban: company.iban, swift: cs }
            : null;
      // a menção da guia só aparece quando o documento tem guia de transporte (campo da faixa preenchido)
      const guides = !isMov ? (x.guideNumbers ?? []) : [];
      const notes = [
        guides.length ? `Mercadoria entregue conforme ${guides.length > 1 ? 'guias de transporte' : 'guia de transporte'} ${guides.join(', ')}.` : '',
        d.notes,
        (d as { manualRef?: string | null }).manualRef ? `Cópia do documento original-${(d as { manualRef?: string }).manualRef}` : '',
        d.status === 'A' ? `Documento anulado: ${d.cancelReason ?? ''}` : '',
        info?.category === 'working' || isMov ? 'Este documento não serve de fatura.' : '',
      ].filter(Boolean) as string[];
      const showPay = receivable && !!bank;
      const payH = showPay || notes.length ? 62 : 0;
      let payTop = legalTop - 10 - payH;
      const taxGroups = new Map<string, { pct: string; base: Decimal; ex: string | null; code: string | null; region: string }>();
      for (const l of d.lines) {
        const k = `${l.taxCode}|${l.taxRegion}|${l.taxPercentage}|${l.exemptionCode ?? ''}`;
        const g = taxGroups.get(k) ?? {
          pct: l.taxPercentage,
          base: new Decimal(0),
          ex: l.exemptionCode ? `${l.exemptionCode} — ${l.exemptionReason}` : null,
          code: l.exemptionCode ?? null,
          region: l.taxRegion,
        };
        g.base = g.base.plus(l.netAmount);
        taxGroups.set(k, g);
      }
      const exemptions = [...new Set([...taxGroups.values()].map((g) => g.ex).filter(Boolean))] as string[];
      const taxH = 26 + (taxGroups.size + 1) * 13 + (exemptions.length ? 22 : 0);
      const totH = Math.max(taxH, 104);
      let totTop = payTop - 8 - totH;
      if (payH && !notes.length) {
        // sem observações, as instruções de pagamento sobem para debaixo do resumo de IVA, ao lado dos totais:
        // o espaço ganho vai para mais linhas de artigos
        const stack = Math.max(taxH + 22 + payH, totH);
        totTop = legalTop - 10 - stack;
        payTop = totTop + stack - payH;
      }
      const sumTop = totTop - 18;
      const tableEnd = sumTop - 4;

      // ── linhas ──
      const cols = [
        { k: 'Ref.', x: 40, w: 58, a: 'left' as const },
        { k: 'Descrição', x: 100, w: 172, a: 'left' as const },
        { k: 'Qtd.', x: 272, w: 42, a: 'right' as const },
        { k: 'Un.', x: 316, w: 30, a: 'center' as const },
        { k: 'P. unit.', x: 348, w: 52, a: 'right' as const },
        { k: 'Desc.', x: 402, w: 66, a: 'right' as const },
        { k: 'IVA', x: 470, w: 30, a: 'right' as const },
        { k: 'Líquido', x: 502, w: 53, a: 'right' as const },
      ];
      const drawHead = (hy: number) => {
        this.bar(doc, 40, hy, 515, 16);
        doc.font('Helvetica-Bold').fontSize(7);
        cols.forEach((c) => doc.text(c.k.toUpperCase(), c.x + 3, hy + 5, { width: c.w - 6, align: c.a, lineBreak: false }));
        return hy + 16;
      };
      // páginas seguintes: título e número por cima da tabela
      const contHead = () => {
        doc.font('Helvetica-Bold').fontSize(9).fillColor(T.dark).text(`${title} ${d.fullNumber}`, 40, 40, { width: 300, lineBreak: false });
        doc.font('Helvetica').fontSize(8).fillColor(GREY).text(`${d.customerName} · continuação`, 255, 36, { width: 300, align: 'right', lineBreak: false });
        // ATCUD em todas as páginas do documento (Portaria 195/2020)
        doc
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .fillColor(INK)
          .text(`ATCUD: ${d.atcud || '—'}`, 255, 47, { width: 300, align: 'right', lineBreak: false });
        return 60;
      };
      y = drawHead(y);
      let packs = new Decimal(0);
      let units = new Decimal(0);
      let row = 0;
      for (const l of d.lines) {
        const offer = (l as { isOffer?: boolean }).isOffer;
        const factor = new Decimal(l.unitFactor || 1);
        if (factor.gt(1)) packs = packs.plus(l.quantity);
        units = units.plus(new Decimal(l.quantity).mul(factor));
        const sub = [factor.gt(1) ? `${num(l.quantity, 3)} ${l.unit.toLowerCase()} × ${num(factor, 3)} un` : '', offer ? 'Oferta' : ''].filter(Boolean).join(' · ');
        doc.font('Helvetica-Bold').fontSize(8.5);
        const dh = doc.heightOfString(l.description, { width: cols[1].w - 6 });
        const two = !offer && !new Decimal(l.discountPct || 0).isZero() && !new Decimal((l as { discount2Pct?: string }).discount2Pct || 0).isZero();
        const h = Math.max(two ? 26 : 20, dh + (sub ? 10 : 0) + 9);
        if (y + h > 780) {
          doc.addPage();
          y = drawHead(contHead());
        }
        if (row % 2 === 1 && T.stripe) doc.rect(40, y, 515, h).fill(T.stripe);
        doc
          .moveTo(40, y + h)
          .lineTo(555, y + h)
          .lineWidth(0.5)
          .strokeColor(RULE)
          .stroke();
        const mid = y + (h - (sub ? 18 : 9)) / 2;
        doc
          .fillColor(INK)
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .text(l.description, cols[1].x + 3, mid, { width: cols[1].w - 6 });
        if (sub)
          doc
            .font('Helvetica')
            .fontSize(6.8)
            .fillColor(GREY)
            .text(sub, cols[1].x + 3, doc.y + 1, { width: cols[1].w - 6, lineBreak: false });
        // dois descontos em escada: o 2.º incide sobre o valor já com o 1.º (efetivo = 1 − (1 − d1)(1 − d2))
        const d1 = new Decimal(l.discountPct || 0);
        const d2 = new Decimal((l as { discount2Pct?: string }).discount2Pct || 0);
        const cascade = !offer && !d1.isZero() && !d2.isZero();
        const cy = y + h / 2 - (cascade ? 7 : 4);
        const vals = [
          l.productCode,
          '',
          num(l.quantity, 3),
          l.unit,
          price(l.unitPrice),
          offer ? '100%' : d1.isZero() && d2.isZero() ? '0%' : d2.isZero() ? `${num(d1)}%` : d1.isZero() ? `${num(d2)}%` : `${num(d1)}% + ${num(d2)}%`,
          l.exemptionCode ? l.exemptionCode : `${num(l.taxPercentage)}%`,
          eur(l.netAmount).replace(' €', ''),
        ];
        doc.font('Helvetica').fontSize(8.5).fillColor(INK);
        cols.forEach((c, j) => {
          if (j === 1) return;
          doc.font(j === 0 ? 'Helvetica-Bold' : 'Helvetica').text(vals[j], c.x + 3, j === 5 ? cy : y + h / 2 - 4, { width: c.w - 6, align: c.a, lineBreak: false });
        });
        if (cascade) {
          const eff = new Decimal(100).minus(new Decimal(100).minus(d1).mul(new Decimal(100).minus(d2)).div(100));
          doc
            .font('Helvetica')
            .fontSize(6.5)
            .fillColor(GREY)
            .text(`efetivo ${num(eff)}%`, cols[5].x, cy + 10, { width: cols[5].w - 3, align: 'right', lineBreak: false });
        }
        y += h;
        row++;
      }
      // resumo e totais na última página: se não couberem, vão para uma página nova
      if (y > tableEnd) {
        doc.addPage();
        y = drawHead(contHead());
      }
      // linhas vazias até ao resumo (como num impresso)
      while (y + 20 <= tableEnd) {
        if (row % 2 === 1 && T.stripe) doc.rect(40, y, 515, 20).fill(T.stripe);
        doc
          .moveTo(40, y + 20)
          .lineTo(555, y + 20)
          .lineWidth(0.5)
          .strokeColor(RULE)
          .stroke();
        y += 20;
        row++;
      }
      if (tableEnd - y > 1) {
        if (row % 2 === 1 && T.stripe) doc.rect(40, y, 515, tableEnd - y).fill(T.stripe);
        y = tableEnd;
      }
      doc.moveTo(40, y).lineTo(555, y).lineWidth(0.8).strokeColor('#9aa3a8').stroke();

      // ── resumo das quantidades ──
      const weight = new Decimal(d.weightKg || 0).gt(0) ? new Decimal(d.weightKg) : new Decimal(extra.weightKg || 0);
      const sum = [
        packs.gt(0) ? `${num(packs, 3)} embalagens` : '',
        `${num(units, 3)} unidades`,
        weight.gt(0) ? `Peso bruto indicativo: ${num(weight, 1)} kg` : '',
        'Valores unitários sem IVA',
      ].filter(Boolean);
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(GREY)
        .text(sum.join('  ·  '), 40, sumTop + 2, { width: 515, lineBreak: false });

      // ── resumo de IVA ──
      let ty = totTop;
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(T.dark).text('RESUMO DE IVA', 40, ty);
      ty += 13;
      doc.font('Helvetica-Bold').fontSize(7).fillColor(GREY);
      doc.text('Taxa', 40, ty).text('Incidência', 100, ty, { width: 100, align: 'right' }).text('IVA', 205, ty, { width: 75, align: 'right' });
      ty += 11;
      let baseT = new Decimal(0);
      let taxT = new Decimal(0);
      doc.font('Helvetica').fontSize(8.5).fillColor(INK);
      for (const g of taxGroups.values()) {
        const tax = g.base.mul(g.pct).div(100).toDecimalPlaces(2);
        baseT = baseT.plus(g.base);
        taxT = taxT.plus(tax);
        doc
          // linhas com a mesma taxa distinguem-se pelo motivo de isenção ou pelo espaço fiscal (Açores/Madeira)
          .text([`${num(g.pct)}%`, g.code, g.region && g.region !== 'PT' ? g.region : ''].filter(Boolean).join(' '), 40, ty, { width: 60, lineBreak: false })
          .text(eur(g.base).replace(' €', ''), 100, ty, { width: 100, align: 'right' })
          .text(eur(tax).replace(' €', ''), 205, ty, { width: 75, align: 'right' });
        ty += 11;
        doc.moveTo(40, ty).lineTo(280, ty).lineWidth(0.5).strokeColor(RULE).stroke();
        ty += 2;
      }
      doc.font('Helvetica-Bold').text('Total', 40, ty).text(eur(baseT).replace(' €', ''), 100, ty, { width: 100, align: 'right' });
      doc.text(eur(d.taxTotal).replace(' €', ''), 205, ty, { width: 75, align: 'right' });
      ty += 11;
      doc.moveTo(40, ty).lineTo(280, ty).lineWidth(0.5).strokeColor(RULE).stroke();
      if (exemptions.length)
        doc
          .font('Helvetica')
          .fontSize(6.8)
          .fillColor(GREY)
          .text(`Isenção: ${exemptions.join('; ')}`, 40, ty + 4, { width: 240, height: 18, ellipsis: true });

      // ── resumo financeiro ──
      let fy = totTop;
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(T.dark).text('RESUMO FINANCEIRO', 330, fy);
      fy += 13;
      const fin: Array<[string, string]> = [
        ['Total ilíquido', eur(new Decimal(d.netTotal).plus(d.discountTotal))],
        ['Descontos', new Decimal(d.discountTotal).isZero() ? eur(0) : `-${eur(d.discountTotal)}`],
        ['Total líquido', eur(d.netTotal)],
        ['IVA', eur(d.taxTotal)],
      ];
      for (const [k, v] of fin) {
        doc.font('Helvetica').fontSize(8.5).fillColor('#3c4449').text(k, 336, fy);
        doc.font('Helvetica-Bold').fillColor(INK).text(v, 420, fy, { width: 129, align: 'right' });
        fy += 13;
      }
      fy += 2;
      this.totalBox(doc, 330, fy, 225, 30);
      const totLabel = receivable && !['FR', 'NC'].includes(d.documentType) ? 'TOTAL A PAGAR' : d.documentType === 'NC' ? 'TOTAL A CREDITAR' : 'TOTAL';
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .text(totLabel, 338, fy + 11, { lineBreak: false });
      doc.fontSize(15).text(eur(d.grossTotal), 400, fy + 7, { width: 149, align: 'right', lineBreak: false });

      // ── instruções de pagamento e observações ──
      if (payH) {
        if (showPay && bank) {
          doc.font('Helvetica-Bold').fontSize(7.5).fillColor(T.dark).text('INSTRUÇÕES DE PAGAMENTO', 40, payTop);
          doc
            .font('Helvetica-Bold')
            .fontSize(9)
            .fillColor(INK)
            .text([d.documentType === 'FR' ? 'Pago' : 'Transferência bancária', bank.name].filter(Boolean).join('  ·  '), 40, payTop + 11, {
              width: 175,
              height: 12,
              ellipsis: true,
              lineBreak: false,
            });
          doc.font('Helvetica').fontSize(8).fillColor('#3c4449');
          const pl = [bank.swift ? `BIC/SWIFT: ${bank.swift}` : '', `IBAN: ${bank.iban}`, `Referência: ${d.fullNumber}`].filter(Boolean);
          pl.forEach((l, i) => doc.text(l, 40, payTop + 24 + i * 10, { width: 270, height: 10, ellipsis: true, lineBreak: false }));
        }
        if (notes.length) {
          doc.font('Helvetica-Bold').fontSize(7.5).fillColor(T.dark).text('OBSERVAÇÕES', 330, payTop);
          doc
            .font('Helvetica')
            .fontSize(8)
            .fillColor('#3c4449')
            .text(notes.join('\n'), 330, payTop + 11, { width: 225, height: payH - 12, ellipsis: true });
        }
      }

      // ── textos legais completos (bens colocados à disposição e RGPD) ──
      doc
        .moveTo(40, legalTop - 5)
        .lineTo(555, legalTop - 5)
        .lineWidth(1)
        .strokeColor(T.dark)
        .stroke();
      let gy = legalTop;
      for (const p of legal) {
        doc
          .font(p.bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(7)
          .fillColor(p.bold ? INK : '#4a5257')
          .text(p.text, 40, gy, { width: 515 });
        gy = doc.y + 3;
      }

      if (d.status === 'A') {
        doc
          .save()
          .rotate(-30, { origin: [300, 420] })
          .fillColor('#e3066a')
          .opacity(0.18)
          .font('Helvetica-Bold')
          .fontSize(90)
          .text('ANULADO', 60, 380)
          .restore();
        doc.opacity(1);
      }

      // ── rodapé de todas as páginas: certificação, empresa e página ──
      const hashText = company.isSandbox
        ? TRAINING_TEXT
        : imported
          ? 'Documento emitido noutro programa e importado como histórico — esta cópia não substitui o original nem tem valor fiscal'
          : certificationText(d.hash);
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        if (company.isSandbox) trainingMark(doc);
        const bottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc.font('Helvetica').fontSize(7.2).fillColor(GREY).text(hashText, 40, 790, { width: 515, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(6.8).fillColor(GREY);
        doc.text(`${company.name.toUpperCase()}  /  ${title.toUpperCase()} ${d.fullNumber}`, 40, 806, { width: 380, lineBreak: false });
        doc.text(`PÁGINA ${i + 1} / ${range.count}`, 455, 806, { width: 100, align: 'right', lineBreak: false });
        doc.page.margins.bottom = bottom;
      }
    });
  }

  async receipt(company: Company, r: Receipt, copy = 'Original') {
    return this.toBuffer((doc) => {
      this.header(doc, company, 'Recibo', r.fullNumber, copy, r.atcud, r.status);
      this.customerBox(doc, 130, r);
      this.meta(doc, 140, [
        ['Data', dmy(r.date)],
        ['Pagamento', r.paymentMethod === 'MB' ? 'Multibanco' : (PAYMENT_METHODS[r.paymentMethod] ?? r.paymentMethod)],
        ...(r.cheque
          ? [['Cheque', `N.º ${r.cheque.number} · ${r.cheque.bank} · ${dmy(r.cheque.chequeDate)}`] as [string, string]]
          : r.account && (r.paymentMethod === 'TB' || r.paymentMethod === 'MB')
            ? [['Banco', r.account.name] as [string, string]]
            : []),
      ]);
      let y = 225;
      this.bar(doc, 40, y, 515, 18);
      doc.font('Helvetica-Bold').fontSize(8);
      doc
        .text('Documento', 44, y + 5)
        .text('Data', 200, y + 5)
        .text('Valor do documento', 300, y + 5, { width: 120, align: 'right' })
        .text('Valor liquidado', 430, y + 5, { width: 120, align: 'right' });
      y += 24;
      doc.font('Helvetica').fontSize(9).fillColor('#222');
      for (const l of r.lines) {
        doc
          .text(l.fullNumber, 44, y)
          .text(dmy(l.date), 200, y)
          .text(eur(l.grossTotal), 300, y, { width: 120, align: 'right' })
          .text(eur(l.amount), 430, y, { width: 120, align: 'right' });
        y += 15;
      }
      y += 10;
      const x = r as Receipt & { excessAmount?: string; creditUsed?: string; received?: string };
      const excess = Number(x.excessAmount ?? 0);
      const used = Number(x.creditUsed ?? 0);
      if (excess > 0 || used > 0) {
        // valor liquidado, compensações e valor recebido a mais
        const rows: Array<[string, string]> = [['Total liquidado', eur(r.amount)]];
        if (used > 0) rows.push(['Compensado com crédito anterior', `− ${eur(used)}`]);
        if (excess > 0) rows.push(['Valor recebido a mais (a crédito)', eur(excess)]);
        doc.font('Helvetica').fontSize(9).fillColor('#222');
        for (const [k, v] of rows) {
          doc.text(k, 300, y, { width: 150 }).text(v, 430, y, { width: 120, align: 'right' });
          y += 14;
        }
        y += 4;
      }
      this.totalBox(doc, 355, y, 200, 22);
      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .text(excess > 0 || used > 0 ? 'Valor recebido' : 'Total recebido', 362, y + 5)
        .text(eur(x.received ?? r.amount), 420, y + 5, { width: 128, align: 'right' });
      if (excess > 0) {
        doc
          .fillColor('#222')
          .font('Helvetica')
          .fontSize(8.5)
          .text(
            `O valor de ${eur(excess)} recebido a mais não liquida nenhuma fatura: fica como crédito do cliente na conta corrente (sem IVA), para dedução em faturas futuras ou devolução.`,
            40,
            y + 30,
            { width: 515 },
          );
        y += 22;
      }
      if (r.status === 'A')
        doc
          .fillColor('#e3066a')
          .font('Helvetica')
          .fontSize(9)
          .text(`Recibo anulado: ${r.cancelReason ?? ''}`, 40, y + 40);
      if (r.notes)
        doc
          .fillColor(GREY)
          .font('Helvetica')
          .fontSize(8.5)
          .text(r.notes, 40, y + 55, { width: 515 });
      this.legalTexts(doc, company, Math.max(doc.y, y + 40) + 24, { customer: true });
      this.footer(doc, company.isSandbox ? TRAINING_TEXT : certificationNote(), company.isSandbox);
    });
  }
}
