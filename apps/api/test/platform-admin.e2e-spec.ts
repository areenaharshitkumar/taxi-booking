import { addDays, periodEndFor, todayIn } from '../src/common/dates';
import { DEMO_PASSWORD } from '../src/seed/demo-data';
import {
  ADMIN_HOST,
  Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  loginAsSuperAdmin,
  resetData,
  type TestContext,
} from './helpers/test-app';

type DataBody<T = Record<string, unknown>> = { data: T };
type ErrorBody = { error: { code: string; details?: Record<string, unknown> } };
const code = (response: { body: unknown }) => (response.body as ErrorBody).error.code;
const data = <T = Record<string, unknown>>(response: { body: unknown }) =>
  (response.body as DataBody<T>).data;

const NEW_OWNER_PASSWORD = 'Sharma-Travels-2026!';

/** Super Admin API (Phase 5, ADR-0014): companies, plans, subscriptions, overrides, support sessions. */
describe('Super Admin API', () => {
  let ctx: TestContext;
  let admin: Browser;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    ({ browser: admin } = await loginAsSuperAdmin(ctx));
  });

  afterAll(async () => {
    await ctx.close();
  });

  const A = () => ctx.seed.tenants.bareilly.id;
  const B = () => ctx.seed.tenants.demo2.id;

  describe('who can reach it', () => {
    const routes = [
      ['get', '/api/v1/platform/dashboard'],
      ['get', '/api/v1/platform/tenants'],
      ['get', '/api/v1/platform/plans'],
      ['get', '/api/v1/platform/settings'],
      ['get', '/api/v1/platform/audit-logs'],
      ['post', '/api/v1/platform/tenants'],
    ] as const;

    it('a company Owner gets 404 on the company site and 401 on the admin host, for every route', async () => {
      const owner = await loginAs(ctx, 'bareilly', 'owner');
      for (const [method, path] of routes) {
        await (method === 'get' ? owner.get(path) : owner.post(path, {})).expect(404);
      }
      const visitor = await Browser.open(ctx, ADMIN_HOST);
      for (const [method, path] of routes) {
        await (method === 'get' ? visitor.get(path) : visitor.post(path, {})).expect(401);
      }
    });

    it('the logged-in Super Admin reaches them on the admin host', async () => {
      const response = await admin.get('/api/v1/platform/dashboard').expect(200);
      expect(data(response)).toMatchObject({
        tenants: { total: 2, active: 2, suspended: 0, setupIncomplete: 0 },
        subscriptions: { TRIAL: 2, ACTIVE: 0, PAST_DUE: 0, EXPIRED: 0, CANCELLED: 0 },
        bookingsThisMonth: null,
      });
    });
  });

  describe('companies (FR-SA-01, FR-SA-02)', () => {
    const newCompany = () => ({
      displayName: 'Sharma Travels',
      slug: 'sharma',
      ownerName: 'Ramesh Sharma',
      ownerEmail: 'ramesh@sharma-travels.test',
      planId: ctx.seed.plans.Basic,
    });

    it('creates a company with subdomain, trial and Owner invitation; the Owner can then log in', async () => {
      const response = await admin.post('/api/v1/platform/tenants', newCompany()).expect(201);
      const created = data<{
        id: string;
        slug: string;
        setupComplete: boolean;
        primaryHost: string;
        inviteEmailSent: boolean;
        subscription: { status: string; planName: string; nextDate: string };
      }>(response);
      expect(created).toMatchObject({
        slug: 'sharma',
        setupComplete: true,
        primaryHost: 'sharma.localhost',
        inviteEmailSent: true,
        subscription: { status: 'TRIAL', planName: 'Basic', nextDate: addDays(todayIn(), 29) },
      });

      // The site works at once, with default settings and the six system roles.
      await new Browser(ctx.app, 'sharma.localhost')
        .get('/api/v1/tenant/public-profile')
        .expect(200);
      expect(await ctx.db.role.count({ where: { tenantId: created.id } })).toBe(6);

      // The Owner sets a password from the email and sees the company's plan.
      const email = ctx.mail.to('ramesh@sharma-travels.test').at(-1)!;
      expect(email.text).toContain('http://sharma.localhost:3000/accept-invite#token=');
      const site = await Browser.open(ctx, 'sharma.localhost');
      await site
        .post('/api/v1/auth/accept-invite', {
          token: ctx.mail.tokenFor('ramesh@sharma-travels.test'),
          password: NEW_OWNER_PASSWORD,
        })
        .expect(200);
      await clearRateLimits(ctx.redis);
      await site
        .post('/api/v1/auth/login', {
          email: 'ramesh@sharma-travels.test',
          password: NEW_OWNER_PASSWORD,
        })
        .expect(200);
      const own = await site.get('/api/v1/tenant/subscription').expect(200);
      expect(data(own)).toMatchObject({ plan: { name: 'Basic' } });

      const entry = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'platform.tenant.created', entityId: created.id },
      });
      expect(entry).toMatchObject({ tenantId: null, actorId: ctx.seed.superAdminId });
    });

    it('refuses bad or reserved addresses, taken addresses, unknown plans and extra fields', async () => {
      for (const slug of ['www', 'admin', 'Bad_Slug', 'ab', '-dash']) {
        const response = await admin
          .post('/api/v1/platform/tenants', { ...newCompany(), slug })
          .expect(400);
        expect(code(response)).toBe('VALIDATION_FAILED');
      }
      const taken = await admin
        .post('/api/v1/platform/tenants', { ...newCompany(), slug: 'bareilly' })
        .expect(409);
      expect(code(taken)).toBe('ALREADY_EXISTS');
      await admin
        .post('/api/v1/platform/tenants', {
          ...newCompany(),
          planId: '3f1c2a9e-7b4d-4e8a-9c1f-2d6e5b8a0c47',
        })
        .expect(400);
      await ctx.db.subscriptionPlan.update({
        where: { id: ctx.seed.plans.Basic },
        data: { isActive: false },
      });
      await admin.post('/api/v1/platform/tenants', newCompany()).expect(400);
      await admin.post('/api/v1/platform/tenants', { ...newCompany(), tenantId: A() }).expect(400);
      expect(await ctx.db.tenant.count()).toBe(2);
    });

    it('a company whose setup did not finish is unreachable until "Finish setup"', async () => {
      const tenant = await ctx.db.tenant.create({
        data: {
          slug: 'halfway',
          displayName: 'Half Way Cabs',
          domains: {
            create: {
              host: 'halfway.localhost',
              type: 'SUBDOMAIN',
              isPrimary: true,
              verifiedAt: new Date(),
            },
          },
          subscription: {
            create: {
              planId: ctx.seed.plans.Basic,
              status: 'TRIAL',
              trialEndsOn: new Date(`${addDays(todayIn(), 10)}T00:00:00Z`),
            },
          },
        },
      });
      const site = new Browser(ctx.app, 'halfway.localhost');
      await site.get('/api/v1/tenant/public-profile').expect(404);
      const list = await admin.get('/api/v1/platform/tenants?q=half').expect(200);
      expect(data<{ setupComplete: boolean }[]>(list)).toEqual([
        expect.objectContaining({ slug: 'halfway', setupComplete: false }),
      ]);

      const done = await admin
        .post(`/api/v1/platform/tenants/${tenant.id}/finish-setup`, {
          ownerName: 'Half Owner',
          ownerEmail: 'owner@halfway.test',
        })
        .expect(200);
      expect(data(done)).toMatchObject({ setupComplete: true, inviteEmailSent: true });
      await site.get('/api/v1/tenant/public-profile').expect(200);
      await admin
        .post(`/api/v1/platform/tenants/${tenant.id}/finish-setup`, {
          ownerName: 'Half Owner',
          ownerEmail: 'owner@halfway.test',
        })
        .expect(409);
    });

    it('suspend takes effect at once (site, login, existing session); reactivate restores it', async () => {
      const owner = await loginAs(ctx, 'bareilly', 'owner');
      await owner.get('/api/v1/tenant/settings').expect(200); // tenant lookup is now cached
      await admin.post(`/api/v1/platform/tenants/${A()}/suspend`, { reason: 'x' }).expect(400);
      const suspended = await admin
        .post(`/api/v1/platform/tenants/${A()}/suspend`, { reason: 'Unpaid for 3 months' })
        .expect(200);
      expect(data(suspended)).toMatchObject({
        status: 'SUSPENDED',
        suspensionReason: 'Unpaid for 3 months',
      });
      expect(code(await owner.get('/api/v1/tenant/settings').expect(403))).toBe('TENANT_SUSPENDED');
      await new Browser(ctx.app, 'bareilly.localhost')
        .get('/api/v1/tenant/public-profile')
        .expect(403);
      // The other company is not affected.
      await (await loginAs(ctx, 'demo2', 'owner')).get('/api/v1/tenant/settings').expect(200);

      await admin.post(`/api/v1/platform/tenants/${A()}/reactivate`).expect(200);
      await owner.get('/api/v1/tenant/settings').expect(200);
      const actions = await ctx.db.auditLog.findMany({
        where: { entityId: A(), action: { startsWith: 'platform.tenant.' } },
        select: { action: true },
        orderBy: { createdAt: 'asc' },
      });
      expect(actions.map((a) => a.action)).toEqual([
        'platform.tenant.suspended',
        'platform.tenant.reactivated',
      ]);
    });

    it('edits the name; lists and filters companies', async () => {
      await admin
        .patch(`/api/v1/platform/tenants/${B()}`, { displayName: 'Demo Two Cabs' })
        .expect(200);
      const profile = await new Browser(ctx.app, 'demo2.localhost')
        .get('/api/v1/tenant/public-profile')
        .expect(200);
      expect(data(profile)).toMatchObject({ name: 'Demo Two Cabs' });
      const list = await admin.get('/api/v1/platform/tenants?q=two').expect(200);
      expect(data<{ slug: string }[]>(list).map((t) => t.slug)).toEqual(['demo2']);
      await admin.get('/api/v1/platform/tenants?tenantId=x').expect(400);
    });

    it('reads a company’s staff, settings and audit log without a support session (read-only)', async () => {
      const users = await admin.get(`/api/v1/platform/tenants/${A()}/users`).expect(200);
      const body = data<{ staff: { email: string; roles: string[] }[]; customerCount: number }>(
        users,
      );
      expect(body.customerCount).toBe(1);
      expect(body.staff.map((u) => u.email)).not.toContain('customer@demo-bareilly.test');
      expect(body.staff.every((u) => u.email.endsWith('@demo-bareilly.test'))).toBe(true);
      await admin.get(`/api/v1/platform/tenants/${A()}/settings`).expect(200);
      const audit = await admin.get(`/api/v1/platform/tenants/${A()}/audit-logs`).expect(200);
      const ids = data<{ entries: { id: string }[] }>(audit).entries.map((e) => e.id);
      const rows = await ctx.db.auditLog.findMany({ where: { id: { in: ids } } });
      expect(rows.every((r) => r.tenantId === A())).toBe(true);
      await admin
        .get('/api/v1/platform/tenants/3f1c2a9e-7b4d-4e8a-9c1f-2d6e5b8a0c47/users')
        .expect(404);
    });
  });

  describe('plans (FR-SA-03)', () => {
    it('lists the placeholder plans with company counts', async () => {
      const response = await admin.get('/api/v1/platform/plans').expect(200);
      const plans =
        data<{ name: string; priceMonthly: string; tenantCount: number; modules: string[] }[]>(
          response,
        );
      expect(plans.map((p) => [p.name, p.priceMonthly, p.tenantCount])).toEqual([
        ['Lite', '499.00', 1],
        ['Basic', '999.00', 0],
        ['Pro', '1999.00', 1],
      ]);
      expect(plans.find((p) => p.name === 'Lite')!.modules).not.toContain('audit');
    });

    it('creates a custom plan (core modules added), refuses duplicate names and float prices', async () => {
      const created = await admin
        .post('/api/v1/platform/plans', {
          name: 'Bareilly Special',
          priceMonthly: '750',
          priceYearly: '7500.5',
          maxVehicles: 12,
          maxDrivers: null,
          maxStaff: 4,
          modules: ['bookings', 'fleet'],
        })
        .expect(201);
      expect(data(created)).toMatchObject({
        priceMonthly: '750.00',
        priceYearly: '7500.50',
        trialDays: 30,
        limits: { VEHICLES: 12, DRIVERS: null, STAFF: 4 },
        modules: ['company', 'staff', 'fleet', 'bookings', 'dashboard'],
      });
      const dup = await admin
        .post('/api/v1/platform/plans', {
          name: 'bareilly special',
          priceMonthly: '1',
          priceYearly: '1',
          maxVehicles: 1,
          maxDrivers: 1,
          maxStaff: 1,
          modules: [],
        })
        .expect(409);
      expect(code(dup)).toBe('ALREADY_EXISTS');
      await admin
        .post('/api/v1/platform/plans', {
          name: 'Floaty',
          priceMonthly: 1.5,
          priceYearly: '1',
          maxVehicles: 1,
          maxDrivers: 1,
          maxStaff: 1,
          modules: [],
        })
        .expect(400);
    });

    it('changing a plan’s modules changes every company on it at once', async () => {
      const demo2 = await loginAs(ctx, 'demo2', 'owner');
      await demo2.get('/api/v1/tenant/audit-logs').expect(403);
      const lite = data<{ modules: string[] }>(
        await admin.get(`/api/v1/platform/plans/${ctx.seed.plans.Lite}`).expect(200),
      );
      await admin
        .patch(`/api/v1/platform/plans/${ctx.seed.plans.Lite}`, {
          modules: [...lite.modules, 'audit'],
        })
        .expect(200);
      await demo2.get('/api/v1/tenant/audit-logs').expect(200);
      expect(
        await ctx.db.auditLog.count({
          where: { action: 'platform.plan.updated', entityId: ctx.seed.plans.Lite },
        }),
      ).toBe(1);
    });
  });

  describe('subscriptions and payments (FR-SA-05, Q-P5-3)', () => {
    it('suggests the next period and renews with a payment; the company sees the payment', async () => {
      const detail = data<{ suggestion: { start: string; end: string } }>(
        await admin.get(`/api/v1/platform/tenants/${A()}/subscription`).expect(200),
      );
      const start = addDays(todayIn(), 30);
      expect(detail.suggestion).toEqual({ start, end: periodEndFor(start, 'MONTHLY') });

      const paid = await admin
        .post(`/api/v1/platform/tenants/${A()}/subscription/payments`, {
          amount: '1999',
          paidOn: todayIn(),
          method: 'UPI',
          reference: 'UPI-REF-12345',
          newPeriodEnd: detail.suggestion.end,
        })
        .expect(201);
      expect(data(paid)).toMatchObject({
        subscription: {
          status: 'ACTIVE',
          periodStart: start,
          periodEnd: detail.suggestion.end,
          graceEndsOn: null,
        },
        payments: [{ amount: '1999.00', method: 'UPI', coversUntil: detail.suggestion.end }],
      });
      const owner = await loginAs(ctx, 'bareilly', 'owner');
      const own = data<{ payments: { amount: string; reference: string }[] }>(
        await owner.get('/api/v1/tenant/subscription').expect(200),
      );
      expect(own.payments).toEqual([
        expect.objectContaining({ amount: '1999.00', reference: 'UPI-REF-12345' }),
      ]);
      // The other company sees nothing of it.
      const other = data<{ payments: unknown[] }>(
        await (await loginAs(ctx, 'demo2', 'owner')).get('/api/v1/tenant/subscription').expect(200),
      );
      expect(other.payments).toEqual([]);
    });

    it('a payment can also be recorded without renewing', async () => {
      const response = await admin
        .post(`/api/v1/platform/tenants/${A()}/subscription/payments`, {
          amount: '500.50',
          paidOn: todayIn(),
          method: 'CASH',
        })
        .expect(201);
      expect(data(response)).toMatchObject({
        subscription: { status: 'TRIAL' },
        payments: [{ amount: '500.50', coversUntil: null }],
      });
    });

    it('refuses zero amounts, future dates, a period ending before it starts, and online payments', async () => {
      const base = { amount: '999', paidOn: todayIn(), method: 'UPI' };
      for (const body of [
        { ...base, amount: '0' },
        { ...base, amount: 999 },
        { ...base, paidOn: addDays(todayIn(), 1) },
        { ...base, newPeriodEnd: todayIn() },
        { ...base, method: 'ONLINE' },
      ]) {
        await admin.post(`/api/v1/platform/tenants/${A()}/subscription/payments`, body).expect(400);
      }
      expect(await ctx.db.subscriptionPayment.count()).toBe(0);
    });

    it('changes plan and cycle, extends the trial, cancels; lists by status', async () => {
      await admin
        .patch(`/api/v1/platform/tenants/${A()}/subscription`, {
          planId: ctx.seed.plans.Lite,
          billingCycle: 'YEARLY',
        })
        .expect(200);
      const owner = await loginAs(ctx, 'bareilly', 'owner');
      expect(code(await owner.get('/api/v1/tenant/audit-logs').expect(403))).toBe(
        'MODULE_NOT_IN_PLAN',
      );

      const extended = await admin
        .patch(`/api/v1/platform/tenants/${A()}/subscription`, {
          trialEndsOn: addDays(todayIn(), 60),
        })
        .expect(200);
      expect(data(extended)).toMatchObject({
        subscription: { status: 'TRIAL', trialEndsOn: addDays(todayIn(), 60), price: '4990.00' },
      });
      await admin
        .patch(`/api/v1/platform/tenants/${A()}/subscription`, {
          trialEndsOn: addDays(todayIn(), -1),
        })
        .expect(400);

      const cancelled = await admin
        .post(`/api/v1/platform/tenants/${A()}/subscription/cancel`, {
          reason: 'Closed the business',
        })
        .expect(200);
      expect(data(cancelled)).toMatchObject({ subscription: { status: 'CANCELLED' } });
      // Cancelling never suspends the company (FR-SA-06b).
      await owner.get('/api/v1/tenant/settings').expect(200);

      const list = await admin.get('/api/v1/platform/subscriptions?status=cancelled').expect(200);
      expect(data<{ tenant: { slug: string } }[]>(list).map((r) => r.tenant.slug)).toEqual([
        'bareilly',
      ]);
    });
  });

  describe('overrides and feature switches (FR-SA-04, FR-SA-07)', () => {
    it('adds and removes a module for one company; core modules cannot be switched off', async () => {
      const demo2 = await loginAs(ctx, 'demo2', 'owner');
      await admin
        .put(`/api/v1/platform/tenants/${B()}/modules/audit`, {
          enabled: true,
          reason: 'Pilot customer',
        })
        .expect(200);
      await demo2.get('/api/v1/tenant/audit-logs').expect(200);
      const access = data<{ effective: { modules: Record<string, { source: string }> } }>(
        await admin.get(`/api/v1/platform/tenants/${B()}/access`).expect(200),
      );
      expect(access.effective.modules.audit!.source).toBe('override');
      await admin.delete(`/api/v1/platform/tenants/${B()}/modules/audit`).expect(200);
      await demo2.get('/api/v1/tenant/audit-logs').expect(403);

      await admin
        .put(`/api/v1/platform/tenants/${B()}/modules/company`, { enabled: false, reason: 'try' })
        .expect(400);
      await admin
        .put(`/api/v1/platform/tenants/${B()}/modules/nonsense`, { enabled: true, reason: 'try' })
        .expect(404);
    });

    it('sets limit overrides (null = no limit) and per-company feature switches', async () => {
      await admin
        .put(`/api/v1/platform/tenants/${B()}/limits/VEHICLES`, {
          maxValue: null,
          reason: 'Big fleet',
        })
        .expect(200);
      await admin
        .put(`/api/v1/platform/tenants/${B()}/limits/TRUCKS`, { maxValue: 1, reason: 'x x' })
        .expect(400);
      await admin
        .put(`/api/v1/platform/tenants/${B()}/features/sms`, {
          enabled: false,
          reason: 'Asked to stop SMS',
        })
        .expect(200);
      const access = data<{
        effective: { limits: Record<string, unknown>; features: Record<string, unknown> };
      }>(await admin.get(`/api/v1/platform/tenants/${B()}/access`).expect(200));
      expect(access.effective.limits.VEHICLES).toEqual({ max: null, source: 'override' });
      expect(access.effective.features.sms).toEqual({
        enabled: false,
        platform: false,
        override: false,
      });
      const own = await (await loginAs(ctx, 'demo2', 'owner')).get('/api/v1/tenant/subscription');
      expect(
        data<{ access: { limits: Record<string, unknown> } }>(own).access.limits.VEHICLES,
      ).toEqual({
        max: null,
        source: 'override',
      });
    });

    it('platform switches cannot be turned ON until the owner approves the service', async () => {
      const response = await admin
        .patch('/api/v1/platform/feature-flags/online_payment', { enabled: true })
        .expect(409);
      expect(code(response)).toBe('NOT_ENABLED');
      await admin
        .patch('/api/v1/platform/feature-flags/online_payment', { enabled: false })
        .expect(200);
      const flags = data<{ key: string; enabled: boolean; providerReady: boolean }[]>(
        await admin.get('/api/v1/platform/feature-flags').expect(200),
      );
      expect(flags.every((f) => !f.enabled && !f.providerReady)).toBe(true);
    });
  });

  describe('support sessions (FR-SA-11, T20)', () => {
    const branding = (tenantId: string) => `/api/v1/platform/tenants/${tenantId}/support/branding`;

    it('T20: without a support session the Super Admin cannot change company data', async () => {
      for (const [path, body] of [
        [branding(A()), { tagline: 'Changed by admin' }],
        [`/api/v1/platform/tenants/${A()}/support/settings`, { payLaterEnabled: true }],
        [`/api/v1/platform/tenants/${A()}/support/website`, { contactAddress: 'Somewhere' }],
      ] as const) {
        expect(code(await admin.patch(path, body).expect(403))).toBe('SUPPORT_SESSION_REQUIRED');
      }
      const settings = await ctx.db.tenantSettings.findUniqueOrThrow({ where: { tenantId: A() } });
      expect(settings).toMatchObject({
        tagline: 'Demo tagline: outstation trips across North India',
      });
    });

    it('with a session: changes are allowed, logged in the company’s own log, and visible to it', async () => {
      await admin
        .post(`/api/v1/platform/tenants/${A()}/support-sessions`, { reason: 'too short' })
        .expect(400);
      const started = await admin
        .post(`/api/v1/platform/tenants/${A()}/support-sessions`, {
          reason: 'Owner asked us to fix the tagline',
        })
        .expect(201);
      const session = data<{ id: string; active: boolean }>(started);
      expect(session.active).toBe(true);
      await admin
        .post(`/api/v1/platform/tenants/${A()}/support-sessions`, {
          reason: 'A second session please',
        })
        .expect(409);

      await admin.patch(branding(A()), { tagline: 'Fixed by support' }).expect(200);
      // The session is for company A only.
      await admin.patch(branding(B()), { tagline: 'Not allowed' }).expect(403);

      const owner = await loginAs(ctx, 'bareilly', 'owner');
      const log = data<{
        entries: { action: string; actorName: string; changes: Record<string, unknown> }[];
      }>(await owner.get('/api/v1/tenant/audit-logs?action=tenant.branding.updated').expect(200));
      expect(log.entries).toEqual([
        expect.objectContaining({
          actorName: 'Platform support',
          changes: expect.objectContaining({
            supportSessionId: session.id,
            tagline: {
              from: 'Demo tagline: outstation trips across North India',
              to: 'Fixed by support',
            },
          }) as unknown,
        }),
      ]);
      const started2 = await owner.get('/api/v1/tenant/audit-logs?action=support.session.started');
      expect(data<{ entries: unknown[] }>(started2).entries).toHaveLength(1);
      const access = data<{ reason: string; active: boolean }[]>(
        await owner.get('/api/v1/tenant/support-access').expect(200),
      );
      expect(access).toEqual([
        expect.objectContaining({ reason: 'Owner asked us to fix the tagline', active: true }),
      ]);

      // The admin's own list marks the session as theirs.
      const list = data<{ id: string; mine: boolean; active: boolean }[]>(
        await admin.get(`/api/v1/platform/tenants/${A()}/support-sessions`).expect(200),
      );
      expect(list).toEqual([expect.objectContaining({ id: session.id, mine: true, active: true })]);

      // Ended → no more changes.
      await admin
        .post(`/api/v1/platform/tenants/${A()}/support-sessions/${session.id}/end`)
        .expect(200);
      await admin.patch(branding(A()), { tagline: 'Too late' }).expect(403);
    });

    it('an expired session no longer allows changes', async () => {
      const started = await admin
        .post(`/api/v1/platform/tenants/${A()}/support-sessions`, {
          reason: 'Checking settings for owner',
        })
        .expect(201);
      await ctx.db.supportSession.update({
        where: { id: data<{ id: string }>(started).id },
        data: {
          startedAt: new Date(Date.now() - 2 * 3_600_000),
          expiresAt: new Date(Date.now() - 1000),
        },
      });
      expect(code(await admin.patch(branding(A()), { tagline: 'Late' }).expect(403))).toBe(
        'SUPPORT_SESSION_REQUIRED',
      );
      // A new session can be opened after the old one ran out.
      await admin
        .post(`/api/v1/platform/tenants/${A()}/support-sessions`, {
          reason: 'Second attempt for owner',
        })
        .expect(201);
    });

    it('re-sends the Owner invitation only inside a session, and only while it is pending', async () => {
      await admin
        .post('/api/v1/platform/tenants', {
          displayName: 'Sharma Travels',
          slug: 'sharma',
          ownerName: 'Ramesh Sharma',
          ownerEmail: 'ramesh@sharma-travels.test',
          planId: ctx.seed.plans.Basic,
        })
        .expect(201);
      const sharma = await ctx.db.tenant.findUniqueOrThrow({ where: { slug: 'sharma' } });
      const resend = `/api/v1/platform/tenants/${sharma.id}/support/resend-owner-invite`;
      await admin.post(resend).expect(403);
      await admin
        .post(`/api/v1/platform/tenants/${sharma.id}/support-sessions`, {
          reason: 'Owner did not get the email',
        })
        .expect(201);
      ctx.mail.clear();
      const sent = await admin.post(resend).expect(200);
      expect(data(sent)).toEqual({ email: 'ramesh@sharma-travels.test', emailSent: true });
      expect(ctx.mail.to('ramesh@sharma-travels.test')).toHaveLength(1);

      // bareilly's Owner already has a password.
      await admin
        .post(`/api/v1/platform/tenants/${A()}/support-sessions`, {
          reason: 'Owner asked for a new link',
        })
        .expect(201);
      await admin.post(`/api/v1/platform/tenants/${A()}/support/resend-owner-invite`).expect(409);
    });
  });

  describe('settings and audit log (FR-SA-08, FR-SA-09, Q-P5-5)', () => {
    it('reminder time, reminder days and grace days can be changed; bad values are refused', async () => {
      const before = data(await admin.get('/api/v1/platform/settings').expect(200));
      expect(before).toMatchObject({
        platformName: 'TaxiPlatform',
        reminderTime: '09:00',
        reminderDays: [7, 1],
        defaultGraceDays: 7,
        timeZone: 'Asia/Kolkata',
      });
      const after = await admin
        .patch('/api/v1/platform/settings', {
          reminderTime: '08:30',
          reminderDays: [1, 14, 3, 14],
          defaultGraceDays: 10,
          supportEmail: 'Help@TaxiPlatform.test',
        })
        .expect(200);
      expect(data(after)).toMatchObject({
        reminderTime: '08:30',
        reminderDays: [14, 3, 1],
        defaultGraceDays: 10,
        supportEmail: 'help@taxiplatform.test',
      });
      for (const body of [
        { reminderTime: '9am' },
        { reminderDays: [] },
        { reminderDays: [0] },
        { defaultGraceDays: 61 },
        { reservedSubdomains: ['x'] },
      ]) {
        await admin.patch('/api/v1/platform/settings', body).expect(400);
      }
    });

    it('platform scope shows only platform entries; company scope only that company', async () => {
      await loginAs(ctx, 'bareilly', 'owner');
      const platform = data<{ entries: { id: string }[] }>(
        await admin.get('/api/v1/platform/audit-logs?limit=100').expect(200),
      );
      const platformRows = await ctx.db.auditLog.findMany({
        where: { id: { in: platform.entries.map((e) => e.id) } },
      });
      expect(platformRows.length).toBeGreaterThan(0);
      expect(platformRows.every((r) => r.tenantId === null)).toBe(true);

      await admin.get('/api/v1/platform/audit-logs?scope=tenant').expect(400);
      const company = data<{ entries: { id: string }[] }>(
        await admin.get(`/api/v1/platform/audit-logs?scope=tenant&tenantId=${A()}`).expect(200),
      );
      const companyRows = await ctx.db.auditLog.findMany({
        where: { id: { in: company.entries.map((e) => e.id) } },
      });
      expect(companyRows.length).toBeGreaterThan(0);
      expect(companyRows.every((r) => r.tenantId === A())).toBe(true);
    });
  });

  it('a password login alone (without the 2-step code) never reaches the Super Admin API', async () => {
    const browser = await Browser.open(ctx, ADMIN_HOST);
    await clearRateLimits(ctx.redis);
    await browser
      .post('/api/v1/platform/auth/login', {
        email: 'superadmin@taxiplatform.test',
        password: DEMO_PASSWORD,
      })
      .expect(200);
    await browser.get('/api/v1/platform/tenants').expect(401);
  });
});
