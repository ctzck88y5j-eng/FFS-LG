import { Body, Controller, Get, Injectable, Post, Query, Res } from '@nestjs/common';
import { IsOptional, IsString, Length } from 'class-validator';
import type { Response } from 'express';
import { and, asc, eq, like, sql } from 'drizzle-orm';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../../common/auth.decorators';
import { bad } from '../../common/errors';
import { todayIso } from '../../common/util';
import { config } from '../../config';
import { CompaniesService } from '../../core/companies';
import { type Database, InjectDb } from '../../database/database.module';
import { atSettings, companies, customers, documents, documentSeries, products, receipts, taxRates } from '../../database/schema';
import { DocumentsService } from './documents.service';
import { buildHashMessage, verifySignature } from './fiscal/signature';
import { PrintService } from './print.service';
import { ReceiptsService } from './receipts.service';
import { SaftService } from './saft.service';
import { SeriesService } from './series';
import { SigningService } from './signing.service';
import type { DocumentType } from './fiscal/document-types';
import { software } from '../../common/software';

const NOTE = 'Teste de certificação';

/** NIF português válido (dígito de controlo) a partir de 8 algarismos — só para dados de teste */
export function testNif(base8: string) {
  const s = base8.split('').reduce((t, d, i) => t + Number(d) * (9 - i), 0);
  const c = 11 - (s % 11);
  return base8 + (c >= 10 ? 0 : c);
}

/** Requisitos técnicos do programa (Portaria n.º 363/2010 e Despacho n.º 8632/2014) e onde estão cumpridos */
export const REQUIREMENTS: Array<{ area: string; item: string; how: string }> = [
  { area: 'Assinatura', item: 'RSA-SHA1 com chave privada de 1024 bits, em Base64', how: 'Cada documento é assinado na emissão com a chave do produtor' },
  { area: 'Assinatura', item: 'Encadeamento: Data;DataHoraSistema;Número;Total;HashAnterior', how: 'Hash anterior da mesma série; verificação na página de certificação' },
  { area: 'Assinatura', item: '4 carateres do hash e menção do programa certificado', how: 'Rodapé de cada documento impresso' },
  { area: 'Numeração', item: 'Séries sequenciais por tipo, sem saltos, com ATCUD', how: 'Séries documentais e ATCUD; verificação de falhas' },
  { area: 'Numeração', item: 'Data do documento não anterior à do último da série; data/hora de sistema crescente', how: 'Validado na emissão' },
  { area: 'Inalterabilidade', item: 'Documentos emitidos não se alteram nem se apagam', how: 'Só anulação (motivo) ou nota de crédito' },
  { area: 'Inalterabilidade', item: 'NIF e nome do cliente fixos após emissão', how: 'Bloqueado na ficha do cliente' },
  { area: 'Impressão', item: 'Original / Duplicado / Triplicado e «2.ª via» nas reimpressões', how: 'Cópias por tipo em Vendas › Tipos de documentos; reimpressões registadas' },
  { area: 'Impressão', item: 'Código QR e ATCUD', how: 'Em todos os documentos fiscalmente relevantes' },
  {
    area: 'Recuperação',
    item: 'Documentos manuais (M) e de duplicados (D) numa série de recuperação',
    how: 'SourceBilling M, HashControl «1-FTM série/n.º», menção «Cópia do documento original-…»',
  },
  { area: 'Formação', item: 'Documentos de formação identificados e fora do SAF-T', how: 'Empresa de testes com séries de formação (tipo F)' },
  { area: 'SAF-T (PT)', item: 'Exportação 1.04_01 válida contra o XSD da AT', how: 'Financeiro › Fiscalidade; validação automática' },
  { area: 'Comunicações', item: 'Faturas, documentos de transporte e séries via webservice', how: 'Comunicação AT (simulação, testes, produção)' },
  { area: 'Controlo', item: 'Utilizadores, perfis de acesso e registo de auditoria', how: 'Configuração › Utilizadores; auditoria de emissões, anulações e impressões' },
];

class TestCompanyDto {
  @IsString() @Length(9, 9) taxId: string;
  @IsOptional() @IsString() name?: string;
}

@Injectable()
export class CertificationService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly signing: SigningService,
    private readonly saft: SaftService,
    private readonly docs: DocumentsService,
    private readonly receipts: ReceiptsService,
    private readonly series: SeriesService,
    private readonly print: PrintService,
    private readonly companies: CompaniesService,
  ) {}

  /** Verifica a cadeia de assinaturas de todas as séries (com a chave pública atual) */
  async chain(companyId: string) {
    const list = await this.db
      .select()
      .from(documentSeries)
      .where(and(eq(documentSeries.companyId, companyId), eq(documentSeries.external, false)));
    const out: Array<{ series: string; documents: number; ok: number; broken: string | null }> = [];
    for (const s of list) {
      const rows = await this.db
        .select({ fullNumber: documents.fullNumber, date: documents.date, systemEntryDate: documents.systemEntryDate, grossTotal: documents.grossTotal, hash: documents.hash })
        .from(documents)
        .where(and(eq(documents.seriesId, s.id), eq(documents.imported, false)))
        .orderBy(asc(documents.number));
      if (!rows.length) continue;
      let prev = '';
      let ok = 0;
      let broken: string | null = null;
      for (const d of rows) {
        const msg = buildHashMessage({
          date: d.date,
          systemEntryDate: d.systemEntryDate,
          fullNumber: d.fullNumber,
          grossTotal: Number(d.grossTotal).toFixed(2),
          previousHash: prev,
        });
        if (verifySignature(msg, d.hash, this.signing.publicKey)) ok++;
        else broken ??= d.fullNumber;
        prev = d.hash;
      }
      out.push({ series: `${s.documentType} ${s.code}`, documents: rows.length, ok, broken });
    }
    return out;
  }

  async status(companyId: string) {
    const [co] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    const [at] = await this.db.select().from(atSettings).where(eq(atSettings.companyId, companyId));
    const ser = await this.db
      .select({ atStatus: documentSeries.atStatus, n: sql<number>`count(*)::int` })
      .from(documentSeries)
      .where(and(eq(documentSeries.companyId, companyId), eq(documentSeries.active, true), eq(documentSeries.external, false)))
      .groupBy(documentSeries.atStatus);
    const pending = ser.find((x) => x.atStatus === 'POR_COMUNICAR')?.n ?? 0;
    const chain = await this.chain(companyId);
    const brokenChains = chain.filter((c) => c.broken);
    const cert = software().certificateNumber;
    const checks = [
      {
        key: 'producer',
        label: 'NIF do produtor do software',
        ok: software().producerTaxId !== '999999990',
        detail: software().producerTaxId,
        fix: 'Administração da plataforma → Dados do produtor',
      },
      { key: 'software', label: 'Nome e versão do programa', ok: true, detail: `${software().name} ${software().version}`, fix: 'Administração da plataforma → Dados do produtor' },
      {
        key: 'key',
        label: 'Chave privada de assinatura',
        ok: !this.signing.devKey,
        detail: this.signing.devKey
          ? 'Chave de desenvolvimento gerada automaticamente'
          : `Chave carregada (${this.signing.source === 'SIGNING_KEY' ? 'variável SIGNING_KEY' : 'ficheiro'}) · versão ${this.signing.keyVersion}`,
        fix: 'Gerar a chave definitiva e guardá-la como segredo (SIGNING_KEY) no Render; nunca no repositório',
      },
      {
        key: 'strict',
        label: 'Modo fiscal estrito (sem código AT não se emite)',
        ok: config.fiscalStrict,
        detail: config.fiscalStrict ? 'Ligado' : 'Desligado',
        fix: 'FISCAL_STRICT=true em produção',
      },
      {
        key: 'cert',
        label: 'N.º de certificado da AT',
        ok: !!cert && cert !== '0',
        detail: cert && cert !== '0' ? `${cert}/AT` : 'Ainda não certificado',
        fix: 'Depois da certificação: AT_CERTIFICATE_NUMBER',
      },
      {
        key: 'series',
        label: 'Séries ativas comunicadas à AT',
        ok: pending === 0,
        detail: pending ? `${pending} por comunicar` : 'Todas comunicadas',
        fix: 'Financeiro › Fiscalidade › Comunicação de séries à AT',
      },
      {
        key: 'at',
        label: 'Ligação aos webservices da AT',
        ok: !!at && at.environment !== 'SIMULATION' && !!at.username && !!at.clientCertEnc,
        detail: co?.isSandbox
          ? 'Empresa de testes: sempre simulação'
          : at
            ? `Ambiente ${at.environment}${at.clientCertEnc ? ' · certificado instalado' : ' · sem certificado'}`
            : 'Não configurada',
        fix: 'Configuração › Comunicação AT (testar primeiro no ambiente de testes)',
      },
      {
        key: 'chain',
        label: 'Cadeia de assinaturas verificada',
        ok: brokenChains.length === 0,
        detail: brokenChains.length
          ? `Quebra em ${brokenChains.map((c) => `${c.series} (${c.broken})`).join(', ')}`
          : `${chain.reduce((t, c) => t + c.documents, 0)} documentos verificados`,
        fix: 'Documentos assinados com outra chave (ex.: chave de desenvolvimento trocada)',
      },
    ];
    return {
      company: { name: co?.name, taxId: co?.taxId, isSandbox: co?.isSandbox, certTest: co?.certTest },
      checks,
      chain,
      requirements: REQUIREMENTS,
      publicKey: this.signing.publicKey,
    };
  }

  validateSaft(companyId: string, from: string, to: string) {
    return this.saft.check(companyId, from, to);
  }

  /** Cria a empresa onde se emitem os documentos de teste (não é a empresa de testes/formação: os documentos são reais e entram no SAF-T) */
  async createTestCompany(user: AuthUser, dto: TestCompanyDto) {
    const c = await this.companies.create(user.id, {
      name: dto.name?.trim() || 'Certificação AT — documentos de teste',
      taxId: dto.taxId,
      address: 'Morada de teste',
      postalCode: '1000-001',
      city: 'Lisboa',
    });
    await this.db.update(companies).set({ certTest: true }).where(eq(companies.id, c.id));
    return { id: c.id, name: c.name };
  }

  /** Emite o conjunto de documentos de teste pedido para a certificação */
  async testKit(ctx: CompanyContext, user: AuthUser) {
    const companyId = ctx.companyId;
    const [co] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    if (!co?.certTest) throw bad('Os documentos de teste emitem-se na empresa de certificação (crie-a primeiro e mude para ela)');
    const [done] = await this.db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), like(documents.notes, `${NOTE}%`)))
      .limit(1);
    if (done) throw bad('Os documentos de teste já foram emitidos nesta empresa');

    // séries: comunicar as que faltam (em simulação ficam com códigos fictícios)
    const all = await this.db.select().from(documentSeries).where(eq(documentSeries.companyId, companyId));
    for (const s of all.filter((x) => x.atStatus === 'POR_COMUNICAR' && x.active)) await this.series.register(ctx, user, s.id).catch(() => null);
    const year = todayIso().slice(0, 4);
    let rec = all.find((s) => s.documentType === 'FT' && s.seriesKind === 'R');
    if (!rec) {
      rec = await this.series.create(ctx, user, {
        documentType: 'FT',
        code: `R${year}`,
        description: `Recuperação de documentos manuais ${year}`,
        isDefault: false,
        seriesKind: 'R',
        startNumber: 1,
      } as never);
      await this.series.register(ctx, user, rec!.id).catch(() => null);
    }

    // dados de teste
    const rates = await this.db
      .select()
      .from(taxRates)
      .where(and(eq(taxRates.companyId, companyId), eq(taxRates.region, 'PT')));
    const rate = (code: string) => rates.find((r) => r.code === code)!.id;
    const [cPt] = await this.db
      .insert(customers)
      .values({
        companyId,
        code: 'T-PT',
        name: 'Cliente Nacional de Teste, Lda',
        taxId: testNif('50999999'),
        address: 'Rua de Teste, 1',
        postalCode: '4000-001',
        city: 'Porto',
        country: 'PT',
      })
      .returning();
    const [cEu] = await this.db
      .insert(customers)
      .values({
        companyId,
        code: 'T-ES',
        name: 'Cliente Comunitário de Teste SL',
        taxId: 'B12345678',
        address: 'Calle de Prueba, 1',
        postalCode: '28001',
        city: 'Madrid',
        country: 'ES',
      })
      .returning();
    const [cf] = await this.db
      .select()
      .from(customers)
      .where(and(eq(customers.companyId, companyId), eq(customers.code, 'CF')));
    const prod = (code: string, description: string, unit: string, price: string, tax: string, type = 'P') =>
      this.db
        .insert(products)
        .values({ companyId, code, description, unit, price, taxRateId: rate(tax), type, trackStock: false })
        .returning()
        .then((r) => r[0]);
    const p1 = await prod('T-A', 'Artigo de teste A', 'UN', '10', 'NOR');
    const p2 = await prod('T-B', 'Artigo de teste B (ao quilo)', 'KG', '2.5', 'RED');
    const s1 = await prod('T-S', 'Serviço de teste', 'UN', '50', 'NOR', 'S');

    const made: Array<{ case: string; id: string; kind: 'document' | 'receipt'; number: string }> = [];
    const issue = async (n: number, label: string, input: Record<string, unknown>) => {
      const d = await this.docs.issue(ctx, user, { ...input, notes: `${NOTE} — caso ${n}: ${label}` } as never);
      made.push({ case: `${n}. ${label}`, id: d.id, kind: 'document', number: d.fullNumber });
      return d;
    };
    const L = (p: { id: string }, quantity: string, extra: Record<string, unknown> = {}) => ({ productId: p.id, quantity, ...extra });
    const from = async (id: string, type: DocumentType) => {
      const t = (await this.docs.template(companyId, id, type)) as Record<string, any>;
      return { ...t, documentType: type, originDocumentId: id, lines: t.lines.map(({ productCode, ...l }: any) => l) };
    };

    const ft1 = await issue(1, 'Fatura a cliente nacional com várias taxas, desconto de linha e unidade decimal', {
      documentType: 'FT',
      customerId: cPt.id,
      lines: [L(p1, '3', { discountPct: '10' }), L(p2, '2.5'), L(s1, '1')],
    });
    await issue(2, 'Fatura a cliente comunitário isenta (art. 14.º RITI)', {
      documentType: 'FT',
      customerId: cEu.id,
      lines: [L(p1, '5', { taxRateId: rate('ISE'), exemptionCode: 'M16' })],
    });
    await issue(3, 'Fatura com linha isenta (art. 9.º CIVA)', { documentType: 'FT', customerId: cPt.id, lines: [L(s1, '1', { taxRateId: rate('ISE'), exemptionCode: 'M07' })] });
    await issue(4, 'Fatura simplificada a consumidor final', { documentType: 'FS', customerId: cf.id, lines: [L(p1, '1')] });
    await issue(5, 'Fatura-recibo', { documentType: 'FR', customerId: cPt.id, paymentMethod: 'NU', lines: [L(s1, '1')] });
    const nc = await from(ft1.id, 'NC');
    await issue(6, 'Nota de crédito parcial da fatura do caso 1', { ...nc, reason: 'Devolução parcial', lines: [{ ...nc.lines[0], quantity: '1' }] });
    await issue(7, 'Nota de débito da fatura do caso 1', {
      documentType: 'ND',
      customerId: cPt.id,
      originDocumentId: ft1.id,
      reason: 'Portes não faturados',
      lines: [L(s1, '1', { unitPrice: '5' })],
    });
    const anul = await issue(8, 'Fatura anulada', { documentType: 'FT', customerId: cPt.id, lines: [L(p1, '1')] });
    await this.docs.cancel(ctx, user, anul.id, 'Emitida por engano (teste)');
    const start = new Date(Date.now() + 60 * 60_000).toISOString();
    const ship = {
      shipFrom: { address: 'Armazém de teste', postalCode: '1000-001', city: 'Lisboa', country: 'PT' },
      shipTo: { address: 'Rua de Teste, 1', postalCode: '4000-001', city: 'Porto', country: 'PT' },
    };
    await issue(9, 'Guia de transporte com locais de carga e descarga e matrícula', {
      documentType: 'GT',
      customerId: cPt.id,
      ...ship,
      movementStartTime: start,
      vehiclePlate: 'AA-00-AA',
      lines: [L(p1, '2')],
    });
    const gr = await issue(10, 'Guia de remessa', { documentType: 'GR', customerId: cPt.id, ...ship, movementStartTime: start, vehiclePlate: 'AA-00-AA', lines: [L(p1, '4')] });
    await issue(11, 'Fatura da guia de remessa do caso 10 (documento de origem)', await from(gr.id, 'FT'));
    const or = await issue(12, 'Orçamento', { documentType: 'OR', customerId: cPt.id, lines: [L(s1, '2')] });
    await issue(13, 'Fatura do orçamento do caso 12', await from(or.id, 'FT'));
    await issue(14, 'Nota de encomenda', { documentType: 'NE', customerId: cPt.id, lines: [L(p2, '10')] });
    const open = await this.db.select({ openAmount: documents.openAmount }).from(documents).where(eq(documents.id, ft1.id));
    const r = await this.receipts.issue(ctx, user, {
      customerId: cPt.id,
      paymentMethod: 'TB',
      notes: `${NOTE} — caso 15: Recibo da fatura do caso 1`,
      lines: [{ documentId: ft1.id, amount: String(open[0].openAmount) }],
    });
    made.push({ case: '15. Recibo da fatura do caso 1', id: r.id, kind: 'receipt', number: r.fullNumber });
    await issue(16, 'Recuperação de fatura emitida à mão (série de recuperação)', {
      documentType: 'FT',
      seriesId: rec!.id,
      manualRef: `A/${Date.now() % 1000}`,
      manualKind: 'M',
      customerId: cPt.id,
      lines: [L(p1, '1')],
    });
    return { documents: made, note: 'O caso 17 (2.ª via da fatura do caso 1) sai no PDF do kit: a fatura é reimpressa depois da primeira impressão.' };
  }

  /** PDF com todos os documentos de teste (cópias definidas) e, no fim, a 2.ª via da fatura do caso 1 */
  async kitPdf(ctx: CompanyContext, user: AuthUser) {
    const docs = await this.db
      .select({ id: documents.id, notes: documents.notes })
      .from(documents)
      .where(and(eq(documents.companyId, ctx.companyId), like(documents.notes, `${NOTE}%`)))
      .orderBy(asc(documents.systemEntryDate), asc(documents.number));
    if (!docs.length) throw bad('Ainda não foram emitidos os documentos de teste');
    const caseNo = (n: string) => Number(n.match(/caso (\d+):/)?.[1] ?? 99);
    docs.sort((a, b) => caseNo(a.notes) - caseNo(b.notes));
    const rc = await this.db
      .select({ id: receipts.id })
      .from(receipts)
      .where(and(eq(receipts.companyId, ctx.companyId), like(receipts.notes, `${NOTE}%`)));
    const { PDFDocument } = await import('pdf-lib');
    const out = await PDFDocument.create();
    const add = async (b: Buffer) => {
      const src = await PDFDocument.load(b);
      for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
    };
    for (const d of docs) await add((await this.print.document(ctx.companyId, user.id, d.id)).buf);
    for (const r of rc) await add((await this.print.receipt(ctx.companyId, user.id, r.id)).buf);
    const first = docs.find((d) => d.notes.includes('caso 1:'));
    if (first) await add((await this.print.document(ctx.companyId, user.id, first.id, '1')).buf);
    return Buffer.from(await out.save());
  }
}

@Controller('certification')
export class CertificationController {
  constructor(private readonly svc: CertificationService) {}

  @Roles('ADMIN') @Get('status') status(@Company() c: CompanyContext) {
    return this.svc.status(c.companyId);
  }
  @Roles('ADMIN') @Get('public-key') publicKey(@Company() c: CompanyContext, @Res() res: Response) {
    return this.svc.status(c.companyId).then((s) => {
      res.setHeader('Content-Type', 'application/x-pem-file');
      res.setHeader('Content-Disposition', 'attachment; filename="chave_publica.pem"');
      res.send(s.publicKey);
    });
  }
  @Roles('MANAGER') @Get('saft-validate') saft(@Company() c: CompanyContext, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.validateSaft(c.companyId, from, to);
  }
  @Roles('ADMIN') @Post('test-company') testCompany(@CurrentUser() u: AuthUser, @Body() dto: TestCompanyDto) {
    return this.svc.createTestCompany(u, dto);
  }
  @Roles('ADMIN') @Post('test-kit') testKit(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.testKit(c, u);
  }
  @Roles('ADMIN') @Get('test-kit.pdf') async kitPdf(@Company() c: CompanyContext, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const buf = await this.svc.kitPdf(c, u);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="documentos_teste_certificacao.pdf"');
    res.send(buf);
  }
}
