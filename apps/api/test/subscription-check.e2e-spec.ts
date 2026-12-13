import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { addDays, todayIn, toDbDate } from '../src/common/dates';
import { loadConfig } from '../src/config/env';
import {
  PLATFORM_QUEUE,
  QUEUE_PREFIX,
  TICK_EVERY_MS,
  TICK_SCHEDULER_ID,
} from '../src/jobs/platform-queue';
import { WorkerModule } from '../src/jobs/worker.module';
import { MAIL_SENDER } from '../src/mail/mail.service';
import { SubscriptionCheckService } from '../src/subscriptions/subscription-check.service';
import {
  createTestApp,
  loginAs,
  MemoryMailSender,
  resetData,
  type TestContext,
} from './helpers/test-app';

const ADMIN = 'superadmin@taxiplatform.test';
const OWNER_A = 'owner@demo-bareilly.test';
const OWNER_B = 'owner@demo-two.test';

/**
 * The daily subscription check (FR-SA-06, 06a, 06b; ADR-0014 §7). Dates are moved relative to today
 * (India time) and the check is run for today.
 */
describe('Daily subscription check (reminders, grace period, expiry)', () => {
  let ctx: TestContext;
  let check: SubscriptionCheckService;
  let today: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    check = ctx.app.get(SubscriptionCheckService);
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    today = todayIn();
  });

  afterAll(async () => {
    await ctx.close();
  });

  const A = () => ctx.seed.tenants.bareilly.id;
  const subscriptionOf = (tenantId: string) =>
    ctx.db.tenantSubscription.findUniqueOrThrow({ where: { tenantId } });
  const setTrialEnd = (tenantId: string, date: string) =>
    ctx.db.tenantSubscription.update({
      where: { tenantId },
      data: { trialEndsOn: toDbDate(date) },
    });
  const subjects = (to: string) => ctx.mail.to(to).map((m) => m.subject);

  it('nothing to do while the trial end is far away', async () => {
    const summary = await check.runForDate(today);
    expect(summary).toMatchObject({
      checked: 2,
      reminders: 0,
      pastDue: 0,
      expired: 0,
      emailFailures: 0,
    });
    expect(ctx.mail.sent).toEqual([]);
  });

  it('7 days before: one reminder to the Super Admin and the company’s Owner only; never twice', async () => {
    await setTrialEnd(A(), addDays(today, 7));
    await check.runForDate(today);
    expect(subjects(ADMIN)).toEqual(['TaxiPlatform: Demo Taxi Co. – free trial ends in 7 days']);
    expect(subjects(OWNER_A)).toEqual(['TaxiPlatform: Demo Taxi Co. – free trial ends in 7 days']);
    expect(ctx.mail.to(OWNER_B)).toEqual([]);
    expect(ctx.mail.sent).toHaveLength(2);

    await check.runForDate(today);
    expect(ctx.mail.sent).toHaveLength(2);
    // The 1-day reminder still comes later.
    await check.runForDate(addDays(today, 6));
    expect(subjects(OWNER_A).at(-1)).toBe('TaxiPlatform: Demo Taxi Co. – free trial ends in 1 day');
  });

  it('the computer was off for days: ONE catch-up reminder, not one per missed day', async () => {
    await setTrialEnd(A(), today);
    await check.runForDate(today);
    expect(subjects(OWNER_A)).toEqual(['TaxiPlatform: Demo Taxi Co. – free trial ends today']);
    const notices = await ctx.db.subscriptionNotice.findMany({ where: { tenantId: A() } });
    expect(notices.map((n) => n.daysBefore).sort()).toEqual([1, 7]);
  });

  it('after the end: PAST_DUE with 7 grace days; the company keeps working; never suspended', async () => {
    await setTrialEnd(A(), addDays(today, -1));
    const summary = await check.runForDate(today);
    expect(summary).toMatchObject({ pastDue: 1, expired: 0 });
    const sub = await subscriptionOf(A());
    expect(sub.status).toBe('PAST_DUE');
    expect(sub.graceEndsOn?.toISOString().slice(0, 10)).toBe(addDays(today, 6));
    expect(subjects(OWNER_A)[0]).toMatch(/payment due \(grace period until/);
    expect(subjects(ADMIN)[0]).toMatch(/payment due/);

    const tenant = await ctx.db.tenant.findUniqueOrThrow({ where: { id: A() } });
    expect(tenant.status).toBe('ACTIVE');
    await (await loginAs(ctx, 'bareilly', 'owner')).get('/api/v1/tenant/settings').expect(200);

    await check.runForDate(today);
    expect(ctx.mail.to(OWNER_A)).toHaveLength(1);
    const audit = await ctx.db.auditLog.findFirstOrThrow({
      where: { action: 'platform.subscription.past_due', entityId: A() },
    });
    expect(audit).toMatchObject({ tenantId: null, actorType: 'SYSTEM' });
  });

  it('a company’s own grace days and the platform default (settings) are used', async () => {
    await ctx.db.tenantSubscription.update({
      where: { tenantId: A() },
      data: { trialEndsOn: toDbDate(addDays(today, -1)), graceDays: 2 },
    });
    await ctx.db.platformSettings.update({ where: { id: 1 }, data: { defaultGraceDays: 14 } });
    await setTrialEnd(ctx.seed.tenants.demo2.id, addDays(today, -1));
    await check.runForDate(today);
    expect((await subscriptionOf(A())).graceEndsOn?.toISOString().slice(0, 10)).toBe(
      addDays(today, 1),
    );
    expect(
      (await subscriptionOf(ctx.seed.tenants.demo2.id)).graceEndsOn?.toISOString().slice(0, 10),
    ).toBe(addDays(today, 13));
  });

  it('after the grace period: EXPIRED, email to the Super Admins only; still not suspended', async () => {
    await ctx.db.tenantSubscription.update({
      where: { tenantId: A() },
      data: {
        status: 'PAST_DUE',
        trialEndsOn: toDbDate(addDays(today, -9)),
        graceEndsOn: toDbDate(addDays(today, -1)),
      },
    });
    const summary = await check.runForDate(today);
    expect(summary).toMatchObject({ expired: 1 });
    expect((await subscriptionOf(A())).status).toBe('EXPIRED');
    expect(subjects(ADMIN)).toEqual(['TaxiPlatform: Demo Taxi Co. – subscription EXPIRED']);
    expect(ctx.mail.to(OWNER_A)).toEqual([]);
    expect((await ctx.db.tenant.findUniqueOrThrow({ where: { id: A() } })).status).toBe('ACTIVE');
    await check.runForDate(addDays(today, 1));
    expect(ctx.mail.to(ADMIN)).toHaveLength(1);
  });

  it('cancelled subscriptions and companies still being set up get nothing', async () => {
    await ctx.db.tenantSubscription.update({
      where: { tenantId: A() },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        trialEndsOn: toDbDate(addDays(today, -30)),
      },
    });
    await ctx.db.tenant.update({
      where: { id: ctx.seed.tenants.demo2.id },
      data: { setupCompletedAt: null },
    });
    await setTrialEnd(ctx.seed.tenants.demo2.id, addDays(today, 1));
    const summary = await check.runForDate(today);
    expect(summary.checked).toBe(0);
    expect(ctx.mail.sent).toEqual([]);
  });

  it('reminder days come from the platform settings', async () => {
    await ctx.db.platformSettings.update({ where: { id: 1 }, data: { reminderDays: [3] } });
    await setTrialEnd(A(), addDays(today, 7));
    await check.runForDate(today);
    expect(ctx.mail.sent).toEqual([]);
    await setTrialEnd(A(), addDays(today, 3));
    await check.runForDate(today);
    expect(subjects(OWNER_A)).toEqual(['TaxiPlatform: Demo Taxi Co. – free trial ends in 3 days']);
  });

  describe('the worker tick (once per day, at the reminder time, retried after a mail failure)', () => {
    const at = (time: string) => new Date(`${today}T${time}:00+05:30`);

    it('waits for the reminder time, runs once, then says "already done"', async () => {
      await setTrialEnd(A(), addDays(today, 7));
      expect(await check.tick(at('08:59'))).toMatchObject({ ran: false, reason: 'not-yet' });
      expect(await check.tick(at('09:00'))).toMatchObject({ ran: true, summary: { reminders: 1 } });
      expect(await check.tick(at('09:05'))).toMatchObject({ ran: false, reason: 'already-done' });
      await ctx.db.platformSettings.update({ where: { id: 1 }, data: { reminderTime: '06:30' } });
      expect(await check.tick(at('06:45'))).toMatchObject({ ran: false, reason: 'already-done' });
    });

    it('a failed email is not recorded; the next tick sends it once', async () => {
      await setTrialEnd(A(), addDays(today, 7));
      const sender = ctx.app.get<MemoryMailSender>(MAIL_SENDER);
      const spy = jest.spyOn(sender, 'send').mockRejectedValueOnce(new Error('SMTP down'));
      const first = await check.tick(at('09:00'));
      expect(first).toMatchObject({ ran: true, summary: { emailFailures: 1, reminders: 0 } });
      expect(await ctx.db.subscriptionNotice.count()).toBe(0);
      spy.mockRestore();

      expect(await check.tick(at('09:05'))).toMatchObject({ ran: true, summary: { reminders: 1 } });
      expect(await check.tick(at('09:10'))).toMatchObject({ ran: false, reason: 'already-done' });
      // Admin: the first try failed, so exactly one mail arrived; Owner: one.
      expect(ctx.mail.to(ADMIN)).toHaveLength(1);
      expect(ctx.mail.to(OWNER_A)).toHaveLength(1);
    });
  });

  it('the worker process registers the 5-minute tick in Redis (platform key prefix)', async () => {
    const config = loadConfig(process.env);
    let worker: INestApplicationContext | undefined;
    const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    const queue = new Queue(PLATFORM_QUEUE, { connection, prefix: QUEUE_PREFIX });
    try {
      worker = await NestFactory.createApplicationContext(WorkerModule.register(config), {
        logger: false,
      });
      await worker.init();
      const schedulers = await queue.getJobSchedulers();
      expect(schedulers).toEqual([
        expect.objectContaining({ key: TICK_SCHEDULER_ID, every: TICK_EVERY_MS }),
      ]);
      expect(await connection.keys(`${QUEUE_PREFIX}:${PLATFORM_QUEUE}:*`)).not.toEqual([]);
    } finally {
      await worker?.close();
      await queue.close();
      await connection.quit();
    }
  });
});
