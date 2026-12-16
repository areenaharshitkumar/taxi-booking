import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import argon2 from 'argon2';
import request from 'supertest';
import type { App } from 'supertest/types';
import TestAgent from 'supertest/lib/agent';
import { AppModule } from '../../src/app.module';
import { ARGON2_TEST } from '../../src/auth/password/password.service';
import { totpAt } from '../../src/auth/platform/totp';
import { configureApp } from '../../src/bootstrap';
import { type AppConfig, loadConfig } from '../../src/config/env';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../../src/mail/mail.service';
import { createPrismaClient } from '../../src/prisma/prisma.service';
import { RedisService } from '../../src/redis/redis.module';
import { TenantResolverService } from '../../src/tenancy/tenant-resolver.service';
import {
  DEMO_PASSWORD,
  DEMO_SUPER_ADMIN,
  type DemoTenantSlug,
  demoEmail,
  type SeededData,
  seedDemoData,
} from '../../src/seed/demo-data';

/** TEST-ONLY mail sender: keeps emails in memory instead of sending them. */
export class MemoryMailSender implements MailSender {
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  to(address: string): MailMessage[] {
    return this.sent.filter((m) => m.to === address);
  }

  /** The token from the "#token=..." link in the newest email to this address. */
  tokenFor(address: string): string {
    const message = this.to(address).at(-1);
    const token = message?.text.match(/#token=([A-Za-z0-9_-]+)/)?.[1];
    if (!token) throw new Error(`no email with a token was sent to ${address}`);
    return token;
  }

  clear(): void {
    this.sent.length = 0;
  }
}

export interface TestContext {
  app: INestApplication<App>;
  config: AppConfig;
  mail: MemoryMailSender;
  /** Owner-level connection (taxi_migrator) for preparing and inspecting data. The API itself uses taxi_app. */
  db: PrismaClient;
  redis: RedisService;
  seed: SeededData;
  close(): Promise<void>;
}

/** Catalogues filled by migrations: never emptied by the tests. */
const KEEP_TABLES = new Set([
  '_prisma_migrations',
  'modules',
  'permissions',
  'platform_feature_flags',
  'platform_settings',
]);

/** Starts the real app (same HTTP setup as production) on the test database, with fresh demo data. */
export async function createTestApp(options: { controllers?: Type[] } = {}): Promise<TestContext> {
  const config = loadConfig(process.env);
  const mail = new MemoryMailSender();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(config)],
    controllers: options.controllers ?? [],
  })
    .overrideProvider(MAIL_SENDER)
    .useValue(mail)
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>({ logger: ['error'] });
  configureApp(app, config);
  await app.init();

  const db = createPrismaClient(process.env.MIGRATION_DATABASE_URL!);
  const redis = app.get(RedisService);
  const context: TestContext = {
    app,
    config,
    mail,
    db,
    redis,
    seed: undefined as unknown as SeededData,
    close: async () => {
      await app.close();
      await db.$disconnect();
    },
  };
  context.seed = await resetData(context);
  return context;
}

/**
 * Empties every data table and the test Redis database, then inserts the demo data again.
 * The tenants get NEW ids, so the app's tenant lookup cache is cleared too (in real life tenants are never
 * deleted: their foreign keys are ON DELETE RESTRICT).
 */
export async function resetData(
  context: Pick<TestContext, 'app' | 'db' | 'redis' | 'mail'>,
): Promise<SeededData> {
  const { app, db, redis, mail } = context;
  app.get(TenantResolverService).invalidate();
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
  const toTruncate = tables.map((t) => t.tablename).filter((name) => !KEEP_TABLES.has(name));
  if (toTruncate.length > 0) {
    await db.$executeRawUnsafe(
      `TRUNCATE TABLE ${toTruncate.map((t) => `"${t}"`).join(', ')} CASCADE`,
    );
  }
  // Every platform switch back to OFF ("Coming soon"), in case a test turned one on.
  await db.platformFeatureFlag.updateMany({ data: { enabled: false } });
  // The one platform settings row (created by the migration) back to its defaults.
  await db.platformSettings.update({
    where: { id: 1 },
    data: {
      platformName: 'TaxiPlatform',
      supportEmail: null,
      legalFooter: null,
      reminderTime: '09:00',
      reminderDays: [7, 1],
      defaultGraceDays: 7,
      updatedByAdminId: null,
    },
  });
  // Safety net: only ever flush the test Redis database.
  if (!process.env.REDIS_URL?.endsWith('/1'))
    throw new Error('refusing to flush a non-test Redis database');
  await redis.flushdb();
  mail.clear();
  const passwordHash = await argon2.hash(DEMO_PASSWORD, ARGON2_TEST);
  return seedDemoData(db, passwordHash, 'localhost');
}

/**
 * Removes the demo prices (Phase 8) in every company: packages, rule versions, rules, company pricing settings, GST
 * versions and routes. As the table owner: the API role can never delete these rows.
 */
export async function removeDemoPricing(db: TestContext['db']): Promise<void> {
  await db.localPackage.deleteMany({});
  await db.pricingRuleVersion.deleteMany({});
  await db.pricingRule.deleteMany({});
  await db.pricingSettingsVersion.deleteMany({});
  await db.taxConfigVersion.deleteMany({});
  await db.routeDistance.deleteMany({});
}

/**
 * Removes the demo fleet (Phase 7) in every company: leave, vehicle documents, vehicles, categories and drivers,
 * and the demo prices that point to the categories (Phase 8). The demo logins stay (the "driver" accounts lose
 * their driver record). Use it in tests that count fleet rows.
 */
export async function removeDemoFleet(db: TestContext['db']): Promise<void> {
  await removeDemoPricing(db);
  await db.driverUnavailability.deleteMany({});
  await db.vehicleDocument.deleteMany({});
  await db.vehicle.deleteMany({});
  await db.vehicleCategory.deleteMany({});
  await db.driver.deleteMany({});
}

/** Clears the rate-limit counters (tests log in many times from the same address). */
export async function clearRateLimits(redis: RedisService): Promise<void> {
  const keys = await redis.keys('p:rl:*');
  if (keys.length > 0) await redis.del(...keys);
}

/**
 * A simulated browser: keeps cookies, sends the tenant Host header and the CSRF header like the website
 * will. Host "bareilly.localhost" selects the tenant through tenant_domains.
 */
export class Browser {
  readonly agent: TestAgent;
  csrf = '';
  /** Sent as X-Tenant on every request when set (API host / mobile-app style). */
  tenantHeader: string | undefined;

  constructor(
    app: INestApplication<App>,
    public host: string,
  ) {
    this.agent = request.agent(app.getHttpServer());
  }

  static async open(context: TestContext, host: string, tenantHeader?: string): Promise<Browser> {
    const browser = new Browser(context.app, host);
    browser.tenantHeader = tenantHeader;
    const response = await browser.get('/api/v1/auth/csrf').expect(200);
    browser.csrf = (response.body as { data: { csrfToken: string } }).data.csrfToken;
    return browser;
  }

  /** Host (and X-Tenant if set) on a request. */
  private scoped(test: request.Test): request.Test {
    test.set('Host', this.host);
    if (this.tenantHeader !== undefined) test.set('X-Tenant', this.tenantHeader);
    return test;
  }

  get(path: string) {
    return this.scoped(this.agent.get(path));
  }

  post(path: string, body?: object) {
    return this.scoped(this.agent.post(path))
      .set('X-CSRF-Token', this.csrf)
      .send(body ?? {});
  }

  patch(path: string, body?: object) {
    return this.scoped(this.agent.patch(path))
      .set('X-CSRF-Token', this.csrf)
      .send(body ?? {});
  }

  put(path: string, body?: object) {
    return this.scoped(this.agent.put(path))
      .set('X-CSRF-Token', this.csrf)
      .send(body ?? {});
  }

  delete(path: string) {
    return this.scoped(this.agent.delete(path)).set('X-CSRF-Token', this.csrf);
  }

  /** multipart/form-data upload of one file in the field "file" (like the logo form). */
  upload(path: string, content: Buffer, filename = 'logo.png', contentType = 'image/png') {
    return this.scoped(this.agent.post(path))
      .set('X-CSRF-Token', this.csrf)
      .attach('file', content, { filename, contentType });
  }

  /** The current value of one cookie in this browser, as it would be sent to `path`. */
  cookie(name: string, path = '/api/v1/auth/x'): string | undefined {
    const jar = (
      this.agent as unknown as {
        jar: { getCookie(n: string, a: object): { value: string } | undefined };
      }
    ).jar;
    return jar.getCookie(name, { domain: '127.0.0.1', path, secure: false, script: false })?.value;
  }
}

export const tenantHost = (slug: DemoTenantSlug): string => `${slug}.localhost`;

/** Opens a browser on the tenant's site and logs in as one of the demo users. */
export async function loginAs(
  context: TestContext,
  slug: DemoTenantSlug,
  local: string,
  password = DEMO_PASSWORD,
): Promise<Browser> {
  await clearRateLimits(context.redis);
  const browser = await Browser.open(context, tenantHost(slug));
  await browser.post('/api/v1/auth/login', { email: demoEmail(slug, local), password }).expect(200);
  return browser;
}

export const ADMIN_HOST = 'admin.localhost';

/**
 * Logs the demo Super Admin in on the admin host (first login after a reset: password → 2-step setup →
 * confirm). Returns the logged-in browser and the authenticator secret.
 */
export async function loginAsSuperAdmin(
  context: TestContext,
): Promise<{ browser: Browser; secret: string }> {
  await clearRateLimits(context.redis);
  const browser = await Browser.open(context, ADMIN_HOST);
  const step1 = await browser
    .post('/api/v1/platform/auth/login', { email: DEMO_SUPER_ADMIN.email, password: DEMO_PASSWORD })
    .expect(200);
  const { challengeId, next } = (step1.body as { data: { challengeId: string; next: string } })
    .data;
  if (next !== 'TOTP_SETUP') throw new Error(`expected a first login, got ${next}`);
  const setup = await browser.post('/api/v1/platform/auth/totp/setup', { challengeId }).expect(200);
  const { secret } = (setup.body as { data: { secret: string } }).data;
  await browser
    .post('/api/v1/platform/auth/totp/confirm', { challengeId, code: totpAt(secret, Date.now()) })
    .expect(200);
  return { browser, secret };
}

/** Parses Set-Cookie headers into { name: { value, attributes } } for assertions. */
export function parseSetCookie(
  header: string[] | string | undefined,
): Record<string, { value: string; attrs: string[] }> {
  const list = Array.isArray(header) ? header : header ? [header] : [];
  const result: Record<string, { value: string; attrs: string[] }> = {};
  for (const line of list) {
    const [pair, ...attrs] = line.split(';').map((part) => part.trim());
    const [name, ...rest] = pair!.split('=');
    result[name!] = { value: rest.join('='), attrs: attrs.map((a) => a.toLowerCase()) };
  }
  return result;
}
