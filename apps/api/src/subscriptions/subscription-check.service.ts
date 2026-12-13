import { Injectable, Logger } from '@nestjs/common';
import { PLATFORM_TIME_ZONE } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import { fromDbDate, minutesOfDayIn, todayIn, toDbDate } from '../common/dates';
import { Prisma } from '../generated/prisma/client';
import { type MailMessage, MailService } from '../mail/mail.service';
import { RedisService } from '../redis/redis.module';
import { datesOf, subscriptionSelect } from '../plans/plan-access.service';
import { PlatformDb } from '../prisma/platform-db.service';
import { type ResolvedTenant, runAsTenant } from '../tenancy/tenant-context';
import { TenantDb } from '../tenancy/tenant-db.service';
import { TenantResolverService } from '../tenancy/tenant-resolver.service';
import { currentEnd, dailySteps } from './lifecycle';
import { subscriptionEmails } from './subscription-emails';

export const SUBSCRIPTION_CHECK_JOB = 'subscription-check';

export interface CheckSummary {
  date: string;
  checked: number;
  reminders: number;
  pastDue: number;
  expired: number;
  emailFailures: number;
}

export type TickResult =
  | { ran: false; reason: 'not-yet' | 'already-done'; date: string }
  | { ran: true; summary: CheckSummary };

type Recipient = { email: string; name: string };

const checkSelect = {
  ...subscriptionSelect,
  tenantId: true,
  notices: { select: { kind: true, refDate: true, daysBefore: true } },
} as const satisfies Prisma.TenantSubscriptionSelect;

type CheckRow = Prisma.TenantSubscriptionGetPayload<{ select: typeof checkSelect }>;

type CheckSettings = {
  reminderDays: number[];
  defaultGraceDays: number;
  platformName: string;
  supportEmail: string | null;
};

/** A run that started this long ago and never finished (worker crashed) may be taken over. */
const STALE_RUN_MS = 10 * 60_000;

/**
 * The daily subscription check (FR-SA-06, 06a, 06b; ADR-0014 §7).
 *   - runs once per India-time day, at or after the reminder time from the platform settings;
 *   - reminders before a trial/period end, PAST_DUE with grace after the end, EXPIRED after the grace;
 *   - NEVER suspends a company;
 *   - every email is recorded in subscription_notices, so it is never sent twice. An email that could not
 *     be sent is not recorded, and the day's run is opened again so the next tick retries it.
 * Company data (the Owner's email address) is read AS that company (runAsTenant + TenantDb).
 */
@Injectable()
export class SubscriptionCheckService {
  private readonly logger = new Logger('SubscriptionCheck');

  constructor(
    private readonly platformDb: PlatformDb,
    private readonly tenantDb: TenantDb,
    private readonly resolver: TenantResolverService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly redis: RedisService,
  ) {}

  /** Called by the worker every few minutes. Does the day's run if it is due and not done yet. */
  async tick(now: Date = new Date()): Promise<TickResult> {
    const settings = await this.platformDb.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
    const date = todayIn(PLATFORM_TIME_ZONE, now);
    const [hour, minute] = settings.reminderTime.split(':').map(Number) as [number, number];
    if (minutesOfDayIn(PLATFORM_TIME_ZONE, now) < hour * 60 + minute) {
      return { ran: false, reason: 'not-yet', date };
    }
    if (!(await this.claimRun(date, now))) return { ran: false, reason: 'already-done', date };

    try {
      const summary = await this.runForDate(date);
      if (summary.emailFailures > 0) {
        // Re-open the day: the next tick retries the emails that were not recorded as sent.
        await this.releaseRun(date);
        this.logger.warn(`${summary.emailFailures} subscription email(s) failed; will retry`);
      } else {
        await this.platformDb.platformJobRun.update({
          where: { job_runDate: { job: SUBSCRIPTION_CHECK_JOB, runDate: toDbDate(date) } },
          data: {
            finishedAt: new Date(),
            summary: summary as unknown as Prisma.InputJsonValue,
          },
        });
      }
      this.logger.log(
        `Subscription check ${date}: ${summary.checked} checked, ${summary.reminders} reminders, ` +
          `${summary.pastDue} past due, ${summary.expired} expired`,
      );
      return { ran: true, summary };
    } catch (error) {
      await this.releaseRun(date);
      throw error;
    }
  }

  /** The check itself for one India-time date (also used by tests). Safe to repeat. */
  async runForDate(date: string): Promise<CheckSummary> {
    const settings = await this.platformDb.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
    const rows = await this.platformDb.tenantSubscription.findMany({
      where: {
        status: { in: ['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED'] },
        tenant: { setupCompletedAt: { not: null } },
      },
      select: checkSelect,
    });
    const summary: CheckSummary = {
      date,
      checked: rows.length,
      reminders: 0,
      pastDue: 0,
      expired: 0,
      emailFailures: 0,
    };
    let admins: Recipient[] | null = null;
    const adminRecipients = async () =>
      (admins ??= await this.platformDb.platformAdmin.findMany({
        where: { status: 'ACTIVE' },
        select: { email: true, name: true },
      }));

    for (const row of rows) {
      try {
        await this.checkOne(row, date, settings, adminRecipients, summary);
      } catch (error) {
        // One company's problem must not stop the others; it is logged and retried next tick.
        summary.emailFailures += 1;
        this.logger.error(
          `Subscription check failed for tenant ${row.tenantId}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return summary;
  }

  private async checkOne(
    row: CheckRow,
    date: string,
    settings: CheckSettings,
    adminRecipients: () => Promise<Recipient[]>,
    summary: CheckSummary,
  ): Promise<void> {
    const dates = datesOf(row);
    const noticeSent = (kind: string, ref: string | null, daysBefore = 0) =>
      ref !== null &&
      row.notices.some(
        (n) => n.kind === kind && fromDbDate(n.refDate) === ref && n.daysBefore === daysBefore,
      );
    const end = currentEnd(dates);
    const sentThresholds = new Set(
      row.notices
        .filter((n) => n.kind === 'REMINDER' && end !== null && fromDbDate(n.refDate) === end)
        .map((n) => n.daysBefore),
    );
    const tenant = await this.resolver.forPlatform(row.tenantId);
    if (!tenant) return;
    const ctx = { company: tenant.displayName, platform: settings.platformName };

    let status = dates.status;
    let graceEndsOn = dates.graceEndsOn;
    let reminder: {
      endDate: string;
      daysLeft: number;
      thresholds: number[];
      isTrial: boolean;
    } | null = null;
    const isTrial = dates.periodEnd === null;

    // 1. Status changes (idempotent: they depend on the stored status).
    for (const step of dailySteps(dates, date, settings, sentThresholds)) {
      if (step.kind === 'REMINDER') {
        reminder = step;
      } else if (step.kind === 'GRACE_STARTED') {
        await this.transition(row.tenantId, 'PAST_DUE', step.graceEndsOn, {
          endDate: step.endDate,
          graceEndsOn: step.graceEndsOn,
        });
        status = 'PAST_DUE';
        graceEndsOn = step.graceEndsOn;
        summary.pastDue += 1;
      } else {
        await this.transition(row.tenantId, 'EXPIRED', step.graceEndsOn, {
          graceEndsOn: step.graceEndsOn,
        });
        status = 'EXPIRED';
        summary.expired += 1;
      }
    }

    // 2. Emails that are due and not recorded as sent yet.
    if (reminder) {
      const r = reminder;
      const ok = await this.sendAll(
        `${row.id}:REMINDER:${r.endDate}:${r.thresholds.join('-')}`,
        [...(await adminRecipients()), ...(await this.owners(tenant))],
        (to) =>
          subscriptionEmails.reminder({
            ...ctx,
            ...to,
            to: to.email,
            supportEmail: settings.supportEmail,
            endDate: r.endDate,
            daysLeft: r.daysLeft,
            isTrial: r.isTrial,
          }),
        summary,
      );
      if (ok) {
        await this.platformDb.subscriptionNotice.createMany({
          data: r.thresholds.map((daysBefore) => ({
            tenantId: row.tenantId,
            subscriptionId: row.id,
            kind: 'REMINDER' as const,
            refDate: toDbDate(r.endDate),
            daysBefore,
          })),
          skipDuplicates: true,
        });
        await this.audit.record({
          action: 'platform.subscription.reminder_sent',
          actorType: 'SYSTEM',
          entityType: 'tenant',
          entityId: row.tenantId,
          changes: { endDate: r.endDate, daysLeft: r.daysLeft },
        });
        summary.reminders += 1;
      }
    }
    if (
      status === 'PAST_DUE' &&
      end !== null &&
      graceEndsOn !== null &&
      !noticeSent('GRACE_STARTED', end)
    ) {
      const graceEnd = graceEndsOn;
      const ok = await this.sendAll(
        `${row.id}:GRACE_STARTED:${end}`,
        [...(await adminRecipients()), ...(await this.owners(tenant))],
        (to) =>
          subscriptionEmails.graceStarted({
            ...ctx,
            ...to,
            to: to.email,
            supportEmail: settings.supportEmail,
            endDate: end,
            graceEndsOn: graceEnd,
            isTrial,
          }),
        summary,
      );
      if (ok) await this.notice(row.tenantId, row.id, 'GRACE_STARTED', end);
    }
    if (status === 'EXPIRED' && graceEndsOn !== null && !noticeSent('EXPIRED', graceEndsOn)) {
      const graceEnd = graceEndsOn;
      const ok = await this.sendAll(
        `${row.id}:EXPIRED:${graceEndsOn}`,
        await adminRecipients(),
        (to) => subscriptionEmails.expired({ ...ctx, ...to, to: to.email, graceEndsOn: graceEnd }),
        summary,
      );
      if (ok) await this.notice(row.tenantId, row.id, 'EXPIRED', graceEnd);
    }
  }

  private async transition(
    tenantId: string,
    status: 'PAST_DUE' | 'EXPIRED',
    graceEndsOn: string,
    changes: Record<string, string>,
  ): Promise<void> {
    await this.platformDb.$transaction(async (tx) => {
      const { count } = await tx.tenantSubscription.updateMany({
        where: {
          tenantId,
          status: status === 'PAST_DUE' ? { in: ['TRIAL', 'ACTIVE'] } : 'PAST_DUE',
        },
        data: { status, graceEndsOn: toDbDate(graceEndsOn) },
      });
      if (count === 0) return;
      await this.audit.record(
        {
          action:
            status === 'PAST_DUE'
              ? 'platform.subscription.past_due'
              : 'platform.subscription.expired',
          actorType: 'SYSTEM',
          entityType: 'tenant',
          entityId: tenantId,
          changes: { ...changes, status },
        },
        tx,
      );
    });
  }

  /** Owner(s) of the company: read AS the company (RLS), never across companies. */
  private owners(tenant: ResolvedTenant): Promise<Recipient[]> {
    return runAsTenant(tenant, () =>
      this.tenantDb.transaction((tx) =>
        tx.user.findMany({
          where: {
            tenantId: tenant.id,
            deletedAt: null,
            status: { in: ['ACTIVE', 'INVITED'] },
            roles: { some: { role: { key: 'owner' } } },
          },
          select: { email: true, name: true },
        }),
      ),
    );
  }

  /**
   * Sends one email per recipient; true only if every email was handed to the mail server.
   * Recipients who already got this notice (an earlier, partly failed try) are remembered in Redis for a
   * week and skipped, so a retry never sends anyone the same email twice.
   */
  private async sendAll(
    noticeKey: string,
    recipients: Recipient[],
    build: (to: Recipient) => MailMessage,
    summary: CheckSummary,
  ): Promise<boolean> {
    const sentKey = `p:notice-sent:${noticeKey}`;
    let ok = true;
    for (const recipient of recipients) {
      if (await this.redis.sismember(sentKey, recipient.email)) continue;
      if (await this.mail.sendAndLogFailure(build(recipient), null)) {
        await this.redis
          .multi()
          .sadd(sentKey, recipient.email)
          .expire(sentKey, 7 * 86_400)
          .exec();
      } else {
        ok = false;
        summary.emailFailures += 1;
      }
    }
    return ok;
  }

  private async notice(
    tenantId: string,
    subscriptionId: string,
    kind: 'GRACE_STARTED' | 'EXPIRED',
    refDate: string,
  ): Promise<void> {
    await this.platformDb.subscriptionNotice.createMany({
      data: [{ tenantId, subscriptionId, kind, refDate: toDbDate(refDate), daysBefore: 0 }],
      skipDuplicates: true,
    });
  }

  /**
   * The run row is the lock: one run per day, and only one worker at a time. A run that was released after
   * a failure (or whose worker crashed more than 10 minutes ago) can be taken over by the next tick.
   */
  private async claimRun(date: string, now: Date): Promise<boolean> {
    const key = { job: SUBSCRIPTION_CHECK_JOB, runDate: toDbDate(date) };
    try {
      await this.platformDb.platformJobRun.create({ data: { ...key, startedAt: now } });
      return true;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
    const { count } = await this.platformDb.platformJobRun.updateMany({
      where: {
        ...key,
        finishedAt: null,
        startedAt: { lt: new Date(now.getTime() - STALE_RUN_MS) },
      },
      data: { startedAt: now },
    });
    return count === 1;
  }

  /** Lets the next tick run the day again (after a failure). */
  private async releaseRun(date: string): Promise<void> {
    await this.platformDb.platformJobRun.updateMany({
      where: { job: SUBSCRIPTION_CHECK_JOB, runDate: toDbDate(date), finishedAt: null },
      data: { startedAt: new Date(0) },
    });
  }
}
