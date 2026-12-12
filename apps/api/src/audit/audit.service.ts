import { Global, Injectable, Module } from '@nestjs/common';
import type { ClientInfo } from '../common/request-context';
import type { ActorType } from '../generated/prisma/enums';
import type { Prisma } from '../generated/prisma/client';
import { type Db, PrismaService } from '../prisma/prisma.service';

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
  | 'platform.recovery_codes.regenerated';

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

/** Append-only audit log. The database role cannot update or delete these rows. */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Pass a transaction client to write the entry atomically with the change it describes. */
  async record(entry: AuditEntry, db: Db = this.prisma): Promise<void> {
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
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
