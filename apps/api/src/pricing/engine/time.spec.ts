import { calendarDays, countNights, localDate, zonedInstant } from './time';

const IST = 'Asia/Kolkata';
const at = (value: string) => Date.parse(value);
const NIGHT = [22 * 60, 6 * 60] as const;
const nights = (
  segments: [string, string][],
  window: readonly [number, number] = NIGHT,
  zone = IST,
) =>
  countNights(
    segments.map(([s, e]) => [at(s), at(e)] as const),
    window[0],
    window[1],
    zone,
  );

describe('Calendar days and nights in the company time zone (ADR-0017 §7)', () => {
  it('local dates and wall-clock instants in India', () => {
    expect(localDate(at('2027-01-20T18:29:00Z'), IST)).toBe('2027-01-20');
    expect(localDate(at('2027-01-20T18:30:00Z'), IST)).toBe('2027-01-21');
    expect(new Date(zonedInstant('2027-01-20', 22 * 60, IST)).toISOString()).toBe(
      '2027-01-20T16:30:00.000Z',
    );
  });

  it('calendar days are inclusive; a drive ending exactly at midnight does not count the new day', () => {
    expect(
      calendarDays(at('2027-01-15T08:00:00+05:30'), at('2027-01-15T14:00:00+05:30'), IST),
    ).toBe(1);
    expect(
      calendarDays(at('2027-01-20T21:00:00+05:30'), at('2027-01-21T03:00:00+05:30'), IST),
    ).toBe(2);
    expect(
      calendarDays(at('2027-01-20T18:00:00+05:30'), at('2027-01-21T00:00:00+05:30'), IST),
    ).toBe(1);
    expect(
      calendarDays(at('2027-01-25T07:00:00+05:30'), at('2027-01-27T19:00:00+05:30'), IST),
    ).toBe(3);
    // Across a month and a year end.
    expect(
      calendarDays(at('2027-12-31T20:00:00+05:30'), at('2028-01-01T02:00:00+05:30'), IST),
    ).toBe(2);
  });

  it('a night counts once, however long the drive inside it', () => {
    expect(nights([['2027-01-20T21:00:00+05:30', '2027-01-21T03:00:00+05:30']])).toBe(1);
    expect(nights([['2027-01-20T20:00:00+05:30', '2027-01-21T07:00:00+05:30']])).toBe(1);
  });

  it('touching the window edges does not count; one minute inside does', () => {
    expect(nights([['2027-01-20T16:00:00+05:30', '2027-01-20T22:00:00+05:30']])).toBe(0);
    expect(nights([['2027-01-20T16:00:00+05:30', '2027-01-20T22:01:00+05:30']])).toBe(1);
    expect(nights([['2027-01-21T06:00:00+05:30', '2027-01-21T12:00:00+05:30']])).toBe(0);
    expect(nights([['2027-01-21T05:59:00+05:30', '2027-01-21T12:00:00+05:30']])).toBe(1);
  });

  it('early morning driving belongs to the night that started the evening before', () => {
    expect(nights([['2027-01-21T04:30:00+05:30', '2027-01-21T10:30:00+05:30']])).toBe(1);
  });

  it('two drives in the same night count once; drives on two nights count twice', () => {
    expect(
      nights([
        ['2027-01-20T21:00:00+05:30', '2027-01-20T23:00:00+05:30'],
        ['2027-01-21T04:00:00+05:30', '2027-01-21T08:00:00+05:30'],
      ]),
    ).toBe(1);
    expect(
      nights([
        ['2027-01-20T21:00:00+05:30', '2027-01-20T23:00:00+05:30'],
        ['2027-01-22T23:00:00+05:30', '2027-01-23T02:00:00+05:30'],
      ]),
    ).toBe(2);
    // A 30-hour drive touches two nights.
    expect(nights([['2027-01-20T21:00:00+05:30', '2027-01-22T03:00:00+05:30']])).toBe(2);
  });

  it('a company window that does not cross midnight (00:00–05:00) and a daylight-saving time zone', () => {
    expect(nights([['2027-01-20T23:00:00+05:30', '2027-01-21T01:00:00+05:30']], [0, 300])).toBe(1);
    expect(nights([['2027-01-20T20:00:00+05:30', '2027-01-20T23:59:00+05:30']], [0, 300])).toBe(0);
    // Europe/London switches to summer time on 2027-03-28 at 01:00 UTC.
    expect(nights([['2027-03-27T21:00:00Z', '2027-03-28T05:30:00Z']], NIGHT, 'Europe/London')).toBe(
      1,
    );
    expect(new Date(zonedInstant('2027-03-28', 22 * 60, 'Europe/London')).toISOString()).toBe(
      '2027-03-28T21:00:00.000Z',
    );
  });
});
