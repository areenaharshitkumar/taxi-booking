import type { TripType } from '@taxi/shared';
import type { Prisma, PrismaClient } from '../src/generated/prisma/client';
import { createPrismaClient } from '../src/prisma/prisma.service';
import type { Db } from '../src/prisma/prisma.service';
import { asTenant } from './helpers/db-roles';
import { createTestApp, removeDemoFleet, resetData, type TestContext } from './helpers/test-app';

/**
 * Phase 8 database guarantees (ADR-0017 §1): saved versions can never be changed or deleted, money is never
 * negative, GST needs a rate, routes are unique per company ignoring case, and rows can never point into another
 * company. Everything runs as taxi_app with a company in context, exactly like the API.
 */
describe('Pricing and routes in the database (Phase 8)', () => {
  let ctx: TestContext;
  let appDb: PrismaClient;
  let A: string;
  let B: string;

  const asA = <T>(fn: (tx: Db) => Promise<T>) => asTenant(appDb, A, fn);
  const asB = <T>(fn: (tx: Db) => Promise<T>) => asTenant(appDb, B, fn);

  const category = (tx: Db, tenantId: string, name = 'Sedan') =>
    tx.vehicleCategory.create({ data: { tenantId, name, seats: 4 } });
  const rule = (tx: Db, tenantId: string, categoryId: string, tripType: TripType = 'ONE_WAY') =>
    tx.pricingRule.create({ data: { tenantId, vehicleCategoryId: categoryId, tripType } });
  const version = (tx: Db, tenantId: string, ruleId: string, versionNo = 1, perKmRate = '12.00') =>
    tx.pricingRuleVersion.create({
      data: { tenantId, pricingRuleId: ruleId, versionNo, perKmRate, driverAllowancePerDay: '300' },
    });
  const route = (tx: Db, tenantId: string, fromCity: string, toCity: string) =>
    tx.routeDistance.create({
      data: { tenantId, fromCity, toCity, distanceKm: '250.0', durationMinutes: 360 },
    });

  beforeAll(async () => {
    ctx = await createTestApp();
    appDb = createPrismaClient(process.env.DATABASE_URL!);
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    A = ctx.seed.tenants.bareilly.id;
    B = ctx.seed.tenants.demo2.id;
    // Start without the demo fleet and prices, whatever the demo seed contains.
    await removeDemoFleet(ctx.db);
  });

  afterAll(async () => {
    await appDb.$disconnect();
    await ctx.close();
  });

  it('saved versions are immutable: taxi_app can add them but never change or delete them', async () => {
    const sedan = await asA((tx) => category(tx, A));
    const oneWay = await asA((tx) => rule(tx, A, sedan.id, 'LOCAL'));
    const v1 = await asA((tx) => version(tx, A, oneWay.id));
    await asA((tx) =>
      tx.localPackage.create({
        data: {
          tenantId: A,
          pricingRuleVersionId: v1.id,
          name: '8 h / 80 km',
          includedHours: 8,
          includedKm: 80,
          price: '2200.00',
        },
      }),
    );
    await asA((tx) => tx.pricingSettingsVersion.create({ data: { tenantId: A, versionNo: 1 } }));
    await asA((tx) =>
      tx.taxConfigVersion.create({
        data: { tenantId: A, versionNo: 1, taxableLineTypes: ['BASE_KM'] },
      }),
    );
    for (const table of [
      'pricing_rule_versions',
      'local_packages',
      'pricing_settings_versions',
      'tax_config_versions',
    ]) {
      await expect(
        asA((tx) => tx.$executeRawUnsafe(`UPDATE "${table}" SET created_at = now()`)),
      ).rejects.toThrow(/permission denied/i);
      await expect(asA((tx) => tx.$executeRawUnsafe(`DELETE FROM "${table}"`))).rejects.toThrow(
        /permission denied/i,
      );
    }
    // Rules and routes are switched off / hidden, never deleted.
    await expect(asA((tx) => tx.$executeRawUnsafe(`DELETE FROM "pricing_rules"`))).rejects.toThrow(
      /permission denied/i,
    );
    await expect(
      asA((tx) => tx.$executeRawUnsafe(`DELETE FROM "route_distances"`)),
    ).rejects.toThrow(/permission denied/i);
    // The version is still exactly as saved.
    const stored = await ctx.db.pricingRuleVersion.findUniqueOrThrow({ where: { id: v1.id } });
    expect(stored.perKmRate.toFixed(2)).toBe('12.00');
  });

  it('one rule per category and trip type; version numbers are unique per rule', async () => {
    const sedan = await asA((tx) => category(tx, A));
    const oneWay = await asA((tx) => rule(tx, A, sedan.id));
    await expect(asA((tx) => rule(tx, A, sedan.id))).rejects.toThrow(/Unique constraint/i);
    await expect(asA((tx) => rule(tx, A, sedan.id, 'ROUND_TRIP'))).resolves.toBeDefined();
    await asA((tx) => version(tx, A, oneWay.id, 1));
    await expect(asA((tx) => version(tx, A, oneWay.id, 1))).rejects.toThrow(/Unique constraint/i);
    await expect(asA((tx) => version(tx, A, oneWay.id, 0))).rejects.toThrow(
      /pricing_rule_versions_version_no/,
    );
  });

  it('money is never negative; limits on minimum km, packages, notes', async () => {
    const sedan = await asA((tx) => category(tx, A));
    const local = await asA((tx) => rule(tx, A, sedan.id, 'LOCAL'));
    for (const field of [
      'perKmRate',
      'driverAllowancePerDay',
      'nightCharge',
      'extraKmRate',
      'extraHourRate',
      'transferCharge',
    ]) {
      await expect(
        asA((tx) =>
          tx.pricingRuleVersion.create({
            data: { tenantId: A, pricingRuleId: local.id, versionNo: 1, [field]: '-0.01' },
          }),
        ),
      ).rejects.toThrow(/pricing_rule_versions_rates/);
    }
    await expect(
      asA((tx) =>
        tx.pricingRuleVersion.create({
          data: { tenantId: A, pricingRuleId: local.id, versionNo: 1, minKmPerDay: 2001 },
        }),
      ),
    ).rejects.toThrow(/pricing_rule_versions_min_km_per_day/);
    const v1 = await asA((tx) => version(tx, A, local.id));
    const pkg = (data: Record<string, unknown>) =>
      asA((tx) =>
        tx.localPackage.create({
          data: {
            tenantId: A,
            pricingRuleVersionId: v1.id,
            name: '8 h / 80 km',
            includedHours: 8,
            includedKm: 80,
            price: '2200.00',
            ...data,
          },
        }),
      );
    await expect(pkg({ price: '0.00' })).rejects.toThrow(/local_packages_price/);
    await expect(pkg({ includedHours: 25 })).rejects.toThrow(/local_packages_included_hours/);
    await expect(pkg({ includedKm: 0 })).rejects.toThrow(/local_packages_included_km/);
    await expect(pkg({ name: ' padded ' })).rejects.toThrow(/local_packages_name/);
    await pkg({});
    // Package names are unique inside one version, ignoring upper/lower case.
    await expect(pkg({ name: '8 H / 80 KM' })).rejects.toThrow(/Unique constraint/i);
  });

  it('company pricing settings: the empty-return value matches its mode; a real night window', async () => {
    const settings = (data: Record<string, unknown>, versionNo = 1) =>
      asA((tx) => tx.pricingSettingsVersion.create({ data: { tenantId: A, versionNo, ...data } }));
    await expect(settings({ emptyReturnMode: 'FULL', emptyReturnValue: '10' })).rejects.toThrow(
      /pricing_settings_versions_empty_return/,
    );
    await expect(settings({ emptyReturnMode: 'PERCENT', emptyReturnValue: '101' })).rejects.toThrow(
      /pricing_settings_versions_empty_return/,
    );
    await expect(settings({ emptyReturnMode: 'FIXED_KM' })).rejects.toThrow(
      /pricing_settings_versions_empty_return/,
    );
    await expect(settings({ nightStartMinute: 360, nightEndMinute: 360 })).rejects.toThrow(
      /pricing_settings_versions_night_window/,
    );
    await expect(settings({ extraTimeBlockMinutes: 0 })).rejects.toThrow(
      /pricing_settings_versions_extra_time_block/,
    );
    const saved = await settings({ emptyReturnMode: 'PERCENT', emptyReturnValue: '50' });
    expect(saved).toEqual(
      expect.objectContaining({
        emptyReturnNightCharge: false,
        emptyReturnToll: false,
        nightStartMinute: 1320,
        nightEndMinute: 360,
        extraTimeBlockMinutes: 30,
      }),
    );
  });

  it('GST: no rate built in, a rate is required when on, only known line types can be taxed', async () => {
    const tax = (data: Record<string, unknown>, versionNo = 1) =>
      asA((tx) =>
        tx.taxConfigVersion.create({
          data: { tenantId: A, versionNo, taxableLineTypes: ['BASE_KM'], ...data },
        }),
      );
    await expect(tax({ gstEnabled: true })).rejects.toThrow(
      /tax_config_versions_rate_when_enabled/,
    );
    await expect(tax({ gstEnabled: true, gstRatePercent: '0.00' })).rejects.toThrow(
      /tax_config_versions_rate/,
    );
    await expect(tax({ taxableLineTypes: ['BASE_KM', 'ROUND_OFF'] })).rejects.toThrow(
      /tax_config_versions_taxable_line_types/,
    );
    await expect(tax({ sacCode: 'SAC99' })).rejects.toThrow(/tax_config_versions_sac_code/);
    const off = await tax({});
    expect(off.gstEnabled).toBe(false);
    await expect(
      tax({ gstEnabled: true, gstRatePercent: '5.00', sacCode: '9964' }, 2),
    ).resolves.toBeDefined();
  });

  it('routes: unique per direction ignoring case, free again after delete, from and to differ', async () => {
    const first = await asA((tx) => route(tx, A, 'Bareilly', 'Delhi'));
    await expect(asA((tx) => route(tx, A, 'BAREILLY', 'delhi'))).rejects.toThrow(
      /Unique constraint/i,
    );
    // The other direction is a different row (the API refuses it when either one works both ways).
    await expect(asA((tx) => route(tx, A, 'Delhi', 'Bareilly'))).resolves.toBeDefined();
    // Another company may have the same route.
    await expect(asB((tx) => route(tx, B, 'Bareilly', 'Delhi'))).resolves.toBeDefined();
    await asA((tx) =>
      tx.routeDistance.update({ where: { id: first.id }, data: { deletedAt: new Date() } }),
    );
    await expect(asA((tx) => route(tx, A, 'Bareilly', 'Delhi'))).resolves.toBeDefined();
    await expect(asA((tx) => route(tx, A, 'Agra', 'AGRA'))).rejects.toThrow(
      /route_distances_cities/,
    );
    const badRoutes: Partial<Prisma.RouteDistanceUncheckedCreateInput>[] = [
      { distanceKm: '0' },
      { distanceKm: '5000.1' },
      { durationMinutes: 0 },
      { tollEstimate: '-1' },
      { emptyReturnMode: 'PERCENT' },
      { emptyReturnValue: '20' },
    ];
    for (const data of badRoutes) {
      await expect(
        asA((tx) =>
          tx.routeDistance.create({
            data: {
              tenantId: A,
              fromCity: 'Bareilly',
              toCity: 'Agra',
              distanceKm: '250.0',
              durationMinutes: 300,
              ...data,
            },
          }),
        ),
      ).rejects.toThrow(/route_distances_/);
    }
  });

  it("T4: a rule can never use another company's category, nor a version another company's rule", async () => {
    const sedanB = await asB((tx) => category(tx, B));
    const ruleB = await asB((tx) => rule(tx, B, sedanB.id));
    const versionB = await asB((tx) => version(tx, B, ruleB.id));
    // A's context: B's rows are invisible, and the composite foreign keys refuse them.
    await expect(asA((tx) => rule(tx, A, sedanB.id))).rejects.toThrow(/foreign key/i);
    await expect(asA((tx) => version(tx, A, ruleB.id))).rejects.toThrow(/foreign key/i);
    await expect(
      asA((tx) =>
        tx.localPackage.create({
          data: {
            tenantId: A,
            pricingRuleVersionId: versionB.id,
            name: 'x',
            includedHours: 8,
            includedKm: 80,
            price: '1.00',
          },
        }),
      ),
    ).rejects.toThrow(/foreign key/i);
    // Writing a row for B while A is in context is refused by RLS.
    await expect(asA((tx) => rule(tx, B, sedanB.id, 'LOCAL'))).rejects.toThrow(
      /row-level security/i,
    );
  });
});
