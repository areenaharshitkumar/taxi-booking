import { Injectable, Logger } from '@nestjs/common';
import { type Db, PrismaService } from '../prisma/prisma.service';
import { currentTenant } from './tenant-context';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A developer error: tenant data was requested where no tenant was resolved. Answered as a plain 500. */
export class TenantContextMissingError extends Error {
  constructor() {
    super('TENANT_CONTEXT_MISSING: tenant data was requested outside a tenant context');
    this.name = 'TenantContextMissingError';
  }
}

export interface TenantTransactionOptions {
  /** Prisma's interactive transaction timeout in ms (default 5000). */
  timeout?: number;
}

/**
 * The ONLY way tenant code reaches the database (ADR-0013, 07 §3 L5–L6).
 *
 * `transaction(fn)` opens a transaction as the restricted role taxi_app and first runs
 *   SELECT set_config('app.tenant_id', <tenant of the current request>, true)
 * so PostgreSQL Row Level Security limits every statement inside `fn` to that one tenant.
 *   - The tenant comes from the request context (host / X-Tenant, resolved on the server). Callers cannot pass one.
 *   - `true` = transaction-local: the setting ends with the transaction and never leaks to the next
 *     request on the same pooled connection.
 *   - No tenant in context → TenantContextMissingError (fail closed). Even if this check were removed,
 *     RLS would return zero rows.
 */
@Injectable()
export class TenantDb {
  private readonly logger = new Logger('TenantDb');

  constructor(private readonly prisma: PrismaService) {}

  /** The current tenant's id, or an error if there is none. */
  tenantId(): string {
    const tenant = currentTenant();
    if (!tenant) throw new TenantContextMissingError();
    return tenant.id;
  }

  async transaction<T>(
    fn: (tx: Db) => Promise<T>,
    options: TenantTransactionOptions = {},
  ): Promise<T> {
    const tenantId = this.tenantId();
    // Defence in depth: the id comes from our own database, but never put anything unexpected in the setting.
    if (!UUID.test(tenantId)) {
      this.logger.error('Refused a tenant transaction: tenant id is not a UUID');
      throw new TenantContextMissingError();
    }
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        return fn(tx);
      },
      { timeout: options.timeout ?? 5000 },
    );
  }
}
