import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../src/generated/prisma/client';
import { createPrismaClient, PrismaService } from '../src/prisma/prisma.service';
import { runAsTenant } from '../src/tenancy/tenant-context';
import { TenantContextMissingError, TenantDb } from '../src/tenancy/tenant-db.service';
import { TenantResolverService } from '../src/tenancy/tenant-resolver.service';
import { asTenant } from './helpers/db-roles';
import { createTestApp, type TestContext } from './helpers/test-app';

/**
 * DATABASE-LEVEL tenant isolation (07 §17 T12, T13, T14 and the role rules of ADR-0013).
 * These tests talk to PostgreSQL directly as the same roles the API uses, so they prove that isolation
 * holds even if the application code had a bug. Tables are discovered from the database catalogue,
 * so a table added later is tested automatically.
 */

/** Tables that every Phase 8 database must have under RLS (more are found automatically). */
const KNOWN_TENANT_TABLES = [
  'audit_logs',
  'auth_sessions',
  'auth_tokens',
  'customers',
  'driver_unavailability',
  'drivers',
  'local_packages',
  'pricing_rule_versions',
  'pricing_rules',
  'pricing_settings_versions',
  'refresh_tokens',
  'role_permissions',
  'roles',
  'route_distances',
  'subscription_notices',
  'subscription_payments',
  'support_sessions',
  'tax_config_versions',
  'tenant_domains',
  'tenant_feature_overrides',
  'tenant_limit_overrides',
  'tenant_module_overrides',
  'tenant_pages',
  'tenant_payment_details',
  'tenant_settings',
  'tenant_subscriptions',
  'user_roles',
  'users',
  'vehicle_categories',
  'vehicle_documents',
  'vehicles',
];

/** Tables WITHOUT RLS that the API roles may touch: catalogues and platform-only tables. */
const NO_RLS_ALLOWED: Record<string, string[]> = {
  taxi_app: ['modules', 'permissions', 'platform_feature_flags'],
  taxi_platform: [
    'modules',
    'permissions',
    'platform_feature_flags',
    'platform_admins',
    'platform_admin_recovery_codes',
    'platform_settings',
    'platform_job_runs',
  ],
};

const DENIED = /row-level security|permission denied/i;
/** refresh_tokens: its trigger looks up the session first, and cannot see another tenant's session. */
const INSERT_DENIED = /row-level security|permission denied|unknown session/i;
/** The trigger raises a foreign_key_violation; Prisma's client reports it as a foreign key error. */
const SESSION_NOT_VISIBLE = /unknown session|foreign key constraint/i;

/** quote_ident for names that come from the catalogue. */
const ident = (name: string): string => `"${name.replace(/"/g, '""')}"`;

describe('Row Level Security and database roles (T12, T13, T14)', () => {
  let ctx: TestContext;
  /** taxi_app: the role of all tenant code in the API. */
  let appDb: PrismaClient;
  /** taxi_platform: tenant lookup and Super Admin only. */
  let platformDb: PrismaClient;
  let tenantTables: string[];
  let A: string;
  let B: string;

  /** Rows per tenant, counted as the table owner (who bypasses RLS). */
  async function ownerCount(table: string, tenantId: string): Promise<number> {
    const [row] = await ctx.db.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM ${ident(table)} WHERE tenant_id = $1::uuid`,
      tenantId,
    );
    return Number(row!.n);
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    appDb = createPrismaClient(process.env.DATABASE_URL!);
    platformDb = createPrismaClient(process.env.PLATFORM_DATABASE_URL!);
    A = ctx.seed.tenants.bareilly.id;
    B = ctx.seed.tenants.demo2.id;

    const rows = await ctx.db.$queryRaw<{ table_name: string }[]>`
      SELECT c.table_name FROM information_schema.columns c
        JOIN information_schema.tables t
          ON t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'
       ORDER BY 1`;
    tenantTables = rows.map((r) => r.table_name);

    // Make sure EVERY tenant table has rows for BOTH tenants, so "0 rows" really means "blocked".
    // Written as the table owner (seed role), like the demo seed.
    for (const [tenantId, users] of [
      [A, ctx.seed.tenants.bareilly.users],
      [B, ctx.seed.tenants.demo2.users],
    ] as const) {
      await ctx.db.authSession.create({
        data: {
          tenantId,
          userId: users.owner,
          refreshTokens: {
            create: { tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) },
          },
        },
      });
      await ctx.db.authToken.create({
        data: {
          tenantId,
          userId: users.customer,
          purpose: 'VERIFY_EMAIL',
          tokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      });
      await ctx.db.auditLog.create({
        data: { tenantId, action: 'test.seed', actorType: 'SYSTEM' },
      });
      await ctx.db.tenantFeatureOverride.create({
        data: { tenantId, key: 'sms', enabled: false, reason: 'isolation test row' },
      });
      // Phase 5 tables (the subscription itself comes from the seed).
      const subscription = await ctx.db.tenantSubscription.findUniqueOrThrow({
        where: { tenantId },
      });
      await ctx.db.subscriptionPayment.create({
        data: {
          tenantId,
          subscriptionId: subscription.id,
          amount: '999.00',
          method: 'UPI',
          paidOn: new Date('2026-12-01T00:00:00Z'),
          recordedByAdminId: ctx.seed.superAdminId,
        },
      });
      await ctx.db.subscriptionNotice.create({
        data: {
          tenantId,
          subscriptionId: subscription.id,
          kind: 'REMINDER',
          refDate: new Date('2026-12-31T00:00:00Z'),
          daysBefore: 7,
        },
      });
      await ctx.db.tenantModuleOverride.create({
        data: { tenantId, moduleKey: 'notifications', enabled: true, reason: 'isolation test row' },
      });
      await ctx.db.tenantLimitOverride.create({
        data: { tenantId, limitKey: 'VEHICLES', maxValue: 3, reason: 'isolation test row' },
      });
      await ctx.db.supportSession.create({
        data: {
          tenantId,
          platformAdminId: ctx.seed.superAdminId,
          adminName: 'Demo Super Admin',
          reason: 'isolation test support session',
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      });
      // Phase 6 tables (customers come from the seed).
      await ctx.db.tenantPage.create({
        data: { tenantId, slug: 'TERMS', title: 'Terms', body: 'isolation test page' },
      });
      await ctx.db.tenantPaymentDetails.create({
        data: { tenantId, upiId: 'isolation.test@okbank' },
      });
      // Phase 7 tables (also filled by the demo seed; these rows make the test independent of it).
      const category = await ctx.db.vehicleCategory.create({
        data: { tenantId, name: 'Isolation test category', seats: 4 },
      });
      const vehicle = await ctx.db.vehicle.create({
        data: {
          tenantId,
          vehicleCategoryId: category.id,
          registrationNo: 'ISO0001',
          makeModel: 'Isolation test car',
          seatingCapacity: 4,
        },
      });
      await ctx.db.vehicleDocument.create({
        data: {
          tenantId,
          vehicleId: vehicle.id,
          docType: 'PUC',
          expiryDate: new Date('2027-06-30T00:00:00Z'),
        },
      });
      const driver = await ctx.db.driver.create({
        data: {
          tenantId,
          name: 'Isolation Test Driver',
          mobile: '+917000000099',
          licenceNo: 'ISO000000001',
          licenceExpiry: new Date('2030-01-01T00:00:00Z'),
        },
      });
      await ctx.db.driverUnavailability.create({
        data: {
          tenantId,
          driverId: driver.id,
          startsOn: new Date('2027-03-01T00:00:00Z'),
          endsOn: new Date('2027-03-02T00:00:00Z'),
        },
      });
      // Phase 8 tables (also filled by the demo seed; these rows make the test independent of it).
      const rule = await ctx.db.pricingRule.create({
        data: { tenantId, vehicleCategoryId: category.id, tripType: 'LOCAL' },
      });
      const ruleVersion = await ctx.db.pricingRuleVersion.create({
        data: { tenantId, pricingRuleId: rule.id, versionNo: 1, extraKmRate: '12.00' },
      });
      await ctx.db.localPackage.create({
        data: {
          tenantId,
          pricingRuleVersionId: ruleVersion.id,
          name: 'Isolation test package',
          includedHours: 8,
          includedKm: 80,
          price: '2200.00',
        },
      });
      await ctx.db.pricingSettingsVersion.create({ data: { tenantId, versionNo: 99 } });
      await ctx.db.taxConfigVersion.create({
        data: { tenantId, versionNo: 99, taxableLineTypes: ['BASE_KM'] },
      });
      await ctx.db.routeDistance.create({
        data: {
          tenantId,
          fromCity: 'Isolation From',
          toCity: 'Isolation To',
          distanceKm: '10.0',
          durationMinutes: 20,
        },
      });
    }
    // Platform rows (no tenant) in the shared tables.
    await ctx.db.authSession.create({
      data: {
        platformAdminId: ctx.seed.superAdminId,
        refreshTokens: {
          create: { tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) },
        },
      },
    });
    await ctx.db.auditLog.create({ data: { action: 'test.platform', actorType: 'SYSTEM' } });
  });

  afterAll(async () => {
    await appDb.$disconnect();
    await platformDb.$disconnect();
    await ctx.close();
  });

  describe('catalogue checks (protect future tables too)', () => {
    it('finds every known tenant table, and each one has rows for both test tenants', async () => {
      expect(tenantTables).toEqual(expect.arrayContaining(KNOWN_TENANT_TABLES));
      for (const table of tenantTables) {
        expect([table, await ownerCount(table, A)]).not.toEqual([table, 0]);
        expect([table, await ownerCount(table, B)]).not.toEqual([table, 0]);
      }
    });

    it('every table with a tenant_id column has FORCED row level security and a taxi_app policy', async () => {
      const rows = await ctx.db.$queryRaw<
        { relname: string; rls: boolean; forced: boolean; app_policies: bigint }[]
      >`
        SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
               (SELECT count(*) FROM pg_policies p
                 WHERE p.schemaname = 'public' AND p.tablename = c.relname
                   AND 'taxi_app' = ANY (p.roles)) AS app_policies
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = ANY (${[...tenantTables, 'tenants']})`;
      expect(rows).toHaveLength(tenantTables.length + 1);
      for (const row of rows) {
        expect({ table: row.relname, rls: row.rls, forced: row.forced }).toEqual({
          table: row.relname,
          rls: true,
          forced: true,
        });
        expect([row.relname, Number(row.app_policies)]).not.toEqual([row.relname, 0]);
      }
    });

    it('policies use the transaction setting through current_tenant_id(), never a role bypass', async () => {
      const policies = await ctx.db.$queryRaw<{ tablename: string; qual: string | null }[]>`
        SELECT tablename, qual FROM pg_policies
         WHERE schemaname = 'public' AND 'taxi_app' = ANY (roles)`;
      for (const policy of policies) {
        expect([policy.tablename, policy.qual]).toEqual([
          policy.tablename,
          expect.stringMatching(/= current_tenant_id\(\)/),
        ]);
      }
    });

    it.each(Object.keys(NO_RLS_ALLOWED))(
      '%s can reach no table without RLS except its allow-list',
      async (role) => {
        const rows = await ctx.db.$queryRawUnsafe<{ relname: string }[]>(
          `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
              AND has_table_privilege($1, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
            ORDER BY 1`,
          role,
        );
        expect(rows.map((r) => r.relname).sort()).toEqual([...NO_RLS_ALLOWED[role]!].sort());
      },
    );

    it('the API roles are not superusers and cannot bypass RLS; no SECURITY DEFINER functions exist', async () => {
      const roles = await ctx.db.$queryRaw<
        { rolname: string; rolsuper: boolean; rolbypassrls: boolean; rolcreaterole: boolean }[]
      >`
        SELECT rolname, rolsuper, rolbypassrls, rolcreaterole FROM pg_roles
         WHERE rolname IN ('taxi_app', 'taxi_platform', 'taxi_migrator') ORDER BY rolname`;
      expect(roles).toEqual([
        { rolname: 'taxi_app', rolsuper: false, rolbypassrls: false, rolcreaterole: false },
        // Owner of the tables (could switch RLS off anyway); never used by the running API.
        { rolname: 'taxi_migrator', rolsuper: false, rolbypassrls: true, rolcreaterole: false },
        { rolname: 'taxi_platform', rolsuper: false, rolbypassrls: false, rolcreaterole: false },
      ]);
      const definers = await ctx.db.$queryRaw<{ proname: string }[]>`
        SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.prosecdef`;
      expect(definers).toEqual([]);
    });
  });

  describe('T13: no tenant context → zero rows from every tenant table', () => {
    it('no setting at all', async () => {
      for (const table of tenantTables) {
        const [row] = await asTenant(appDb, null, (tx) =>
          tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM ${ident(table)}`),
        );
        expect([table, Number(row!.n)]).toEqual([table, 0]);
      }
    });

    it('an empty setting (what a pooled connection shows after an earlier tenant transaction)', async () => {
      for (const table of tenantTables) {
        const [row] = await appDb.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('app.tenant_id', '', true)`;
          return tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM ${ident(table)}`);
        });
        expect([table, Number(row!.n)]).toEqual([table, 0]);
      }
    });

    it('the tenants table shows nothing without context, and only its own row with context', async () => {
      await expect(asTenant(appDb, null, (tx) => tx.tenant.count())).resolves.toBe(0);
      const visible = await asTenant(appDb, A, (tx) =>
        tx.tenant.findMany({ select: { id: true } }),
      );
      expect(visible).toEqual([{ id: A }]);
    });

    it('a company can rename only itself, and change nothing but its display and legal name (Phase 6)', async () => {
      const renamed = await asTenant(appDb, A, (tx) =>
        tx.tenant.update({
          where: { id: A },
          data: { displayName: 'Renamed by A', legalName: 'A Legal Pvt Ltd' },
          select: { displayName: true },
        }),
      );
      expect(renamed.displayName).toBe('Renamed by A');
      // Another company's row is invisible: nothing to update.
      await expect(
        asTenant(appDb, A, (tx) =>
          tx.tenant.updateMany({ where: { id: B }, data: { displayName: 'Hijacked' } }),
        ),
      ).resolves.toEqual({ count: 0 });
      for (const data of [{ slug: 'renamed-a' }, { status: 'SUSPENDED' as const }]) {
        await expect(
          asTenant(appDb, A, (tx) => tx.tenant.update({ where: { id: A }, data })),
        ).rejects.toThrow(/permission denied/i);
      }
      await expect(
        asTenant(appDb, A, (tx) => tx.tenant.deleteMany({ where: { id: A } })),
      ).rejects.toThrow(/permission denied/i);
      const b = await ctx.db.tenant.findUniqueOrThrow({ where: { id: B } });
      expect(b.displayName).not.toBe('Hijacked');
    });

    it('the setting never leaks to the next transaction on a pooled connection', async () => {
      const prisma = ctx.app.get(PrismaService);
      for (let i = 0; i < 20; i += 1) {
        await asTenant(prisma, i % 2 ? A : B, (tx) => tx.user.count());
        // Straight after, on the same pool, without a tenant transaction:
        await expect(prisma.user.count()).resolves.toBe(0);
      }
    });
  });

  describe('T12: with tenant A in context, tenant B rows can never be read or changed', () => {
    it('SELECT: A sees exactly its own rows and none of B', async () => {
      for (const table of tenantTables) {
        const [rows] = await asTenant(appDb, A, (tx) =>
          tx.$queryRawUnsafe<{ total: bigint; of_b: bigint }[]>(
            `SELECT count(*) AS total, count(*) FILTER (WHERE tenant_id = $1::uuid) AS of_b
               FROM ${ident(table)}`,
            B,
          ),
        );
        expect([table, Number(rows!.of_b)]).toEqual([table, 0]);
        expect([table, Number(rows!.total)]).toEqual([table, await ownerCount(table, A)]);
      }
    });

    it('UPDATE and DELETE of B rows change nothing (0 rows or permission denied), checked as owner', async () => {
      for (const table of tenantTables) {
        const before = await ownerCount(table, B);
        for (const sql of [
          `UPDATE ${ident(table)} SET tenant_id = tenant_id WHERE tenant_id = $1::uuid`,
          `DELETE FROM ${ident(table)} WHERE tenant_id = $1::uuid`,
        ]) {
          const outcome = await asTenant(appDb, A, (tx) => tx.$executeRawUnsafe(sql, B)).catch(
            (error: Error) => error,
          );
          if (outcome instanceof Error)
            expect([table, outcome.message]).toEqual([table, expect.stringMatching(DENIED)]);
          else expect([table, outcome]).toEqual([table, 0]);
        }
        expect([table, await ownerCount(table, B)]).toEqual([table, before]);
      }
    });

    it('INSERT of a row belonging to B is refused (a copy of a real B row)', async () => {
      for (const table of tenantTables) {
        const [sample] = await ctx.db.$queryRawUnsafe<{ row: Record<string, unknown> }[]>(
          `SELECT to_jsonb(t) AS row FROM ${ident(table)} t WHERE tenant_id = $1::uuid LIMIT 1`,
          B,
        );
        const before = await ownerCount(table, B);
        await expect(
          asTenant(appDb, A, (tx) =>
            tx.$executeRawUnsafe(
              `INSERT INTO ${ident(table)} SELECT * FROM jsonb_populate_record(NULL::${ident(table)}, $1::jsonb)`,
              JSON.stringify(sample!.row),
            ),
          ),
        ).rejects.toThrow(INSERT_DENIED);
        expect([table, await ownerCount(table, B)]).toEqual([table, before]);
      }
    });

    it('moving one of A’s own rows over to B never works', async () => {
      for (const table of tenantTables) {
        const before = { a: await ownerCount(table, A), b: await ownerCount(table, B) };
        const outcome = await asTenant(appDb, A, (tx) =>
          tx.$executeRawUnsafe(
            `UPDATE ${ident(table)} SET tenant_id = $1::uuid WHERE tenant_id = $2::uuid`,
            B,
            A,
          ),
        ).catch((error: Error) => error);
        if (table === 'refresh_tokens') {
          // Its trigger copies tenant_id from the session again, so the row simply stays with A.
          expect(outcome).not.toBeInstanceOf(Error);
        } else {
          expect([
            table,
            outcome instanceof Error ? outcome.message : `updated ${String(outcome)}`,
          ]).toEqual([table, expect.stringMatching(DENIED)]);
        }
        expect([table, await ownerCount(table, A), await ownerCount(table, B)]).toEqual([
          table,
          before.a,
          before.b,
        ]);
      }
    });

    it('T4: a row of A can never point at a row of B', async () => {
      const bSession = await ctx.db.authSession.findFirstOrThrow({ where: { tenantId: B } });
      // A refresh token for B's session: the trigger cannot even see the session.
      await expect(
        asTenant(appDb, A, (tx) =>
          tx.refreshToken.create({
            data: { sessionId: bSession.id, tokenHash: randomUUID(), expiresAt: new Date() },
          }),
        ),
      ).rejects.toThrow(SESSION_NOT_VISIBLE);
      // A's user with B's role: composite foreign key.
      const bRole = await ctx.db.role.findFirstOrThrow({ where: { tenantId: B, key: 'owner' } });
      await expect(
        asTenant(appDb, A, (tx) =>
          tx.userRole.create({
            data: {
              tenantId: A,
              userId: ctx.seed.tenants.bareilly.users.booking_staff,
              roleId: bRole.id,
            },
          }),
        ),
      ).rejects.toThrow(/foreign key/i);
    });

    it('the tenant id in a refresh token is always copied from its session (the app cannot choose it)', async () => {
      const aSession = await ctx.db.authSession.findFirstOrThrow({ where: { tenantId: A } });
      const created = await asTenant(appDb, A, (tx) =>
        tx.refreshToken.create({
          data: {
            sessionId: aSession.id,
            tenantId: B, // ignored: the trigger overwrites it
            tokenHash: randomUUID(),
            expiresAt: new Date(),
          },
          select: { tenantId: true },
        }),
      );
      expect(created.tenantId).toBe(A);
    });

    it('the app role has no access at all to Super Admin tables', async () => {
      await expect(asTenant(appDb, A, (tx) => tx.platformAdmin.count())).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        asTenant(appDb, A, (tx) => tx.platformAdminRecoveryCode.count()),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        asTenant(appDb, A, (tx) =>
          tx.tenant.update({ where: { id: A }, data: { status: 'ACTIVE' } }),
        ),
      ).rejects.toThrow(/permission denied/i);
      // Feature switches and overrides are read-only for tenants (the Super Admin sets them).
      await expect(
        asTenant(appDb, A, (tx) =>
          tx.platformFeatureFlag.update({ where: { key: 'sms' }, data: { enabled: true } }),
        ),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        asTenant(appDb, A, (tx) =>
          tx.tenantFeatureOverride.updateMany({ data: { enabled: true } }),
        ),
      ).rejects.toThrow(/permission denied/i);
      // A company can never change its own plan, subscription, payments or overrides (Phase 5).
      for (const attempt of [
        () =>
          asTenant(appDb, A, (tx) =>
            tx.tenantSubscription.updateMany({ data: { status: 'ACTIVE' } }),
          ),
        () =>
          asTenant(appDb, A, (tx) =>
            tx.subscriptionPlan.updateMany({ data: { priceMonthly: '1' } }),
          ),
        () => asTenant(appDb, A, (tx) => tx.planModule.deleteMany({})),
        () => asTenant(appDb, A, (tx) => tx.subscriptionPayment.deleteMany({})),
        () =>
          asTenant(appDb, A, (tx) =>
            tx.tenantModuleOverride.create({
              data: { tenantId: A, moduleKey: 'audit', enabled: true, reason: 'self-service' },
            }),
          ),
        () =>
          asTenant(appDb, A, (tx) =>
            tx.supportSession.updateMany({ data: { endedAt: new Date() } }),
          ),
        () => asTenant(appDb, A, (tx) => tx.platformSettings.count()),
        () => asTenant(appDb, A, (tx) => tx.platformJobRun.count()),
      ]) {
        await expect(attempt()).rejects.toThrow(/permission denied/i);
      }
    });

    it('a company sees only the plan it is on, never other plans (custom plans stay private)', async () => {
      const custom = await ctx.db.subscriptionPlan.create({
        data: {
          name: 'Custom deal for B',
          priceMonthly: '1.00',
          priceYearly: '10.00',
          modules: { create: [{ moduleKey: 'company' }] },
        },
      });
      await ctx.db.tenantSubscription.update({
        where: { tenantId: B },
        data: { planId: custom.id },
      });
      try {
        const aPlanId = (
          await ctx.db.tenantSubscription.findUniqueOrThrow({ where: { tenantId: A } })
        ).planId;
        const seenByA = await asTenant(appDb, A, (tx) =>
          tx.subscriptionPlan.findMany({ select: { id: true } }),
        );
        expect(seenByA).toEqual([{ id: aPlanId }]);
        const modulesSeenByA = await asTenant(appDb, A, (tx) =>
          tx.planModule.findMany({ select: { planId: true } }),
        );
        expect(new Set(modulesSeenByA.map((m) => m.planId))).toEqual(new Set([aPlanId]));
        const seenByB = await asTenant(appDb, B, (tx) =>
          tx.subscriptionPlan.findMany({ select: { id: true } }),
        );
        expect(seenByB).toEqual([{ id: custom.id }]);
        await expect(asTenant(appDb, null, (tx) => tx.subscriptionPlan.count())).resolves.toBe(0);
        await expect(asTenant(appDb, null, (tx) => tx.planModule.count())).resolves.toBe(0);
      } finally {
        await ctx.db.tenantSubscription.update({
          where: { tenantId: B },
          data: { planId: ctx.seed.plans.Lite },
        });
      }
    });
  });

  describe('the platform role sees platform rows only', () => {
    it('cannot read users, roles, settings, customers, pages, payment details, fleet or drivers at all', async () => {
      for (const query of [
        () => platformDb.user.count(),
        () => platformDb.role.count(),
        () => platformDb.userRole.count(),
        () => platformDb.authToken.count(),
        () => platformDb.tenantSettings.count(),
        () => platformDb.rolePermission.count(),
        () => platformDb.customer.count(),
        () => platformDb.tenantPage.count(),
        () => platformDb.tenantPaymentDetails.count(),
        () => platformDb.vehicleCategory.count(),
        () => platformDb.vehicle.count(),
        () => platformDb.vehicleDocument.count(),
        () => platformDb.driver.count(),
        () => platformDb.driverUnavailability.count(),
      ]) {
        await expect(query()).rejects.toThrow(/permission denied/i);
      }
    });

    it('in shared tables sees only rows without a tenant, even if a tenant setting is present', async () => {
      const sessions = await asTenant(platformDb, A, (tx) =>
        tx.authSession.findMany({ select: { tenantId: true } }),
      );
      expect(sessions.length).toBeGreaterThan(0);
      expect(sessions.every((s) => s.tenantId === null)).toBe(true);
      const tokens = await platformDb.refreshToken.findMany({ select: { tenantId: true } });
      expect(tokens.length).toBeGreaterThan(0);
      expect(tokens.every((t) => t.tenantId === null)).toBe(true);
      const audit = await platformDb.auditLog.findMany({ select: { tenantId: true } });
      expect(audit.every((a) => a.tenantId === null)).toBe(true);
    });

    it('cannot create a session for a tenant, nor attach a token to a tenant session', async () => {
      await expect(
        platformDb.authSession.create({
          data: { tenantId: A, userId: ctx.seed.tenants.bareilly.users.owner },
        }),
      ).rejects.toThrow(DENIED);
      const aSession = await ctx.db.authSession.findFirstOrThrow({ where: { tenantId: A } });
      await expect(
        platformDb.refreshToken.create({
          data: { sessionId: aSession.id, tokenHash: randomUUID(), expiresAt: new Date() },
        }),
      ).rejects.toThrow(SESSION_NOT_VISIBLE);
    });

    it('can create and edit companies and their addresses (Super Admin), but never delete them', async () => {
      await expect(platformDb.tenant.count()).resolves.toBeGreaterThanOrEqual(2);
      await expect(platformDb.tenantDomain.count()).resolves.toBeGreaterThanOrEqual(2);
      const name = (await ctx.db.tenant.findUniqueOrThrow({ where: { id: A } })).displayName;
      await platformDb.tenant.update({ where: { id: A }, data: { displayName: name } });
      await expect(platformDb.tenant.delete({ where: { id: A } })).rejects.toThrow(
        /permission denied/i,
      );
      await expect(platformDb.tenantDomain.deleteMany({ where: { tenantId: A } })).rejects.toThrow(
        /permission denied/i,
      );
    });

    it('manages plans, subscriptions, overrides and support sessions; payments are append-only', async () => {
      // Platform data about companies: visible for all companies (the Super Admin needs the full list).
      const subscriptions = await platformDb.tenantSubscription.findMany({
        select: { tenantId: true },
      });
      expect(new Set(subscriptions.map((s) => s.tenantId))).toEqual(new Set([A, B]));
      await expect(platformDb.subscriptionPayment.count()).resolves.toBeGreaterThanOrEqual(2);
      await expect(platformDb.tenantFeatureOverride.count()).resolves.toBeGreaterThanOrEqual(2);
      await expect(platformDb.supportSession.count()).resolves.toBeGreaterThanOrEqual(2);
      await expect(platformDb.platformSettings.count()).resolves.toBe(1);
      await expect(
        platformDb.subscriptionPayment.updateMany({ data: { amount: '1.00' } }),
      ).rejects.toThrow(/permission denied/i);
      await expect(platformDb.subscriptionPayment.deleteMany({})).rejects.toThrow(
        /permission denied/i,
      );
      await expect(platformDb.subscriptionPlan.deleteMany({})).rejects.toThrow(
        /permission denied/i,
      );
    });
  });

  describe('T14: work outside a web request (jobs, scripts) is scoped the same way', () => {
    it('a job for tenant A cannot load tenant B data; without a tenant it refuses to run', async () => {
      const db = ctx.app.get(TenantDb);
      const resolver = ctx.app.get(TenantResolverService);
      const { tenant: tenantA } = await resolver.resolveRequest({
        hostname: 'bareilly.localhost',
        get: () => undefined,
      } as never);
      const bUser = ctx.seed.tenants.demo2.users.owner;
      const found = await runAsTenant(tenantA!, () =>
        db.transaction((tx) => tx.user.findUnique({ where: { id: bUser } })),
      );
      expect(found).toBeNull();
      await expect(db.transaction((tx) => tx.user.count())).rejects.toThrow(
        TenantContextMissingError,
      );
    });

    it('parallel jobs for different tenants never see each other’s rows', async () => {
      const db = ctx.app.get(TenantDb);
      const resolver = ctx.app.get(TenantResolverService);
      const tenantOf = async (host: string) =>
        (await resolver.resolveRequest({ hostname: host, get: () => undefined } as never)).tenant!;
      const [tA, tB] = await Promise.all([
        tenantOf('bareilly.localhost'),
        tenantOf('demo2.localhost'),
      ]);
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) => {
          const tenant = i % 2 ? tA : tB;
          return runAsTenant(tenant, async () => {
            const users = await db.transaction((tx) =>
              tx.user.findMany({ select: { tenantId: true } }),
            );
            return { expected: tenant.id, seen: [...new Set(users.map((u) => u.tenantId))] };
          });
        }),
      );
      for (const result of results) expect(result.seen).toEqual([result.expected]);
    });
  });
});
