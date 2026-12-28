import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { Company, type CompanyContext } from '../../common/auth.decorators';
import { type Database, InjectDb } from '../../database/database.module';
import { LedgerService } from './ledger';

/**
 * Seguimento 360° dos documentos: de onde vem cada documento (origem) e o que nasceu dele (seguintes),
 * em vendas, compras, recebimentos, pagamentos, picking, tesouraria, imobilizado e contabilidade.
 */
export type TraceKind = 'doc' | 'pdoc' | 'receipt' | 'spay' | 'picking' | 'treasury' | 'journal' | 'asset' | 'ret';
const KINDS: TraceKind[] = ['doc', 'pdoc', 'receipt', 'spay', 'picking', 'treasury', 'journal', 'asset', 'ret'];

export interface TraceNode {
  kind: TraceKind;
  id: string;
  /** código do tipo (FT, NE, VFT, RC, …) */
  type: string;
  number: string;
  date: string | null;
  party: string;
  total: number | null;
  status: string;
}
type Ref = { kind: TraceKind; id: string };
const key = (r: Ref) => `${r.kind}:${r.id}`;
const MAX_NODES = 80;
const MAX_DEPTH = 8;

@Injectable()
export class TraceService {
  constructor(
    @InjectDb() private readonly db: Database,
    private readonly ledger: LedgerService,
  ) {}

  private async rows<T = any>(q: SQL) {
    return (await this.db.execute(q)).rows as T[];
  }

  /** Dados de apresentação de um nó (null se não existir nesta empresa) */
  private async node(c: string, r: Ref): Promise<TraceNode | null> {
    const q: Record<TraceKind, SQL> = {
      doc: sql`select document_type t, full_number n, date::text dt, coalesce(customer_name, '') p, gross_total::float tot, status st from documents where company_id = ${c} and id = ${r.id}`,
      pdoc: sql`select coalesce(nullif(subtype, ''), document_type) t, full_number || case when supplier_reference <> '' then ' · ' || supplier_reference else '' end n, date::text dt, supplier_name p, gross_total::float tot, status st from purchase_documents where company_id = ${c} and id = ${r.id}`,
      receipt: sql`select 'RC' t, full_number n, date::text dt, customer_name p, amount::float tot, status st from receipts where company_id = ${c} and id = ${r.id}`,
      spay: sql`select 'PAG' t, full_number n, date::text dt, supplier_name p, amount::float tot, status st from supplier_payments where company_id = ${c} and id = ${r.id}`,
      picking: sql`select 'PICK' t, 'Picking n.º ' || number n, coalesce(completed_at, created_at)::date::text dt, '' p, null::float tot, status st from picking_lists where company_id = ${c} and id = ${r.id}`,
      treasury: sql`select 'TES' t, a.name || case when m.reference <> '' then ' · ' || m.reference else '' end n, m.date::text dt, m.description p, m.amount::float tot, case when m.reconciled then 'RECONCILIADO' else '' end st
        from treasury_movements m join treasury_accounts a on a.id = m.account_id where m.company_id = ${c} and m.id = ${r.id}`,
      journal: sql`select 'LAN' t, journal || ' ' || number n, date::text dt, description p, (select sum(debit)::float from journal_lines where entry_id = je.id) tot, '' st from journal_entries je where company_id = ${c} and id = ${r.id}`,
      asset: sql`select 'IMO' t, code || ' · ' || description n, acquisition_date::text dt, supplier_name p, value::float tot, case when disposal_date is not null then 'ABATIDO' else '' end st from fixed_assets where company_id = ${c} and id = ${r.id}`,
      ret: sql`select 'DEV' t, 'Devolução n.º ' || r.number n, r.date::text dt, coalesce(cu.name, su.name, '') p,
          (select coalesce(sum((x->>'value')::numeric), 0)::float from jsonb_array_elements(r.lines) x) tot, r.status st
        from wms_returns r left join customers cu on cu.id = r.customer_id left join suppliers su on su.id = r.supplier_id where r.company_id = ${c} and r.id = ${r.id}`,
    };
    const [x] = await this.rows(q[r.kind]);
    if (!x) return null;
    return { kind: r.kind, id: r.id, type: x.t, number: x.n, date: x.dt, party: x.p ?? '', total: x.tot == null ? null : Number(x.tot), status: x.st ?? '' };
  }

  /** Documentos de onde este nasceu */
  private async parents(c: string, r: Ref): Promise<Ref[]> {
    const out: Ref[] = [];
    const add = (kind: TraceKind, list: any[]) => list.forEach((x) => x.id && out.push({ kind, id: x.id }));
    if (r.kind === 'doc') {
      add(
        'doc',
        await this.rows(sql`select origin_document_id id from documents where id = ${r.id} and company_id = ${c}
          union select source_guide_id from documents where id = ${r.id} and company_id = ${c}
          union select o.document_id from document_lines l join document_lines o on o.id = l.origin_line_id where l.document_id = ${r.id}`),
      );
      add('ret', await this.rows(sql`select id from wms_returns where company_id = ${c} and credit_document_id = ${r.id}`));
    } else if (r.kind === 'ret') {
      add('doc', await this.rows(sql`select document_id id from wms_returns where company_id = ${c} and id = ${r.id}`));
    } else if (r.kind === 'pdoc') {
      add(
        'pdoc',
        await this.rows(sql`select origin_id id from purchase_documents where id = ${r.id} and company_id = ${c}
          union select o.document_id from purchase_lines l join purchase_lines o on o.id = l.origin_line_id where l.document_id = ${r.id}`),
      );
      add('ret', await this.rows(sql`select id from wms_returns where company_id = ${c} and purchase_document_id = ${r.id}`));
    } else if (r.kind === 'receipt') {
      add('doc', await this.rows(sql`select distinct document_id id from receipt_lines where receipt_id = ${r.id}`));
    } else if (r.kind === 'spay') {
      add('pdoc', await this.rows(sql`select distinct document_id id from supplier_payment_lines where payment_id = ${r.id}`));
    } else if (r.kind === 'picking') {
      add('doc', await this.rows(sql`select document_id id from picking_list_orders where picking_id = ${r.id}`));
    } else if (r.kind === 'treasury') {
      const [m] = await this.rows(sql`select origin_type t, origin_id id from treasury_movements where id = ${r.id} and company_id = ${c}`);
      if (m?.id) {
        const kind: TraceKind | null = m.t === 'RECEIPT' ? 'receipt' : m.t === 'SUPPLIER_PAYMENT' ? 'spay' : m.t === 'SALE' ? 'doc' : null;
        if (kind) out.push({ kind, id: m.id });
      }
    } else if (r.kind === 'asset') {
      add('pdoc', await this.rows(sql`select purchase_document_id id from fixed_assets where id = ${r.id} and company_id = ${c}`));
    }
    return out;
  }

  /** Documentos que nasceram deste */
  private async children(c: string, r: Ref): Promise<Ref[]> {
    const out: Ref[] = [];
    const add = (kind: TraceKind, list: any[]) => list.forEach((x) => x.id && out.push({ kind, id: x.id }));
    if (r.kind === 'doc') {
      add(
        'doc',
        await this.rows(sql`select id from documents where company_id = ${c} and (origin_document_id = ${r.id} or source_guide_id = ${r.id})
          union select l.document_id from document_lines l join document_lines o on o.id = l.origin_line_id where o.document_id = ${r.id}`),
      );
      add('receipt', await this.rows(sql`select distinct receipt_id id from receipt_lines where document_id = ${r.id}`));
      add('picking', await this.rows(sql`select picking_id id from picking_list_orders where document_id = ${r.id}`));
      add('ret', await this.rows(sql`select id from wms_returns where company_id = ${c} and document_id = ${r.id}`));
      add('treasury', await this.rows(sql`select id from treasury_movements where company_id = ${c} and origin_type = 'SALE' and origin_id = ${r.id}`));
    } else if (r.kind === 'pdoc') {
      add(
        'pdoc',
        await this.rows(sql`select id from purchase_documents where company_id = ${c} and origin_id = ${r.id}
          union select l.document_id from purchase_lines l join purchase_lines o on o.id = l.origin_line_id where o.document_id = ${r.id}`),
      );
      add('spay', await this.rows(sql`select distinct payment_id id from supplier_payment_lines where document_id = ${r.id}`));
      add('asset', await this.rows(sql`select id from fixed_assets where company_id = ${c} and purchase_document_id = ${r.id}`));
    } else if (r.kind === 'ret') {
      add('doc', await this.rows(sql`select credit_document_id id from wms_returns where company_id = ${c} and id = ${r.id}`));
      add('pdoc', await this.rows(sql`select purchase_document_id id from wms_returns where company_id = ${c} and id = ${r.id}`));
    } else if (r.kind === 'receipt') {
      add('treasury', await this.rows(sql`select id from treasury_movements where company_id = ${c} and origin_type = 'RECEIPT' and origin_id = ${r.id}`));
    } else if (r.kind === 'spay') {
      add('treasury', await this.rows(sql`select id from treasury_movements where company_id = ${c} and origin_type = 'SUPPLIER_PAYMENT' and origin_id = ${r.id}`));
    }
    return out.filter((x) => !(x.kind === r.kind && x.id === r.id));
  }

  /** Lançamentos contabilísticos (livro-razão) gerados por um nó */
  private async accounting(c: string, n: TraceNode) {
    if (!n.date || !['doc', 'pdoc', 'treasury', 'journal', 'asset'].includes(n.kind)) return [];
    if (n.kind === 'doc' && !['FT', 'FS', 'FR', 'ND', 'NC'].includes(n.type)) return [];
    if (n.kind === 'pdoc' && !['VFT', 'VNC', 'VFR', 'VND'].includes(n.type)) return [];
    const L = await this.ledger.ledgerSql(c, { from: n.date, to: n.date });
    const rows = await this.rows(sql`select g.jr, g.ref, g.acc, coalesce(a.name, '') name, sum(g.debit)::float debit, sum(g.credit)::float credit
      from ${L} g left join chart_accounts a on a.company_id = ${c} and a.code = g.acc
      where g.src_id = ${n.id} group by 1, 2, 3, 4 order by sum(g.debit) desc, g.acc`);
    return rows
      .filter((x) => Math.abs(x.debit) > 0.004 || Math.abs(x.credit) > 0.004)
      .map((x) => ({ journal: x.jr, ref: x.ref, account: x.acc, name: x.name, debit: Math.round(x.debit * 100) / 100, credit: Math.round(x.credit * 100) / 100 }));
  }

  async trace(c: string, kind: string, id: string) {
    if (!KINDS.includes(kind as TraceKind)) throw new BadRequestException('Tipo de documento desconhecido');
    const start: Ref = { kind: kind as TraceKind, id };
    const root = await this.node(c, start);
    if (!root) throw new NotFoundException('Documento não encontrado');
    const seen = new Set([key(start)]);
    const walk = async (dir: 'up' | 'down') => {
      const list: Array<TraceNode & { depth: number; parent: string }> = [];
      let level: Ref[] = [start];
      for (let depth = 1; depth <= MAX_DEPTH && level.length && seen.size < MAX_NODES; depth++) {
        const next: Ref[] = [];
        for (const r of level) {
          for (const x of dir === 'up' ? await this.parents(c, r) : await this.children(c, r)) {
            if (seen.has(key(x)) || seen.size >= MAX_NODES) continue;
            seen.add(key(x));
            const n = await this.node(c, x);
            if (!n) continue;
            list.push({ ...n, depth, parent: key(r) });
            next.push(x);
          }
        }
        level = next;
      }
      return list;
    };
    const origins = await walk('up');
    const following = await walk('down');
    // contabilidade: do próprio documento e de cada documento ligado
    const withAcc = async <T extends TraceNode>(n: T) => ({ ...n, accounting: await this.accounting(c, n) });
    return {
      root: await withAcc(root),
      origins: await Promise.all(origins.map(withAcc)),
      following: await Promise.all(following.map(withAcc)),
    };
  }
}

@Controller('trace')
export class TraceController {
  constructor(private readonly svc: TraceService) {}

  @Get(':kind/:id') trace(@Company() c: CompanyContext, @Param('kind') kind: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.trace(c.companyId, kind, id);
  }
}
