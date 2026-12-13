import request from 'supertest';
import { AuthService } from '../src/auth/auth.service';
import { COOKIES } from '../src/auth/cookies';
import { sha256 } from '../src/auth/crypto';
import { DEMO_PASSWORD, demoEmail } from '../src/seed/demo-data';
import { runAsTenant } from '../src/tenancy/tenant-context';
import { TenantResolverService } from '../src/tenancy/tenant-resolver.service';
import {
  Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  parseSetCookie,
  resetData,
  tenantHost,
  type TestContext,
} from './helpers/test-app';

const NEW_PASSWORD = 'a brand new passphrase';

type Body<T = Record<string, unknown>> = {
  data: T;
  error: { code: string; message: string; details?: unknown };
};

describe('Authentication API (tenant users)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
  });

  afterAll(async () => {
    await ctx.close();
  });

  const auditActions = async (action: string) =>
    ctx.db.auditLog.findMany({ where: { action }, orderBy: { createdAt: 'asc' } });

  // ------------------------------------------------------------------ CSRF

  describe('CSRF protection', () => {
    it('refuses a login without the X-CSRF-Token header', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const response = await browser.agent
        .post('/api/v1/auth/login')
        .set('Host', tenantHost('bareilly'))
        .send({ email: demoEmail('bareilly', 'owner'), password: DEMO_PASSWORD })
        .expect(403);
      expect((response.body as Body).error.code).toBe('CSRF_INVALID');
    });

    it('refuses a header that does not match the cookie', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      browser.csrf = 'forged-value-that-does-not-match';
      const response = await browser
        .post('/api/v1/auth/login', {
          email: demoEmail('bareilly', 'owner'),
          password: DEMO_PASSWORD,
        })
        .expect(403);
      expect((response.body as Body).error.code).toBe('CSRF_INVALID');
    });

    it('GET /auth/csrf keeps the same token for the same browser', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const again = await browser.get('/api/v1/auth/csrf').expect(200);
      expect((again.body as Body<{ csrfToken: string }>).data.csrfToken).toBe(browser.csrf);
    });
  });

  // ------------------------------------------------------------------ login

  describe('login', () => {
    it('logs in, sets httpOnly cookies and returns the user, roles and permissions', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const response = await browser
        .post('/api/v1/auth/login', { email: 'STAFF@demo-bareilly.test ', password: DEMO_PASSWORD })
        .expect(200);
      const body = response.body as Body<{
        user: { email: string };
        tenant: { slug: string };
        roles: { key: string }[];
        permissions: string[];
      }>;
      expect(body.data.user.email).toBe('staff@demo-bareilly.test');
      expect(body.data.tenant.slug).toBe('bareilly');
      expect(body.data.roles.map((r) => r.key)).toEqual(['booking_staff']);
      expect(body.data.permissions).toContain('booking.create');
      expect(body.data.permissions).not.toContain('payment.verify');
      expect(JSON.stringify(body)).not.toMatch(/token|hash/i);

      const cookies = parseSetCookie(response.headers['set-cookie']);
      expect(cookies[COOKIES.access]!.attrs).toEqual(
        expect.arrayContaining(['httponly', 'path=/api', 'samesite=lax']),
      );
      expect(cookies[COOKIES.refresh]!.attrs).toEqual(
        expect.arrayContaining(['httponly', 'path=/api/v1/auth', 'samesite=strict']),
      );

      const [audit] = await auditActions('auth.login.succeeded');
      expect(audit).toMatchObject({
        tenantId: ctx.seed.tenants.bareilly.id,
        actorType: 'USER',
        actorId: ctx.seed.tenants.bareilly.users.booking_staff,
        entityType: 'session',
      });
      expect(audit!.requestId).toMatch(/^req_/);
    });

    it('gives the same generic answer for a wrong password and an unknown email, and audits both', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const wrong = await browser
        .post('/api/v1/auth/login', {
          email: demoEmail('bareilly', 'owner'),
          password: 'wrong password!',
        })
        .expect(401);
      const unknown = await browser
        .post('/api/v1/auth/login', {
          email: 'nobody@demo-bareilly.test',
          password: 'wrong password!',
        })
        .expect(401);
      expect((wrong.body as Body).error.code).toBe('INVALID_CREDENTIALS');
      expect((unknown.body as Body).error).toMatchObject({
        code: 'INVALID_CREDENTIALS',
        message: (wrong.body as Body).error.message,
      });
      const failures = await auditActions('auth.login.failed');
      expect(failures.map((f) => (f.changes as { reason: string }).reason)).toEqual([
        'WRONG_PASSWORD',
        'UNKNOWN_ACCOUNT',
      ]);
      expect(JSON.stringify(failures)).not.toContain('wrong password!');
    });

    it("a user of one taxi company cannot log in on another company's site", async () => {
      const browser = await Browser.open(ctx, tenantHost('demo2'));
      await browser
        .post('/api/v1/auth/login', {
          email: demoEmail('bareilly', 'owner'),
          password: DEMO_PASSWORD,
        })
        .expect(401);
    });

    it('locks the account for 15 minutes after 5 wrong passwords, even for the right password', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const email = demoEmail('bareilly', 'manager');
      for (let i = 0; i < 5; i += 1) {
        await browser
          .post('/api/v1/auth/login', { email, password: `wrong-${i}-password` })
          .expect(401);
      }
      await clearRateLimits(ctx.redis); // so we test the lockout, not the IP rate limit
      await browser.post('/api/v1/auth/login', { email, password: DEMO_PASSWORD }).expect(401);

      const user = await ctx.db.user.findUniqueOrThrow({
        where: { id: ctx.seed.tenants.bareilly.users.manager },
      });
      expect(user.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
      expect(await auditActions('auth.lockout')).toHaveLength(1);

      // When the lock has passed, the right password works again and the counter resets.
      await ctx.db.user.update({
        where: { id: user.id },
        data: { lockedUntil: new Date(Date.now() - 1000) },
      });
      await browser.post('/api/v1/auth/login', { email, password: DEMO_PASSWORD }).expect(200);
      const after = await ctx.db.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(after.failedLoginCount).toBe(0);
      expect(after.lockedUntil).toBeNull();
    });

    it('rate-limits login attempts per IP: the 6th within a minute gets 429 with Retry-After', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      for (let i = 0; i < 5; i += 1) {
        await browser
          .post('/api/v1/auth/login', {
            email: `x${i}@demo-bareilly.test`,
            password: 'whatever pw',
          })
          .expect(401);
      }
      const response = await browser
        .post('/api/v1/auth/login', {
          email: demoEmail('bareilly', 'owner'),
          password: DEMO_PASSWORD,
        })
        .expect(429);
      expect((response.body as Body).error.code).toBe('RATE_LIMITED');
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('refuses invited (no password yet) and disabled users with the same generic answer', async () => {
      const tenantId = ctx.seed.tenants.bareilly.id;
      await ctx.db.user.create({
        data: { tenantId, email: 'invited@demo-bareilly.test', name: 'Inv', status: 'INVITED' },
      });
      await ctx.db.user.update({
        where: { id: ctx.seed.tenants.bareilly.users.driver },
        data: { status: 'DISABLED' },
      });
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser
        .post('/api/v1/auth/login', {
          email: 'invited@demo-bareilly.test',
          password: DEMO_PASSWORD,
        })
        .expect(401);
      await browser
        .post('/api/v1/auth/login', {
          email: demoEmail('bareilly', 'driver'),
          password: DEMO_PASSWORD,
        })
        .expect(401);
    });

    it('answers 404 for an unknown company and 403 TENANT_SUSPENDED for a suspended one', async () => {
      // Phase 4: an unknown company's address answers 404 for every route, even the CSRF token.
      const unknown = new Browser(ctx.app, 'nosuchcompany.localhost');
      const notFound = await unknown.get('/api/v1/auth/csrf').expect(404);
      expect((notFound.body as Body).error.code).toBe('NOT_FOUND');
      await unknown
        .post('/api/v1/auth/login', { email: 'a@b.test', password: DEMO_PASSWORD })
        .expect(404);

      await ctx.db.tenant.update({
        where: { id: ctx.seed.tenants.bareilly.id },
        data: { status: 'SUSPENDED', suspensionReason: 'test' },
      });
      // Suspending (Phase 5) clears the tenant from the lookup cache; do the same here.
      ctx.app.get(TenantResolverService).invalidate(ctx.seed.tenants.bareilly.id);
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const suspended = await browser
        .post('/api/v1/auth/login', {
          email: demoEmail('bareilly', 'owner'),
          password: DEMO_PASSWORD,
        })
        .expect(403);
      expect((suspended.body as Body).error.code).toBe('TENANT_SUSPENDED');
    });

    it('also finds the company from the X-Tenant header (API clients, Swagger)', async () => {
      const browser = await Browser.open(ctx, 'localhost');
      await browser.agent
        .post('/api/v1/auth/login')
        .set('X-Tenant', 'bareilly')
        .set('X-CSRF-Token', browser.csrf)
        .send({ email: demoEmail('bareilly', 'owner'), password: DEMO_PASSWORD })
        .expect(200);
    });

    it('rejects unknown fields and bad emails with VALIDATION_FAILED', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const response = await browser
        .post('/api/v1/auth/login', { email: 'not-an-email', password: 'x', tenantId: 'injected' })
        .expect(400);
      expect((response.body as Body).error.code).toBe('VALIDATION_FAILED');
    });
  });

  // ------------------------------------------------------------------ me, tenant isolation

  describe('who am I, and tenant isolation of the session', () => {
    it('GET /auth/me needs a login', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const response = await browser.get('/api/v1/auth/me').expect(401);
      expect((response.body as Body).error.code).toBe('UNAUTHENTICATED');
    });

    it('a login token of company A used on company B answers 404 (as if nothing is there)', async () => {
      const browser = await loginAs(ctx, 'bareilly', 'owner');
      await browser.get('/api/v1/auth/me').expect(200);
      browser.host = tenantHost('demo2');
      const response = await browser.get('/api/v1/auth/me').expect(404);
      expect((response.body as Body).error.code).toBe('NOT_FOUND');
    });

    it('a forged or tampered access token is refused', async () => {
      const browser = await loginAs(ctx, 'bareilly', 'owner');
      const token = browser.cookie(COOKIES.access)!;
      const [header, payload, signature] = token.split('.');
      const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString()) as Record<
        string,
        string
      >;
      claims.tid = ctx.seed.tenants.demo2.id;
      const forged = [
        header,
        Buffer.from(JSON.stringify(claims)).toString('base64url'),
        signature,
      ].join('.');
      await request(ctx.app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Host', tenantHost('demo2'))
        .set('Cookie', `${COOKIES.access}=${forged}`)
        .expect(401);
    });

    it('a deactivated user is logged out immediately, not after 15 minutes', async () => {
      const browser = await loginAs(ctx, 'bareilly', 'accountant');
      await browser.get('/api/v1/auth/me').expect(200);
      await ctx.db.user.update({
        where: { id: ctx.seed.tenants.bareilly.users.accountant },
        data: { status: 'DISABLED' },
      });
      await ctx.redis.flushdb(); // the change would come with a cache clear from the staff screen (Phase 6)
      await browser.get('/api/v1/auth/me').expect(401);
    });
  });

  // ------------------------------------------------------------------ refresh

  describe('refresh tokens', () => {
    it('rotate: each refresh gives a new token and the old one stops working', async () => {
      const browser = await loginAs(ctx, 'bareilly', 'owner');
      const first = browser.cookie(COOKIES.refresh)!;
      await browser.post('/api/v1/auth/refresh').expect(200);
      const second = browser.cookie(COOKIES.refresh)!;
      expect(second).not.toBe(first);
      const stored = await ctx.db.refreshToken.findUnique({ where: { tokenHash: sha256(second) } });
      expect(stored).not.toBeNull();
      expect(await ctx.db.refreshToken.findFirst({ where: { tokenHash: second } })).toBeNull(); // only hashes stored
      await browser.get('/api/v1/auth/me').expect(200);
    });

    it('reuse of an old refresh token (theft signal) revokes the whole session', async () => {
      const browser = await loginAs(ctx, 'bareilly', 'owner');
      const stolen = browser.cookie(COOKIES.refresh)!;
      await browser.post('/api/v1/auth/refresh').expect(200);

      // The attacker's own browser, with the stolen refresh token copied into it.
      await request(ctx.app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('Host', tenantHost('bareilly'))
        .set('X-CSRF-Token', 'attacker-csrf')
        .set('Cookie', `${COOKIES.csrf}=attacker-csrf; ${COOKIES.refresh}=${stolen}`)
        .expect(401);

      await browser.get('/api/v1/auth/me').expect(401); // the real user's session is gone too
      await browser.post('/api/v1/auth/refresh').expect(401);
      expect(await auditActions('auth.refresh.reuse_detected')).toHaveLength(1);
    });

    it('a refresh token of company A does not work on company B', async () => {
      const browser = await loginAs(ctx, 'bareilly', 'owner');
      browser.host = tenantHost('demo2');
      await browser.post('/api/v1/auth/refresh').expect(401);
    });

    it('an expired refresh token is refused', async () => {
      const browser = await loginAs(ctx, 'bareilly', 'owner');
      await ctx.db.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      await browser.post('/api/v1/auth/refresh').expect(401);
    });
  });

  // ------------------------------------------------------------------ logout & sessions

  describe('logout and sessions', () => {
    it('logout ends the session on the server at once (a copied access token stops working)', async () => {
      const browser = await loginAs(ctx, 'bareilly', 'owner');
      const accessToken = browser.cookie(COOKIES.access)!;
      await browser.post('/api/v1/auth/logout').expect(204);
      await request(ctx.app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Host', tenantHost('bareilly'))
        .set('Cookie', `${COOKIES.access}=${accessToken}`)
        .expect(401);
      expect(await auditActions('auth.logout')).toHaveLength(1);
      await browser.post('/api/v1/auth/logout').expect(204); // logging out twice is fine
    });

    it('logout-all ends every device of the user, but not other users', async () => {
      const phone = await loginAs(ctx, 'bareilly', 'owner');
      const laptop = await loginAs(ctx, 'bareilly', 'owner');
      const colleague = await loginAs(ctx, 'bareilly', 'manager');
      const response = await laptop.post('/api/v1/auth/logout-all').expect(200);
      expect((response.body as Body<{ sessionsEnded: number }>).data.sessionsEnded).toBe(2);
      await phone.get('/api/v1/auth/me').expect(401);
      await laptop.get('/api/v1/auth/me').expect(401);
      await colleague.get('/api/v1/auth/me').expect(200);
    });

    it("lists my devices and lets me log out one of them; another user's session gives 404", async () => {
      const phone = await loginAs(ctx, 'bareilly', 'owner');
      const laptop = await loginAs(ctx, 'bareilly', 'owner');
      const list = await laptop.get('/api/v1/auth/sessions').expect(200);
      const sessions = (list.body as Body<{ id: string; current: boolean }[]>).data;
      expect(sessions).toHaveLength(2);
      expect(sessions.filter((s) => s.current)).toHaveLength(1);
      const phoneSession = sessions.find((s) => !s.current)!;

      const other = await loginAs(ctx, 'bareilly', 'manager');
      await other.delete(`/api/v1/auth/sessions/${phoneSession.id}`).expect(404);
      await phone.get('/api/v1/auth/me').expect(200);

      await laptop.delete(`/api/v1/auth/sessions/${phoneSession.id}`).expect(204);
      await phone.get('/api/v1/auth/me').expect(401);
      await laptop.get('/api/v1/auth/me').expect(200);
    });
  });

  // ------------------------------------------------------------------ registration

  describe('customer registration and email verification', () => {
    const newCustomer = {
      name: 'Asha Verma',
      email: 'asha@example.test',
      mobile: '98765 43210',
      password: 'my own good passphrase',
    };

    it('registers a customer, emails a verification link, and the link confirms the email once', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const response = await browser.post('/api/v1/auth/register', newCustomer).expect(202);
      expect((response.body as Body<{ message: string }>).data.message).toMatch(
        /If this email can be used/,
      );

      const user = await ctx.db.user.findFirstOrThrow({
        where: { tenantId: ctx.seed.tenants.bareilly.id, email: 'asha@example.test' },
        include: { roles: { include: { role: true } } },
      });
      expect(user.mobile).toBe('+919876543210');
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect(user.roles.map((r) => r.role.key)).toEqual(['customer']);
      expect(user.emailVerifiedAt).toBeNull();

      const email = ctx.mail.to('asha@example.test').at(-1)!;
      expect(email.subject).toMatch(/Confirm your email/);
      expect(email.text).toContain('http://bareilly.localhost:3000/verify-email#token=');
      const token = ctx.mail.tokenFor('asha@example.test');

      await clearRateLimits(ctx.redis);
      const login = await browser
        .post('/api/v1/auth/login', { email: newCustomer.email, password: newCustomer.password })
        .expect(200);
      expect(
        (login.body as Body<{ user: { emailVerified: boolean } }>).data.user.emailVerified,
      ).toBe(false);

      await browser.post('/api/v1/auth/verify-email', { token }).expect(200);
      const me = await browser.get('/api/v1/auth/me').expect(200);
      expect((me.body as Body<{ user: { emailVerified: boolean } }>).data.user.emailVerified).toBe(
        true,
      );
      const reuse = await browser.post('/api/v1/auth/verify-email', { token }).expect(400);
      expect((reuse.body as Body).error.code).toBe('INVALID_TOKEN');
    });

    it('gives the same answer for an existing email, creates no duplicate, and warns the real owner', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const existing = demoEmail('bareilly', 'customer');
      const response = await browser
        .post('/api/v1/auth/register', { ...newCustomer, email: existing })
        .expect(202);
      expect((response.body as Body<{ message: string }>).data.message).toMatch(
        /If this email can be used/,
      );
      expect(
        await ctx.db.user.count({
          where: { tenantId: ctx.seed.tenants.bareilly.id, email: existing },
        }),
      ).toBe(1);
      expect(ctx.mail.to(existing).at(-1)!.subject).toMatch(/tried to register/);
    });

    it('the same person can register separately with two companies', async () => {
      await (
        await Browser.open(ctx, tenantHost('bareilly'))
      )
        .post('/api/v1/auth/register', newCustomer)
        .expect(202);
      await (
        await Browser.open(ctx, tenantHost('demo2'))
      )
        .post('/api/v1/auth/register', newCustomer)
        .expect(202);
      expect(await ctx.db.user.count({ where: { email: newCustomer.email } })).toBe(2);
    });

    it('rejects a weak password with the reasons, and staff roles cannot be chosen', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const weak = await browser
        .post('/api/v1/auth/register', { ...newCustomer, password: 'password1' })
        .expect(400);
      expect((weak.body as Body).error.code).toBe('PASSWORD_TOO_WEAK');
      const sneaky = await browser
        .post('/api/v1/auth/register', { ...newCustomer, role: 'owner' })
        .expect(400);
      expect((sneaky.body as Body).error.code).toBe('VALIDATION_FAILED');
    });

    it('rejects an Indian mobile that does not start with 6, 7, 8 or 9, and creates no account', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      for (const mobile of ['51234 56789', '+91 51234 56789', '98765 4321']) {
        const response = await browser
          .post('/api/v1/auth/register', { ...newCustomer, mobile })
          .expect(400);
        const error = (response.body as Body).error as {
          code: string;
          details: { fields: { field: string; message: string }[] };
        };
        expect(error.code).toBe('VALIDATION_FAILED');
        expect(error.details.fields[0]).toMatchObject({
          field: 'mobile',
          message: expect.stringMatching(/start with 6, 7, 8 or 9/) as string,
        });
        await clearRateLimits(ctx.redis);
      }
      expect(await ctx.db.user.count({ where: { email: newCustomer.email } })).toBe(0);
    });

    it('limits registrations per email: the 4th within 15 minutes gets 429', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      for (let i = 0; i < 3; i += 1)
        await browser.post('/api/v1/auth/register', newCustomer).expect(202);
      await browser.post('/api/v1/auth/register', newCustomer).expect(429);
    });

    it('resend-verification sends a new link and the old one stops working', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser.post('/api/v1/auth/register', newCustomer).expect(202);
      const first = ctx.mail.tokenFor(newCustomer.email);
      await browser
        .post('/api/v1/auth/resend-verification', { email: newCustomer.email })
        .expect(202);
      const second = ctx.mail.tokenFor(newCustomer.email);
      expect(second).not.toBe(first);
      await browser.post('/api/v1/auth/verify-email', { token: first }).expect(400);
      await browser.post('/api/v1/auth/verify-email', { token: second }).expect(200);
    });
  });

  // ------------------------------------------------------------------ password reset

  describe('password reset', () => {
    const email = () => demoEmail('bareilly', 'owner');

    it('same answer whether or not the account exists; only a real account gets an email', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      const real = await browser
        .post('/api/v1/auth/forgot-password', { email: email() })
        .expect(202);
      const fake = await browser
        .post('/api/v1/auth/forgot-password', { email: 'ghost@demo-bareilly.test' })
        .expect(202);
      expect(real.body).toEqual(fake.body);
      expect(ctx.mail.to(email())).toHaveLength(1);
      expect(ctx.mail.to('ghost@demo-bareilly.test')).toHaveLength(0);
      expect(ctx.mail.to(email())[0]!.text).toMatch(/expires in 30 minutes/);
    });

    it('resets the password once, logs out every device, and sends a confirmation', async () => {
      const loggedIn = await loginAs(ctx, 'bareilly', 'owner');
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser.post('/api/v1/auth/forgot-password', { email: email() }).expect(202);
      const token = ctx.mail.tokenFor(email());

      await browser
        .post('/api/v1/auth/reset-password', { token, password: NEW_PASSWORD })
        .expect(200);
      await loggedIn.get('/api/v1/auth/me').expect(401);
      expect(ctx.mail.to(email()).at(-1)!.subject).toMatch(/password was changed/);
      expect(await auditActions('auth.password_reset.completed')).toHaveLength(1);

      const again = await browser
        .post('/api/v1/auth/reset-password', { token, password: 'another passphrase here' })
        .expect(400);
      expect((again.body as Body).error.code).toBe('INVALID_TOKEN');

      await clearRateLimits(ctx.redis);
      await browser
        .post('/api/v1/auth/login', { email: email(), password: DEMO_PASSWORD })
        .expect(401);
      await browser
        .post('/api/v1/auth/login', { email: email(), password: NEW_PASSWORD })
        .expect(200);
    });

    it('also unlocks a locked account', async () => {
      await ctx.db.user.update({
        where: { id: ctx.seed.tenants.bareilly.users.owner },
        data: { lockedUntil: new Date(Date.now() + 10 * 60_000) },
      });
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser.post('/api/v1/auth/forgot-password', { email: email() }).expect(202);
      await browser
        .post('/api/v1/auth/reset-password', {
          token: ctx.mail.tokenFor(email()),
          password: NEW_PASSWORD,
        })
        .expect(200);
      await browser
        .post('/api/v1/auth/login', { email: email(), password: NEW_PASSWORD })
        .expect(200);
    });

    it('a weak new password is refused without using up the link', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser.post('/api/v1/auth/forgot-password', { email: email() }).expect(202);
      const token = ctx.mail.tokenFor(email());
      await browser
        .post('/api/v1/auth/reset-password', { token, password: 'qwertyuiop' })
        .expect(400);
      await browser
        .post('/api/v1/auth/reset-password', { token, password: NEW_PASSWORD })
        .expect(200);
    });

    it('a reset link from company A does not work on company B, and expired links fail', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser.post('/api/v1/auth/forgot-password', { email: email() }).expect(202);
      const token = ctx.mail.tokenFor(email());
      const other = await Browser.open(ctx, tenantHost('demo2'));
      await other
        .post('/api/v1/auth/reset-password', { token, password: NEW_PASSWORD })
        .expect(400);

      await ctx.db.authToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      await browser
        .post('/api/v1/auth/reset-password', { token, password: NEW_PASSWORD })
        .expect(400);
    });

    it('asking twice: only the newest link works', async () => {
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser.post('/api/v1/auth/forgot-password', { email: email() }).expect(202);
      const first = ctx.mail.tokenFor(email());
      await browser.post('/api/v1/auth/forgot-password', { email: email() }).expect(202);
      const second = ctx.mail.tokenFor(email());
      await browser
        .post('/api/v1/auth/reset-password', { token: first, password: NEW_PASSWORD })
        .expect(400);
      await browser
        .post('/api/v1/auth/reset-password', { token: second, password: NEW_PASSWORD })
        .expect(200);
    });
  });

  // ------------------------------------------------------------------ invitations

  describe('invitations', () => {
    it('an invited staff member sets a password from the email link, then logs in with that role', async () => {
      // Outside an HTTP request (like a job or the Phase 5 Super Admin flow): resolve the tenant, then run
      // the work inside that tenant's context so TenantDb can scope it.
      const tenants = ctx.app.get(TenantResolverService);
      const fakeRequest = { hostname: tenantHost('bareilly'), get: () => undefined } as never;
      const { tenant } = await tenants.resolveRequest(fakeRequest);
      await runAsTenant(tenant!, () =>
        ctx.app
          .get(AuthService)
          .invite(
            tenant!,
            { email: 'new.staff@example.test', name: 'New Staff', roleKey: 'booking_staff' },
            { actorType: 'USER', actorId: ctx.seed.tenants.bareilly.users.owner },
            { ip: null, userAgent: null, requestId: null },
          ),
      );
      const invite = ctx.mail.to('new.staff@example.test').at(-1)!;
      expect(invite.text).toMatch(/expires in 72 hours/);

      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser
        .post('/api/v1/auth/login', { email: 'new.staff@example.test', password: NEW_PASSWORD })
        .expect(401);
      await browser
        .post('/api/v1/auth/accept-invite', {
          token: ctx.mail.tokenFor('new.staff@example.test'),
          password: NEW_PASSWORD,
        })
        .expect(200);
      await clearRateLimits(ctx.redis);
      const login = await browser
        .post('/api/v1/auth/login', { email: 'new.staff@example.test', password: NEW_PASSWORD })
        .expect(200);
      expect(
        (login.body as Body<{ roles: { key: string }[] }>).data.roles.map((r) => r.key),
      ).toEqual(['booking_staff']);
      expect(await auditActions('auth.invite.accepted')).toHaveLength(1);
    });
  });

  // ------------------------------------------------------------------ coming soon

  it('mobile OTP login answers 501 NOT_ENABLED (coming soon), it never pretends to send an SMS', async () => {
    const browser = await Browser.open(ctx, tenantHost('bareilly'));
    const response = await browser.post('/api/v1/auth/otp/request', {}).expect(501);
    expect((response.body as Body).error.code).toBe('NOT_ENABLED');
  });
});
