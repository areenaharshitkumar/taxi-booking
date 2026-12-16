import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DELEGABLE_PERMISSIONS,
  type DashboardView,
  type PageView,
  type PaymentDetailsView,
  type SetupChecklistView,
} from '@taxi/shared';
import { demoEmail } from '../src/seed/demo-data';
import { TenantResolverService } from '../src/tenancy/tenant-resolver.service';
import {
  Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  removeDemoFleet,
  resetData,
  type TestContext,
} from './helpers/test-app';
import { testImage } from './helpers/test-images';

type DataBody<T> = { data: T };
type ErrorBody = { error: { code: string; details?: Record<string, unknown> } };
const data = <T>(response: { body: unknown }) => (response.body as DataBody<T>).data;
const errorOf = (response: { body: unknown }) => (response.body as ErrorBody).error;

const VALID_GSTIN = '27AAPFU0939F1ZV';

/** Phase 6: the company's own profile, payment details, pages, settings, checklist and dashboard (ADR-0015). */
describe('Company back office (Phase 6)', () => {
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

  const auditOf = (action: string) =>
    ctx.db.auditLog.findMany({ where: { action }, orderBy: { createdAt: 'asc' } });

  describe('profile (FR-OWN-01)', () => {
    it('the Owner changes names and GSTIN; the website uses the new name at once; audited', async () => {
      expect(data(await owner.get('/api/v1/tenant/profile').expect(200))).toEqual({
        slug: 'bareilly',
        displayName: 'Demo Taxi Co.',
        legalName: null,
        gstin: null,
        primaryHost: 'bareilly.localhost',
      });
      // Seen once, so the name is cached by the tenant lookup.
      await owner.get('/api/v1/tenant/public-profile').expect(200);
      const updated = await owner
        .patch('/api/v1/tenant/profile', {
          displayName: 'Sharma Travels',
          legalName: 'Sharma Travels Pvt Ltd',
          gstin: VALID_GSTIN.toLowerCase(),
        })
        .expect(200);
      expect(data(updated)).toEqual(
        expect.objectContaining({ displayName: 'Sharma Travels', gstin: VALID_GSTIN }),
      );
      const site = await owner.get('/api/v1/tenant/public-profile').expect(200);
      expect(data<{ name: string }>(site).name).toBe('Sharma Travels');
      const [entry] = await auditOf('tenant.profile.updated');
      expect(entry).toEqual(
        expect.objectContaining({
          tenantId: ctx.seed.tenants.bareilly.id,
          actorId: ctx.seed.tenants.bareilly.users.owner,
          changes: {
            displayName: { from: 'Demo Taxi Co.', to: 'Sharma Travels' },
            legalName: { from: null, to: 'Sharma Travels Pvt Ltd' },
            gstin: { from: null, to: VALID_GSTIN },
          },
        }),
      );
      // The other company is untouched.
      const other = await ctx.db.tenant.findUniqueOrThrow({
        where: { id: ctx.seed.tenants.demo2.id },
      });
      expect(other.displayName).toBe('Second Demo Cabs');
    });

    it('refuses a GSTIN with a wrong check character, unknown fields and other roles', async () => {
      const bad = await owner
        .patch('/api/v1/tenant/profile', { gstin: '27AAPFU0939F1ZW' })
        .expect(400);
      expect(errorOf(bad).details).toEqual({
        fields: [expect.objectContaining({ field: 'gstin' })],
      });
      await owner
        .patch('/api/v1/tenant/profile', {
          tenantId: ctx.seed.tenants.demo2.id,
          displayName: 'X Y',
        })
        .expect(400);
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager.get('/api/v1/tenant/profile').expect(200);
      await manager.patch('/api/v1/tenant/profile', { displayName: 'Manager Co' }).expect(403);
    });
  });

  describe('payment details (Q-P6-4: Owner only, audited, display choice)', () => {
    const bank = {
      accountHolderName: 'Demo Taxi Co',
      accountNumber: '1234 5678 9012',
      ifsc: 'sbin0001234',
      bankName: 'Demo Bank',
    };

    it('starts empty; the Owner saves UPI only, then UPI + bank; customers-facing choice is stored', async () => {
      expect(data(await owner.get('/api/v1/tenant/payment-details').expect(200))).toBeNull();
      const upiOnly = await owner
        .put('/api/v1/tenant/payment-details', {
          upiId: 'DemoTaxi@OKBANK',
          bank: null,
          displayMode: 'UPI_ONLY',
        })
        .expect(200);
      expect(data<PaymentDetailsView>(upiOnly)).toEqual(
        expect.objectContaining({ upiId: 'demotaxi@okbank', bank: null, displayMode: 'UPI_ONLY' }),
      );
      await owner
        .put('/api/v1/tenant/payment-details', {
          upiId: 'demotaxi@okbank',
          bank: null,
          displayMode: 'UPI_AND_BANK',
        })
        .expect(400);
      const both = await owner
        .put('/api/v1/tenant/payment-details', {
          upiId: 'demotaxi@okbank',
          bank,
          displayMode: 'UPI_AND_BANK',
        })
        .expect(200);
      expect(data<PaymentDetailsView>(both).bank).toEqual({
        accountHolderName: 'Demo Taxi Co',
        accountNumber: '123456789012',
        ifsc: 'SBIN0001234',
        bankName: 'Demo Bank',
      });
    });

    it('every change is audited with the account number masked, and every Owner gets an email', async () => {
      await owner
        .put('/api/v1/tenant/payment-details', {
          upiId: 'a1@okbank',
          bank,
          displayMode: 'UPI_ONLY',
        })
        .expect(200);
      await owner
        .put('/api/v1/tenant/payment-details', {
          upiId: 'b2@okbank',
          bank: { ...bank, accountNumber: '999988887777' },
          displayMode: 'UPI_ONLY',
        })
        .expect(200);
      // Saving the same values again is not a change: no entry, no email.
      await owner
        .put('/api/v1/tenant/payment-details', {
          upiId: 'b2@okbank',
          bank: { ...bank, accountNumber: '999988887777' },
          displayMode: 'UPI_ONLY',
        })
        .expect(200);
      const entries = await auditOf('tenant.payment_details.updated');
      expect(entries).toHaveLength(2);
      expect(entries[1]!.changes).toEqual({
        upiId: { from: 'a1@okbank', to: 'b2@okbank' },
        accountNumber: { from: 'XXXXXXXX9012', to: 'XXXXXXXX7777' },
      });
      expect(JSON.stringify(entries)).not.toContain('123456789012');
      const emails = ctx.mail.to(demoEmail('bareilly', 'owner'));
      expect(emails).toHaveLength(2);
      expect(emails[1]!.subject).toContain('Payment details');
      expect(emails[1]!.text).toContain('b2@okbank');

      await owner.delete('/api/v1/tenant/payment-details').expect(204);
      expect(data(await owner.get('/api/v1/tenant/payment-details').expect(200))).toBeNull();
      expect(await auditOf('tenant.payment_details.removed')).toHaveLength(1);
    });

    it('nobody else can change them, even with every other permission switched on', async () => {
      const roles = data<{ id: string; key: string }[]>(
        await owner.get('/api/v1/roles').expect(200),
      );
      const managerRole = roles.find((r) => r.key === 'manager')!;
      await owner
        .put(`/api/v1/roles/${managerRole.id}/permissions`, { permissions: DELEGABLE_PERMISSIONS })
        .expect(200);
      const refused = await owner
        .put(`/api/v1/roles/${managerRole.id}/permissions`, {
          permissions: [...DELEGABLE_PERMISSIONS, 'payment_details.manage'],
        })
        .expect(403);
      expect(errorOf(refused).details).toEqual({ permissions: ['payment_details.manage'] });
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager.get('/api/v1/tenant/payment-details').expect(200);
      await manager
        .put('/api/v1/tenant/payment-details', {
          upiId: 'thief@okbank',
          bank: null,
          displayMode: 'UPI_ONLY',
        })
        .expect(403);
      await manager.delete('/api/v1/tenant/payment-details').expect(403);
    });

    it('checks UPI ID, IFSC and account number formats, and stays inside the company', async () => {
      for (const body of [
        { upiId: 'no-at-sign', bank: null, displayMode: 'UPI_ONLY' },
        { upiId: 'ok@okbank', bank: { ...bank, ifsc: 'SBIN1001234' }, displayMode: 'UPI_ONLY' },
        { upiId: 'ok@okbank', bank: { ...bank, accountNumber: '12AB' }, displayMode: 'UPI_ONLY' },
        { upiId: 'ok@okbank', bank: { ...bank, bankName: undefined }, displayMode: 'UPI_ONLY' },
      ]) {
        await owner.put('/api/v1/tenant/payment-details', body).expect(400);
      }
      await owner
        .put('/api/v1/tenant/payment-details', {
          upiId: 'ok@okbank',
          bank: null,
          displayMode: 'UPI_ONLY',
        })
        .expect(200);
      const other = await loginAs(ctx, 'demo2', 'owner');
      expect(data(await other.get('/api/v1/tenant/payment-details').expect(200))).toBeNull();
    });
  });

  describe('policy pages (Q-P6-3)', () => {
    it('start as templates with the company details; saving, review mark and reset work', async () => {
      await owner.patch('/api/v1/tenant/website', { contactPhone: '98765 43210' }).expect(200);
      const pages = data<PageView[]>(await owner.get('/api/v1/tenant/pages').expect(200));
      expect(pages.map((p) => p.slug)).toEqual(['TERMS', 'PRIVACY', 'CANCELLATION', 'ABOUT']);
      const terms = pages[0]!;
      expect(terms).toEqual(
        expect.objectContaining({ saved: false, isTemplate: true, reviewedAt: null }),
      );
      expect(terms.body).toContain('Demo Taxi Co.');
      expect(terms.body).toContain('+919876543210');
      expect(terms.body).toContain('20%');

      const saved = data<PageView>(
        await owner
          .put('/api/v1/tenant/pages/terms', {
            title: 'Our terms',
            body: `${terms.body}\r\n\r\nExtra line.`,
          })
          .expect(200),
      );
      expect(saved).toEqual(expect.objectContaining({ saved: true, isTemplate: false }));
      expect(saved.body.endsWith('\n\nExtra line.')).toBe(true);

      const reviewed = data<PageView>(
        await owner.post('/api/v1/tenant/pages/terms/reviewed', { reviewed: true }).expect(200),
      );
      expect(reviewed.reviewedAt).not.toBeNull();
      const publicPage = await owner.get('/api/v1/public/pages/terms').expect(200);
      expect(data(publicPage)).toEqual(
        expect.objectContaining({ slug: 'TERMS', title: 'Our terms', reviewed: true }),
      );
      // Changing the text removes the review mark.
      const edited = data<PageView>(
        await owner
          .put('/api/v1/tenant/pages/terms', { title: 'Our terms', body: 'Short.' })
          .expect(200),
      );
      expect(edited.reviewedAt).toBeNull();

      const reset = data<PageView>(
        await owner.post('/api/v1/tenant/pages/terms/reset').expect(200),
      );
      expect(reset).toEqual(expect.objectContaining({ saved: false, isTemplate: true }));
      expect(await auditOf('tenant.page.updated')).toHaveLength(2);
      expect(await auditOf('tenant.page.reset')).toHaveLength(1);
    });

    it('marking an unsaved template as reviewed freezes its text', async () => {
      const page = data<PageView>(
        await owner.post('/api/v1/tenant/pages/privacy/reviewed', { reviewed: true }).expect(200),
      );
      expect(page).toEqual(expect.objectContaining({ saved: true, isTemplate: true }));
      await owner
        .patch('/api/v1/tenant/website', { contactEmail: 'new@demo-bareilly.test' })
        .expect(200);
      const after = data<PageView[]>(await owner.get('/api/v1/tenant/pages').expect(200));
      expect(after.find((p) => p.slug === 'PRIVACY')!.body).toBe(page.body);
    });

    it('public pages belong to the company of the host; unknown pages and other roles are refused', async () => {
      await owner
        .put('/api/v1/tenant/pages/about', { title: 'About Bareilly', body: 'Bareilly only.' })
        .expect(200);
      const other = await Browser.open(ctx, 'demo2.localhost');
      const page = data<{ title: string; body: string }>(
        await other.get('/api/v1/public/pages/about').expect(200),
      );
      expect(page.title).toBe('About us');
      expect(page.body).toContain('Second Demo Cabs');
      expect(page.body).not.toContain('Bareilly only.');
      await owner.get('/api/v1/public/pages/refunds').expect(404);
      await owner.put('/api/v1/tenant/pages/refunds', { title: 'X', body: 'Y' }).expect(404);
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      await staff.get('/api/v1/tenant/pages').expect(403);
    });
  });

  describe('booking settings additions (Q-P6-5) and the website hero text', () => {
    it('driver contact: when and how, with defaults; confirming marks the checklist step', async () => {
      const before = data<{ booking: Record<string, unknown> }>(
        await owner.get('/api/v1/tenant/settings').expect(200),
      );
      expect(before.booking).toEqual(
        expect.objectContaining({
          driverContactVisibility: 'ASSIGNED_UNTIL_COMPLETE',
          driverContactMode: 'SHOW_NUMBER',
          confirmedAt: null,
        }),
      );
      const changed = data<{ booking: Record<string, unknown> }>(
        await owner
          .patch('/api/v1/tenant/settings', { driverContactMode: 'CALL_BUTTON' })
          .expect(200),
      );
      expect(changed.booking.driverContactMode).toBe('CALL_BUTTON');
      expect(changed.booking.confirmedAt).not.toBeNull();
      await owner.patch('/api/v1/tenant/settings', { driverContactMode: 'SMS' }).expect(400);
      await owner
        .patch('/api/v1/tenant/settings', { driverContactVisibility: 'NEVER' })
        .expect(200);
      const [entry] = await auditOf('tenant.settings.updated');
      expect(entry!.changes).toEqual({
        driverContactMode: { from: 'SHOW_NUMBER', to: 'CALL_BUTTON' },
      });
      await owner.post('/api/v1/tenant/settings/confirm').expect(200);
      expect(await auditOf('tenant.settings.confirmed')).toHaveLength(1);
    });

    it('hero heading and text are part of the website settings and the public profile', async () => {
      await owner
        .patch('/api/v1/tenant/website', {
          heroHeading: 'Outstation taxis from Bareilly',
          heroSubtext: 'Clean cars, clear fares.',
        })
        .expect(200);
      await owner.patch('/api/v1/tenant/website', { heroHeading: 'two\nlines' }).expect(400);
      const site = data<{ website: unknown }>(
        await owner.get('/api/v1/tenant/public-profile').expect(200),
      );
      expect(site.website).toEqual({
        heroHeading: 'Outstation taxis from Bareilly',
        heroSubtext: 'Clean cars, clear fares.',
      });
    });
  });

  describe('setup checklist and dashboard (FR-OWN-07)', () => {
    it('steps turn done as the Owner fills in the company, the fleet and the prices', async () => {
      // Without the demo fleet and prices: the fleet steps (Phase 7) and the price steps (Phase 8) are open too.
      await removeDemoFleet(ctx.db);
      const first = data<SetupChecklistView>(
        await owner.get('/api/v1/tenant/setup-checklist').expect(200),
      );
      expect(first).toEqual(
        expect.objectContaining({ doneCount: 0, totalCount: 10, complete: false }),
      );
      expect(first.steps.find((s) => s.key === 'staff')).toEqual(
        expect.objectContaining({ done: true, optional: true }),
      );
      expect(first.steps.find((s) => s.key === 'vehicles')).toEqual(
        expect.objectContaining({ done: false, optional: false, availableInPhase: null }),
      );
      expect(first.steps.find((s) => s.key === 'pricing')).toEqual(
        expect.objectContaining({ done: false, optional: false, availableInPhase: null }),
      );
      expect(first.steps.find((s) => s.key === 'routes')).toEqual(
        expect.objectContaining({ done: false, optional: false, availableInPhase: null }),
      );
      await owner
        .patch('/api/v1/tenant/website', {
          contactPhone: '9876543210',
          contactAddress: 'Civil Lines, Bareilly',
        })
        .expect(200);
      await owner.upload('/api/v1/tenant/logo', testImage('png', 64, 64)).expect(201);
      await owner
        .put('/api/v1/tenant/payment-details', {
          upiId: 'demo@okbank',
          bank: null,
          displayMode: 'UPI_ONLY',
        })
        .expect(200);
      for (const slug of ['terms', 'privacy', 'cancellation', 'about']) {
        await owner.post(`/api/v1/tenant/pages/${slug}/reviewed`, { reviewed: true }).expect(200);
      }
      await owner.post('/api/v1/tenant/settings/confirm').expect(200);
      const done = data<SetupChecklistView>(
        await owner.get('/api/v1/tenant/setup-checklist').expect(200),
      );
      expect(done).toEqual(
        expect.objectContaining({ doneCount: 5, totalCount: 10, complete: false }),
      );
      // Phase 7: a category, a vehicle and a driver complete the checklist.
      const sedan = data<{ id: string }>(
        await owner.post('/api/v1/vehicle-categories', { name: 'Sedan', seats: 4 }).expect(201),
      );
      await owner
        .post('/api/v1/vehicles', {
          categoryId: sedan.id,
          registrationNo: 'UP25AB1234',
          makeModel: 'Maruti Dzire',
          seatingCapacity: 4,
        })
        .expect(201);
      await owner
        .post('/api/v1/drivers', {
          name: 'Ramesh Kumar',
          mobile: '9876500001',
          licenceNo: 'UP2520190012345',
          licenceExpiry: '2030-06-30',
        })
        .expect(201);
      const fleetDone = data<SetupChecklistView>(
        await owner.get('/api/v1/tenant/setup-checklist').expect(200),
      );
      expect(fleetDone).toEqual(
        expect.objectContaining({ doneCount: 8, totalCount: 10, complete: false }),
      );
      // Phase 8: prices for the category and one route complete the checklist.
      await owner
        .post('/api/v1/pricing-rules', {
          vehicleCategoryId: sedan.id,
          tripType: 'ONE_WAY',
          rates: {
            perKmRate: '12',
            minKmPerDay: 0,
            driverAllowancePerDay: '300',
            nightCharge: '250',
            extraKmRate: '12',
          },
        })
        .expect(201);
      await owner
        .post('/api/v1/routes', {
          fromCity: 'Bareilly',
          toCity: 'Delhi',
          distanceKm: '250',
          durationMinutes: 360,
        })
        .expect(201);
      const complete = data<SetupChecklistView>(
        await owner.get('/api/v1/tenant/setup-checklist').expect(200),
      );
      expect(complete).toEqual(
        expect.objectContaining({ doneCount: 10, totalCount: 10, complete: true }),
      );
    });

    it('dashboard tiles follow the user’s permissions; an open support session is shown', async () => {
      await ctx.db.supportSession.create({
        data: {
          tenantId: ctx.seed.tenants.bareilly.id,
          platformAdminId: ctx.seed.superAdminId,
          adminName: 'Demo Super Admin',
          reason: 'Owner asked for help by phone',
          expiresAt: new Date(Date.now() + 30 * 60_000),
        },
      });
      const full = data<DashboardView>(await owner.get('/api/v1/tenant/dashboard').expect(200));
      expect(full).toEqual(
        expect.objectContaining({
          company: { name: 'Demo Taxi Co.', logoUrl: null },
          staff: { max: 15, used: 3 },
          customers: { total: 3, newThisMonth: 3 },
          supportSession: expect.objectContaining({ adminName: 'Demo Super Admin' }) as unknown,
          checklist: expect.objectContaining({ totalCount: 10 }) as unknown,
        }),
      );
      expect(full.plan).toEqual(
        expect.objectContaining({ name: 'Pro', status: 'TRIAL', trialDaysLeft: 30 }),
      );
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      const limited = data<DashboardView>(await staff.get('/api/v1/tenant/dashboard').expect(200));
      expect(limited).toEqual(
        expect.objectContaining({
          plan: null,
          staff: null,
          supportSession: null,
          checklist: null,
          customers: { total: 3, newThisMonth: 3 },
        }),
      );
    });
  });

  describe('logo upload (07 §8) and T16', () => {
    const logoOf = async (browser: Browser = owner) =>
      data<{ branding: { logoUrl: string | null } }>(
        await browser.get('/api/v1/tenant/public-profile').expect(200),
      ).branding.logoUrl;
    const storageRoot = () => resolve(process.env.FILE_STORAGE_DIR!);
    const fileOnDisk = (url: string) =>
      resolve(
        storageRoot(),
        'tenants',
        ctx.seed.tenants.bareilly.id,
        'branding',
        url.split('/').at(-1)!,
      );

    it('PNG, JPG and WebP are accepted and served with safe headers', async () => {
      for (const [kind, type] of [
        ['jpg', 'image/jpeg'],
        ['webp-lossy', 'image/webp'],
        ['png', 'image/png'],
      ] as const) {
        const image = testImage(kind, 200, 100);
        const uploaded = await owner
          .upload('/api/v1/tenant/logo', image, `logo.${kind}`)
          .expect(201);
        const url = data<{ logoUrl: string }>(uploaded).logoUrl;
        expect(url).toMatch(/^\/api\/v1\/public\/logo\/logo-[0-9a-f]{32}\.(png|jpg|webp)$/);
        const served = await owner.get(url).expect(200);
        expect(served.headers['content-type']).toBe(type);
        expect(served.headers['x-content-type-options']).toBe('nosniff');
        expect(served.headers['content-disposition']).toMatch(/^inline/);
        expect(Buffer.compare(served.body as Buffer, image)).toBe(0);
      }
      expect(await auditOf('tenant.logo.updated')).toHaveLength(3);
    });

    it('T16: another company’s logo file name answers 404, on its host and with X-Tenant', async () => {
      await owner.upload('/api/v1/tenant/logo', testImage('png', 40, 40)).expect(201);
      const url = (await logoOf())!;
      await owner.get(url).expect(200);
      const other = await Browser.open(ctx, 'demo2.localhost');
      await other.get(url).expect(404);
      const apiHost = await Browser.open(ctx, 'localhost', 'demo2');
      await apiHost.get(url).expect(404);
      await other.get('/api/v1/public/logo/..%2F..%2Fsecret.png').expect(404);
    });

    it('a new logo replaces the old one: old URL 404 and old file deleted; removing works', async () => {
      await owner.upload('/api/v1/tenant/logo', testImage('png', 40, 40)).expect(201);
      const first = (await logoOf())!;
      expect(existsSync(fileOnDisk(first))).toBe(true);
      await owner.upload('/api/v1/tenant/logo', testImage('png', 50, 50)).expect(201);
      const second = (await logoOf())!;
      expect(second).not.toBe(first);
      await owner.get(first).expect(404);
      expect(existsSync(fileOnDisk(first))).toBe(false);
      await owner.delete('/api/v1/tenant/logo').expect(204);
      expect(await logoOf()).toBeNull();
      await owner.get(second).expect(404);
      expect(existsSync(fileOnDisk(second))).toBe(false);
    });

    it('refuses SVG, disguised files, too large files and too many pixels', async () => {
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      );
      const svgAnswer = await owner
        .upload('/api/v1/tenant/logo', svg, 'logo.svg', 'image/svg+xml')
        .expect(415);
      expect(errorOf(svgAnswer).code).toBe('FILE_TYPE_NOT_ALLOWED');
      const html = Buffer.from('<!doctype html><script>alert(1)</script>');
      await owner.upload('/api/v1/tenant/logo', html, 'logo.png', 'image/png').expect(415);
      const big = Buffer.concat([testImage('png', 10, 10), Buffer.alloc(2 * 1024 * 1024)]);
      const bigAnswer = await owner.upload('/api/v1/tenant/logo', big).expect(413);
      expect(errorOf(bigAnswer).code).toBe('FILE_TOO_LARGE');
      const huge = await owner
        .upload('/api/v1/tenant/logo', testImage('png', 4001, 10))
        .expect(413);
      expect(errorOf(huge).code).toBe('FILE_TOO_LARGE');
      await owner.post('/api/v1/tenant/logo', {}).expect(400);
      expect(await logoOf()).toBeNull();
    });

    it('needs branding.update; a suspended company serves no logo', async () => {
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager.upload('/api/v1/tenant/logo', testImage('png', 10, 10)).expect(403);
      await owner.upload('/api/v1/tenant/logo', testImage('png', 10, 10)).expect(201);
      const url = (await logoOf())!;
      await ctx.db.tenant.update({
        where: { id: ctx.seed.tenants.bareilly.id },
        data: { status: 'SUSPENDED', suspensionReason: 'test' },
      });
      ctx.app.get(TenantResolverService).invalidate();
      const visitor = new Browser(ctx.app, 'bareilly.localhost');
      await visitor.get(url).expect(403);
    });
  });
});
