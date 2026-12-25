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
    const extra = [[c.shareCapital && `Capital social: ${c.shareCapital}`, c.commercialRegistry].filter(Boolean).join(' · '), opts.iban && c.iban ? `IBAN: ${c.iban}` : ''].filter(
      Boolean,
    );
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

  async document(company: Company, d: Doc, copy = 'Original') {
    const info = DOCUMENT_TYPES[d.documentType as DocumentType];
    const imported = !!(d as any).imported;
    const qr = !imported && d.qrCode ? await QRCode.toBuffer(d.qrCode, { errorCorrectionLevel: 'M', margin: 0, width: 260 }) : null;
    if (imported) copy = 'Cópia informativa';

    return this.toBuffer((doc) => {
      const isMov = info?.category === 'movement';
      const qrTop = !company.isSandbox && qr ? qr : null;
      const headEnd = this.header(doc, company, info?.name ?? d.documentType, d.fullNumber, copy, d.atcud || '—', d.status, {
        qr: qrTop,
        iban: !!DOCUMENT_TYPES[d.documentType as DocumentType]?.receivable,
      });
      const hs = qrTop ? 8 : 0; // o QR no cabeçalho empurra os quadros da direita
      this.customerBox(doc, 130 + hs, { ...d, label: d.supplierId ? 'FORNECEDOR' : isMov ? 'DESTINATÁRIO' : d.siteName ? 'CLIENTE · SEDE' : 'CLIENTE' });
      // Toda a informação útil do documento num quadro: datas, pagamento, cliente, vendedor e referências
      const x = d as Doc & { salespersonName?: string; customerCode?: string; orderNumbers?: string[]; guideNumbers?: string[]; customerOrderRefs?: string[] };
      const meta: Array<[string, string, boolean?]> = [['Data', dmy(d.date)]];
      if (d.dueDate) meta.push(['Vencimento', dmy(d.dueDate), !isMov && !d.supplierId]);
      if (d.paymentMethod) meta.push(['Pagamento', PAYMENT_METHODS[d.paymentMethod] ?? d.paymentMethod]);
      if (x.customerCode && !d.supplierId) meta.push(['N.º de cliente', x.customerCode]);
      if (x.salespersonName) meta.push(['Vendedor', x.salespersonName]);
      if (x.orderNumbers?.length && d.documentType !== 'NE') meta.push([x.orderNumbers.length > 1 ? 'N/ encomendas' : 'N/ encomenda', x.orderNumbers.join(', ')]);
      if (x.customerOrderRefs?.length) meta.push(['V/ ordem de compra', x.customerOrderRefs.join(', ')]);
      if (x.guideNumbers?.length && !isMov) meta.push([x.guideNumbers.length > 1 ? 'Guias' : 'Guia', x.guideNumbers.join(', ')]);
      if (d.origin && !x.orderNumbers?.includes(d.origin.fullNumber) && !x.guideNumbers?.includes(d.origin.fullNumber)) meta.push(['Referência', d.origin.fullNumber]);
      let leftEnd = this.metaGrid(doc, Math.max(140, headEnd + 10), meta);
      if (d.reason) {
        doc
          .fillColor(GREY)
          .font('Helvetica')
          .fontSize(8.5)
          .text(`Motivo: ${d.reason}`, 40, leftEnd + 2, { width: 280, height: 22, ellipsis: true });
        leftEnd += 24;
      }
      // Estabelecimento (ponto de venda / local de entrega) por baixo dos dados fiscais da sede
      let shift = 0;
      if (d.siteName) {
        const ship = (d.site ?? {}) as { code?: string; address?: string; postalCode?: string; city?: string; country?: string; phone?: string };
        const where = [ship.address, [ship.postalCode, ship.city].filter(Boolean).join(' '), ship.country && ship.country !== 'PT' ? ship.country : ''].filter(Boolean).join('\n');
        doc
          .roundedRect(330, 213 + hs, 225, 50, 4)
          .lineWidth(0.6)
          .strokeColor('#d8dde6')
          .stroke();
        doc
          .fillColor(GREY)
          .font('Helvetica')
          .fontSize(7.5)
          .text(isMov ? 'ESTABELECIMENTO' : 'LOCAL DE ENTREGA · ESTABELECIMENTO', 340, 219 + hs, { width: 205, lineBreak: false });
        doc
          .fillColor(this.t.dark)
          .font('Helvetica-Bold')
          .fontSize(9)
          .text(d.siteName, 340, 229 + hs, { width: 205, height: 11, ellipsis: true, lineBreak: false });
        if (where)
          doc
            .fillColor('#222')
            .font('Helvetica')
            .fontSize(8)
            .text(where, 340, 241 + hs, { width: 205, height: 20, ellipsis: true });
        shift = 50;
      }
      let tableTop = Math.max(220 + hs + shift, leftEnd + 10);
      if (isMov) {
        // Dados do transporte (art. 4.º do Regime de Bens em Circulação)
        const fmtAddr = (a: unknown) => {
          const x = (a ?? {}) as { address?: string; postalCode?: string; city?: string; country?: string };
          return [x.address, [x.postalCode, x.city].filter(Boolean).join(' '), x.country && x.country !== 'PT' ? x.country : ''].filter(Boolean).join(', ');
        };
        const start = d.movementStartTime ? new Date(d.movementStartTime) : null;
        const startTxt = start ? new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', dateStyle: 'short', timeStyle: 'short' }).format(start) : '—';
        const y0 = tableTop;
        doc.roundedRect(40, y0, 515, 54, 4).lineWidth(0.6).strokeColor('#d8dde6').stroke();
        const cell = (k: string, v: string, x: number, yy: number, w: number) => {
          doc.fillColor(GREY).font('Helvetica').fontSize(7.5).text(k.toUpperCase(), x, yy, { width: w });
          doc
            .fillColor('#222')
            .font('Helvetica')
            .fontSize(8.5)
            .text(v || '—', x, yy + 10, { width: w, height: 12, ellipsis: true });
        };
        cell('Local de carga', fmtAddr(d.shipFrom), 48, y0 + 6, 250);
        cell('Local de descarga', fmtAddr(d.shipTo), 305, y0 + 6, 245);
        cell('Início do transporte', startTxt, 48, y0 + 30, 120);
        cell('Matrícula', d.vehiclePlate, 175, y0 + 30, 60);
        cell('Peso bruto', new Decimal(d.weightKg || 0).gt(0) ? `${num(d.weightKg, 0)} kg` : '', 240, y0 + 30, 60);
        if (d.carrierName) {
          cell('Código AT', d.atDocCodeId ?? 'Por comunicar', 305, y0 + 30, 115);
          cell(
            'Transportador',
            [d.carrierName, d.carrierTaxId && `NIF ${d.carrierTaxId}`, d.trackingNumber && `Exp. ${d.trackingNumber}`].filter(Boolean).join(' · '),
            425,
            y0 + 30,
            125,
          );
        } else cell('Código AT', d.atDocCodeId ?? 'Por comunicar', 305, y0 + 30, 245);
        tableTop = y0 + 64;
      }

      // Tabela de linhas
      const cols = [
        // a coluna dos descontos tem largura para os dois descontos lado a lado (ex.: «10% + 5%»)
        { k: 'Código', x: 40, w: 58, a: 'left' as const },
        { k: 'Descrição', x: 100, w: 170, a: 'left' as const },
        { k: 'Qtd.', x: 270, w: 48, a: 'right' as const },
        { k: 'Preço', x: 320, w: 54, a: 'right' as const },
        { k: 'Descontos', x: 376, w: 70, a: 'right' as const },
        { k: 'IVA', x: 448, w: 34, a: 'right' as const },
        { k: 'Total', x: 484, w: 71, a: 'right' as const },
      ];
      const drawHead = (y: number) => {
        this.bar(doc, 40, y, 515, 18);
        doc.font('Helvetica-Bold').fontSize(8);
        cols.forEach((c) => doc.text(c.k, c.x + 2, y + 5, { width: c.w - 4, align: c.a }));
        return y + 22;
      };
      let y = drawHead(tableTop);
      doc.font('Helvetica').fontSize(8.5);
      d.lines.forEach((l, i) => {
        const offer = (l as { isOffer?: boolean }).isOffer;
        const descr = offer ? `${l.description} — OFERTA` : l.description;
        const h = Math.max(doc.heightOfString(descr, { width: cols[1].w - 4 }), 10) + 6;
        if (y + h > 640) {
          doc.addPage();
          y = drawHead(40);
          doc.font('Helvetica').fontSize(8.5);
        }
        if (i % 2 === 1 && this.t.stripe) doc.rect(40, y - 3, 515, h).fill(this.t.stripe);
        doc.fillColor('#222');
        const vals = [
          l.productCode,
          descr,
          `${num(l.quantity, 3)} ${l.unit}`,
          price(l.unitPrice),
          offer
            ? 'Oferta'
            : [l.discountPct, (l as { discount2Pct?: string }).discount2Pct ?? '0']
                .filter((x) => !new Decimal(x).isZero())
                .map((x) => `${num(x)}%`)
                .join(' + '),
          l.exemptionCode ? l.exemptionCode : `${num(l.taxPercentage)}%`,
          eur(l.netAmount),
        ];
        cols.forEach((c, j) => doc.text(vals[j], c.x + 2, y, { width: c.w - 4, align: c.a, lineBreak: j <= 1 }));
        y += h;
      });

      // Resumo de IVA e totais
      if (y > 600) {
        doc.addPage();
        y = 40;
      }
      y += 10;
      doc.moveTo(40, y).lineTo(555, y).strokeColor('#d8dde6').stroke();
      y += 10;
      const taxGroups = new Map<string, { pct: string; base: Decimal; tax: Decimal; ex: string | null }>();
      for (const l of d.lines) {
        const k = `${l.taxCode}|${l.taxRegion}|${l.taxPercentage}|${l.exemptionCode ?? ''}`;
        const g = taxGroups.get(k) ?? { pct: l.taxPercentage, base: new Decimal(0), tax: new Decimal(0), ex: l.exemptionCode ? `${l.exemptionCode} — ${l.exemptionReason}` : null };
        g.base = g.base.plus(l.netAmount);
        taxGroups.set(k, g);
      }
      doc.fillColor(GREY).font('Helvetica-Bold').fontSize(7.5);
      doc.text('TAXA', 40, y).text('INCIDÊNCIA', 90, y, { width: 80, align: 'right' }).text('IVA', 175, y, { width: 70, align: 'right' });
      y += 12;
      doc.font('Helvetica').fontSize(8.5).fillColor('#222');
      const exemptions: string[] = [];
      for (const g of taxGroups.values()) {
        const tax = g.base.mul(g.pct).div(100).toDecimalPlaces(2);
        doc
          .text(`${num(g.pct)}%`, 40, y)
          .text(eur(g.base), 90, y, { width: 80, align: 'right' })
          .text(eur(tax), 175, y, { width: 70, align: 'right' });
        if (g.ex) exemptions.push(g.ex);
        y += 12;
      }
      if (exemptions.length) {
        doc
          .fontSize(7.5)
          .fillColor(GREY)
          .text(`Isenção: ${[...new Set(exemptions)].join('; ')}`, 40, y + 4, { width: 270 });
      }

      const ty = y - 12 * taxGroups.size - 12;
      const totals: Array<[string, string, boolean]> = [
        ['Total ilíquido', eur(new Decimal(d.netTotal).plus(d.discountTotal)), false],
        ['Descontos', eur(d.discountTotal), false],
        ['Total sem IVA', eur(d.netTotal), false],
        ['IVA', eur(d.taxTotal), false],
        ['Total', eur(d.grossTotal), true],
      ];
      let yy = ty;
      for (const [k, v, strong] of totals) {
        if (strong) {
          this.totalBox(doc, 355, yy - 4, 200, 22);
          doc.font('Helvetica-Bold').fontSize(11);
          doc.text(k, 362, yy + 1).text(v, 420, yy + 1, { width: 128, align: 'right' });
          yy += 24;
        } else {
          doc.fillColor('#222').font('Helvetica').fontSize(9);
          doc.text(k, 362, yy).text(v, 420, yy, { width: 128, align: 'right' });
          yy += 14;
        }
      }

      // Notas (o QR, o IBAN e o capital social estão no cabeçalho)
      const qy = Math.max(yy, y) + 16 > 760 ? (doc.addPage(), 40) : Math.max(yy, y) + 16;
      doc.fillColor(GREY).font('Helvetica').fontSize(8);
      let ny = qy;
      doc.y = qy;
      if (d.notes) {
        doc.text(d.notes, 40, ny, { width: 515 });
        ny = doc.y + 6;
      }
      if ((d as { manualRef?: string | null }).manualRef) {
        doc
          .font('Helvetica-Bold')
          .fillColor(this.t.dark)
          .text(`Cópia do documento original-${(d as { manualRef?: string }).manualRef}`, 40, ny, { width: 515 });
        doc.font('Helvetica');
        ny = doc.y + 4;
      }
      if (d.status === 'A') doc.fillColor('#e3066a').text(`Documento anulado: ${d.cancelReason ?? ''}`, 40, ny, { width: 515 });
      if (info?.category === 'working' || isMov) doc.fillColor(GREY).text('Este documento não serve de fatura.', 40, doc.y + 4, { width: 515 });
      // bens colocados à disposição (faturas e notas de débito; guias se configurado) e RGPD (documentos a clientes)
      const ps = printSettingsOf(company);
      const goods =
        !d.supplierId && !imported && (['FT', 'FS', 'FR', 'ND'].includes(d.documentType) || (isMov && ps.goodsOnGuides))
          ? d.movementStartTime
            ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Lisbon' }).format(new Date(d.movementStartTime))
            : d.date
          : null;
      this.legalTexts(doc, company, doc.y + 10, { customer: !d.supplierId, goodsDate: goods });

      this.footer(
        doc,
        company.isSandbox
          ? TRAINING_TEXT
          : imported
            ? 'Documento emitido noutro programa e importado como histórico — esta cópia não substitui o original nem tem valor fiscal'
            : certificationText(d.hash),
        company.isSandbox,
      );
    });
  }

  async receipt(company: Company, r: Receipt, copy = 'Original') {
    return this.toBuffer((doc) => {
      this.header(doc, company, 'Recibo', r.fullNumber, copy, r.atcud, r.status);
      this.customerBox(doc, 130, r);
      this.meta(doc, 140, [
        ['Data', dmy(r.date)],
        ['Pagamento', PAYMENT_METHODS[r.paymentMethod] ?? r.paymentMethod],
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
