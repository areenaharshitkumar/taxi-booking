import {
  CORE_MODULES,
  DEFAULT_ROLE_PERMISSIONS,
  FEATURE_FLAGS,
  MODULES,
  PERMISSIONS,
  RESERVED_SUBDOMAINS,
  SYSTEM_ROLE_KEYS,
} from '@taxi/shared';
import type { PrismaClient } from '../src/generated/prisma/client';
import { createPrismaClient } from '../src/prisma/prisma.service';
import { asTenant } from './helpers/db-roles';
import { seedDemoData } from '../src/seed/demo-data';
import { createTestApp, type TestContext } from './helpers/test-app';

/**
 * Database-level guarantees (not just application checks): the catalogue, the restricted rights of the
 * app role (taxi_app), CHECK constraints and tenant-safe composite foreign keys.
 */
describe('database', () => {
  let ctx: TestContext;
  /** Connected as taxi_app, exactly like the running API. */
  let appDb: PrismaClient;

  beforeAll(async () => {
    ctx = await createTestApp();
    appDb = createPrismaClient(process.env.DATABASE_URL!);
  });

  afterAll(async () => {
    await appDb.$disconnect();
    await ctx.close();
  });

  it('the app connects as the restricted role, which is not a superuser and cannot bypass RLS', async () => {
    const [role] = await appDb.$queryRaw<
      { current_user: string; rolsuper: boolean; rolbypassrls: boolean }[]
    >`
      SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(role).toEqual({ current_user: 'taxi_app', rolsuper: false, rolbypassrls: false });
  });

  it('modules and permissions in the database equal the shared catalogue in code', async () => {
    const byKey = (a: string[], b: string[]) => (a[0]! < b[0]! ? -1 : 1);
    const modules = await ctx.db.module.findMany();
    expect(modules.map((m) => [m.key, m.description]).sort(byKey)).toEqual(
      Object.entries(MODULES).sort(byKey),
    );
    const permissions = await ctx.db.permission.findMany();
    expect(permissions.map((p) => [p.key, p.moduleKey, p.description]).sort(byKey)).toEqual(
      Object.entries(PERMISSIONS)
        .map(([key, value]) => [key, value.module, value.description])
        .sort(byKey),
    );
  });

  it('platform feature switches in the database equal the shared list in code, all OFF', async () => {
    const flags = await ctx.db.platformFeatureFlag.findMany({ orderBy: { key: 'asc' } });
    expect(flags.map((f) => [f.key, f.description, f.enabled])).toEqual(
      Object.entries(FEATURE_FLAGS)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, description]) => [key, description, false]),
    );
  });

  it('every tenant gets the six system roles with the default permission bundles', async () => {
    const tenantId = ctx.seed.tenants.bareilly.id;
    for (const key of SYSTEM_ROLE_KEYS) {
      const role = await ctx.db.role.findUniqueOrThrow({
        where: { tenantId_key: { tenantId, key } },
        include: { permissions: true },
      });
      expect(role.isSystem).toBe(true);
      expect(role.permissions.map((p) => p.permissionKey).sort()).toEqual(
        [...DEFAULT_ROLE_PERMISSIONS[key]].sort(),
      );
    }
  });

  describe('rights of the app role', () => {
    it('can write an audit entry but can never change or delete one (append-only)', async () => {
      const tenantId = ctx.seed.tenants.bareilly.id;
      const entry = await asTenant(appDb, tenantId, (tx) =>
        tx.auditLog.create({ data: { tenantId, action: 'test.entry', actorType: 'SYSTEM' } }),
      );
      await expect(
        asTenant(appDb, tenantId, (tx) =>
          tx.auditLog.update({ where: { id: entry.id }, data: { action: 'changed' } }),
        ),
      ).rejects.toThrow(/permission denied/i);
      await expect(
        asTenant(appDb, tenantId, (tx) => tx.auditLog.delete({ where: { id: entry.id } })),
      ).rejects.toThrow(/permission denied/i);
      await expect(appDb.$executeRawUnsafe('TRUNCATE audit_logs')).rejects.toThrow(
        /permission denied/i,
      );
    });

    it('can read the permission catalogue but not change it', async () => {
      await expect(appDb.permission.count()).resolves.toBeGreaterThan(0);
      await expect(
        appDb.permission.create({
          data: { key: 'evil.grant', moduleKey: 'company', description: 'x' },
        }),
      ).rejects.toThrow(/permission denied/i);
      await expect(appDb.module.deleteMany({})).rejects.toThrow(/permission denied/i);
    });

    it('cannot see the migration history or change table structure', async () => {
      await expect(appDb.$queryRawUnsafe('SELECT * FROM _prisma_migrations')).rejects.toThrow(
        /permission denied/i,
      );
      await expect(
        appDb.$executeRawUnsafe('ALTER TABLE users ADD COLUMN hacked text'),
      ).rejects.toThrow(/must be owner|permission denied/i);
      await expect(appDb.$executeRawUnsafe('CREATE TABLE evil (id int)')).rejects.toThrow(
        /permission denied/i,
      );
    });
  });

  describe('constraints', () => {
    it('a user can never be given a role of another tenant (composite foreign key)', async () => {
      const bareillyUser = ctx.seed.tenants.bareilly.users.booking_staff;
      const demo2Owner = await ctx.db.role.findUniqueOrThrow({
        where: { tenantId_key: { tenantId: ctx.seed.tenants.demo2.id, key: 'owner' } },
      });
      await expect(
        asTenant(appDb, ctx.seed.tenants.bareilly.id, (tx) =>
          tx.userRole.create({
            data: {
              tenantId: ctx.seed.tenants.bareilly.id,
              userId: bareillyUser,
              roleId: demo2Owner.id,
            },
          }),
        ),
      ).rejects.toThrow(/foreign key/i);
    });

    it('emails must be stored lowercase and an ACTIVE user must have a password', async () => {
      const tenantId = ctx.seed.tenants.bareilly.id;
      await expect(
        asTenant(appDb, tenantId, (tx) =>
          tx.user.create({
            data: {
              tenantId,
              email: 'Upper@Case.test',
              name: 'X',
              passwordHash: 'h',
              status: 'ACTIVE',
            },
          }),
        ),
      ).rejects.toThrow(/users_email_lowercase/);
      await expect(
        asTenant(appDb, tenantId, (tx) =>
          tx.user.create({
            data: { tenantId, email: 'nopass@case.test', name: 'X', status: 'ACTIVE' },
          }),
        ),
      ).rejects.toThrow(/users_active_has_password/);
    });

    it('the same email can exist once per tenant, and again in another tenant', async () => {
      const email = 'same.person@example.test';
      const data = { email, name: 'Same Person', status: 'INVITED' as const };
      const create = (tenantId: string) =>
        asTenant(appDb, tenantId, (tx) => tx.user.create({ data: { ...data, tenantId } }));
      await create(ctx.seed.tenants.bareilly.id);
      await expect(create(ctx.seed.tenants.bareilly.id)).rejects.toThrow(/unique/i);
      await expect(create(ctx.seed.tenants.demo2.id)).resolves.toBeDefined();
    });

    it('a session belongs to exactly one subject', async () => {
      await expect(
        asTenant(appDb, ctx.seed.tenants.bareilly.id, (tx) =>
          tx.authSession.create({
            data: {
              tenantId: ctx.seed.tenants.bareilly.id,
              userId: ctx.seed.tenants.bareilly.users.owner,
              platformAdminId: ctx.seed.superAdminId,
            },
          }),
        ),
      ).rejects.toThrow(/auth_sessions_one_subject/);
    });

    it('tenant slugs follow the subdomain rules and can never be a reserved name', async () => {
      // Tenants are created by the platform (Phase 5); the constraint is checked as the table owner here.
      await expect(
        ctx.db.tenant.create({ data: { slug: 'Bad_Slug', displayName: 'X' } }),
      ).rejects.toThrow(/tenants_slug_format/);
      await expect(
        ctx.db.tenant.create({
          data: { slug: 'suspended-co', displayName: 'X', status: 'SUSPENDED' },
        }),
      ).rejects.toThrow(/tenants_suspension_reason/);
      for (const slug of RESERVED_SUBDOMAINS) {
        await expect(ctx.db.tenant.create({ data: { slug, displayName: 'X' } })).rejects.toThrow(
          /tenants_slug_not_reserved|tenants_slug_format/,
        );
      }
    });

    it('settings stay within their allowed ranges and formats', async () => {
      const tenantId = ctx.seed.tenants.bareilly.id;
      const bad: Record<string, unknown>[] = [
        { advancePercent: '100.01' },
        { advancePercent: '-1' },
        { quoteValidityHours: 0 },
        { quoteValidityHours: 721 },
        { minLeadTimeMinutes: -1 },
        { assignmentBufferMinutes: 1441 },
        { brandPrimaryColor: 'red' },
        { brandAccentColor: '#ABCDEF' },
        { tagline: 'two\nlines' },
        { contactPhone: '98765 43210' },
        { contactEmail: 'Upper@Case.test' },
        { locale: 'fr-FR' },
      ];
      for (const data of bad) {
        await expect(
          asTenant(appDb, tenantId, (tx) =>
            tx.tenantSettings.update({ where: { tenantId }, data }),
          ),
        ).rejects.toThrow(/tenant_settings_/);
      }
    });

    it('plans: name, prices, trial days and limits are checked by the database', async () => {
      const base = { priceMonthly: '1.00', priceYearly: '10.00' };
      for (const data of [
        { ...base, name: ' padded ' },
        { ...base, name: 'two\nlines' },
        { ...base, name: 'Negative', priceMonthly: '-1.00' },
        { ...base, name: 'Long trial', trialDays: 91 },
        { ...base, name: 'Bad limit', maxVehicles: -1 },
      ]) {
        await expect(ctx.db.subscriptionPlan.create({ data })).rejects.toThrow(
          /subscription_plans_/,
        );
      }
      await expect(
        ctx.db.subscriptionPlan.create({ data: { ...base, name: 'Basic' } }),
      ).rejects.toThrow(/unique/i);
    });

    it('subscriptions: each status needs its dates; payments must be positive', async () => {
      const tenantId = ctx.seed.tenants.bareilly.id;
      for (const data of [
        { status: 'TRIAL' as const, trialEndsOn: null },
        { status: 'ACTIVE' as const, periodStart: null, periodEnd: null },
        { status: 'PAST_DUE' as const, graceEndsOn: null },
        { status: 'CANCELLED' as const, cancelledAt: null },
        {
          periodStart: new Date('2026-12-10T00:00:00Z'),
          periodEnd: new Date('2026-12-01T00:00:00Z'),
        },
        { graceDays: 61 },
      ]) {
        await expect(
          ctx.db.tenantSubscription.update({ where: { tenantId }, data }),
        ).rejects.toThrow(/tenant_subscriptions_/);
      }
      const subscription = await ctx.db.tenantSubscription.findUniqueOrThrow({
        where: { tenantId },
      });
      await expect(
        ctx.db.subscriptionPayment.create({
          data: {
            tenantId,
            subscriptionId: subscription.id,
            amount: '0.00',
            method: 'CASH',
            paidOn: new Date('2026-12-01T00:00:00Z'),
            recordedByAdminId: ctx.seed.superAdminId,
          },
        }),
      ).rejects.toThrow(/subscription_payments_amount/);
    });

    it('a payment can only belong to a subscription of the same tenant (composite foreign key)', async () => {
      const other = await ctx.db.tenantSubscription.findUniqueOrThrow({
        where: { tenantId: ctx.seed.tenants.demo2.id },
      });
      await expect(
        ctx.db.subscriptionPayment.create({
          data: {
            tenantId: ctx.seed.tenants.bareilly.id,
            subscriptionId: other.id,
            amount: '10.00',
            method: 'UPI',
            paidOn: new Date('2026-12-01T00:00:00Z'),
            recordedByAdminId: ctx.seed.superAdminId,
          },
        }),
      ).rejects.toThrow(/foreign key/i);
    });

    it('core modules can never be switched off for a company; support sessions need a real reason', async () => {
      const tenantId = ctx.seed.tenants.bareilly.id;
      for (const moduleKey of CORE_MODULES) {
        await expect(
          ctx.db.tenantModuleOverride.create({
            data: { tenantId, moduleKey, enabled: false, reason: 'try to remove core' },
          }),
        ).rejects.toThrow(/tenant_module_overrides_core_stays_on/);
      }
      await expect(
        ctx.db.supportSession.create({
          data: {
            tenantId,
            platformAdminId: ctx.seed.superAdminId,
            adminName: 'Admin',
            reason: 'short',
            expiresAt: new Date(Date.now() + 60_000),
          },
        }),
      ).rejects.toThrow(/support_sessions_reason/);
    });

    it('platform settings: exactly one row, reminder time and days within their limits', async () => {
      await expect(ctx.db.platformSettings.create({ data: { id: 2 } })).rejects.toThrow(
        /platform_settings_single_row/,
      );
      for (const data of [
        { reminderTime: '9:00' },
        { reminderTime: '24:00' },
        { reminderDays: [] },
        { reminderDays: [0] },
        { reminderDays: [61] },
        { reminderDays: [1, 2, 3, 4, 5, 6] },
        { defaultGraceDays: 61 },
        { supportEmail: 'Upper@Case.test' },
      ]) {
        await expect(ctx.db.platformSettings.update({ where: { id: 1 }, data })).rejects.toThrow(
          /platform_settings_/,
        );
      }
    });
  });

  it('the demo seed puts every demo company on a plan with a trial; "Lite" lacks some modules', async () => {
    const subscriptions = await ctx.db.tenantSubscription.findMany({
      select: { status: true, plan: { select: { name: true } }, tenantId: true },
    });
    expect(subscriptions).toHaveLength(2);
    expect(subscriptions.every((s) => s.status === 'TRIAL')).toBe(true);
    const lite = await ctx.db.planModule.findMany({
      where: { planId: ctx.seed.plans.Lite },
      select: { moduleKey: true },
    });
    const liteModules = lite.map((m) => m.moduleKey);
    expect(liteModules).not.toContain('audit');
    for (const core of CORE_MODULES) expect(liteModules).toContain(core);
    const settings = await ctx.db.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
    expect(settings).toMatchObject({
      reminderTime: '09:00',
      reminderDays: [7, 1],
      defaultGraceDays: 7,
    });
  });

  it('the demo seed gives each company a fake fleet within its plan, once; later changes are kept (Phase 7)', async () => {
    const A = ctx.seed.tenants.bareilly.id;
    const B = ctx.seed.tenants.demo2.id;
    expect(await ctx.db.vehicleCategory.count({ where: { tenantId: A } })).toBe(4);
    expect(await ctx.db.vehicle.count({ where: { tenantId: A } })).toBe(5);
    expect(await ctx.db.driver.count({ where: { tenantId: A } })).toBe(3);
    // demo2 is on "Lite" (2 vehicles, 3 drivers): the demo fleet fits.
    expect(await ctx.db.vehicle.count({ where: { tenantId: B } })).toBe(1);
    expect(await ctx.db.driver.count({ where: { tenantId: B } })).toBe(1);
    // The same registration number in both companies (T19).
    const plates = await ctx.db.vehicle.findMany({
      where: { registrationNo: 'UP25DM1001' },
      select: { tenantId: true },
    });
    expect(new Set(plates.map((p) => p.tenantId))).toEqual(new Set([A, B]));
    // Each company's demo "driver" login is linked to a driver record of that company.
    for (const [tenantId, login] of [
      [A, ctx.seed.tenants.bareilly.users.driver],
      [B, ctx.seed.tenants.demo2.users.driver],
    ] as const) {
      const linked = await ctx.db.driver.findFirstOrThrow({ where: { userId: login } });
      expect(linked.tenantId).toBe(tenantId);
    }
    // Something to see on the dashboard: an expired insurance and a leave entry.
    expect(
      await ctx.db.vehicleDocument.count({ where: { tenantId: A, docType: 'INSURANCE' } }),
    ).toBe(2);
    expect(await ctx.db.driverUnavailability.count({ where: { tenantId: A } })).toBe(1);

    // Phase 8: demo prices (placeholders) for the four categories × three trip types, and three demo routes.
    expect(await ctx.db.pricingRule.count({ where: { tenantId: A } })).toBe(12);
    expect(await ctx.db.localPackage.count({ where: { tenantId: A } })).toBe(4);
    expect(await ctx.db.routeDistance.count({ where: { tenantId: A } })).toBe(3);
    expect(await ctx.db.pricingRule.count({ where: { tenantId: B } })).toBe(1);
    const sedanOneWay = await ctx.db.pricingRuleVersion.findFirstOrThrow({
      where: { tenantId: A, rule: { tripType: 'ONE_WAY', category: { name: 'Sedan' } } },
    });
    expect([sedanOneWay.perKmRate.toFixed(2), sedanOneWay.note]).toEqual([
      '12.00',
      'Demo rates: placeholders, not real prices',
    ]);
    // GST stays off: no GST version is created.
    expect(await ctx.db.taxConfigVersion.count()).toBe(0);

    // Running the seed again keeps what the company changed, and adds nothing twice.
    await ctx.db.vehicle.updateMany({ where: { tenantId: A }, data: { colour: 'Red' } });
    ctx.seed = await seedDemoData(ctx.db, 'not-a-real-hash', 'localhost');
    expect(await ctx.db.vehicle.count({ where: { tenantId: A } })).toBe(5);
    expect(await ctx.db.vehicle.count({ where: { tenantId: A, colour: 'Red' } })).toBe(5);
    expect(await ctx.db.driverUnavailability.count({ where: { tenantId: A } })).toBe(1);
    expect(await ctx.db.pricingRule.count({ where: { tenantId: A } })).toBe(12);
    expect(await ctx.db.routeDistance.count({ where: { tenantId: A } })).toBe(3);
  });
});
