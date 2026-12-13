import { addMonths, periodEndFor } from '../common/dates';
import { dailySteps, type SubscriptionDates, suggestNextPeriod } from './lifecycle';

const settings = { reminderDays: [7, 1], defaultGraceDays: 7 };
const trial = (trialEndsOn: string, extra: Partial<SubscriptionDates> = {}): SubscriptionDates => ({
  status: 'TRIAL',
  billingCycle: 'MONTHLY',
  trialEndsOn,
  periodStart: null,
  periodEnd: null,
  graceEndsOn: null,
  graceDays: null,
  ...extra,
});
const none = new Set<number>();

describe('calendar arithmetic', () => {
  it('months keep the day, or use the last day of a shorter month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(periodEndFor('2026-12-15', 'MONTHLY')).toBe('2027-01-14');
    expect(periodEndFor('2026-12-15', 'YEARLY')).toBe('2027-12-14');
  });
});

describe('daily subscription check (FR-SA-06, 06a, 06b)', () => {
  it('no reminder while far from the end', () => {
    expect(dailySteps(trial('2026-12-31'), '2026-12-20', settings, none)).toEqual([]);
  });

  it('reminders 7 days and 1 day before, each once', () => {
    expect(dailySteps(trial('2026-12-31'), '2026-12-24', settings, none)).toEqual([
      { kind: 'REMINDER', endDate: '2026-12-31', daysLeft: 7, thresholds: [7], isTrial: true },
    ]);
    expect(dailySteps(trial('2026-12-31'), '2026-12-25', settings, new Set([7]))).toEqual([]);
    expect(dailySteps(trial('2026-12-31'), '2026-12-30', settings, new Set([7]))).toEqual([
      { kind: 'REMINDER', endDate: '2026-12-31', daysLeft: 1, thresholds: [1], isTrial: true },
    ]);
    expect(dailySteps(trial('2026-12-31'), '2026-12-31', settings, new Set([1, 7]))).toEqual([]);
  });

  it('missed days (computer was off): ONE catch-up reminder covers every threshold passed', () => {
    expect(dailySteps(trial('2026-12-31'), '2026-12-31', settings, none)).toEqual([
      { kind: 'REMINDER', endDate: '2026-12-31', daysLeft: 0, thresholds: [1, 7], isTrial: true },
    ]);
  });

  it('after the end: PAST_DUE with the grace period; the company is never suspended', () => {
    expect(dailySteps(trial('2026-12-31'), '2027-01-01', settings, none)).toEqual([
      { kind: 'GRACE_STARTED', endDate: '2026-12-31', graceEndsOn: '2027-01-07', isTrial: true },
    ]);
    const custom = trial('2026-12-31', { graceDays: 2 });
    expect(dailySteps(custom, '2027-01-01', settings, none)[0]).toMatchObject({
      graceEndsOn: '2027-01-02',
    });
  });

  it('after the grace period: EXPIRED (also straight away when the check was off for long)', () => {
    const pastDue: SubscriptionDates = {
      ...trial('2026-12-31'),
      status: 'PAST_DUE',
      graceEndsOn: '2027-01-07',
    };
    expect(dailySteps(pastDue, '2027-01-07', settings, none)).toEqual([]);
    expect(dailySteps(pastDue, '2027-01-08', settings, none)).toEqual([
      { kind: 'EXPIRED', graceEndsOn: '2027-01-07' },
    ]);
    expect(dailySteps(trial('2026-12-31'), '2027-02-01', settings, none)).toEqual([
      { kind: 'GRACE_STARTED', endDate: '2026-12-31', graceEndsOn: '2027-01-07', isTrial: true },
      { kind: 'EXPIRED', graceEndsOn: '2027-01-07' },
    ]);
  });

  it('active subscriptions use the period end; cancelled and expired get nothing', () => {
    const active: SubscriptionDates = {
      ...trial('2026-11-30'),
      status: 'ACTIVE',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
    };
    expect(dailySteps(active, '2026-12-24', settings, none)[0]).toMatchObject({
      kind: 'REMINDER',
      isTrial: false,
    });
    for (const status of ['CANCELLED', 'EXPIRED'] as const) {
      expect(dailySteps({ ...active, status }, '2027-03-01', settings, none)).toEqual([]);
    }
  });
});

describe('next period suggested when a payment is recorded (Q-P5-3)', () => {
  it('continues the day after the trial or period end', () => {
    expect(suggestNextPeriod(trial('2026-12-31'), '2026-12-20')).toEqual({
      start: '2027-01-01',
      end: '2027-01-31',
    });
    const pastDue: SubscriptionDates = {
      ...trial('2026-11-30'),
      status: 'PAST_DUE',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      graceEndsOn: '2026-12-07',
    };
    expect(suggestNextPeriod(pastDue, '2026-12-05', 'YEARLY')).toEqual({
      start: '2026-12-01',
      end: '2027-11-30',
    });
  });

  it('an expired or cancelled subscription starts again on the payment date', () => {
    const expired: SubscriptionDates = {
      ...trial('2026-10-31'),
      status: 'EXPIRED',
      graceEndsOn: '2026-11-07',
    };
    expect(suggestNextPeriod(expired, '2026-12-13')).toEqual({
      start: '2026-12-13',
      end: '2027-01-12',
    });
  });
});
