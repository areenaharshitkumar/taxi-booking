import { CORE_MODULES } from '@taxi/shared';
import { addDays, todayIn } from '../src/common/dates';
import {
  type Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  resetData,
  type TestContext,
} from './helpers/test-app';

type DataBody<T> = { data: T };
type ErrorBody = { error: { code: string; details?: { module?: string } } };
interface AuditPageBody {
  entries: { id: string; action: string; actorName: string | null }[];
  nextBefore: string | null;
}

/**
 * Plan modules (ADR-0014 §5): a route whose permission belongs to a module that is not in the company's plan
 * answers 403 MODULE_NOT_IN_PLAN. Demo company "bareilly" is on Pro (all modules), "demo2" on the test
 * plan Lite (no Audit, Notifications, Portals).
 */
describe('Plans: module check, own subscription, audit log, support access', () => {
  let ctx: TestContext;
  let bareilly: Browser;
  let demo2: Browser;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    await clearRateLimits(ctx.redis);
    bareilly = await loginAs(ctx, 'bareilly', 'owner');
    demo2 = await loginAs(ctx, 'demo2', 'owner');
  });

  afterAll(async () => {
    await ctx.close();
  });

  describe('MODULE_NOT_IN_PLAN', () => {
    it('Lite has no Audit module: 403 MODULE_NOT_IN_PLAN; core modules still work', async () => {
      const response = await demo2.get('/api/v1/tenant/audit-logs').expect(403);
      expect((response.body as ErrorBody).error).toMatchObject({
        code: 'MODULE_NOT_IN_PLAN',
        details: { module: 'audit' },
      });
      await demo2.get('/api/v1/tenant/settings').expect(200);
      await demo2.get('/api/v1/tenant/subscription').expect(200);
      await bareilly.get('/api/v1/tenant/audit-logs').expect(200);
    });

    it('the plan is checked before the role: a Lite staff member also gets MODULE_NOT_IN_PLAN', async () => {
      const staff = await loginAs(ctx, 'demo2', 'staff');
      const response = await staff.get('/api/v1/tenant/audit-logs').expect(403);
      expect((response.body as ErrorBody).error.code).toBe('MODULE_NOT_IN_PLAN');
      // On Pro the module is there, so the normal permission check answers (staff has no audit.read).
      const proStaff = await loginAs(ctx, 'bareilly', 'staff');
      const forbidden = await proStaff.get('/api/v1/tenant/audit-logs').expect(403);
      expect((forbidden.body as ErrorBody).error.code).toBe('FORBIDDEN');
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager.get('/api/v1/tenant/audit-logs').expect(200);
    });

    it('per-company overrides add or remove a module, and changes apply on the next request', async () => {
      await ctx.db.tenantModuleOverride.create({
        data: {
          tenantId: ctx.seed.tenants.demo2.id,
          moduleKey: 'audit',
          enabled: true,
          reason: 'test: added for demo2',
        },
      });
      await demo2.get('/api/v1/tenant/audit-logs').expect(200);

      await ctx.db.tenantModuleOverride.create({
        data: {
          tenantId: ctx.seed.tenants.bareilly.id,
          moduleKey: 'audit',
          enabled: false,
          reason: 'test: removed for bareilly',
        },
      });
      await bareilly.get('/api/v1/tenant/audit-logs').expect(403);
    });

    it('moving a company to another plan changes its modules at once', async () => {
      await ctx.db.tenantSubscription.update({
        where: { tenantId: ctx.seed.tenants.demo2.id },
        data: { planId: ctx.seed.plans.Pro },
      });
      await demo2.get('/api/v1/tenant/audit-logs').expect(200);
    });

    it('a company without any subscription keeps only the core modules (fail closed)', async () => {
      await ctx.db.tenantSubscription.delete({ where: { tenantId: ctx.seed.tenants.bareilly.id } });
      await bareilly.get('/api/v1/tenant/audit-logs').expect(403);
      await bareilly.get('/api/v1/tenant/settings').expect(200);
      const view = await bareilly.get('/api/v1/tenant/subscription').expect(200);
      const data = (
        view.body as DataBody<{
          subscription: null;
          access: { modules: Record<string, { enabled: boolean }> };
        }>
      ).data;
      expect(data.subscription).toBeNull();
      const on = Object.entries(data.access.modules)
        .filter(([, m]) => m.enabled)
        .map(([key]) => key)
        .sort();
      expect(on).toEqual([...CORE_MODULES].sort());
    });
  });

  describe('GET /tenant/subscription (own plan only)', () => {
    it('shows the own plan, dates, price as a decimal string, modules and limits', async () => {
      const response = await demo2.get('/api/v1/tenant/subscription').expect(200);
      const data = (response.body as DataBody<Record<string, unknown>>).data;
      expect(data).toMatchObject({
        plan: { name: 'Lite' },
        subscription: {
          status: 'TRIAL',
          billingCycle: 'MONTHLY',
          price: '499.00',
          trialEndsOn: addDays(todayIn(), 29),
        },
        access: {
          modules: {
            audit: { enabled: false, source: 'none' },
            company: { enabled: true, source: 'core' },
            bookings: { enabled: true, source: 'plan' },
          },
          limits: { VEHICLES: { max: 2, source: 'plan' } },
          features: { sms: { enabled: false, platform: false, override: null } },
        },
        payments: [],
      });
      // Nothing about other plans or other companies.
      expect(JSON.stringify(data)).not.toMatch(/Pro|Basic|bareilly/i);
    });

    it('needs subscription.read (Owner only by default)', async () => {
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager.get('/api/v1/tenant/subscription').expect(403);
      const accountant = await loginAs(ctx, 'bareilly', 'accountant');
      await accountant.get('/api/v1/tenant/subscription').expect(403);
    });
  });

  describe('GET /tenant/audit-logs (own entries only)', () => {
    it('lists only this company’s entries, newest first, with user names', async () => {
      const response = await bareilly.get('/api/v1/tenant/audit-logs').expect(200);
      const page = (response.body as DataBody<AuditPageBody>).data;
      expect(page.entries.length).toBeGreaterThan(0);
      const ids = page.entries.map((e) => e.id);
      const rows = await ctx.db.auditLog.findMany({ where: { id: { in: ids } } });
      expect(rows.every((r) => r.tenantId === ctx.seed.tenants.bareilly.id)).toBe(true);
      expect(page.entries[0]).toMatchObject({
        action: 'auth.login.succeeded',
        actorName: 'Demo Owner',
      });
    });

    it('pages with nextBefore; a cursor from another company gives an empty page', async () => {
      await loginAs(ctx, 'bareilly', 'manager');
      const first = (
        (await bareilly.get('/api/v1/tenant/audit-logs?limit=1').expect(200))
          .body as DataBody<AuditPageBody>
      ).data;
      expect(first.entries).toHaveLength(1);
      expect(first.nextBefore).toBe(first.entries[0]!.id);
      const second = (
        (
          await bareilly
            .get(`/api/v1/tenant/audit-logs?limit=1&before=${first.nextBefore!}`)
            .expect(200)
        ).body as DataBody<AuditPageBody>
      ).data;
      expect(second.entries[0]!.id).not.toBe(first.entries[0]!.id);

      const foreign = await ctx.db.auditLog.findFirstOrThrow({
        where: { tenantId: ctx.seed.tenants.demo2.id },
      });
      const leaked = (
        (await bareilly.get(`/api/v1/tenant/audit-logs?before=${foreign.id}`).expect(200))
          .body as DataBody<AuditPageBody>
      ).data;
      expect(leaked).toEqual({ entries: [], nextBefore: null });
    });

    it('filters by action prefix; unknown query parameters such as tenantId are refused', async () => {
      const page = (
        (await bareilly.get('/api/v1/tenant/audit-logs?action=auth.login.').expect(200))
          .body as DataBody<AuditPageBody>
      ).data;
      expect(page.entries.every((e) => e.action.startsWith('auth.login.'))).toBe(true);
      await bareilly
        .get(`/api/v1/tenant/audit-logs?tenantId=${ctx.seed.tenants.demo2.id}`)
        .expect(400);
      await bareilly.get('/api/v1/tenant/audit-logs?limit=1000').expect(400);
    });
  });

  describe('GET /tenant/support-access (every plan)', () => {
    it('shows the own support sessions only, also on Lite', async () => {
      await ctx.db.supportSession.create({
        data: {
          tenantId: ctx.seed.tenants.demo2.id,
          platformAdminId: ctx.seed.superAdminId,
          adminName: 'Demo Super Admin',
          reason: 'Owner asked for help with branding',
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      });
      const own = await demo2.get('/api/v1/tenant/support-access').expect(200);
      expect((own.body as DataBody<unknown[]>).data).toEqual([
        expect.objectContaining({
          adminName: 'Demo Super Admin',
          reason: 'Owner asked for help with branding',
          active: true,
          endedAt: null,
        }),
      ]);
      const other = await bareilly.get('/api/v1/tenant/support-access').expect(200);
      expect((other.body as DataBody<unknown[]>).data).toEqual([]);
    });
  });
});
