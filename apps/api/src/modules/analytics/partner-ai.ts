/**
 * Ações dos parceiros a partir do PDF que o parceiro envia:
 *  1. o Claude lê o PDF (ou imagem) e separa cada ação: tipo, título, condições, artigos e datas;
 *  2. transforma cada ação numa apresentação de venda (frase de abertura, argumento, destaques)
 *     com sugestões para cada segmento de cliente da empresa (porquê, argumento, artigos, encomenda
 *     sugerida e mensagem curta para enviar).
 * Só funciona com a chave ANTHROPIC_API_KEY no servidor; cada leitura conta no contador mensal de leituras.
 * Nada é gravado aqui: o utilizador revê e grava as ações.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { bad } from '../../common/errors';
import { type Database, InjectDb } from '../../database/database.module';
import { aiMonthUsage, type AiCall, recordAiUsage } from '../purchases/ai-usage';
import { rows } from './common';
import { ACTION_KINDS } from './partner-kinds';

const MODEL = 'claude-opus-5-5';
const MEDIA = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
type Media = (typeof MEDIA)[number];
const DEFAULT_SEGMENTS = ['Restaurante', 'Bar', 'Café', 'Hotel', 'Garrafeira', 'Supermercado', 'Mercearia'];

const SegmentSchema = z.object({
  segment: z.string(),
  why: z.string(),
  argument: z.string(),
  suggestedProducts: z.string(),
  suggestedOrder: z.string(),
  message: z.string(),
});
const PresentationSchema = z.object({
  headline: z.string(),
  pitch: z.string(),
  highlights: z.array(z.string()),
  conditions: z.string(),
  urgency: z.string().nullable(),
  segments: z.array(SegmentSchema),
  /** Mecânica "pague X leve Y" (P11L12 = pague 11, leve 12); null noutras mecânicas */
  pay: z.number().nullable(),
  get: z.number().nullable(),
  /** Canais a que a ação se aplica, como o parceiro os escreve (HORECA, Garrafeiras, Comércio de proximidade…) */
  channels: z.array(z.string()),
  /** Clientes, cadeias ou tipos de cliente excluídos */
  excluded: z.array(z.string()),
  /** Limite por cliente (unidades por referência e por NIF), ou null */
  limitPerCustomer: z.number().nullable(),
  /** Como a oferta é regularizada pelo parceiro (ex.: listagem de sell-out com cliente e data) */
  claim: z.string().nullable(),
  /** Códigos do catálogo da empresa que correspondem aos artigos da ação (só os que existem no catálogo dado) */
  productCodes: z.array(z.string()),
});
const ActionSchema = z.object({
  kind: z.enum(ACTION_KINDS),
  title: z.string(),
  description: z.string(),
  products: z.string(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  presentation: PresentationSchema,
});
const ReadSchema = z.object({ partnerName: z.string().nullable(), partnerTaxId: z.string().nullable(), actions: z.array(ActionSchema) });
const OneSchema = z.object({ presentation: PresentationSchema });
export type Presentation = z.infer<typeof PresentationSchema>;

const RULES = `Escreve em português de Portugal (não do Brasil), com o vocabulário da distribuição de bebidas ao canal HORECA e retalho.
Para cada ação, prepara a apresentação de venda para o vendedor levar ao cliente:
- headline: frase curta e forte (máx. 10 palavras) que resume o benefício para o cliente.
- pitch: 2 a 3 frases que o vendedor pode dizer ao cliente, centradas no ganho dele (margem, rotação, novidade, diferenciação), sem exageros nem promessas que a ação não dá.
- highlights: 3 a 5 pontos curtos (mecânica, preço/oferta, mínimos, artigos, prazo).
- conditions: as condições exatas como estão no documento (mínimos, limites, exclusões, como se reporta). Não inventes condições.
- urgency: o motivo para encomendar já (prazo, quantidades limitadas), ou null se o documento não der nenhum.
- segments: uma entrada por cada segmento da lista dada a que a ação interessa (ignora os que não fazem sentido). Para cada um:
  why (porque interessa a este tipo de cliente), argument (o argumento de venda adaptado ao segmento, ex.: rotação no bar, carta de vinhos no restaurante, linear e preço no supermercado),
  suggestedProducts (artigos da ação mais adequados ao segmento, com os nomes do catálogo quando existirem), suggestedOrder (encomenda tipo sugerida, ex.: "2 caixas de 6 para cumprir o mínimo"),
  message (mensagem curta e cordial, pronta a enviar por WhatsApp a um cliente deste segmento, sem saudação com nome, máx. 400 caracteres).
Mecânicas em código: "PxLy" ou "PxOy" significa pague x, leve y (ex.: P11L12 = pague 11, leve 12, ou seja 1 unidade oferecida por cada 12; P5L6 = 1 oferecida por cada 6). Preenche pay e get com esses números; explica-a por extenso nos textos (nunca só o código).
Quando o documento tiver várias referências com a mesma mecânica, os mesmos canais e o mesmo período, junta-as numa só ação (ex.: "Pague 11, leve 12 — vinhos"), com todas as referências e marcas em products. Mecânicas ou canais diferentes são ações diferentes.
channels: os canais indicados (colunas como HORECA, Garrafeiras, Comércio de proximidade); os segments só podem ser dos segmentos da empresa que pertencem a esses canais (HORECA = restauração, bares, cafés, hotelaria; comércio de proximidade = mercearias, minimercados, pequeno retalho).
excluded: lista cada cliente, cadeia ou tipo excluído tal como escrito. limitPerCustomer: o limite numérico por cliente/NIF, se houver. claim: como e quando a oferta é regularizada (ex.: "listagem de sell-out com cliente e data da venda, após o fim da ação").
productCodes: os códigos do catálogo da empresa (lista dada) que correspondem às referências da ação; vazio se não houver catálogo ou correspondência.
Usa só o que está no documento para preços, datas e condições. Datas no formato AAAA-MM-DD; se só houver mês, usa o primeiro e o último dia desse mês.`;

@Injectable()
export class PartnerAiService {
  private readonly logger = new Logger(PartnerAiService.name);
  private client: Anthropic | null = null;
  constructor(@InjectDb() private readonly db: Database) {}

  get available() {
    return !!process.env.ANTHROPIC_API_KEY;
  }
  private anthropic() {
    return (this.client ??= new Anthropic({ timeout: 180_000 }));
  }

  /** Segmentos da carteira (com o número de clientes ativos); os habituais se a carteira ainda não os tiver */
  async segments(companyId: string) {
    const r = await rows<any>(
      this.db,
      sql`select trim(segment) segment, count(*) n from customers where company_id = ${companyId} and active and trim(coalesce(segment, '')) <> '' group by 1 order by 2 desc limit 20`,
    );
    return r.length ? r.map((x) => ({ segment: x.segment as string, customers: Number(x.n) })) : DEFAULT_SEGMENTS.map((segment) => ({ segment, customers: 0 }));
  }

  private async context(companyId: string, partnerId?: string | null) {
    const segs = await this.segments(companyId);
    const partners = await rows<any>(this.db, sql`select id, name, tax_id from partners where company_id = ${companyId} and active order by name`);
    const catalog = partnerId
      ? await rows<any>(
          this.db,
          sql`select code, description from products where company_id = ${companyId} and partner_id = ${partnerId} and active order by description limit 250`,
        )
      : [];
    const text = [
      `Segmentos de cliente da empresa (clientes ativos): ${segs.map((s) => `${s.segment}${s.customers ? ` (${s.customers})` : ''}`).join(', ')}.`,
      catalog.length ? `Catálogo do parceiro na empresa (código · descrição):\n${catalog.map((p) => `${p.code} · ${p.description}`).join('\n')}` : '',
      `Hoje é ${new Date().toISOString().slice(0, 10)}.`,
    ]
      .filter(Boolean)
      .join('\n\n');
    return { text, partners };
  }

  private async guard(companyId: string) {
    if (!this.available) throw bad('A leitura automática precisa da chave da API Claude (ANTHROPIC_API_KEY) configurada no servidor.');
    const m = await aiMonthUsage(this.db, companyId);
    if (m.limit > 0 && m.reads >= m.limit) throw bad(`Foi atingido o limite de ${m.limit} leituras automáticas deste mês.`);
  }

  private async call<T>(schema: z.ZodType<T>, content: any[], call: AiCall, reference: string): Promise<T> {
    try {
      const r = await this.anthropic().beta.messages.parse({
        model: MODEL,
        max_tokens: 32000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium', format: betaZodOutputFormat(schema) },
        messages: [{ role: 'user', content }],
      } as any);
      call.model = r.model;
      call.inputTokens = r.usage.input_tokens + (r.usage.cache_creation_input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0);
      call.outputTokens = r.usage.output_tokens;
      if (r.stop_reason === 'refusal') throw new Error('O pedido foi recusado.');
      if (r.stop_reason === 'max_tokens') throw new Error('O documento é demasiado longo para ler de uma vez.');
      if (!r.parsed_output) throw new Error('Não foi possível interpretar a resposta.');
      await recordAiUsage(this.db, { ...call, ok: true, reference });
      return r.parsed_output as T;
    } catch (e) {
      this.logger.warn(`Ação de parceiro: ${(e as Error).message}`);
      await recordAiUsage(this.db, { ...call, ok: false, error: (e as Error).message, reference }).catch(() => undefined);
      if (e instanceof Anthropic.AuthenticationError) throw bad('A chave da API Claude não é válida.');
      if (e instanceof Anthropic.RateLimitError) throw bad('Limite de utilização da API Claude atingido: tente daqui a pouco.');
      if (e instanceof Anthropic.BadRequestError) throw bad('O ficheiro não pôde ser lido (demasiado grande ou ilegível).');
      if (e instanceof Anthropic.APIConnectionError) throw bad('Sem ligação ao serviço de leitura.');
      throw bad(`O PDF não foi lido: ${(e as Error).message}`);
    }
  }

  private file(mediaType: string, data: string) {
    if (!MEDIA.includes(mediaType as Media)) throw bad('Formato não suportado: use PDF, JPEG, PNG ou WebP.');
    return mediaType === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
      : { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
  }

  /** Lê o PDF do parceiro: devolve as ações com a apresentação e as sugestões por segmento (para rever antes de gravar) */
  async read(companyId: string, userId: string, input: { mediaType: string; data: string; name?: string; partnerId?: string | null; month?: string }) {
    await this.guard(companyId);
    const ctx = await this.context(companyId, input.partnerId);
    const prompt = `Este documento foi enviado por um fornecedor/parceiro (marca ou distribuidor) com as suas ações comerciais: promoções, ofertas, descontos, ativações, lançamentos, incentivos ou eventos.
Identifica o parceiro (nome e NIF se aparecer) e cada ação em separado. Para cada uma: kind (um de ${ACTION_KINDS.join(', ')}), title (curto), description (mecânica e condições completas), products (artigos abrangidos), startDate, endDate${input.month ? ` (se o documento não indicar datas, a ação é do mês ${input.month})` : ''}.

${RULES}

${ctx.text}`;
    const out = await this.call(
      ReadSchema,
      [this.file(input.mediaType, input.data), { type: 'text', text: prompt }],
      { companyId, userId, kind: 'partner_action', mediaType: input.mediaType },
      (input.name ?? '').slice(0, 100),
    );
    // Parceiro: o escolhido, ou pelo NIF / nome lido
    const tax = (out.partnerTaxId ?? '').replace(/\D/g, '');
    const N = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
    const found =
      (input.partnerId && ctx.partners.find((p) => p.id === input.partnerId)) ||
      (tax && ctx.partners.find((p) => (p.tax_id ?? '').replace(/\D/g, '') === tax)) ||
      (out.partnerName && ctx.partners.find((p) => N(out.partnerName!).includes(N(p.name)) || N(p.name).includes(N(out.partnerName!)))) ||
      null;
    const valid = (d: string | null) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
    return {
      partnerId: found?.id ?? null,
      partnerName: out.partnerName,
      partnerTaxId: out.partnerTaxId,
      actions: out.actions.map((a) => {
        const startDate = valid(a.startDate);
        const endDate = valid(a.endDate);
        return { ...a, startDate, endDate, month: input.month || (startDate ?? new Date().toISOString()).slice(0, 7) };
      }),
    };
  }

  /** Gera (ou refaz) a apresentação de uma ação gravada, a partir do anexo ou do texto */
  async regenerate(companyId: string, userId: string, id: string) {
    await this.guard(companyId);
    const [a] = await rows<any>(
      this.db,
      sql`select a.*, p.name partner_name from partner_actions a join partners p on p.id = a.partner_id where a.company_id = ${companyId} and a.id = ${id}`,
    );
    if (!a) throw new NotFoundException('Ação não encontrada');
    const ctx = await this.context(companyId, a.partner_id);
    const facts = `Parceiro: ${a.partner_name}\nTipo: ${a.kind}\nTítulo: ${a.title}\nArtigos: ${a.products}\nPeríodo: ${a.start_date ?? a.month} a ${a.end_date ?? a.month}\nCondições: ${a.description}`;
    const content: any[] = [];
    const mime = String(a.attachment_mime ?? '');
    if (a.attachment_data && MEDIA.includes(mime as Media)) content.push(this.file(mime, Buffer.from(a.attachment_data).toString('base64')));
    content.push({
      type: 'text',
      text: `Prepara a apresentação de venda desta ação comercial de um parceiro${content.length ? ' (o documento original vai junto)' : ''}.\n\n${facts}\n\n${RULES}\n\n${ctx.text}`,
    });
    const out = await this.call(OneSchema, content, { companyId, userId, kind: 'partner_action', mediaType: mime || 'text' }, String(a.title).slice(0, 100));
    await this.db.execute(sql`update partner_actions set presentation = ${JSON.stringify(out.presentation)}::jsonb where company_id = ${companyId} and id = ${id}`);
    return out.presentation;
  }

  /**
   * Listagem de sell-out para a regularização da ação pelo parceiro: vendas dos artigos da ação no período,
   * por cliente (NIF, data, documento), com unidades pagas e oferecidas, a oferta devida pela mecânica,
   * o limite por NIF e os clientes que parecem excluídos.
   */
  async sellout(companyId: string, id: string) {
    const [a] = await rows<any>(this.db, sql`select * from partner_actions where company_id = ${companyId} and id = ${id}`);
    if (!a) throw new NotFoundException('Ação não encontrada');
    const p = (a.presentation ?? {}) as Partial<Presentation>;
    const codes = (p.productCodes ?? []).filter(Boolean);
    const from = a.start_date ?? `${a.month}-01`;
    const to = a.end_date ?? new Date(Date.UTC(Number(a.month.slice(0, 4)), Number(a.month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const byCodes = codes.length
      ? sql`pr.code in (${sql.join(
          codes.map((c) => sql`${c}`),
          sql`, `,
        )})`
      : sql`pr.partner_id = ${a.partner_id}`;
    const lines = await rows<any>(
      this.db,
      sql`select d.date, d.full_number "document", d.document_type "type", coalesce(nullif(d.customer_tax_id, ''), c.tax_id, '') nif,
            coalesce(nullif(d.customer_name, ''), c.name, '') customer, coalesce(c.segment, '') segment, coalesce(s.name, '') site,
            pr.code, pr.description product,
            sum(case when l.is_offer then 0 else l.quantity end) * (case when d.document_type = 'NC' then -1 else 1 end) paid,
            sum(case when l.is_offer then l.quantity else 0 end) * (case when d.document_type = 'NC' then -1 else 1 end) offered
          from documents d join document_lines l on l.document_id = d.id join products pr on pr.id = l.product_id
          left join customers c on c.id = d.customer_id left join customer_sites s on s.id = d.site_id
          where d.company_id = ${companyId} and d.status = 'N' and d.document_type in ('FT','FS','FR','NC')
            and d.date between ${from} and ${to} and ${byCodes}
          group by 1,2,3,4,5,6,7,8,9 order by d.date, d.full_number`,
    );
    const N = (x: string) =>
      x
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
    const excl = (p.excluded ?? [])
      .flatMap((e) => e.split(/[,/]| E /))
      .map((e) =>
        N(e)
          .replace(/\b(LDA|SA|UNIPESSOAL)\b\.?/g, '')
          .trim(),
      )
      .filter((e) => e.length >= 4);
    const pay = Number(p.pay) || 0;
    const get = Number(p.get) || 0;
    const limit = Number(p.limitPerCustomer) || 0;
    const perRef = new Map<string, number>();
    for (const l of lines) perRef.set(`${l.nif}|${l.code}`, (perRef.get(`${l.nif}|${l.code}`) ?? 0) + Number(l.paid) + Number(l.offered));
    const out = lines.map((l) => {
      const paid = Number(l.paid);
      const offered = Number(l.offered);
      const units = paid + offered;
      // Oferta devida por fatura (a oferta vai na própria fatura); nas notas de crédito fica em branco
      const due = pay && get > pay && units > 0 ? Math.floor(units / get) * (get - pay) : null;
      const total = perRef.get(`${l.nif}|${l.code}`) ?? 0;
      const cust = N(`${l.customer} ${l.site}`);
      return {
        ...l,
        paid,
        offered,
        due,
        overLimit: limit > 0 && total > limit,
        excluded: excl.find((e) => cust.includes(e)) ?? null,
        noNif: !l.nif || l.nif === '999999990',
      };
    });
    const sum = (k: 'paid' | 'offered') => out.reduce((t, l) => t + l[k], 0);
    return {
      from,
      to,
      byCodes: codes.length > 0,
      codes,
      pay: pay || null,
      get: get || null,
      limit: limit || null,
      claim: p.claim ?? null,
      lines: out,
      totals: { paid: sum('paid'), offered: sum('offered'), due: out.reduce((t, l) => t + (l.due ?? 0), 0), customers: new Set(out.map((l) => l.nif || l.customer)).size },
    };
  }

  /** Clientes de um segmento, com indicação de quem já compra o parceiro (últimos 12 meses), para enviar a ação */
  async targets(companyId: string, id: string, segment: string) {
    const [a] = await rows<any>(this.db, sql`select partner_id, presentation from partner_actions where company_id = ${companyId} and id = ${id}`);
    if (!a) throw new NotFoundException('Ação não encontrada');
    const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
    const N = (x: string) =>
      x
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
    const excl = ((a.presentation?.excluded ?? []) as string[])
      .flatMap((e) => e.split(/[,/]| E /))
      .map((e) =>
        N(e)
          .replace(/\b(LDA|SA|UNIPESSOAL)\b\.?/g, '')
          .trim(),
      )
      .filter((e) => e.length >= 4);
    const list = await rows<any>(
      this.db,
      sql`select c.id, c.name, c.phone, c.email, c.city,
            exists (select 1 from documents d join document_lines l on l.document_id = d.id join products p on p.id = l.product_id
              where d.company_id = ${companyId} and d.customer_id = c.id and d.status = 'N' and d.document_type in ('FT','FS','FR') and d.date >= ${since} and p.partner_id = ${a.partner_id}) "buysPartner"
          from customers c where c.company_id = ${companyId} and c.active and lower(trim(c.segment)) = lower(trim(${segment}))
          order by 6 desc, c.name limit 300`,
    );
    return list.map((t) => ({ ...t, excluded: excl.find((e) => N(t.name).includes(e)) ?? null }));
  }
}
