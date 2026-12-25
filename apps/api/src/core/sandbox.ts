import { Controller, Delete, Get, Injectable, Post } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { AuditService } from '../common/audit.service';
import { type AuthUser, Company, type CompanyContext, CurrentUser, Roles } from '../common/auth.decorators';
import { bad, notFound } from '../common/errors';
import { type Database, InjectDb, type Tx } from '../database/database.module';
import { companies } from '../database/schema';

/**
 * Empresa de testes (modo de formação).
 *
 * Cópia integral de uma empresa — ficheiros, documentos, stock, tesouraria, salários — para
 * experimentar correções sem tocar nos dados reais. Os documentos emitidos nela são impressos
 * com a indicação "Documento emitido para fins de formação" e não entram em SAF-T.
 *
 * A cópia é genérica: todas as tabelas com company_id (e as linhas que delas dependem) são
 * copiadas com ids novos; qualquer coluna uuid que aponte para um registo copiado é trocada
 * pelo id novo. Uma tabela nova com company_id entra automaticamente.
 */

/** Tabelas sem company_id que pertencem a um registo de uma empresa: coluna → tabela-mãe */
export const CHILD_TABLES: Record<string, { fk: string; parent: string }> = {
  document_lines: { fk: 'document_id', parent: 'documents' },
  receipt_lines: { fk: 'receipt_id', parent: 'receipts' },
  purchase_lines: { fk: 'document_id', parent: 'purchase_documents' },
  supplier_payment_lines: { fk: 'payment_id', parent: 'supplier_payments' },
  payslips: { fk: 'run_id', parent: 'payroll_runs' },
  stock_count_lines: { fk: 'count_id', parent: 'stock_counts' },
  journal_lines: { fk: 'entry_id', parent: 'journal_entries' },
  budget_lines: { fk: 'budget_id', parent: 'budgets' },
  loan_payments: { fk: 'loan_id', parent: 'loans' },
  wms_receipt_lines: { fk: 'receipt_id', parent: 'wms_receipts' },
};
/** Tabelas globais ou que não se copiam */
export const SKIP = new Set(['companies', 'users', 'exemption_reasons', 'audit_logs', '__drizzle_migrations', 'at_settings', 'at_submissions', 'platform_settings', 'invites']);

type Row = Record<string, any>;
const q = async (tx: Tx, query: ReturnType<typeof sql>): Promise<Row[]> => {
  const r: any = await (tx as any).execute(query);
  return r.rows ?? r;
};
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

@Injectable()
export class SandboxService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async status(companyId: string) {
    const [c] = await this.db.select().from(companies).where(eq(companies.id, companyId));
    if (!c) throw notFound('Empresa');
    const realId = c.isSandbox ? c.sandboxOfId : c.id;
    const [sandbox] = realId
      ? await this.db
          .select({ id: companies.id, name: companies.name, createdAt: companies.createdAt })
          .from(companies)
          .where(and(eq(companies.sandboxOfId, realId), eq(companies.isSandbox, true)))
      : [];
    return { isSandbox: c.isSandbox, realCompanyId: realId, sandbox: sandbox ?? null };
  }

  /** Cria (ou recria a partir dos dados atuais) a empresa de testes da empresa ativa. */
  async create(ctx: CompanyContext, user: AuthUser) {
    const [src] = await this.db.select().from(companies).where(eq(companies.id, ctx.companyId));
    if (!src) throw notFound('Empresa');
    if (src.isSandbox) throw bad('Já está na empresa de testes. Volte à empresa real para a recriar.');
    const started = Date.now();
    const newId = await this.db.transaction(async (tx) => {
      await this.removeFor(tx, src.id);
      return this.copy(tx, src.id, `${src.name} · TESTES`);
    });
    await this.audit.log({ companyId: src.id, userId: user.id, action: 'SANDBOX', entity: 'company', entityId: newId, data: { ms: Date.now() - started } });
    await this.audit.log({ companyId: newId, userId: user.id, action: 'CREATE', entity: 'company', entityId: newId, data: { copyOf: src.id } });
    return { id: newId, ms: Date.now() - started };
  }

  async remove(ctx: CompanyContext) {
    const st = await this.status(ctx.companyId);
    if (!st.sandbox || !st.realCompanyId) throw bad('Não existe empresa de testes');
    await this.db.transaction((tx) => this.removeFor(tx, st.realCompanyId!));
    return { realCompanyId: st.realCompanyId };
  }

  /** Apaga a(s) empresa(s) de testes de uma empresa: dados pela ordem inversa das dependências. */
  private async removeFor(tx: Tx, realId: string) {
    const old = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.sandboxOfId, realId), eq(companies.isSandbox, true)));
    if (!old.length) return;
    const { order } = await this.plan(tx);
    for (const o of old) {
      // filhas primeiro (dependem das mães pela company_id da mãe)
      for (const t of [...order].reverse()) await q(tx, sql.raw(`delete from ${ident(t)} t where ${this.filter(t, 't', o.id)}`));
      await q(tx, sql`delete from audit_logs where company_id = ${o.id}`);
      await tx.delete(companies).where(eq(companies.id, o.id));
    }
  }

  /** Tabelas a copiar/apagar, por ordem de dependência (mães primeiro). */
  private async plan(tx: Tx) {
    const cols = await q(
      tx,
      sql`select table_name, column_name, data_type from information_schema.columns
          where table_schema = 'public' order by table_name, ordinal_position`,
    );
    const byTable = new Map<string, Array<{ name: string; type: string }>>();
    for (const c of cols) {
      if (!byTable.has(c.table_name)) byTable.set(c.table_name, []);
      byTable.get(c.table_name)!.push({ name: c.column_name, type: c.data_type });
    }
    const tables = [...byTable.keys()].filter((t) => !SKIP.has(t));
    for (const t of tables) {
      const hasCompany = byTable.get(t)!.some((c) => c.name === 'company_id');
      if (!hasCompany && !CHILD_TABLES[t]) throw new Error(`Empresa de testes: a tabela ${t} não tem company_id nem tabela-mãe definida`);
    }

    // ordem de inserção pelas chaves estrangeiras
    const fks = await q(
      tx,
      sql`select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent
          from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace`,
    );
    const deps = new Map(tables.map((t) => [t, new Set<string>()]));
    for (const f of fks) {
      const child = f.child.replace(/"/g, '');
      const parent = f.parent.replace(/"/g, '');
      if (deps.has(child) && deps.has(parent) && child !== parent) deps.get(child)!.add(parent);
    }
    const order: string[] = [];
    const seen = new Set<string>();
    const visit = (t: string, path: Set<string>) => {
      if (seen.has(t)) return;
      if (path.has(t)) throw new Error(`Empresa de testes: dependência circular em ${t}`);
      path.add(t);
      for (const p of deps.get(t)!) visit(p, path);
      path.delete(t);
      seen.add(t);
      order.push(t);
    };
    for (const t of tables) visit(t, new Set());

    return { order, byTable };
  }

  private filter(t: string, alias: string, companyId: string) {
    const child = CHILD_TABLES[t];
    return child ? `${alias}.${ident(child.fk)} in (select id from ${ident(child.parent)} where company_id = '${companyId}')` : `${alias}.company_id = '${companyId}'`;
  }

  private async copy(tx: Tx, srcId: string, name: string): Promise<string> {
    const { order, byTable } = await this.plan(tx);
    const filter = (t: string, alias: string) => this.filter(t, alias, srcId);
    await q(tx, sql`create temp table _idmap (old uuid primary key, new uuid not null) on commit drop`);
    const [{ id: newId }] = await q(tx, sql`select gen_random_uuid() as id`);
    await q(tx, sql`insert into _idmap values (${srcId}, ${newId})`);

    // empresa
    const companyCols = byTable.get('companies')!.map((c) => c.name);
    const companyExpr = companyCols.map((c) =>
      c === 'id'
        ? `'${newId}'::uuid`
        : c === 'name'
          ? `$name$${name.replace(/\$/g, '')}$name$`
          : c === 'is_sandbox'
            ? 'true'
            : c === 'sandbox_of_id'
              ? `'${srcId}'::uuid`
              : c === 'created_at' || c === 'updated_at'
                ? 'now()'
                : ident(c),
    );
    await q(tx, sql.raw(`insert into companies (${companyCols.map(ident).join(', ')}) select ${companyExpr.join(', ')} from companies where id = '${srcId}'`));

    // ids novos para todos os registos copiados
    for (const t of order) {
      if (!byTable.get(t)!.some((c) => c.name === 'id' && c.type === 'uuid')) continue;
      await q(tx, sql.raw(`insert into _idmap select t.id, gen_random_uuid() from ${ident(t)} t where ${filter(t, 't')}`));
    }

    // cópia com as referências trocadas
    for (const t of order) {
      const list = byTable.get(t)!;
      const exprs = list.map((c) => (c.type === 'uuid' ? `coalesce((select m.new from _idmap m where m.old = t.${ident(c.name)}), t.${ident(c.name)})` : `t.${ident(c.name)}`));
      await q(tx, sql.raw(`insert into ${ident(t)} (${list.map((c) => ident(c.name)).join(', ')}) select ${exprs.join(', ')} from ${ident(t)} t where ${filter(t, 't')}`));
    }

    // ids guardados dentro de campos JSON (linhas, listas de documentos…): troca pelos novos
    const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
    for (const t of order) {
      const list = byTable.get(t)!;
      const json = list.filter((c) => c.type === 'jsonb' || c.type === 'json');
      if (!json.length || !list.some((c) => c.name === 'id')) continue;
      const cond = json.map((c) => `t.${ident(c.name)}::text ~ '[0-9a-f]{8}-[0-9a-f]{4}-'`).join(' or ');
      const rows = await q(
        tx,
        sql.raw(`select t.id, ${json.map((c) => `t.${ident(c.name)}::text as ${ident(c.name)}`).join(', ')} from ${ident(t)} t where ${this.filter(t, 't', newId)} and (${cond})`),
      );
      for (const r of rows) {
        const ids = [...new Set(json.flatMap((c) => String(r[c.name] ?? '').match(UUID) ?? []))];
        if (!ids.length) continue;
        const map = new Map(
          (
            await q(
              tx,
              sql`select old::text o, new::text n from _idmap where old::text in (${sql.join(
                ids.map((i) => sql`${i}`),
                sql`, `,
              )})`,
            )
          ).map((m) => [m.o, m.n]),
        );
        if (!map.size) continue;
        const sets = json.map((c) => sql`${sql.raw(ident(c.name))} = ${String(r[c.name] ?? 'null').replace(UUID, (u) => map.get(u) ?? u)}::${sql.raw(c.type)}`);
        await q(tx, sql`update ${sql.raw(ident(t))} set ${sql.join(sets, sql`, `)} where id = ${r.id}`);
      }
    }
    return newId;
  }
}

@Controller('sandbox')
export class SandboxController {
  constructor(private readonly svc: SandboxService) {}

  @Get() status(@Company() c: CompanyContext) {
    return this.svc.status(c.companyId);
  }

  @Roles('ADMIN') @Post() create(@Company() c: CompanyContext, @CurrentUser() u: AuthUser) {
    return this.svc.create(c, u);
  }

  @Roles('ADMIN') @Delete() remove(@Company() c: CompanyContext) {
    return this.svc.remove(c);
  }
}

/** Indica se a empresa é de testes (para PDF e SAF-T). */
export async function isSandboxCompany(db: Tx, companyId: string) {
  const [c] = await db.select({ s: companies.isSandbox }).from(companies).where(eq(companies.id, companyId));
  return !!c?.s;
}
