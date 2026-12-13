import { COOKIES } from '../src/auth/cookies';
import { PlatformAuthService } from '../src/auth/platform/platform-auth.service';
import { totpAt } from '../src/auth/platform/totp';
import { DEMO_PASSWORD, DEMO_SUPER_ADMIN } from '../src/seed/demo-data';
import {
  Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  resetData,
  type TestContext,
} from './helpers/test-app';

type Body<T = Record<string, unknown>> = {
  data: T;
  error: { code: string; details?: Record<string, unknown> };
};

const ADMIN_HOST = 'admin.localhost';
const ME = '/api/v1/platform/auth/me';

describe('Super Admin login with mandatory 2-step verification', () => {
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

  /** Step 1 (email + password), expecting the given HTTP status. */
  async function passwordStep(browser: Browser, password = DEMO_PASSWORD, status = 200) {
    await clearRateLimits(ctx.redis);
    return browser
      .post('/api/v1/platform/auth/login', { email: DEMO_SUPER_ADMIN.email, password })
      .expect(status);
  }

  /** First login: password → setup → confirm. Returns the browser (logged in), secret and recovery codes. */
  async function firstLogin() {
    const browser = await Browser.open(ctx, ADMIN_HOST);
    const step1 = await passwordStep(browser);
    const { challengeId, next } = (step1.body as Body<{ challengeId: string; next: string }>).data;
    expect(next).toBe('TOTP_SETUP');
    const setup = await browser
      .post('/api/v1/platform/auth/totp/setup', { challengeId })
      .expect(200);
    const { secret } = (setup.body as Body<{ secret: string }>).data;
    const confirm = await browser
      .post('/api/v1/platform/auth/totp/confirm', { challengeId, code: totpAt(secret, Date.now()) })
      .expect(200);
    const { recoveryCodes } = (confirm.body as Body<{ recoveryCodes: string[] }>).data;
    return { browser, secret, recoveryCodes };
  }

  /** Normal login with a code from the NEXT 30-second window (valid now, never used before). */
  async function laterLogin(secret: string, offsetMs = 30_000) {
    const browser = await Browser.open(ctx, ADMIN_HOST);
    const step1 = await passwordStep(browser);
    const { challengeId, next } = (step1.body as Body<{ challengeId: string; next: string }>).data;
    expect(next).toBe('TOTP_VERIFY');
    await browser
      .post('/api/v1/platform/auth/totp/verify', {
        challengeId,
        code: totpAt(secret, Date.now() + offsetMs),
      })
      .expect(200);
    return browser;
  }

  it('first login: password alone gives no session; setup shows a QR code; a correct code logs in', async () => {
    const browser = await Browser.open(ctx, ADMIN_HOST);
    const step1 = await passwordStep(browser);
    const { challengeId } = (step1.body as Body<{ challengeId: string }>).data;
    expect(step1.headers['set-cookie']?.toString() ?? '').not.toContain(COOKIES.adminAccess);
    await browser.get(ME).expect(401);

    const setup = await browser
      .post('/api/v1/platform/auth/totp/setup', { challengeId })
      .expect(200);
    const data = (setup.body as Body<{ secret: string; otpauthUrl: string; qrCodeDataUrl: string }>)
      .data;
    expect(data.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(data.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    expect(data.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);

    const wrong = await browser
      .post('/api/v1/platform/auth/totp/confirm', { challengeId, code: '000000' })
      .expect(401);
    expect((wrong.body as Body).error).toMatchObject({
      code: 'TOTP_INVALID',
      details: { attemptsLeft: 4 },
    });

    const confirm = await browser
      .post('/api/v1/platform/auth/totp/confirm', {
        challengeId,
        code: totpAt(data.secret, Date.now()),
      })
      .expect(200);
    const body = (
      confirm.body as Body<{ recoveryCodes: string[]; admin: { twoStepEnabled: boolean } }>
    ).data;
    expect(body.recoveryCodes).toHaveLength(10);
    expect(body.admin.twoStepEnabled).toBe(true);
    await browser.get(ME).expect(200);

    // Stored safely: the secret is encrypted and recovery codes are only hashes.
    const admin = await ctx.db.platformAdmin.findUniqueOrThrow({
      where: { id: ctx.seed.superAdminId },
      include: { recoveryCodes: true },
    });
    expect(admin.totpSecretEncrypted).toMatch(/^v1:/);
    expect(admin.totpSecretEncrypted).not.toContain(data.secret);
    expect(admin.recoveryCodes.every((c) => c.codeHash.startsWith('$argon2id$'))).toBe(true);
    expect(JSON.stringify(admin.recoveryCodes)).not.toContain(
      body.recoveryCodes[0]!.replace('-', ''),
    );

    const audit = await ctx.db.auditLog.findMany({
      where: { action: { startsWith: 'platform.' } },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'platform.auth.login.password_ok',
        'platform.totp.enabled',
        'platform.auth.login.succeeded',
      ]),
    );
  });

  it('later logins need the code; the same code can never be used twice', async () => {
    const { browser: first, secret } = await firstLogin();
    await first.post('/api/v1/platform/auth/logout').expect(204);
    await first.get(ME).expect(401);

    const browser = await Browser.open(ctx, ADMIN_HOST);
    const step1 = await passwordStep(browser);
    const { challengeId } = (step1.body as Body<{ challengeId: string }>).data;
    // The code used during setup (same 30-second window) is refused as a replay.
    await browser
      .post('/api/v1/platform/auth/totp/verify', {
        challengeId,
        code: totpAt(secret, Date.now() - 30_000),
      })
      .expect(401);
    await browser
      .post('/api/v1/platform/auth/totp/verify', {
        challengeId,
        code: totpAt(secret, Date.now() + 30_000),
      })
      .expect(200);
    await browser.get(ME).expect(200);
  });

  it('a recovery code works exactly once, and an alert email is sent', async () => {
    const { secret, recoveryCodes } = await firstLogin();
    expect(secret).toBeDefined();
    const code = recoveryCodes[0]!;
    const login = async (recoveryCode: string, status: number) => {
      const browser = await Browser.open(ctx, ADMIN_HOST);
      const step1 = await passwordStep(browser);
      const { challengeId } = (step1.body as Body<{ challengeId: string }>).data;
      return browser
        .post('/api/v1/platform/auth/totp/verify', { challengeId, recoveryCode })
        .expect(status);
    };
    const ok = await login(code.toUpperCase(), 200);
    expect((ok.body as Body<{ recoveryCodesLeft: number }>).data.recoveryCodesLeft).toBe(9);
    expect(ctx.mail.to(DEMO_SUPER_ADMIN.email).at(-1)!.subject).toMatch(/recovery code was used/);
    await login(code, 401);
  });

  it('after 5 wrong codes the login attempt is over and must start again with the password', async () => {
    const { secret } = await firstLogin();
    const browser = await Browser.open(ctx, ADMIN_HOST);
    const step1 = await passwordStep(browser);
    const { challengeId } = (step1.body as Body<{ challengeId: string }>).data;
    for (let i = 0; i < 5; i += 1) {
      await clearRateLimits(ctx.redis);
      await browser
        .post('/api/v1/platform/auth/totp/verify', { challengeId, code: '000000' })
        .expect(401);
    }
    await clearRateLimits(ctx.redis);
    const expired = await browser
      .post('/api/v1/platform/auth/totp/verify', {
        challengeId,
        code: totpAt(secret, Date.now() + 30_000),
      })
      .expect(401);
    expect((expired.body as Body).error.code).toBe('UNAUTHENTICATED');
  });

  it('Super Admin cookies never work on tenant routes, and tenant cookies never work here', async () => {
    const { browser } = await firstLogin();
    browser.host = 'bareilly.localhost';
    await browser.get('/api/v1/auth/me').expect(401);

    // On a tenant host the Super Admin area does not exist (Phase 4: 404).
    const owner = await loginAs(ctx, 'bareilly', 'owner');
    await owner.get(ME).expect(404);
    await owner.post('/api/v1/platform/auth/refresh').expect(404);
  });

  it('refresh rotates, and the session has a hard end after 8 hours', async () => {
    const { browser } = await firstLogin();
    await browser.post('/api/v1/platform/auth/refresh').expect(200);
    await browser.get(ME).expect(200);

    const session = await ctx.db.authSession.findFirstOrThrow({
      where: { platformAdminId: ctx.seed.superAdminId },
    });
    const hours = (session.absoluteExpiresAt!.getTime() - session.createdAt.getTime()) / 3_600_000;
    expect(hours).toBeCloseTo(8, 1);
    await ctx.db.authSession.update({
      where: { id: session.id },
      data: { absoluteExpiresAt: new Date(Date.now() - 1000) },
    });
    await ctx.redis.flushdb();
    await browser.get(ME).expect(401);
    await browser.post('/api/v1/platform/auth/refresh').expect(401);
  });

  it('wrong passwords lock the Super Admin account like any other', async () => {
    const browser = await Browser.open(ctx, ADMIN_HOST);
    for (let i = 0; i < 5; i += 1) await passwordStep(browser, `wrong-pass-${i}`, 401);
    await passwordStep(browser, DEMO_PASSWORD, 401);
    const admin = await ctx.db.platformAdmin.findUniqueOrThrow({
      where: { id: ctx.seed.superAdminId },
    });
    expect(admin.lockedUntil).not.toBeNull();
  });

  it('regenerating recovery codes needs password + code; old codes stop working', async () => {
    const { browser, secret, recoveryCodes } = await firstLogin();
    await browser
      .post('/api/v1/platform/auth/recovery-codes/regenerate', {
        password: 'wrong password',
        code: totpAt(secret, Date.now() + 30_000),
      })
      .expect(401);
    const response = await browser
      .post('/api/v1/platform/auth/recovery-codes/regenerate', {
        password: DEMO_PASSWORD,
        code: totpAt(secret, Date.now() + 30_000),
      })
      .expect(200);
    const fresh = (response.body as Body<{ recoveryCodes: string[] }>).data.recoveryCodes;
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(recoveryCodes[0]);
    const stored = await ctx.db.platformAdminRecoveryCode.count({
      where: { platformAdminId: ctx.seed.superAdminId },
    });
    expect(stored).toBe(10);
  });

  it('moving to a new phone: reset turns 2-step off, logs out everywhere, next login sets it up again', async () => {
    const { browser, secret } = await firstLogin();
    const other = await laterLogin(secret);
    await browser
      .post('/api/v1/platform/auth/totp/reset', {
        password: DEMO_PASSWORD,
        code: totpAt(secret, Date.now() - 30_000),
      })
      .expect(401); // already-used window
    await clearRateLimits(ctx.redis);
    // laterLogin used the +30s window, so the reset needs a fresh one; simulate 30 s later.
    await ctx.db.platformAdmin.update({
      where: { id: ctx.seed.superAdminId },
      data: { totpLastUsedStep: 0 },
    });
    await browser
      .post('/api/v1/platform/auth/totp/reset', {
        password: DEMO_PASSWORD,
        code: totpAt(secret, Date.now()),
      })
      .expect(204);
    await other.get(ME).expect(401);
    const again = await Browser.open(ctx, ADMIN_HOST);
    const step1 = await passwordStep(again);
    expect((step1.body as Body<{ next: string }>).data.next).toBe('TOTP_SETUP');
  });

  it('break-glass (server command only): resets 2-step, ends sessions, audits and emails every Super Admin', async () => {
    const { browser } = await firstLogin();
    const result = await ctx.app.get(PlatformAuthService).breakGlassReset(DEMO_SUPER_ADMIN.email);
    expect(result.notified).toBe(1);
    await browser.get(ME).expect(401);
    const admin = await ctx.db.platformAdmin.findUniqueOrThrow({
      where: { id: ctx.seed.superAdminId },
    });
    expect(admin.totpEnabledAt).toBeNull();
    expect(
      await ctx.db.auditLog.count({
        where: { action: 'platform.totp.break_glass_reset', actorType: 'SYSTEM' },
      }),
    ).toBe(1);
    expect(ctx.mail.to(DEMO_SUPER_ADMIN.email).at(-1)!.subject).toMatch(/emergency 2-step reset/);
  });
});
