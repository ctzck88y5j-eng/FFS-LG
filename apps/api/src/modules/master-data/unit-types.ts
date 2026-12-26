/** Unidades de medida e embalagens da empresa (além das habituais), usadas nas fichas dos artigos */
import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsIn, IsNumberString, IsOptional, IsString, Length, Matches } from 'class-validator';
import { and, eq, sql } from 'drizzle-orm';
import { Company, type CompanyContext, Roles } from '../../common/auth.decorators';
import { bad, notFound } from '../../common/errors';
import { catalogUnit, UNIT_CATALOG, unitKey } from '../../common/units';
import { type Database, InjectDb } from '../../database/database.module';
import { products, unitTypes } from '../../database/schema';

export class UnitTypeDto {
  @IsString() @Length(1, 10) @Matches(/^[A-Za-z0-9]+$/, { message: 'O código só pode ter letras e números (ex.: CX12, BIB)' }) code: string;
  @IsString() @Length(1, 60) name: string;
  @IsIn(['unidade', 'embalagem']) kind: string;
  @IsOptional() @IsNumberString() lengthCm?: string | null;
  @IsOptional() @IsNumberString() widthCm?: string | null;
  @IsOptional() @IsNumberString() heightCm?: string | null;
  @IsOptional() @IsNumberString() tareKg?: string | null;
}

@Injectable()
export class UnitTypesService {
  constructor(@InjectDb() private readonly db: Database) {}

  async list(companyId: string) {
    const rows = await this.db.select().from(unitTypes).where(eq(unitTypes.companyId, companyId)).orderBy(unitTypes.code);
    // quantos artigos usam cada unidade (como unidade base ou embalagem)
    const use = await this.db.execute(sql`
      select u, count(*)::int n from (
        select upper(${products.unit}) u, ${products.id} from ${products} where ${products.companyId} = ${companyId}
        union select upper(x->>'unit'), ${products.id} from ${products}, jsonb_array_elements(${products.units}) x where ${products.companyId} = ${companyId}
      ) t group by u`);
    const count = new Map((use.rows as Array<{ u: string; n: number }>).map((r) => [r.u, r.n]));
    return rows.map((r) => ({ ...r, products: count.get(r.code) ?? 0 }));
  }

  private clean(dto: UnitTypeDto) {
    const n = (v?: string | null) => (v == null || v === '' || Number(v) === 0 ? null : v);
    return {
      ...dto,
      code: dto.code.trim().toUpperCase(),
      name: dto.name.trim(),
      lengthCm: n(dto.lengthCm),
      widthCm: n(dto.widthCm),
      heightCm: n(dto.heightCm),
      tareKg: n(dto.tareKg),
    };
  }

  /** Não pode haver duas unidades para o mesmo tipo: nem um código ou nome da lista única, nem um nome repetido */
  private async noDuplicate(companyId: string, v: { code: string; name: string }, id?: string) {
    const same = catalogUnit(v.code, v.name);
    if (same) throw bad(`Já existe a unidade ${same.name} com o código ${same.code}: use essa.`);
    const others = await this.db.select().from(unitTypes).where(eq(unitTypes.companyId, companyId));
    const dupName = others.find((o) => o.id !== id && unitKey(o.name) === unitKey(v.name));
    if (dupName) throw bad(`Já existe a unidade ${dupName.name} com o código ${dupName.code}: use essa.`);
  }

  async create(companyId: string, dto: UnitTypeDto) {
    const v = this.clean(dto);
    await this.noDuplicate(companyId, v);
    const [dup] = await this.db
      .select({ id: unitTypes.id })
      .from(unitTypes)
      .where(and(eq(unitTypes.companyId, companyId), eq(unitTypes.code, v.code)));
    if (dup) throw bad(`Já existe a unidade ${v.code}`);
    const [r] = await this.db
      .insert(unitTypes)
      .values({ ...v, companyId })
      .returning();
    return r;
  }

  async update(companyId: string, id: string, dto: UnitTypeDto) {
    const [cur] = await this.db
      .select()
      .from(unitTypes)
      .where(and(eq(unitTypes.companyId, companyId), eq(unitTypes.id, id)));
    if (!cur) throw notFound('Unidade');
    const v = this.clean(dto);
    // o código pode estar nos artigos e nos documentos: não muda
    if (v.code !== cur.code) throw bad('O código da unidade não pode ser alterado; crie uma unidade nova.');
    await this.noDuplicate(companyId, v, id);
    const [r] = await this.db.update(unitTypes).set(v).where(eq(unitTypes.id, id)).returning();
    return r;
  }

  async remove(companyId: string, id: string) {
    const [cur] = (await this.list(companyId)).filter((u) => u.id === id);
    if (!cur) throw notFound('Unidade');
    if (cur.products > 0) throw bad(`A unidade ${cur.code} está em ${cur.products} artigo(s) e não pode ser apagada.`);
    await this.db.delete(unitTypes).where(eq(unitTypes.id, id));
    return { deleted: true };
  }
}

@Controller('unit-types')
export class UnitTypesController {
  constructor(private readonly svc: UnitTypesService) {}
  @Get() list(@Company() c: CompanyContext) {
    return this.svc.list(c.companyId);
  }
  /** Lista única de unidades (um código por tipo de unidade) */
  @Get('catalog') catalog() {
    return UNIT_CATALOG.map(({ code, name, aliases }) => ({ code, name, aliases }));
  }
  @Roles('MANAGER') @Post() create(@Company() c: CompanyContext, @Body() dto: UnitTypeDto) {
    return this.svc.create(c.companyId, dto);
  }
  @Roles('MANAGER') @Put(':id') update(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UnitTypeDto) {
    return this.svc.update(c.companyId, id, dto);
  }
  @Roles('MANAGER') @Delete(':id') remove(@Company() c: CompanyContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(c.companyId, id);
  }
}
