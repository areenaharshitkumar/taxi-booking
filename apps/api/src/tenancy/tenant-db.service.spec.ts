import type { PrismaService } from '../prisma/prisma.service';
import { effectiveFeature } from './feature-flags.service';
import { runAsTenant, runWithTenancy, type ResolvedTenant } from './tenant-context';
import { TenantContextMissingError, TenantDb } from './tenant-db.service';

const tenant = (id: string): ResolvedTenant => ({
  id,
  slug: 'bareilly',
  displayName: 'Demo',
  status: 'ACTIVE',
  primaryHost: 'bareilly.localhost',
});
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

/** A fake Prisma client that records the raw SQL parameters of each transaction. */
function fakePrisma() {
  const settings: unknown[][] = [];
  const prisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
          settings.push([strings.join('?'), ...values]);
          return Promise.resolve([]);
        },
      };
      return fn(tx);
    },
  } as unknown as PrismaService;
  return { prisma, settings };
}

describe('TenantDb (tenant-scoped database access)', () => {
  it('refuses to run without a tenant context (fail closed)', async () => {
    const { prisma, settings } = fakePrisma();
    const db = new TenantDb(prisma);
    await expect(db.transaction(() => Promise.resolve(1))).rejects.toThrow(
      TenantContextMissingError,
    );
    expect(() => db.tenantId()).toThrow(TenantContextMissingError);
    // Admin host / API host without X-Tenant: context exists but has no tenant.
    await expect(
      runWithTenancy({ hostKind: 'admin', tenant: null, source: null }, () =>
        db.transaction(() => Promise.resolve(1)),
      ),
    ).rejects.toThrow(TenantContextMissingError);
    expect(settings).toHaveLength(0);
  });

  it('sets app.tenant_id (transaction-local) to the context tenant before running the work', async () => {
    const { prisma, settings } = fakePrisma();
    const db = new TenantDb(prisma);
    const result = await runAsTenant(tenant(A), () => db.transaction(() => Promise.resolve('ok')));
    expect(result).toBe('ok');
    expect(settings).toEqual([["SELECT set_config('app.tenant_id', ?, true)", A]]);
  });

  it('keeps parallel requests apart: each transaction gets its own tenant', async () => {
    const { prisma, settings } = fakePrisma();
    const db = new TenantDb(prisma);
    const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
    await Promise.all([
      runAsTenant(tenant(A), async () => {
        await pause();
        await db.transaction(() => Promise.resolve());
      }),
      runAsTenant(tenant(B), async () => {
        await db.transaction(() => Promise.resolve());
        await pause();
        await db.transaction(() => Promise.resolve());
      }),
    ]);
    expect(settings.map((s) => s[1]).sort()).toEqual([A, B, B].sort());
  });

  it('refuses a tenant id that is not a UUID', async () => {
    const { prisma, settings } = fakePrisma();
    const db = new TenantDb(prisma);
    await expect(
      runAsTenant(tenant("x'; DROP TABLE users; --"), () =>
        db.transaction(() => Promise.resolve()),
      ),
    ).rejects.toThrow(TenantContextMissingError);
    expect(settings).toHaveLength(0);
  });
});

describe('feature flag rule', () => {
  it('a feature is on only if the platform switch is on and the tenant is not switched off', () => {
    expect(effectiveFeature(false, true)).toBe(false); // tenant cannot enable what the platform has not
    expect(effectiveFeature(undefined, null)).toBe(false); // unknown flag → off
    expect(effectiveFeature(true, null)).toBe(true);
    expect(effectiveFeature(true, undefined)).toBe(true);
    expect(effectiveFeature(true, false)).toBe(false);
    expect(effectiveFeature(true, true)).toBe(true);
  });
});
