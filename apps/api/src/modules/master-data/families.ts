import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { Company, type CompanyContext, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { type Database, InjectDb } from '../../database/database.module';
import { productFamilies, products } from '../../database/schema';

export class FamilyDto {
  @IsString() @Length(1, 60) name: string;
  @IsOptional() @IsString() @Length(0, 20) code?: string;
  @IsOptional() @IsUUID() parentId?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

type Family = typeof productFamilies.$inferSelect;
export const PATH_SEP = ' > ';

export interface FamilyNode extends Family {
  path: string;
  level: number;
  /** artigos desta família (sem as subfamílias) */
  products: number;
  /** artigos desta família e de todas as subfamílias */
  total: number;
  children: number;
}

/** Ordena em árvore (pai antes dos filhos, irmãos por nome) e calcula caminho, nível e totais. */
export function buildTree(rows: Family[], counts: Map<string, number> = new Map()): FamilyNode[] {
  const kids = new Map<string | null, Family[]>();
  for (const r of rows) {
    const k = r.parentId && rows.some((x) => x.id === r.parentId) ? r.parentId : null;
    kids.set(k, [...(kids.get(k) ?? []), r]);
  }
  for (const list of kids.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  const out: FamilyNode[] = [];
  const walk = (parent: string | null, prefix: string, level: number, seen: Set<string>): number => {
    let sum = 0;
    for (const f of kids.get(parent) ?? []) {
      if (seen.has(f.id)) continue; // proteção contra ciclos
      const node: FamilyNode = { ...f, path: prefix + f.name, level, products: counts.get(f.id) ?? 0, total: 0, children: (kids.get(f.id) ?? []).length };
      out.push(node);
      node.total = node.products + walk(f.id, node.path + PATH_SEP, level + 1, new Set([...seen, f.id]));
      sum += node.total;
    }
    return sum;
  };
  walk(null, '', 0, new Set());
  return out;
}

/** Ids da família e de todas as suas subfamílias. */
export function subtreeIds(tree: FamilyNode[], id: string): string[] {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const f of tree) if (f.parentId === ids[i]) ids.push(f.id);
  return ids;
}

@Injectable()
export class FamiliesService {
  constructor(@InjectDb() private readonly db: Database) {}

  async tree(companyId: string) {
    const rows = await this.db.select().from(productFamilies).where(eq(productFamilies.companyId, companyId));
    const counts = await this.db
      .select({ id: products.familyId, n: sql<number>`count(*)::int` })
      .from(products)
      .where(and(eq(products.companyId, companyId), sql`${products.familyId} is not null`))
      .groupBy(products.familyId);
    return buildTree(rows, new Map(counts.map((c) => [c.id!, c.n])));
  }

  /** Caminho completo para gravar no artigo ("" se não tiver família). */
  async pathOf(companyId: string, familyId?: string | null) {
    if (!familyId) return '';
    const f = (await this.tree(companyId)).find((x) => x.id === familyId);
    if (!f) throw bad('Família inválida');
    return f.path;
  }

  /** Encontra ou cria a família a partir de um caminho ("Bebidas > Vinhos" ou "Bebidas/Vinhos"). Usado na importação. */
  async ensurePath(companyId: string, text: string) {
    const names = text
      .split(/\s*(?:>|\/|\\)\s*/)
      .map((s) => s.trim().slice(0, 60))
      .filter(Boolean);
    let parentId: string | null = null;
    for (const name of names) {
      const [found] = await this.db
        .select()
        .from(productFamilies)
        .where(
          and(
            eq(productFamilies.companyId, companyId),
            parentId ? eq(productFamilies.parentId, parentId) : sql`${productFamilies.parentId} is null`,
            sql`lower(${productFamilies.name}) = lower(${name})`,
          ),
        );
      parentId = found ? found.id : (await this.db.insert(productFamilies).values({ companyId, parentId, name }).returning())[0].id;
    }
    return parentId;
  }

  private async check(companyId: string, dto: FamilyDto, id?: string) {
    const tree = await this.tree(companyId);
    const parentId = dto.parentId || null;
    if (parentId) {
      if (!tree.some((f) => f.id === parentId)) throw bad('Família superior inválida');
      if (id && subtreeIds(tree, id).includes(parentId)) throw bad('Uma família não pode ficar dentro de si própria ou de uma subfamília sua');
    }
    const name = dto.name.trim();
    if (/[>/\\]/.test(name)) throw bad('O nome não pode ter os caracteres > / \\');
    const twin = tree.find((f) => f.id !== id && (f.parentId ?? null) === parentId && f.name.toLowerCase() === name.toLowerCase());
    if (twin) throw bad(`Já existe "${twin.path}"`);
    return { name, code: (dto.code ?? '').trim(), parentId, ...(dto.active === undefined ? {} : { active: dto.active }) };
  }

  async create(companyId: string, dto: FamilyDto) {
    const [r] = await this.db.insert(productFamilies).values({ ...(await this.check(companyId, dto)), companyId }).returning();
    return r;
  }

  async update(companyId: string, id: string, dto: FamilyDto) {
    const data = await this.check(companyId, dto, id);
    const [r] = await this.db.update(productFamilies).set(data).where(and(eq(productFamilies.companyId, companyId), eq(productFamilies.id, id))).returning();
    if (!r) throw notFound('Família');
    await this.refreshPaths(companyId, id);
    return r;
  }

  /** Atualiza o caminho guardado nos artigos da família e das subfamílias (depois de mudar nome ou posição). */
  private async refreshPaths(companyId: string, id: string) {
    const tree = await this.tree(companyId);
    for (const fid of subtreeIds(tree, id)) {
      const f = tree.find((x) => x.id === fid)!;
      await this.db.update(products).set({ family: f.path.slice(0, 250) }).where(and(eq(products.companyId, companyId), eq(products.familyId, fid)));
    }
  }

  async remove(companyId: string, id: string) {
    const f = (await this.tree(companyId)).find((x) => x.id === id);
    if (!f) throw notFound('Família');
    if (f.children) throw bad('Tem subfamílias: apague-as ou mude-as de sítio primeiro');
    if (f.products) throw bad(`Tem ${f.products} artigo(s): mude-os para outra família primeiro`);
    await this.db.delete(productFamilies).where(eq(productFamilies.id, id));
    return { deleted: true };
  }

  /** Ids da família e subfamílias (para filtrar artigos). */
  async descendants(companyId: string, id: string) {
    return subtreeIds(await this.tree(companyId), id);
  }
}

@Controller('families')
export class FamiliesController {
  constructor(private readonly svc: FamiliesService) {}
  @Get() list(@Company() c: CompanyContext) {
    return this.svc.tree(c.companyId);
  }
  @Roles('MANAGER') @Post() create(@Company() c: CompanyContext, @Body() dto: FamilyDto) {
    return this.svc.create(c.companyId, dto);
  }
  @Roles('MANAGER') @Put(':id') update(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FamilyDto) {
    return this.svc.update(c.companyId, id, dto);
  }
  @Roles('MANAGER') @Delete(':id') remove(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c.companyId, id);
  }
}
