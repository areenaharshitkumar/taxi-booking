import type { BillingCycle, SubscriptionStatus } from '@taxi/shared';
import { addDays, daysBetween, periodEndFor } from '../common/dates';

/**
 * Pure subscription rules (ADR-0014 §7, FR-SA-05/06/06a/06b). All dates are "YYYY-MM-DD" in India time.
 * Unit-tested in lifecycle.spec.ts; the daily job and the Super Admin screens both use them.
 */

export interface SubscriptionDates {
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  trialEndsOn: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  graceEndsOn: string | null;
  /** null = platform default. */
  graceDays: number | null;
}

/** The last day the company has paid for (or its trial runs). */
export function currentEnd(sub: SubscriptionDates): string | null {
  if (sub.status === 'TRIAL') return sub.trialEndsOn;
  if (sub.status === 'ACTIVE') return sub.periodEnd;
  return sub.periodEnd ?? sub.trialEndsOn;
}

/**
 * Suggested next period when a payment is recorded (owner decision Q-P5-3): it continues the day after the
 * current end, so grace days are not free; an expired or cancelled subscription starts again on the payment date.
 */
export function suggestNextPeriod(
  sub: SubscriptionDates,
  paidOn: string,
  cycle: BillingCycle = sub.billingCycle,
): { start: string; end: string } {
  const end = currentEnd(sub);
  const restart = sub.status === 'EXPIRED' || sub.status === 'CANCELLED' || end === null;
  const start = restart ? paidOn : addDays(end, 1);
  return { start, end: periodEndFor(start, cycle) };
}

export type DailyStep =
  | { kind: 'REMINDER'; endDate: string; daysLeft: number; thresholds: number[]; isTrial: boolean }
  | { kind: 'GRACE_STARTED'; endDate: string; graceEndsOn: string; isTrial: boolean }
  | { kind: 'EXPIRED'; graceEndsOn: string };

/**
 * What the daily check must do for one subscription on `today`.
 *   TRIAL/ACTIVE, end not passed: one reminder when a configured "days before" is reached and not yet sent
 *     (if the check missed days, ONE catch-up reminder covers all thresholds passed meanwhile).
 *   TRIAL/ACTIVE, end passed: PAST_DUE with a grace period (company keeps working).
 *   PAST_DUE, grace passed: EXPIRED. Never a suspension (FR-SA-06b).
 *   CANCELLED/EXPIRED: nothing.
 * `sentThresholds` = reminder thresholds already sent for the current end date.
 */
export function dailySteps(
  sub: SubscriptionDates,
  today: string,
  settings: { reminderDays: readonly number[]; defaultGraceDays: number },
  sentThresholds: ReadonlySet<number>,
): DailyStep[] {
  const steps: DailyStep[] = [];
  let status = sub.status;
  let graceEndsOn = sub.graceEndsOn;

  if (status === 'TRIAL' || status === 'ACTIVE') {
    const end = currentEnd(sub);
    if (end === null) return steps;
    const isTrial = status === 'TRIAL';
    if (today > end) {
      graceEndsOn = addDays(end, sub.graceDays ?? settings.defaultGraceDays);
      steps.push({ kind: 'GRACE_STARTED', endDate: end, graceEndsOn, isTrial });
      status = 'PAST_DUE';
    } else {
      const daysLeft = daysBetween(today, end);
      const due = [...new Set(settings.reminderDays)]
        .filter((days) => daysLeft <= days && !sentThresholds.has(days))
        .sort((a, b) => a - b);
      if (due.length > 0) {
        steps.push({ kind: 'REMINDER', endDate: end, daysLeft, thresholds: due, isTrial });
      }
    }
  }

  if (status === 'PAST_DUE' && graceEndsOn !== null && today > graceEndsOn) {
    steps.push({ kind: 'EXPIRED', graceEndsOn });
  }
  return steps;
}
