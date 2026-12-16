import type { RoundingModeKey } from '@taxi/shared';
import { Prisma } from '../../generated/prisma/client';

/**
 * Decimal arithmetic for money and km (ADR-0005, ADR-0017 §7). decimal.js through Prisma's Decimal (the same type
 * the database columns use), with 40 significant digits and half-up rounding. JavaScript numbers are never used for
 * money.
 */
export const Dec = Prisma.Decimal.clone({ precision: 40, rounding: Prisma.Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof Dec>;

export const ZERO = new Dec(0);

/** Plain decimal text: digits, an optional dot and decimals ("12", "12.5", "6850.00"). */
const DECIMAL_TEXT = /^\d{1,12}(\.\d{1,4})?$/;

/** Parses a non-negative decimal string; anything else is a programming error upstream. */
export function dec(value: string, what: string): Dec {
  if (!DECIMAL_TEXT.test(value)) throw new RangeError(`${what} is not a decimal: "${value}"`);
  return new Dec(value);
}

/** Rounded to paise (2 decimals, half-up). */
export function paise(value: Dec): Dec {
  return value.toDecimalPlaces(2, Dec.ROUND_HALF_UP);
}

/** Km are shown and stored with 1 decimal. */
export function km(value: Dec): Dec {
  return value.toDecimalPlaces(1, Dec.ROUND_HALF_UP);
}

/** The rounding unit of a company's rounding rule (FR-PRC-05a). */
export function roundingUnit(mode: RoundingModeKey): Dec {
  switch (mode) {
    case 'NONE':
      return new Dec('0.01');
    case 'NEAREST_1_HALF_UP':
      return new Dec(1);
    case 'NEAREST_10_HALF_UP':
      return new Dec(10);
  }
}

/** Total rounded by the company's rule, half-up (FR-PRC-05b). */
export function roundTotal(value: Dec, mode: RoundingModeKey): Dec {
  return paise(value.toNearest(roundingUnit(mode), Dec.ROUND_HALF_UP));
}

/** "6850.00" */
export function money(value: Dec): string {
  return value.toFixed(2);
}

/** "₹12.00" for labels. */
export function rupees(value: Dec): string {
  return `₹${value.toFixed(2)}`;
}

/** "250 km" / "250.5 km" for labels. */
export function kmText(value: Dec): string {
  return `${value.isInteger() ? value.toFixed(0) : value.toFixed(1)} km`;
}

export function max(a: Dec, b: Dec): Dec {
  return a.greaterThan(b) ? a : b;
}

export function min(a: Dec, b: Dec): Dec {
  return a.lessThan(b) ? a : b;
}
