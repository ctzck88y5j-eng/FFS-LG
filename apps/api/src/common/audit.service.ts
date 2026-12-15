import { Global, Injectable, Module } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { type Database, InjectDb, type Tx } from '../database/database.module';
import { auditLogs } from '../database/schema';

@Injectable()
export class AuditService {
  constructor(@InjectDb() private readonly db: Database) {}

  async log(
    e: { companyId?: string | null; userId?: string | null; action: string; entity: string; entityId?: string; data?: unknown },
    tx: Tx = this.db,
  ) {
    await tx.insert(auditLogs).values({
      companyId: e.companyId ?? null,
      userId: e.userId ?? null,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId ?? null,
      data: (e.data ?? null) as never,
    });
  }

  list(companyId: string, entity?: string, limit = 200) {
    const where = entity ? and(eq(auditLogs.companyId, companyId), eq(auditLogs.entity, entity)) : eq(auditLogs.companyId, companyId);
    return this.db.select().from(auditLogs).where(where).orderBy(desc(auditLogs.createdAt)).limit(limit);
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
