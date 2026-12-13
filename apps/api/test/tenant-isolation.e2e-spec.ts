import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { demoEmail, DEMO_PASSWORD } from '../src/seed/demo-data';
import { TenantResolverService } from '../src/tenancy/tenant-resolver.service';
import {
  Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  resetData,
  type TestContext,
} from './helpers/test-app';

type ErrorBody = { error: { code: string; message: string; requestId?: string } };
type DataBody<T> = { data: T };

/** Status + error code + message, without the request id: "nothing exists" must look identical. */
const shapeOf = (response: { status: number; body: unknown }) => {
  const { error } = response.body as ErrorBody;
  return { status: response.status, code: error.code, message: error.message };
};

/**
 * API-LEVEL tenant isolation: the attacks of 07 §17 run through the real HTTP stack with two tenants,
 * A = "bareilly" and B = "demo2". Every attack must be denied, and B's data is then checked directly in
 * the database. (Database-level rows T12–T14 are in rls.e2e-spec.ts.)
 */
describe('Tenant isolation through the API (07 §17)', () => {
  let ctx: TestContext;
  let ownerA: Browser;
  let ownerB: Browser;
  let warn: jest.SpyInstance;

  const A = () => ctx.seed.tenants.bareilly;
  const B = () => ctx.seed.tenants.demo2;
  const settingsOf = (tenantId: string) =>
    ctx.db.tenantSettings.findUniqueOrThrow({ where: { tenantId } });
  const domainOf = (tenantId: string) =>
    ctx.db.tenantDomain.findFirstOrThrow({ where: { tenantId } });
  const warned = (pattern: RegExp) =>
    warn.mock.calls.some(([message]) => typeof message === 'string' && pattern.test(message));

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    await clearRateLimits(ctx.redis);
    ownerA = await loginAs(ctx, 'bareilly', 'owner');
    ownerB = await loginAs(ctx, 'demo2', 'owner');
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => warn.mockRestore());

  afterAll(async () => {
    await ctx.close();
  });

  it('T1: reading a B record by its id answers 404; the same request for an own record works', async () => {
    const own = await domainOf(A().id);
    const foreign = await domainOf(B().id);
    await ownerA.get(`/api/v1/tenant/domains/${own.id}`).expect(200);
    const response = await ownerA.get(`/api/v1/tenant/domains/${foreign.id}`).expect(404);
    expect((response.body as ErrorBody).error.code).toBe('NOT_FOUND');
  });

  it('T2: B ids as list filters change nothing: only A’s own rows come back', async () => {
    const foreign = await domainOf(B().id);
    const domains = await ownerA
      .get(`/api/v1/tenant/domains?tenantId=${B().id}&id=${foreign.id}`)
      .expect(200);
    expect((domains.body as DataBody<{ host: string }[]>).data.map((d) => d.host)).toEqual([
      'bareilly.localhost',
    ]);

    const sessions = await ownerA
      .get(`/api/v1/auth/sessions?userId=${B().users.owner}&tenantId=${B().id}`)
      .expect(200);
    const ids = (sessions.body as DataBody<{ id: string }[]>).data.map((s) => s.id).sort();
    const ownIds = (
      await ctx.db.authSession.findMany({
        where: { tenantId: A().id, userId: A().users.owner, revokedAt: null },
        select: { id: true },
      })
    )
      .map((s) => s.id)
      .sort();
    expect(ids).toEqual(ownIds);
  });

  it('T3/T5: revoking a B session by id answers 404, and B stays logged in', async () => {
    const bSession = await ctx.db.authSession.findFirstOrThrow({
      where: { tenantId: B().id, revokedAt: null },
    });
    await ownerA.delete(`/api/v1/auth/sessions/${bSession.id}`).expect(404);
    const after = await ctx.db.authSession.findUniqueOrThrow({ where: { id: bSession.id } });
    expect(after.revokedAt).toBeNull();
    await ownerB.get('/api/v1/auth/me').expect(200);
  });

  it('T5: logging out on A with B’s refresh cookie does not end B’s session', async () => {
    const bRefresh = ownerB.cookie('taxi_rt');
    expect(bRefresh).toBeDefined();
    await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Host', 'bareilly.localhost')
      .set('Cookie', `taxi_rt=${bRefresh}; taxi_csrf=csrf-test-value-123`)
      .set('X-CSRF-Token', 'csrf-test-value-123')
      .expect(204);
    await ownerB.get('/api/v1/auth/me').expect(200);
    await ownerB.post('/api/v1/auth/refresh').expect(200);
  });

  it('T6: A’s login cookie on B’s site answers 404 for reads and writes, is logged, and changes nothing', async () => {
    const before = await settingsOf(B().id);
    ownerA.host = 'demo2.localhost';
    await ownerA.get('/api/v1/auth/me').expect(404);
    await ownerA.get('/api/v1/tenant/settings').expect(404);
    await ownerA.patch('/api/v1/tenant/settings', { quoteValidityHours: 5 }).expect(404);
    await ownerA.patch('/api/v1/tenant/branding', { tagline: 'Hacked by A' }).expect(404);
    expect(await settingsOf(B().id)).toEqual(before);
    expect(warned(/Tenant mismatch: token tenant/)).toBe(true);
  });

  it('T7: a tenantId in the body is rejected and in the query ignored: A only ever acts on A', async () => {
    const beforeA = await settingsOf(A().id);
    const beforeB = await settingsOf(B().id);
    const rejected = await ownerA
      .patch('/api/v1/tenant/settings', { tenantId: B().id, quoteValidityHours: 5 })
      .expect(400);
    expect((rejected.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    expect(await settingsOf(A().id)).toEqual(beforeA);
    expect(await settingsOf(B().id)).toEqual(beforeB);

    const read = await ownerA.get(`/api/v1/tenant/settings?tenantId=${B().id}`).expect(200);
    expect((read.body as DataBody<{ branding: { tagline: string } }>).data.branding.tagline).toBe(
      beforeA.tagline,
    );
    const profile = await ownerA
      .get(`/api/v1/tenant/public-profile?tenantId=${B().id}&tenant=demo2`)
      .expect(200);
    expect((profile.body as DataBody<{ slug: string }>).data.slug).toBe('bareilly');
  });

  it('T8: on the API host, X-Tenant of B with A’s login answers 404 and is logged', async () => {
    const api = await Browser.open(ctx, 'localhost', 'bareilly');
    await api
      .post('/api/v1/auth/login', {
        email: demoEmail('bareilly', 'owner'),
        password: DEMO_PASSWORD,
      })
      .expect(200);
    await api.get('/api/v1/tenant/settings').expect(200);

    const before = await settingsOf(B().id);
    api.tenantHeader = 'demo2';
    await api.get('/api/v1/tenant/settings').expect(404);
    await api.patch('/api/v1/tenant/settings', { payLaterEnabled: true }).expect(404);
    expect(await settingsOf(B().id)).toEqual(before);
    expect(warned(/Tenant mismatch: token tenant/)).toBe(true);
  });

  it('T8: on a tenant site, an X-Tenant naming another tenant answers 404 even for public pages', async () => {
    const visitor = new Browser(ctx.app, 'bareilly.localhost');
    visitor.tenantHeader = 'demo2';
    await visitor.get('/api/v1/tenant/public-profile').expect(404);
    expect(warned(/Tenant mismatch: X-Tenant/)).toBe(true);
    visitor.tenantHeader = 'BAREILLY'; // same tenant, any case: fine
    await visitor.get('/api/v1/tenant/public-profile').expect(200);
  });

  it('T8: X-Tenant is ignored on the Super Admin host (no tenant is ever selected there)', async () => {
    const admin = new Browser(ctx.app, 'admin.localhost');
    admin.tenantHeader = 'bareilly';
    await admin.get('/api/v1/tenant/public-profile').expect(404);
  });

  it('T9: a guessed id answers exactly like another tenant’s real id (no hint it exists)', async () => {
    const foreign = await domainOf(B().id);
    const real = await ownerA.get(`/api/v1/tenant/domains/${foreign.id}`);
    const guessed = await ownerA.get(`/api/v1/tenant/domains/${randomUUID()}`);
    expect(shapeOf(real)).toEqual(shapeOf(guessed));
    expect(shapeOf(real).status).toBe(404);

    const bSession = await ctx.db.authSession.findFirstOrThrow({ where: { tenantId: B().id } });
    const realSession = await ownerA.delete(`/api/v1/auth/sessions/${bSession.id}`);
    const guessedSession = await ownerA.delete(`/api/v1/auth/sessions/${randomUUID()}`);
    expect(shapeOf(realSession)).toEqual(shapeOf(guessedSession));
  });

  it('T15: public profiles requested alternately never mix, and caches are told to keep them apart', async () => {
    const sites = { bareilly: 'Demo Taxi Co.', demo2: 'Second Demo Cabs' } as const;
    for (let round = 0; round < 3; round += 1) {
      for (const [slug, name] of Object.entries(sites)) {
        const response = await new Browser(ctx.app, `${slug}.localhost`)
          .get('/api/v1/tenant/public-profile')
          .expect(200);
        const profile = (response.body as DataBody<{ slug: string; name: string }>).data;
        expect(profile).toMatchObject({ slug, name });
        expect(response.headers['vary']).toMatch(/Host/);
        expect(response.headers['vary']).toMatch(/X-Tenant/);
        expect(response.headers['cache-control']).toBe('public, max-age=60');

        const viaHeader = new Browser(ctx.app, 'localhost');
        viaHeader.tenantHeader = slug;
        const api = await viaHeader.get('/api/v1/tenant/public-profile').expect(200);
        expect((api.body as DataBody<{ slug: string }>).data.slug).toBe(slug);
      }
    }
  });

  it('T17: a registration email from A contains only A’s name and A’s address, never B’s', async () => {
    for (const [slug, own, other] of [
      ['bareilly', 'Demo Taxi Co.', 'Second Demo Cabs'],
      ['demo2', 'Second Demo Cabs', 'Demo Taxi Co.'],
    ] as const) {
      const visitor = await Browser.open(ctx, `${slug}.localhost`);
      const email = `new.customer.${slug}@example.test`;
      await visitor
        .post('/api/v1/auth/register', {
          name: 'New Customer',
          email,
          password: 'A-long-Passw0rd!',
        })
        .expect(202);
      const message = ctx.mail.to(email).at(-1)!;
      expect(message.text).toContain(own);
      expect(message.text).not.toContain(other);
      expect(message.text).toContain(`${slug}.localhost`);
      expect(message.text).not.toContain(slug === 'bareilly' ? 'demo2.' : 'bareilly.');
    }
  });

  it('T18: a suspended tenant’s site, login and API stop; the other tenant is unaffected', async () => {
    await ctx.db.tenant.update({
      where: { id: B().id },
      data: { status: 'SUSPENDED', suspensionReason: 'isolation test' },
    });
    ctx.app.get(TenantResolverService).invalidate(B().id);

    const site = await new Browser(ctx.app, 'demo2.localhost')
      .get('/api/v1/tenant/public-profile')
      .expect(403);
    expect((site.body as ErrorBody).error.code).toBe('TENANT_SUSPENDED');
    await ownerB.get('/api/v1/auth/me').expect(403);
    await ownerB.get('/api/v1/tenant/settings').expect(403);
    const visitor = await Browser.open(ctx, 'demo2.localhost');
    await visitor
      .post('/api/v1/auth/login', { email: demoEmail('demo2', 'owner'), password: DEMO_PASSWORD })
      .expect(403);

    await ownerA.get('/api/v1/tenant/settings').expect(200);
  });

  it('T19: the same email can be registered with both tenants as two separate accounts', async () => {
    const email = 'same.person@example.test';
    for (const slug of ['bareilly', 'demo2']) {
      const visitor = await Browser.open(ctx, `${slug}.localhost`);
      await visitor
        .post('/api/v1/auth/register', { name: 'Same Person', email, password: 'A-long-Passw0rd!' })
        .expect(202);
    }
    const users = await ctx.db.user.findMany({ where: { email }, select: { tenantId: true } });
    expect(users.map((u) => u.tenantId).sort()).toEqual([A().id, B().id].sort());
  });

  describe('host allow-list', () => {
    it.each([
      'evil.example', // unknown custom domain
      'www.localhost', // reserved
      'api.localhost', // reserved
      'a.b.localhost', // nested
      'nosuchcompany.localhost', // unknown tenant
    ])('every route on %s answers 404', async (host) => {
      await request(ctx.app.getHttpServer()).get('/api/v1/health').set('Host', host).expect(404);
      await request(ctx.app.getHttpServer())
        .get('/api/v1/tenant/public-profile')
        .set('Host', host)
        .expect(404);
    });

    it('a custom domain works only after it is verified', async () => {
      await ctx.db.tenantDomain.create({
        data: { tenantId: A().id, host: 'cabs-a.example', type: 'CUSTOM' },
      });
      const visitor = new Browser(ctx.app, 'cabs-a.example');
      await visitor.get('/api/v1/tenant/public-profile').expect(404);

      await ctx.db.tenantDomain.update({
        where: { host: 'cabs-a.example' },
        data: { verifiedAt: new Date() },
      });
      ctx.app.get(TenantResolverService).invalidate();
      const response = await visitor.get('/api/v1/tenant/public-profile').expect(200);
      expect((response.body as DataBody<{ slug: string }>).data.slug).toBe('bareilly');
    });
  });
});
