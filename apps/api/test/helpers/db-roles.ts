import type { Db } from '../../src/prisma/prisma.service';
import type { PrismaClient } from '../../src/generated/prisma/client';

/**
 * Runs `fn` in ONE transaction as the given client's role with app.tenant_id set to `tenantId`
 * (exactly what TenantDb does for the API). Pass null to run without any tenant context.
 */
export function asTenant<T>(
  client: PrismaClient,
  tenantId: string | null,
  fn: (tx: Db) => Promise<T>,
): Promise<T> {
  return client.$transaction(async (tx) => {
    if (tenantId !== null) {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    }
    return fn(tx);
  });
}
