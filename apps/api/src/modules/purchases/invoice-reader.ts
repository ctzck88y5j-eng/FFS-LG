/**
 * Leitura de faturas de fornecedores (foto ou PDF) para pré-preencher o lançamento.
 *
 *  1. Código QR da AT (lido no browser e enviado em `qr`): NIF do fornecedor, número, data,
 *     ATCUD e totais por taxa de IVA. Sempre disponível, sem serviços externos.
 *  2. Linhas da fatura (artigo, quantidade, preço, desconto, IVA): lidas pelo Claude a partir
 *     do ficheiro, só se a variável ANTHROPIC_API_KEY estiver definida no servidor.
 *
 * Nada é gravado aqui: o resultado preenche o formulário, que o utilizador confere e regista.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { Injectable, Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, eq, ne, sql } from 'drizzle-orm';
import { aiMonthUsage, recordAiUsage, type AiCall } from './ai-usage';
import { z } from 'zod';
import { bad } from '../../common/errors';
import { type Database, InjectDb } from '../../database/database.module';
import { products, purchaseDocuments, supplierProducts, suppliers, taxRates } from '../../database/schema';
import { type ParsedQr, parseQrCodeString } from '../sales/fiscal/qrcode';

const MODEL = 'claude-opus-5-5';
const ALLOWED_MEDIA = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
type Media = (typeof ALLOWED_MEDIA)[number];

/** O que o Claude devolve (saída estruturada, validada pelo SDK). */
const InvoiceSchema = z.object({
  supplierName: z.string().nullable(),
  supplierTaxId: z.string().nullable(),
  documentNumber: z.string().nullable(),
  date: z.string().nullable(),
  dueDate: z.string().nullable(),
  lines: z.array(
    z.object({
      code: z.string().nullable(),
      description: z.string(),
      quantity: z.number(),
      unitPrice: z.number().nullable(),
      discountPct: z.number().nullable(),
      vatRate: z.number().nullable(),
    }),
  ),
  grossTotal: z.number().nullable(),
});
type ExtractedInvoice = z.infer<typeof InvoiceSchema>;

const PROMPT = `Esta é uma fatura (ou nota de crédito) portuguesa emitida por um fornecedor à nossa empresa.
Extraia os dados para lançamento na contabilidade de compras:
- supplierName e supplierTaxId: o EMITENTE (fornecedor), não o cliente. NIF só com os dígitos.
- documentNumber: o número do documento tal como impresso (ex.: "FT 2026A/123").
- date e dueDate: no formato AAAA-MM-DD; null se não constarem.
- lines: uma entrada por linha de artigo, pela ordem do documento. code = código/referência do artigo do fornecedor (null se não houver).
  quantity em unidades da linha; unitPrice = preço unitário SEM IVA e ANTES do desconto; discountPct = desconto da linha em % (0 se não houver);
  vatRate = taxa de IVA da linha em % (ex.: 23, 13, 6, 0).
  Se o documento só mostrar preços com IVA, converta para sem IVA. Ignore linhas de portes, ecovalor ou totais, exceto se forem cobradas como linha própria.
- grossTotal: total a pagar com IVA.
Use null quando um dado não estiver legível; não invente valores.`;

const TRANSPORT_PROMPT = `Este é um documento de transporte português (guia de remessa, guia de transporte ou documento de entrega) emitido por um fornecedor, que acompanha mercadoria entregue à nossa empresa.
Extraia os dados para a receção da mercadoria:
- supplierName e supplierTaxId: o EMITENTE (fornecedor), não o destinatário. NIF só com os dígitos.
- documentNumber: o número do documento tal como impresso (ex.: "GR 2026A/45").
- date: data do documento (ou de início do transporte) no formato AAAA-MM-DD; dueDate: null.
- lines: uma entrada por artigo, pela ordem do documento. code = código/referência do artigo do fornecedor (null se não houver);
  quantity = quantidade enviada, nas unidades da linha;
  unitPrice, discountPct e vatRate: só se o documento os mostrar (preço sem IVA e antes do desconto), caso contrário null.
- grossTotal: null, exceto se o documento indicar um total valorizado.
Use null quando um dado não estiver legível; não invente valores.`;

export interface ReadLine {
  productId: string | null;
  productCode: string | null;
  productDescription: string | null;
  match: 'codigo' | 'codigo-fornecedor' | 'descricao' | null;
  code: string | null;
  description: string;
  quantity: string;
  unitCost: string;
  discountPct: string;
  taxPercentage: string;
}

export interface ReadResult {
  aiAvailable: boolean;
  aiUsed: boolean;
  qr: ParsedQr | null;
  supplier: { id: string; name: string; taxId: string } | null;
  supplierTaxId: string | null;
  supplierName: string | null;
  reference: string | null;
  date: string | null;
  dueDate: string | null;
  lines: ReadLine[];
  /** Totais de controlo (do QR; senão do Claude) */
  expected: { taxes: ParsedQr['taxes']; grossTotal: string } | null;
  warnings: string[];
}

// ─────────────── associação de linhas a artigos (pura, testada) ───────────────

export const normalize = (s: string) =>
  (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const tokens = (s: string) =>
  new Set(
    normalize(s)
      .split(' ')
      .filter((t) => t.length > 1),
  );

/** Semelhança entre descrições (0 a 1): palavras em comum sobre o total de palavras. */
export function similarity(a: string, b: string) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const t of A) if (B.has(t)) common++;
  return common / (A.size + B.size - common);
}

export interface CatalogItem {
  id: string;
  code: string;
  description: string;
  supplierCode: string | null;
}

/** Associa uma linha lida a um artigo: código do fornecedor, código do artigo, depois descrição (≥ 0,5). */
export function matchProduct(line: { code: string | null; description: string }, catalog: CatalogItem[]) {
  const code = normalize(line.code ?? '');
  if (code) {
    const bySupplier = catalog.find((p) => p.supplierCode && normalize(p.supplierCode) === code);
    if (bySupplier) return { item: bySupplier, match: 'codigo-fornecedor' as const };
    const byCode = catalog.find((p) => normalize(p.code) === code);
    if (byCode) return { item: byCode, match: 'codigo' as const };
  }
  let best: CatalogItem | null = null;
  let score = 0;
  for (const p of catalog) {
    const s = similarity(line.description, p.description);
    if (s > score) [best, score] = [p, s];
  }
  return best && score >= 0.5 ? { item: best, match: 'descricao' as const } : null;
}

const money = (n: number) => new Decimal(Number.isFinite(n) ? n : 0).toDecimalPlaces(6).toString();

@Injectable()
export class InvoiceReaderService {
  private readonly logger = new Logger(InvoiceReaderService.name);
  private client: Anthropic | null = null;

  constructor(@InjectDb() private readonly db: Database) {}

  get aiAvailable() {
    return !!process.env.ANTHROPIC_API_KEY;
  }

  /**
   * Artigo genérico (serviço, sem stock) para lançar uma fatura pelos totais por taxa de IVA,
   * quando as linhas não são lidas. Criado na primeira utilização.
   */
  async genericItem(companyId: string) {
    const code = 'COMPRAS-DIV';
    const [cur] = await this.db
      .select({ id: products.id, code: products.code, description: products.description })
      .from(products)
      .where(and(eq(products.companyId, companyId), eq(products.code, code)));
    if (cur) return cur;
    const [rate] = await this.db
      .select({ id: taxRates.id })
      .from(taxRates)
      .where(and(eq(taxRates.companyId, companyId), eq(taxRates.code, 'NOR'), eq(taxRates.region, 'PT')));
    const [row] = await this.db
      .insert(products)
      .values({ companyId, code, description: 'Compras diversas (fatura lançada pelos totais)', type: 'S', unit: 'UN', trackStock: false, taxRateId: rate?.id ?? null } as never)
      .returning({ id: products.id, code: products.code, description: products.description });
    return row;
  }

  /** Contador do mês para a própria empresa: leituras, condições e lista */
  async usage(companyId: string, month?: string) {
    const m = month && /^\d{4}-\d{2}$/.test(month) ? month : undefined;
    const sum = await aiMonthUsage(this.db, companyId, m);
    const r = await this.db.execute(sql`
      select a.created_at as "at", a.kind, a.ok, a.reference, a.error, u.name as "user", c.is_sandbox as "sandbox"
      from ai_usage a left join users u on u.id = a.user_id join companies c on c.id = a.company_id
      where a.billing_company_id = ${sum.billingCompanyId}
        and to_char(a.created_at at time zone 'Europe/Lisbon', 'YYYY-MM') = ${sum.month}
      order by a.created_at desc limit 500`);
    return { aiAvailable: this.aiAvailable, ...sum, list: r.rows };
  }

  private anthropic() {
    if (!this.client) this.client = new Anthropic({ timeout: 120_000 });
    return this.client;
  }

  async read(companyId: string, input: { qr?: string; mediaType?: string; data?: string; kind?: 'invoice' | 'transport' }, userId?: string): Promise<ReadResult> {
    const warnings: string[] = [];
    const transport = input.kind === 'transport';
    const qr = input.qr ? parseQrCodeString(input.qr) : null;
    if (input.qr && !qr) warnings.push(`O código QR encontrado não é um QR de documento da AT.`);
    if (qr && qr.status === 'A') warnings.push('O código QR indica que este documento está ANULADO.');

    // Linhas pelo Claude (opcional)
    let ai: ExtractedInvoice | null = null;
    let overLimit = false;
    if (input.data && this.aiAvailable) {
      if (!ALLOWED_MEDIA.includes(input.mediaType as Media)) throw bad('Formato não suportado: use PDF, JPEG, PNG ou WebP.');
      const month = await aiMonthUsage(this.db, companyId);
      if (month.limit > 0 && month.reads >= month.limit) {
        overLimit = true;
        warnings.push(
          `Foi atingido o limite de ${month.limit} leituras automáticas deste mês: as linhas não foram lidas. Pode lançá-las à mão ou pedir ao fornecedor do programa para aumentar o limite.`,
        );
      } else {
        const call: AiCall = { companyId, userId, kind: transport ? 'transport' : 'invoice', mediaType: input.mediaType ?? '' };
        try {
          ai = await this.extract(input.mediaType as Media, input.data, transport ? TRANSPORT_PROMPT : PROMPT, call);
          await recordAiUsage(this.db, { ...call, ok: true, reference: qr?.fullNumber ?? ai.documentNumber ?? '' });
        } catch (e) {
          this.logger.warn(`Leitura das linhas falhou: ${(e as Error).message}`);
          warnings.push(this.explain(e));
          await recordAiUsage(this.db, { ...call, ok: false, error: (e as Error).message, reference: qr?.fullNumber ?? '' }).catch(() => undefined);
        }
      }
    } else if (input.data && !qr) {
      warnings.push(
        transport
          ? 'As linhas da guia só são lidas automaticamente com a chave da API Claude (ANTHROPIC_API_KEY) configurada. Pode lançar as linhas à mão; o ficheiro fica guardado com a receção.'
          : 'Não foi encontrado o código QR da AT. Tire a fotografia mais de perto, com o QR nítido, ou use o PDF.',
      );
    }
    if (!qr && !ai)
      return {
        aiAvailable: this.aiAvailable,
        aiUsed: false,
        qr,
        supplier: null,
        supplierTaxId: null,
        supplierName: null,
        reference: null,
        date: null,
        dueDate: null,
        lines: [],
        expected: null,
        warnings,
      };

    // Fornecedor pelo NIF (o QR tem prioridade sobre o que o Claude leu)
    const taxId = (qr?.issuerTaxId ?? ai?.supplierTaxId ?? '').replace(/\D/g, '') || null;
    const [supplier] = taxId
      ? await this.db
          .select({ id: suppliers.id, name: suppliers.name, taxId: suppliers.taxId })
          .from(suppliers)
          .where(and(eq(suppliers.companyId, companyId), eq(suppliers.taxId, taxId)))
      : [];
    if (taxId && !supplier) warnings.push(`O fornecedor com NIF ${taxId} ainda não existe: crie-o antes de registar.`);

    const reference = qr?.fullNumber ?? ai?.documentNumber ?? null;
    if (supplier && reference && !transport) {
      const [dup] = await this.db
        .select({ fullNumber: purchaseDocuments.fullNumber })
        .from(purchaseDocuments)
        .where(
          and(
            eq(purchaseDocuments.companyId, companyId),
            eq(purchaseDocuments.supplierId, supplier.id),
            eq(purchaseDocuments.supplierReference, reference),
            ne(purchaseDocuments.status, 'A'),
          ),
        );
      if (dup) warnings.push(`Esta fatura (${reference}) já foi lançada: ${dup.fullNumber}.`);
    }

    // Artigos do catálogo, com o código usado por este fornecedor
    const lines: ReadLine[] = [];
    if (ai?.lines.length) {
      const catalog: CatalogItem[] = (
        await this.db
          .select({ id: products.id, code: products.code, description: products.description, supplierCode: supplierProducts.supplierCode })
          .from(products)
          .leftJoin(supplierProducts, and(eq(supplierProducts.productId, products.id), eq(supplierProducts.supplierId, supplier?.id ?? '00000000-0000-0000-0000-000000000000')))
          .where(and(eq(products.companyId, companyId), eq(products.active, true)))
      ).map((p) => ({ ...p, supplierCode: p.supplierCode || null }));
      for (const l of ai.lines) {
        const m = matchProduct(l, catalog);
        lines.push({
          productId: m?.item.id ?? null,
          productCode: m?.item.code ?? null,
          productDescription: m?.item.description ?? null,
          match: m?.match ?? null,
          code: l.code,
          description: l.description.slice(0, 200),
          quantity: money(l.quantity),
          unitCost: l.unitPrice == null ? '' : money(l.unitPrice),
          discountPct: money(l.discountPct ?? 0),
          taxPercentage: l.vatRate == null ? '' : money(l.vatRate),
        });
      }
      const missing = lines.filter((l) => !l.productId).length;
      if (missing) warnings.push(`${missing} linha(s) sem artigo correspondente: escolha o artigo em cada uma.`);
    } else if (qr && !this.aiAvailable && !transport && !overLimit) {
      warnings.push(
        'As linhas não são lidas automaticamente: falta configurar a chave da API Claude (ANTHROPIC_API_KEY). Pode lançar pelos totais da fatura (botão abaixo) ou escolher os artigos nas linhas.',
      );
    }

    const expected = qr ? { taxes: qr.taxes, grossTotal: qr.grossTotal } : ai?.grossTotal != null ? { taxes: [], grossTotal: new Decimal(ai.grossTotal).toFixed(2) } : null;
    const isoOrNull = (v: string | null | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

    return {
      aiAvailable: this.aiAvailable,
      aiUsed: !!ai,
      qr,
      supplier: supplier ?? null,
      supplierTaxId: taxId,
      supplierName: ai?.supplierName ?? null,
      reference,
      date: qr?.date ?? isoOrNull(ai?.date),
      dueDate: isoOrNull(ai?.dueDate),
      lines,
      expected,
      warnings,
    };
  }

  /** Pede ao Claude as linhas da fatura, com saída estruturada. */
  private async extract(mediaType: Media, data: string, prompt: string, call: AiCall): Promise<ExtractedInvoice> {
    const file =
      mediaType === 'application/pdf'
        ? ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } } as const)
        : ({ type: 'image', source: { type: 'base64', media_type: mediaType, data } } as const);
    const response = await this.anthropic().beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(InvoiceSchema) },
      messages: [{ role: 'user', content: [file, { type: 'text', text: prompt }] }],
    });
    call.model = response.model;
    call.inputTokens = response.usage.input_tokens + (response.usage.cache_creation_input_tokens ?? 0) + (response.usage.cache_read_input_tokens ?? 0);
    call.outputTokens = response.usage.output_tokens;
    if (response.stop_reason === 'refusal') throw new Error('O pedido de leitura foi recusado.');
    if (response.stop_reason === 'max_tokens') throw new Error('O documento é demasiado longo para ler de uma vez.');
    if (!response.parsed_output) throw new Error('Não foi possível interpretar a resposta.');
    return response.parsed_output;
  }

  private explain(e: unknown) {
    if (e instanceof Anthropic.AuthenticationError) return 'A chave da API Claude não é válida: as linhas não foram lidas.';
    if (e instanceof Anthropic.RateLimitError) return 'Limite de utilização da API Claude atingido: tente daqui a pouco.';
    if (e instanceof Anthropic.BadRequestError) return 'O ficheiro não pôde ser lido (demasiado grande ou ilegível).';
    if (e instanceof Anthropic.APIConnectionError) return 'Sem ligação ao serviço de leitura: as linhas não foram lidas.';
    return `As linhas não foram lidas: ${(e as Error).message}`;
  }
}
