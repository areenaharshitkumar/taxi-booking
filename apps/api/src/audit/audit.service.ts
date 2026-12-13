import { Global, Injectable, Module } from '@nestjs/common';
import type { ClientInfo } from '../common/request-context';
import type { ActorType } from '../generated/prisma/enums';
import type { Prisma } from '../generated/prisma/client';
import { PlatformDb } from '../prisma/platform-db.service';
import type { Db } from '../prisma/prisma.service';
import { TenantDb } from '../tenancy/tenant-db.service';
import { AuditQueryService } from './audit-query.service';

/** Audit actions written by the auth modules (07 §14). Later phases add their own. */
export type AuditAction =
  | 'auth.register'
  | 'auth.email_verified'
  | 'auth.login.succeeded'
  | 'auth.login.failed'
  | 'auth.lockout'
  | 'auth.logout'
  | 'auth.logout_all'
  | 'auth.session.revoked'
  | 'auth.refresh.reuse_detected'
  | 'auth.password_reset.requested'
  | 'auth.password_reset.completed'
  | 'auth.invite.created'
  | 'auth.invite.accepted'
  | 'platform.auth.login.password_ok'
  | 'platform.auth.login.succeeded'
  | 'platform.auth.login.failed'
  | 'platform.auth.lockout'
  | 'platform.auth.totp_failed'
  | 'platform.auth.logout'
  | 'platform.auth.refresh.reuse_detected'
  | 'platform.totp.enabled'
  | 'platform.totp.reset'
  | 'platform.totp.break_glass_reset'
  | 'platform.recovery_code.used'
  | 'platform.recovery_codes.regenerated'
  | 'tenant.settings.updated'
  | 'tenant.branding.updated'
  | 'tenant.website.updated';

export interface AuditEntry {
  action: AuditAction;
  tenantId?: string | null;
  actorType: ActorType;
  actorId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** Business fields only. NEVER passwords, tokens, codes, secrets or full payment details. */
  changes?: Prisma.InputJsonValue;
  client?: ClientInfo;
}

/**
 * Append-only audit log. The database roles cannot update or delete these rows.
 * Tenant entries are written through TenantDb (RLS: only the current tenant), platform entries
 * (no tenantId) through PlatformDb (RLS: only rows without a tenant).
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly platformDb: PlatformDb,
  ) {}

  /** Pass a transaction client to write the entry atomically with the change it describes. */
  async record(entry: AuditEntry, db?: Db): Promise<void> {
    if (db) return this.write(entry, db);
    if (entry.tenantId) {
      // RLS would refuse an entry for another tenant anyway; this gives a clearer error.
      if (entry.tenantId !== this.tenantDb.tenantId()) {
        throw new Error('Audit entry tenant does not match the current tenant context');
      }
      await this.tenantDb.transaction((tx) => this.write(entry, tx));
      return;
    }
    await this.write(entry, this.platformDb);
  }

  private async write(entry: AuditEntry, db: Db): Promise<void> {
    await db.auditLog.create({
      data: {
        action: entry.action,
        tenantId: entry.tenantId ?? null,
        actorType: entry.actorType,
        actorId: entry.actorId ?? null,
        entityType: entry.entityType ?? null,
        entityId: entry.entityId ?? null,
        changes: entry.changes,
        ip: entry.client?.ip ?? null,
        userAgent: entry.client?.userAgent ?? null,
        requestId: entry.client?.requestId ?? null,
      },
    });
  }
}

@Global()
@Module({
  providers: [AuditService, AuditQueryService],
  exports: [AuditService, AuditQueryService],
})
export class AuditModule {}
