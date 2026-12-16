import type {
  CalculateQuoteView,
  PricingOverview,
  PricingRuleDetailView,
  PricingSettingsOverview,
  RouteView,
  TaxConfigOverview,
  VehicleCategoryView,
} from '@taxi/shared';
import { calculateEstimate } from '../src/pricing/engine/engine';
import { DEMO_RATE_CARD } from '../src/seed/demo-pricing';
import {
  type Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  removeDemoFleet,
  resetData,
  type TestContext,
} from './helpers/test-app';

type DataBody<T> = { data: T };
type ErrorBody = { error: { code: string; message: string; details?: Record<string, unknown> } };
const data = <T>(response: { body: unknown }) => (response.body as DataBody<T>).data;
const errorOf = (response: { body: unknown }) => (response.body as ErrorBody).error;
const fieldsOf = (response: { body: unknown }) =>
  ((errorOf(response).details?.fields ?? []) as { field: string }[]).map((f) => f.field);

/** Demo Sedan rates of PRICING_EXAMPLES.md, as the API takes them (only the ONE_WAY fields). */
const SEDAN_ONE_WAY = {
  perKmRate: '12',
  minKmPerDay: 0,
  driverAllowancePerDay: '300',
  nightCharge: '250',
  extraKmRate: '12',
};

/** Phase 8: route table, company pricing settings, rules and versions, GST, the fare calculator (ADR-0017). */
describe('Pricing (Phase 8)', () => {
  let ctx: TestContext;
  let owner: Browser;
  let sedan: VehicleCategoryView;

  const addRoute = async (browser: Browser, body: Record<string, unknown> = {}) =>
    data<RouteView>(
      await browser
        .post('/api/v1/routes', {
          fromCity: 'Bareilly',
          toCity: 'Delhi',
          distanceKm: '250',
          durationMinutes: 360,
          tollEstimate: '450',
          parkingEstimate: '100',
          ...body,
        })
        .expect(201),
    );

  const addRule = async (
    browser: Browser,
    categoryId: string,
    tripType = 'ONE_WAY',
    rates: Record<string, unknown> = SEDAN_ONE_WAY,
    extra: Record<string, unknown> = {},
  ) =>
    data<PricingRuleDetailView>(
      await browser
        .post('/api/v1/pricing-rules', { vehicleCategoryId: categoryId, tripType, rates, ...extra })
        .expect(201),
    );

  const calculate = (browser: Browser, body: Record<string, unknown>) =>
    browser.post('/api/v1/quotes/calculate', {
      tripType: 'ONE_WAY',
      vehicleCategoryId: sedan.id,
      distance: { source: 'ROUTE_TABLE', from: 'Bareilly', to: 'Delhi' },
      pickupAt: '2027-01-15T08:00:00+05:30',
      ...body,
    });

  const quoted = (response: { body: unknown }) => {
    const view = data<CalculateQuoteView>(response);
    if (view.outcome !== 'QUOTED') throw new Error(`expected a quote, got ${view.reason}`);
    return view;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    // Every test starts without the demo fleet and prices, in both companies.
    await removeDemoFleet(ctx.db);
    await clearRateLimits(ctx.redis);
    owner = await loginAs(ctx, 'bareilly', 'owner');
    sedan = data<VehicleCategoryView>(
      await owner.post('/api/v1/vehicle-categories', { name: 'Sedan', seats: 4 }).expect(201),
    );
  });

  afterAll(async () => {
    await ctx.close();
  });

  describe('route table', () => {
    it('add, list, search, edit and delete; the audit log keeps old and new values', async () => {
      const route = await addRoute(owner, { fromCity: '  bareilly   ', toCity: 'Delhi' });
      expect(route).toEqual(
        expect.objectContaining({
          fromCity: 'bareilly',
          toCity: 'Delhi',
          distanceKm: '250.0',
          durationMinutes: 360,
          bidirectional: true,
          tollEstimate: '450.00',
          parkingEstimate: '100.00',
          emptyReturnMode: null,
        }),
      );
      await addRoute(owner, { fromCity: 'Bareilly', toCity: 'Nainital', distanceKm: '145' });
      expect(data<RouteView[]>(await owner.get('/api/v1/routes?q=naini').expect(200))).toHaveLength(
        1,
      );
      const edited = data<RouteView>(
        await owner
          .patch(`/api/v1/routes/${route.id}`, {
            fromCity: 'Bareilly',
            distanceKm: '252.5',
            emptyReturnMode: 'PERCENT',
            emptyReturnValue: '50',
            version: route.updatedAt,
          })
          .expect(200),
      );
      expect(edited).toEqual(
        expect.objectContaining({
          fromCity: 'Bareilly',
          distanceKm: '252.5',
          emptyReturnMode: 'PERCENT',
          emptyReturnValue: '50.00',
        }),
      );
      // Switching the override back to the company rule drops the old % value.
      const reset = data<RouteView>(
        await owner
          .patch(`/api/v1/routes/${route.id}`, { emptyReturnMode: null, version: edited.updatedAt })
          .expect(200),
      );
      expect([reset.emptyReturnMode, reset.emptyReturnValue]).toEqual([null, null]);
      // A stale screen cannot overwrite the newer change.
      const stale = await owner
        .patch(`/api/v1/routes/${route.id}`, { distanceKm: '1', version: route.updatedAt })
        .expect(409);
      expect(errorOf(stale).code).toBe('STALE_UPDATE');
      const audit = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'route.updated' },
        orderBy: { createdAt: 'asc' },
      });
      expect(audit.changes).toEqual(
        expect.objectContaining({ distanceKm: { from: '250.0', to: '252.5' } }),
      );
      await owner.delete(`/api/v1/routes/${route.id}`).expect(204);
      await owner.get(`/api/v1/routes/${route.id}`).expect(404);
      expect(await ctx.db.auditLog.count({ where: { action: 'route.deleted' } })).toBe(1);
    });

    it('one route per direction ignoring case; a both-ways route blocks its reverse; bad values are refused', async () => {
      await addRoute(owner);
      const same = await owner
        .post('/api/v1/routes', {
          fromCity: 'BAREILLY',
          toCity: 'delhi',
          distanceKm: '1',
          durationMinutes: 1,
        })
        .expect(409);
      expect(errorOf(same).code).toBe('ALREADY_EXISTS');
      const reverse = await owner
        .post('/api/v1/routes', {
          fromCity: 'Delhi',
          toCity: 'Bareilly',
          distanceKm: '1',
          durationMinutes: 1,
        })
        .expect(409);
      expect(errorOf(reverse).message).toContain('both ways');
      // Two one-way routes in opposite directions are fine.
      await addRoute(owner, { fromCity: 'Agra', toCity: 'Mathura', bidirectional: false });
      await addRoute(owner, {
        fromCity: 'Mathura',
        toCity: 'Agra',
        bidirectional: false,
        distanceKm: '60',
      });
      for (const bad of [
        { fromCity: 'Bareilly', toCity: 'bareilly' },
        { fromCity: '100%', toCity: 'Delhi' },
        { fromCity: 'Bareilly', toCity: 'Lucknow', distanceKm: '0' },
        { fromCity: 'Bareilly', toCity: 'Lucknow', distanceKm: 250 },
        { fromCity: 'Bareilly', toCity: 'Lucknow', tollEstimate: '-1' },
        { fromCity: 'Bareilly', toCity: 'Lucknow', emptyReturnMode: 'FIXED_KM' },
        { fromCity: 'Bareilly', toCity: 'Lucknow', emptyReturnValue: '10' },
        { fromCity: 'Bareilly', toCity: 'Lucknow', tenantId: ctx.seed.tenants.demo2.id },
      ]) {
        await owner
          .post('/api/v1/routes', { distanceKm: '250', durationMinutes: 300, ...bad })
          .expect(400);
      }
    });

    it('booking staff and accountants can read routes; only Owner and Manager change them', async () => {
      await addRoute(owner);
      for (const local of ['staff', 'accountant']) {
        const user = await loginAs(ctx, 'bareilly', local);
        expect(data<RouteView[]>(await user.get('/api/v1/routes').expect(200))).toHaveLength(1);
        await user
          .post('/api/v1/routes', {
            fromCity: 'A',
            toCity: 'B',
            distanceKm: '1',
            durationMinutes: 1,
          })
          .expect(403);
      }
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await addRoute(manager, { toCity: 'Lucknow' });
    });
  });

  describe('company pricing settings (Q-P8-2, Q-P8-7, Q-P8-8, Q-P8-9)', () => {
    it('defaults until saved; every save is a new version; a stale save is refused', async () => {
      const first = data<PricingSettingsOverview>(
        await owner.get('/api/v1/pricing-settings').expect(200),
      );
      expect(first.current).toEqual(
        expect.objectContaining({
          versionNo: 0,
          id: null,
          emptyReturnMode: 'FULL',
          emptyReturnNightCharge: false,
          emptyReturnToll: false,
          nightStartMinute: 1320,
          nightEndMinute: 360,
          extraTimeBlockMinutes: 30,
        }),
      );
      const body = {
        basedOnVersionNo: 0,
        emptyReturnMode: 'PERCENT',
        emptyReturnValue: '50',
        emptyReturnNightCharge: true,
        emptyReturnToll: true,
        nightStartMinute: 1260,
        nightEndMinute: 300,
        extraTimeBlockMinutes: 15,
        note: 'Client rules, Jan 2027',
      };
      const saved = data<PricingSettingsOverview>(
        await owner.post('/api/v1/pricing-settings/versions', body).expect(201),
      );
      expect(saved.current).toEqual(
        expect.objectContaining({
          versionNo: 1,
          emptyReturnMode: 'PERCENT',
          emptyReturnValue: '50.00',
          emptyReturnNightCharge: true,
          emptyReturnToll: true,
          extraTimeBlockMinutes: 15,
          createdBy: 'Demo Owner',
          note: 'Client rules, Jan 2027',
        }),
      );
      const stale = await owner.post('/api/v1/pricing-settings/versions', body).expect(409);
      expect(errorOf(stale)).toEqual(
        expect.objectContaining({ code: 'STALE_UPDATE', details: { currentVersionNo: 1 } }),
      );
      for (const bad of [
        { emptyReturnMode: 'FULL', emptyReturnValue: '5' },
        { emptyReturnMode: 'FIXED_KM', emptyReturnValue: null },
        { nightStartMinute: 300, nightEndMinute: 300 },
        { extraTimeBlockMinutes: 0 },
      ]) {
        await owner
          .post('/api/v1/pricing-settings/versions', { ...body, basedOnVersionNo: 1, ...bad })
          .expect(400);
      }
      const audit = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'pricing.settings.version_added' },
      });
      expect(audit.changes).toEqual(
        expect.objectContaining({
          versionNo: 1,
          emptyReturnMode: { from: 'FULL', to: 'PERCENT' },
          emptyReturnToll: { from: false, to: true },
        }),
      );
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      await staff.get('/api/v1/pricing-settings').expect(200);
      await staff
        .post('/api/v1/pricing-settings/versions', { ...body, basedOnVersionNo: 1 })
        .expect(403);
    });
  });

  describe('pricing rules and versions', () => {
    it('set prices, then save new rates as version 2: version 1 never changes', async () => {
      const rule = await addRule(owner, sedan.id, 'ONE_WAY', SEDAN_ONE_WAY, { note: 'Demo card' });
      expect(rule.current).toEqual(
        expect.objectContaining({
          versionNo: 1,
          perKmRate: '12.00',
          driverAllowancePerDay: '300.00',
          nightCharge: '250.00',
          extraKmRate: '12.00',
          // Fields one-way trips do not use are stored as 0.
          extraHourRate: '0.00',
          transferCharge: '0.00',
          note: 'Demo card',
          createdBy: 'Demo Owner',
        }),
      );
      const v2 = data<PricingRuleDetailView>(
        await owner
          .post(`/api/v1/pricing-rules/${rule.id}/versions`, {
            basedOnVersionNo: 1,
            rates: { ...SEDAN_ONE_WAY, perKmRate: '13.50' },
          })
          .expect(201),
      );
      expect(v2.current).toEqual(expect.objectContaining({ versionNo: 2, perKmRate: '13.50' }));
      expect(v2.history.map((v) => [v.versionNo, v.perKmRate])).toEqual([
        [2, '13.50'],
        [1, '12.00'],
      ]);
      const stale = await owner
        .post(`/api/v1/pricing-rules/${rule.id}/versions`, {
          basedOnVersionNo: 1,
          rates: SEDAN_ONE_WAY,
        })
        .expect(409);
      expect(errorOf(stale).code).toBe('STALE_UPDATE');
      const audit = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'pricing_rule.version_added' },
      });
      expect(audit.changes).toEqual(
        expect.objectContaining({ versionNo: 2, perKmRate: { from: '12.00', to: '13.50' } }),
      );
      const overview = data<PricingOverview>(await owner.get('/api/v1/pricing-rules').expect(200));
      expect(overview.categories.map((c) => c.name)).toEqual(['Sedan']);
      expect(overview.rules).toEqual([
        expect.objectContaining({
          tripType: 'ONE_WAY',
          current: expect.objectContaining({ versionNo: 2 }) as unknown,
        }),
      ]);
    });

    it('only the fields of the trip type; local rules need packages; one rule per category and trip type', async () => {
      const missing = await owner
        .post('/api/v1/pricing-rules', {
          vehicleCategoryId: sedan.id,
          tripType: 'ONE_WAY',
          rates: { perKmRate: '12' },
        })
        .expect(400);
      expect(fieldsOf(missing)).toEqual(
        expect.arrayContaining(['rates.driverAllowancePerDay', 'rates.nightCharge']),
      );
      const unused = await owner
        .post('/api/v1/pricing-rules', {
          vehicleCategoryId: sedan.id,
          tripType: 'ONE_WAY',
          rates: { ...SEDAN_ONE_WAY, extraHourRate: '120' },
        })
        .expect(400);
      expect(fieldsOf(unused)).toEqual(['rates.extraHourRate']);
      const localRates = { nightCharge: '250', extraKmRate: '12', extraHourRate: '120' };
      const noPackages = await owner
        .post('/api/v1/pricing-rules', {
          vehicleCategoryId: sedan.id,
          tripType: 'LOCAL',
          rates: localRates,
        })
        .expect(400);
      expect(fieldsOf(noPackages)).toEqual(['packages']);
      const twice = { name: '8 h / 80 km', includedHours: 8, includedKm: 80, price: '2200' };
      await owner
        .post('/api/v1/pricing-rules', {
          vehicleCategoryId: sedan.id,
          tripType: 'LOCAL',
          rates: localRates,
          packages: [twice, { ...twice, name: '8 H / 80 KM' }],
        })
        .expect(400);
      const local = await addRule(owner, sedan.id, 'LOCAL', localRates, {
        packages: [
          twice,
          { name: '4 h / 40 km', includedHours: 4, includedKm: 40, price: '1200.5' },
        ],
      });
      expect(local.current.packages.map((p) => [p.name, p.price])).toEqual([
        ['8 h / 80 km', '2200.00'],
        ['4 h / 40 km', '1200.50'],
      ]);
      // Money is a string, never a JS number.
      await owner
        .post('/api/v1/pricing-rules', {
          vehicleCategoryId: sedan.id,
          tripType: 'ROUND_TRIP',
          rates: { ...SEDAN_ONE_WAY, perKmRate: 12 },
        })
        .expect(400);
      await addRule(owner, sedan.id, 'ONE_WAY');
      const duplicate = await owner
        .post('/api/v1/pricing-rules', {
          vehicleCategoryId: sedan.id,
          tripType: 'ONE_WAY',
          rates: SEDAN_ONE_WAY,
        })
        .expect(409);
      expect(errorOf(duplicate).code).toBe('ALREADY_EXISTS');
    });

    it('a rule can be switched off; Booking staff read, Manager manages, Accountant only reads', async () => {
      const rule = await addRule(owner, sedan.id);
      const off = data<PricingRuleDetailView>(
        await owner.patch(`/api/v1/pricing-rules/${rule.id}`, { isActive: false }).expect(200),
      );
      expect(off.isActive).toBe(false);
      expect(await ctx.db.auditLog.count({ where: { action: 'pricing_rule.updated' } })).toBe(1);
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      await staff.get(`/api/v1/pricing-rules/${rule.id}`).expect(200);
      await staff.patch(`/api/v1/pricing-rules/${rule.id}`, { isActive: true }).expect(403);
      const accountant = await loginAs(ctx, 'bareilly', 'accountant');
      await accountant.get('/api/v1/pricing-rules').expect(200);
      await accountant
        .post(`/api/v1/pricing-rules/${rule.id}/versions`, {
          basedOnVersionNo: 1,
          rates: SEDAN_ONE_WAY,
        })
        .expect(403);
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager
        .post(`/api/v1/pricing-rules/${rule.id}/versions`, {
          basedOnVersionNo: 1,
          rates: SEDAN_ONE_WAY,
        })
        .expect(201);
    });
  });

  describe('GST settings (Q-P8-5)', () => {
    const gstOn = (basedOnVersionNo = 0) => ({
      basedOnVersionNo,
      gstEnabled: true,
      gstRatePercent: '5',
      splitMode: 'CGST_SGST',
      sacCode: '9964',
      taxableLineTypes: ['BASE_KM', 'EMPTY_RETURN', 'DRIVER_ALLOWANCE'],
      caConfirmed: false,
    });

    it('off by default; only the Owner switches it on, and only with a GSTIN in the company profile', async () => {
      const first = data<TaxConfigOverview>(await owner.get('/api/v1/tax-config').expect(200));
      expect(first.current).toEqual(
        expect.objectContaining({ versionNo: 0, gstEnabled: false, gstRatePercent: null }),
      );
      expect(first.companyGstin).toBeNull();
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager.get('/api/v1/tax-config').expect(200);
      await manager.post('/api/v1/tax-config/versions', gstOn()).expect(403);
      const noGstin = await owner.post('/api/v1/tax-config/versions', gstOn()).expect(409);
      expect(errorOf(noGstin).message).toContain('GSTIN');
      await ctx.db.tenantSettings.update({
        where: { tenantId: ctx.seed.tenants.bareilly.id },
        data: { gstin: '27AAPFU0939F1ZV' },
      });
      const saved = data<TaxConfigOverview>(
        await owner.post('/api/v1/tax-config/versions', gstOn()).expect(201),
      );
      expect(saved.current).toEqual(
        expect.objectContaining({
          versionNo: 1,
          gstEnabled: true,
          gstRatePercent: '5.00',
          splitMode: 'CGST_SGST',
          caConfirmed: false,
        }),
      );
      expect(saved.companyGstin).toBe('27AAPFU0939F1ZV');
      for (const bad of [
        { gstRatePercent: null },
        { gstRatePercent: '0' },
        { gstRatePercent: '100' },
        { taxableLineTypes: ['ROUND_OFF'] },
        { taxableLineTypes: ['BASE_KM', 'BASE_KM'] },
        { taxableLineTypes: [] },
        { sacCode: '99' },
      ]) {
        await owner.post('/api/v1/tax-config/versions', { ...gstOn(1), ...bad }).expect(400);
      }
      const audit = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'tax_config.version_added' },
      });
      expect(audit.changes).toEqual(
        expect.objectContaining({ versionNo: 1, gstEnabled: { from: false, to: true } }),
      );
    });
  });

  describe('fare calculator (POST /quotes/calculate)', () => {
    beforeEach(async () => {
      await addRule(owner, sedan.id);
      await addRoute(owner);
    });

    it('Example 1 through the API: ₹6,850, advance ₹1,370, valid 48 h, with a snapshot that repeats exactly', async () => {
      const before = Date.now();
      const view = quoted(await calculate(owner, {}).expect(200));
      expect(view.quote).toEqual(
        expect.objectContaining({ total: '6850.00', advanceAmount: '1370.00', basis: 'ESTIMATED' }),
      );
      expect(view.quote.lines.filter((l) => l.included).map((l) => [l.type, l.amount])).toEqual([
        ['BASE_KM', '3000.00'],
        ['EMPTY_RETURN', '3000.00'],
        ['DRIVER_ALLOWANCE', '300.00'],
        ['TOLL', '450.00'],
        ['PARKING', '100.00'],
      ]);
      const validFor = Date.parse(view.quote.validUntil) - before;
      expect(validFor).toBeGreaterThanOrEqual(48 * 3_600_000 - 60_000);
      expect(validFor).toBeLessThanOrEqual(48 * 3_600_000 + 60_000);
      expect(view.snapshot).toEqual(
        expect.objectContaining({
          engineVersion: '1.0.0',
          quoteValidityHours: 48,
          source: expect.objectContaining({
            vehicleCategory: { id: sedan.id, name: 'Sedan' },
            pricingRule: expect.objectContaining({ versionNo: 1 }) as unknown,
            pricingSettings: { id: null, versionNo: 0 },
            taxConfig: { id: null, versionNo: 0 },
            distance: expect.objectContaining({
              source: 'ROUTE_TABLE',
              from: 'Bareilly',
              to: 'Delhi',
            }) as unknown,
          }) as unknown,
        }),
      );
      // Nothing is saved: a preview only.
      expect(await ctx.db.auditLog.count({ where: { action: { startsWith: 'quote' } } })).toBe(0);
      expect({
        ...calculateEstimate(view.snapshot.input),
        validUntil: view.quote.validUntil,
      }).toEqual(view.quote);
    });

    it('the snapshot never changes: new rates apply to new quotes only', async () => {
      const first = quoted(await calculate(owner, {}).expect(200));
      const rules = data<PricingOverview>(await owner.get('/api/v1/pricing-rules').expect(200));
      await owner
        .post(`/api/v1/pricing-rules/${rules.rules[0]!.id}/versions`, {
          basedOnVersionNo: 1,
          rates: { ...SEDAN_ONE_WAY, perKmRate: '20' },
        })
        .expect(201);
      const second = quoted(await calculate(owner, {}).expect(200));
      expect(second.quote.total).toBe('10850.00'); // 5000 + 5000 + 300 + 450 + 100
      expect(second.snapshot.source.pricingRule.versionNo).toBe(2);
      // The first quote's snapshot still prices exactly as before, and its version row is untouched.
      expect(calculateEstimate(first.snapshot.input).total).toBe('6850.00');
      const v1 = await ctx.db.pricingRuleVersion.findUniqueOrThrow({
        where: { id: first.snapshot.source.pricingRule.versionId },
      });
      expect(v1.perKmRate.toFixed(2)).toBe('12.00');
    });

    it('the reverse direction of a both-ways route; the route override; staff estimates and nights', async () => {
      const back = quoted(
        await calculate(owner, {
          distance: { source: 'ROUTE_TABLE', from: 'delhi', to: 'BAREILLY' },
        }).expect(200),
      );
      expect(back.quote.total).toBe('6850.00');
      expect(back.snapshot.source.distance).toEqual(
        expect.objectContaining({ from: 'delhi', to: 'BAREILLY' }),
      );
      const routes = data<RouteView[]>(await owner.get('/api/v1/routes').expect(200));
      await owner
        .patch(`/api/v1/routes/${routes[0]!.id}`, {
          emptyReturnMode: 'NONE',
          version: routes[0]!.updatedAt,
        })
        .expect(200);
      // Example 1b: the route says "no empty return".
      expect(quoted(await calculate(owner, {}).expect(200)).quote.total).toBe('3850.00');
      const typed = quoted(
        await calculate(owner, {
          estimates: { toll: '700', parking: null, stateTax: '400.50' },
          nights: 1,
        }).expect(200),
      );
      // 3000 + 300 + 250 (1 night) + 700 + 400.50 = 4650.50 → ₹4,651.
      expect(typed.quote).toEqual(expect.objectContaining({ total: '4651.00', roundOff: '0.50' }));
    });

    it('typed km; unknown route and missing prices give "quote on request"; Google Maps is coming soon', async () => {
      const manual = quoted(
        await calculate(owner, {
          distance: { source: 'MANUAL', km: '100', durationMinutes: 150 },
        }).expect(200),
      );
      expect(manual.quote.total).toBe('2700.00'); // 1200 + 1200 + 300, no toll or parking estimate
      expect(manual.snapshot.source.distance).toEqual({
        source: 'MANUAL',
        routeId: null,
        from: null,
        to: null,
      });
      expect(
        data<CalculateQuoteView>(
          await calculate(owner, {
            distance: { source: 'ROUTE_TABLE', from: 'Bareilly', to: 'Agra' },
          }).expect(200),
        ),
      ).toEqual({ outcome: 'QUOTE_ON_REQUEST', reason: 'ROUTE_NOT_FOUND' });
      expect(
        data<CalculateQuoteView>(
          await calculate(owner, { tripType: 'AIRPORT_TRANSFER' }).expect(200),
        ),
      ).toEqual({
        outcome: 'QUOTE_ON_REQUEST',
        reason: 'PRICING_NOT_SET',
      });
      const maps = await calculate(owner, {
        distance: { source: 'GOOGLE_MAPS', from: 'Bareilly', to: 'Delhi' },
      }).expect(501);
      expect(errorOf(maps).code).toBe('NOT_ENABLED');
      await owner.patch(`/api/v1/vehicle-categories/${sedan.id}`, { isActive: false }).expect(200);
      expect(data<CalculateQuoteView>(await calculate(owner, {}).expect(200))).toEqual({
        outcome: 'QUOTE_ON_REQUEST',
        reason: 'CATEGORY_INACTIVE',
      });
    });

    it('local package by id; a round trip that returns before it arrives is refused', async () => {
      const local = await addRule(
        owner,
        sedan.id,
        'LOCAL',
        { nightCharge: '250', extraKmRate: '12', extraHourRate: '120' },
        {
          packages: [
            {
              name: '8 h / 80 km',
              includedHours: 8,
              includedKm: 80,
              price: DEMO_RATE_CARD.Sedan.local8h80km,
            },
          ],
        },
      );
      const packageId = local.current.packages[0]!.id;
      const view = quoted(
        await owner
          .post('/api/v1/quotes/calculate', {
            tripType: 'LOCAL',
            vehicleCategoryId: sedan.id,
            packageId,
            pickupAt: '2027-02-01T10:00:00+05:30',
          })
          .expect(200),
      );
      // Example 5 (estimate).
      expect(view.quote).toEqual(
        expect.objectContaining({ total: '2200.00', advanceAmount: '440.00' }),
      );
      expect(view.snapshot.source.package).toEqual({ id: packageId, name: '8 h / 80 km' });
      const stalePackage = await owner
        .post('/api/v1/quotes/calculate', {
          tripType: 'LOCAL',
          vehicleCategoryId: sedan.id,
          packageId: sedan.id,
          pickupAt: '2027-02-01T10:00:00+05:30',
        })
        .expect(400);
      expect(fieldsOf(stalePackage)).toEqual(['packageId']);
      await addRule(owner, sedan.id, 'ROUND_TRIP');
      const early = await calculate(owner, {
        tripType: 'ROUND_TRIP',
        returnAt: '2027-01-15T10:00:00+05:30',
      }).expect(400);
      expect(fieldsOf(early)).toEqual(['returnAt']);
      // The body must make sense for the trip type.
      await calculate(owner, { returnAt: '2027-01-16T10:00:00+05:30' }).expect(400);
      await calculate(owner, { pickupAt: '2027-01-15 08:00' }).expect(400);
    });

    it('who may calculate: Booking staff yes, Accountant no (quote.create); not in the plan → MODULE_NOT_IN_PLAN', async () => {
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      await calculate(staff, {}).expect(200);
      const accountant = await loginAs(ctx, 'bareilly', 'accountant');
      await calculate(accountant, {}).expect(403);
      await ctx.db.tenantModuleOverride.create({
        data: {
          tenantId: ctx.seed.tenants.bareilly.id,
          moduleKey: 'pricing',
          enabled: false,
          reason: 'test: no pricing',
        },
      });
      for (const response of [
        await owner.get('/api/v1/pricing-rules').expect(403),
        await owner.get('/api/v1/routes').expect(403),
        await calculate(owner, {}).expect(403),
      ]) {
        expect(errorOf(response)).toEqual(
          expect.objectContaining({ code: 'MODULE_NOT_IN_PLAN', details: { module: 'pricing' } }),
        );
      }
    });
  });

  it("T1/T3/T4: company A cannot read, change or use company B's prices, routes or categories", async () => {
    const b = await loginAs(ctx, 'demo2', 'owner');
    const sedanB = data<VehicleCategoryView>(
      await b.post('/api/v1/vehicle-categories', { name: 'Sedan', seats: 4 }).expect(201),
    );
    const ruleB = await addRule(b, sedanB.id);
    const routeB = await addRoute(b);
    // T1: reads by id.
    await owner.get(`/api/v1/pricing-rules/${ruleB.id}`).expect(404);
    await owner.get(`/api/v1/routes/${routeB.id}`).expect(404);
    // T3: changes by id; B's rows stay as they were.
    await owner
      .post(`/api/v1/pricing-rules/${ruleB.id}/versions`, {
        basedOnVersionNo: 1,
        rates: SEDAN_ONE_WAY,
      })
      .expect(404);
    await owner.patch(`/api/v1/pricing-rules/${ruleB.id}`, { isActive: false }).expect(404);
    await owner.patch(`/api/v1/routes/${routeB.id}`, { distanceKm: '1' }).expect(404);
    await owner.delete(`/api/v1/routes/${routeB.id}`).expect(404);
    const stillB = await ctx.db.pricingRule.findUniqueOrThrow({
      where: { id: ruleB.id },
      include: { versions: true },
    });
    expect([stillB.isActive, stillB.versions.length]).toEqual([true, 1]);
    expect(
      (
        await ctx.db.routeDistance.findUniqueOrThrow({ where: { id: routeB.id } })
      ).distanceKm.toFixed(1),
    ).toBe('250.0');
    // T4: B's category cannot be priced or quoted from A.
    const foreign = await owner
      .post('/api/v1/pricing-rules', {
        vehicleCategoryId: sedanB.id,
        tripType: 'ONE_WAY',
        rates: SEDAN_ONE_WAY,
      })
      .expect(400);
    expect(fieldsOf(foreign)).toEqual(['vehicleCategoryId']);
    await calculate(owner, { vehicleCategoryId: sedanB.id }).expect(400);
    // Lists show only the company's own rows.
    const overview = data<PricingOverview>(await owner.get('/api/v1/pricing-rules').expect(200));
    expect(overview.rules).toEqual([]);
    expect(data<RouteView[]>(await owner.get('/api/v1/routes').expect(200))).toEqual([]);
  });
});
