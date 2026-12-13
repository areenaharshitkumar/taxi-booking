import { PLATFORM_TIME_ZONE } from '@taxi/shared';

/**
 * Calendar dates ("YYYY-MM-DD") for subscriptions (ADR-0014 §1). PostgreSQL `date` columns come back from
 * Prisma as a Date at 00:00 UTC; these helpers convert between that and plain strings, and do day/month
 * arithmetic on the calendar date only, so time zones can never shift a date by one day.
 */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Today's date in India (or in the given time zone), at the given moment. */
export function todayIn(timeZone: string = PLATFORM_TIME_ZONE, now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Minutes since midnight in the given time zone (for "is it 09:00 in India yet?"). */
export function minutesOfDayIn(
  timeZone: string = PLATFORM_TIME_ZONE,
  now: Date = new Date(),
): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

export function isDateString(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const date = toDbDate(value);
  return fromDbDate(date) === value;
}

/** "2026-12-13" → Date at 00:00 UTC (what Prisma expects for a `date` column). */
export function toDbDate(value: string): Date {
  if (!DATE.test(value)) throw new Error(`Not a calendar date: ${value}`);
  return new Date(`${value}T00:00:00.000Z`);
}

/** Date from a `date` column → "2026-12-13". */
export function fromDbDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function fromDbDateOrNull(value: Date | null): string | null {
  return value ? fromDbDate(value) : null;
}

export function addDays(value: string, days: number): string {
  const date = toDbDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return fromDbDate(date);
}

/** Adds calendar months; the 31st becomes the last day of a shorter month (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(value: string, months: number): string {
  const date = toDbDate(value);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return fromDbDate(date);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toDbDate(to).getTime() - toDbDate(from).getTime()) / 86_400_000);
}

/** Last day of a period that starts on `start` and lasts one month or one year. */
export function periodEndFor(start: string, cycle: 'MONTHLY' | 'YEARLY'): string {
  return addDays(addMonths(start, cycle === 'MONTHLY' ? 1 : 12), -1);
}
