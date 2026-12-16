import { addDays, daysBetween } from '../../common/dates';

/**
 * Calendar days and night windows in the company's time zone (ADR-0017 §7). Pure functions: the time zone rules
 * come from the runtime's Intl data; there is no clock and no I/O. Instants are epoch milliseconds.
 */

const MINUTE = 60_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let value = formatters.get(timeZone);
  if (!value) {
    value = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, value);
  }
  return value;
}

function wallClock(instant: number, timeZone: string) {
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return parts as {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
  };
}

/** True when the runtime knows this IANA time zone. */
export function isTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** The calendar date ("YYYY-MM-DD") of an instant in the time zone. */
export function localDate(instant: number, timeZone: string): string {
  const p = wallClock(instant, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Offset of the time zone from UTC at an instant, in minutes (India: +330). */
function offsetMinutes(instant: number, timeZone: string): number {
  const p = wallClock(instant, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / MINUTE);
}

/** The instant of a wall-clock time (a date and minutes after midnight) in the time zone. */
export function zonedInstant(date: string, minuteOfDay: number, timeZone: string): number {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(year, month - 1, day, 0, minuteOfDay);
  const first = guess - offsetMinutes(guess, timeZone) * MINUTE;
  // Near a daylight-saving change the offset at the result can differ from the guess's: correct once.
  const second = guess - offsetMinutes(first, timeZone) * MINUTE;
  return second;
}

/**
 * Calendar days from the start to the end, both included (owner decision B 11a). The end is exclusive: a drive
 * that ends exactly at midnight does not count the new day.
 */
export function calendarDays(start: number, end: number, timeZone: string): number {
  const last = end > start ? end - 1 : start;
  return daysBetween(localDate(start, timeZone), localDate(last, timeZone)) + 1;
}

export type Segment = readonly [start: number, end: number];

/**
 * Nights with driving (owner decision B 11b): the night of a calendar day D is the window from `startMinute` on D
 * to `endMinute` (on D+1 when the window crosses midnight). A night counts once when any segment overlaps it;
 * touching an edge does not count (arriving exactly at 22:00, or starting exactly at 06:00).
 */
export function countNights(
  segments: readonly Segment[],
  startMinute: number,
  endMinute: number,
  timeZone: string,
): number {
  const nights = new Set<string>();
  const crossesMidnight = endMinute <= startMinute;
  for (const [start, end] of segments) {
    if (end <= start) continue;
    // The night that started the evening before the first day can hold the early-morning driving.
    let day = addDays(localDate(start, timeZone), -1);
    const lastDay = localDate(end, timeZone);
    while (day <= lastDay) {
      const windowStart = zonedInstant(day, startMinute, timeZone);
      const windowEnd = zonedInstant(crossesMidnight ? addDays(day, 1) : day, endMinute, timeZone);
      if (start < windowEnd && end > windowStart) nights.add(day);
      day = addDays(day, 1);
    }
  }
  return nights.size;
}
