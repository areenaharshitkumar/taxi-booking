import { FEATURE_FLAG_KEYS } from '@taxi/shared';
import {
  Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  resetData,
  type TestContext,
} from './helpers/test-app';

type DataBody<T> = { data: T };
type ErrorBody = { error: { code: string } };
interface SettingsView {
  booking: {
    advancePercent: string;
    payLaterEnabled: boolean;
    quoteValidityHours: number;
    minLeadTimeMinutes: number;
    assignmentBufferMinutes: number;
    roundingMode: string;
  };
  branding: { primaryColor: string | null; accentColor: string | null; tagline: string | null };
  contact: { phone: string | null; email: string | null; address: string | null };
  locale: string;
  timezone: string;
  features: Record<string, boolean>;
}

const allOff = Object.fromEntries(FEATURE_FLAG_KEYS.map((key) => [key, false]));

/** The tenant's own settings, branding, website contact details and feature switches (Phase 4). */
describe('Tenant settings API', () => {
  let ctx: TestContext;
  let owner: Browser;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    await clearRateLimits(ctx.redis);
    owner = await loginAs(ctx, 'bareilly', 'owner');
  });

  afterAll(async () => {
    await ctx.close();
  });

  const view = async (browser: Browser = owner): Promise<SettingsView> =>
    ((await browser.get('/api/v1/tenant/settings').expect(200)).body as DataBody<SettingsView>)
      .data;

  it('starts with the documented defaults (05 §3.1) and every integration "Coming soon" (off)', async () => {
    expect(await view()).toEqual({
      booking: {
        advancePercent: '20.00',
        payLaterEnabled: false,
        quoteValidityHours: 48,
        minLeadTimeMinutes: 120,
        assignmentBufferMinutes: 60,
        roundingMode: 'NEAREST_1_HALF_UP',
        // Phase 6 (owner decision Q-P6-5) and the setup checklist.
        driverContactVisibility: 'ASSIGNED_UNTIL_COMPLETE',
        driverContactMode: 'SHOW_NUMBER',
        // Phase 7 (owner decision Q-P7-5): applied to trips from Phase 9.
        customerContactForDriver: 'ASSIGNED_UNTIL_COMPLETE',
        confirmedAt: null,
      },
      branding: {
        primaryColor: '#1d4ed8',
        accentColor: null,
        tagline: 'Demo tagline: outstation trips across North India',
        logoUrl: null,
      },
      website: { heroHeading: null, heroSubtext: null },
      contact: { phone: null, email: null, address: null },
      locale: 'en-IN',
      timezone: 'Asia/Kolkata',
      features: allOff,
      updatedAt: expect.any(String) as unknown,
    });
  });

  it('the Owner changes booking settings; money-related values stay decimal strings; it is audited', async () => {
    const response = await owner
      .patch('/api/v1/tenant/settings', { advancePercent: '25.5', payLaterEnabled: true })
      .expect(200);
    const data = (response.body as DataBody<SettingsView>).data;
    expect(data.booking).toMatchObject({ advancePercent: '25.50', payLaterEnabled: true });

    const entry = await ctx.db.auditLog.findFirstOrThrow({
      where: { tenantId: ctx.seed.tenants.bareilly.id, action: 'tenant.settings.updated' },
    });
    expect(entry.actorId).toBe(ctx.seed.tenants.bareilly.users.owner);
    expect(entry.changes).toEqual({
      advancePercent: { from: '20.00', to: '25.50' },
      payLaterEnabled: { from: false, to: true },
    });
  });

  it.each<[Record<string, unknown>, string]>([
    [{}, 'nothing to change'],
    [{ advancePercent: 25.5 }, 'a JS number instead of a decimal string'],
    [{ advancePercent: '100.01' }, 'over 100'],
    [{ advancePercent: '20.555' }, 'three decimals'],
    [{ quoteValidityHours: 0 }, 'below the range'],
    [{ quoteValidityHours: 721 }, 'above the range'],
    [{ minLeadTimeMinutes: 1.5 }, 'not a whole number'],
    [{ roundingMode: 'ALWAYS_UP' }, 'unknown rounding mode'],
    [{ timezone: 'Europe/London' }, 'a field that cannot be changed here'],
  ])('refuses %j (%s) with 400', async (body) => {
    const response = await owner.patch('/api/v1/tenant/settings', body).expect(400);
    expect((response.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
  });

  it('branding: colours are stored lowercase, the tagline trimmed; null clears a value', async () => {
    const response = await owner
      .patch('/api/v1/tenant/branding', {
        primaryColor: '#AABBCC',
        accentColor: '#00ff7f',
        tagline: '  Safe rides, fair prices  ',
      })
      .expect(200);
    expect((response.body as DataBody<SettingsView>).data.branding).toEqual({
      primaryColor: '#aabbcc',
      accentColor: '#00ff7f',
      tagline: 'Safe rides, fair prices',
      logoUrl: null,
    });
    await owner.patch('/api/v1/tenant/branding', { accentColor: null }).expect(200);
    expect((await view()).branding.accentColor).toBeNull();

    for (const bad of [{ primaryColor: 'red' }, { tagline: 'two\nlines' }, { logo: 'x.png' }]) {
      await owner.patch('/api/v1/tenant/branding', bad).expect(400);
    }
  });

  it('website contact: Indian mobiles become +91…, emails lowercase; bad values are refused', async () => {
    const response = await owner
      .patch('/api/v1/tenant/website', {
        contactPhone: '98765 43210',
        contactEmail: 'Bookings@Demo-Bareilly.Test',
        contactAddress: 'Civil Lines, Bareilly',
      })
      .expect(200);
    expect((response.body as DataBody<SettingsView>).data.contact).toEqual({
      phone: '+919876543210',
      email: 'bookings@demo-bareilly.test',
      address: 'Civil Lines, Bareilly',
    });
    await owner.patch('/api/v1/tenant/website', { contactPhone: '12345' }).expect(400);
    await owner.patch('/api/v1/tenant/website', { contactEmail: 'not-an-email' }).expect(400);
  });

  it('the public profile shows branding and contact, but never internal booking settings', async () => {
    await owner.patch('/api/v1/tenant/website', { contactPhone: '9876543210' }).expect(200);
    const response = await new Browser(ctx.app, 'bareilly.localhost')
      .get('/api/v1/tenant/public-profile')
      .expect(200);
    const profile = (response.body as DataBody<Record<string, unknown>>).data;
    expect(profile).toMatchObject({
      slug: 'bareilly',
      name: 'Demo Taxi Co.',
      contact: { phone: '+919876543210', email: null, address: null },
      features: allOff,
    });
    expect(profile).not.toHaveProperty('booking');
    expect(JSON.stringify(profile)).not.toMatch(/advancePercent|tenantId|"id"/);
  });

  describe('permissions (backend-enforced)', () => {
    it.each([
      ['manager', 200, 403],
      ['staff', 403, 403],
      ['accountant', 403, 403],
      ['driver', 403, 403],
      ['customer', 403, 403],
    ] as const)('%s: read %i, change %i', async (local, read, change) => {
      const browser = await loginAs(ctx, 'bareilly', local);
      await browser.get('/api/v1/tenant/settings').expect(read);
      await browser.patch('/api/v1/tenant/settings', { payLaterEnabled: true }).expect(change);
      await browser.patch('/api/v1/tenant/branding', { tagline: 'x' }).expect(change);
      await browser.patch('/api/v1/tenant/website', { contactAddress: 'x' }).expect(change);
    });

    it('not logged in: 401; the public profile needs no login', async () => {
      const visitor = await Browser.open(ctx, 'bareilly.localhost');
      await visitor.get('/api/v1/tenant/settings').expect(401);
      await visitor.patch('/api/v1/tenant/settings', { payLaterEnabled: true }).expect(401);
      await visitor.get('/api/v1/tenant/domains').expect(401);
      await visitor.get('/api/v1/tenant/public-profile').expect(200);
    });
  });

  describe('feature switches (platform AND tenant)', () => {
    const features = async (slug: 'bareilly' | 'demo2') => {
      const browser = await loginAs(ctx, slug, 'owner');
      return (await view(browser)).features;
    };

    it('a tenant override can never turn on what the platform has not enabled', async () => {
      await ctx.db.tenantFeatureOverride.create({
        data: {
          tenantId: ctx.seed.tenants.bareilly.id,
          key: 'online_payment',
          enabled: true,
          reason: 'test: tries to enable',
        },
      });
      expect((await features('bareilly')).online_payment).toBe(false);
    });

    it('platform ON → on for every tenant, unless that tenant is switched off', async () => {
      await ctx.db.platformFeatureFlag.update({ where: { key: 'sms' }, data: { enabled: true } });
      await ctx.db.tenantFeatureOverride.create({
        data: {
          tenantId: ctx.seed.tenants.demo2.id,
          key: 'sms',
          enabled: false,
          reason: 'test: switched off for demo2',
        },
      });
      expect((await features('bareilly')).sms).toBe(true);
      expect((await features('demo2')).sms).toBe(false);
      expect((await features('bareilly')).whatsapp).toBe(false);
    });
  });

  it('lists only this tenant’s own web addresses', async () => {
    const response = await owner.get('/api/v1/tenant/domains').expect(200);
    expect((response.body as DataBody<{ host: string; isPrimary: boolean }[]>).data).toEqual([
      expect.objectContaining({ host: 'bareilly.localhost', isPrimary: true, type: 'SUBDOMAIN' }),
    ]);
  });
});
