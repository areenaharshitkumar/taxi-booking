import {
  EMPTY_RETURN_MODES,
  type EmptyReturnMode,
  type PricingActuals,
  type PricingEngineInput,
  type PricingResult,
  ROUNDING_MODES,
  TAXABLE_LINE_TYPES,
  TRIP_TYPES,
} from '@taxi/shared';
import { baseInput } from '../../../test/helpers/pricing-input';
import { Dec, roundingUnit } from './decimal';
import { calculateEstimate, calculateFinal, PricingInputError } from './engine';

/**
 * FR-PRC-05c on many generated inputs: for EVERY quote and final fare the included lines add up exactly to the
 * total, amounts are in paise, the round-off is under half a rounding unit, and the advance never exceeds the total.
 * The generator is seeded, so a failure always reproduces with the same case number.
 */

/** mulberry32: a tiny deterministic pseudo-random generator (test data only, never for security). */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)]!;
  /** A money string with random paise, e.g. "12.37". */
  const amount = (hi: number) => `${int(0, hi)}.${String(int(0, 99)).padStart(2, '0')}`;
  const maybe = <T>(value: () => T): T | null => (next() < 0.5 ? value() : null);
  return { next, int, pick, amount, maybe };
}

const START = Date.parse('2027-01-01T00:00:00+05:30');

function randomInput(seed: number): PricingEngineInput {
  const r = generator(seed);
  const tripType = r.pick(TRIP_TYPES);
  const mode: EmptyReturnMode = r.pick(EMPTY_RETURN_MODES);
  const durationMinutes = r.int(10, 1200);
  const pickup = START + r.int(0, 365 * 24 * 60) * 60_000;
  const gst = r.next() < 0.5;
  return baseInput({
    tripType,
    rule: {
      perKmRate: r.amount(60),
      minKmPerDay: r.pick([0, 0, 100, 250, 300]),
      driverAllowancePerDay: r.amount(800),
      nightCharge: r.amount(600),
      extraKmRate: r.amount(60),
      extraHourRate: r.amount(400),
      transferCharge: r.amount(500),
    },
    package:
      tripType === 'LOCAL'
        ? {
            name: 'Package',
            includedHours: r.int(1, 24),
            includedKm: r.int(1, 300),
            price: `${r.int(1, 9000)}.${String(r.int(0, 99)).padStart(2, '0')}`,
          }
        : null,
    settings: {
      emptyReturnNightCharge: r.next() < 0.5,
      emptyReturnToll: r.next() < 0.5,
      nightStartMinute: r.pick([1320, 1260, 0]),
      nightEndMinute: r.pick([360, 300, 420]),
      extraTimeBlockMinutes: r.pick([1, 15, 30, 60]),
    },
    emptyReturn: {
      mode,
      value:
        mode === 'FIXED_KM'
          ? `${r.int(1, 500)}`
          : mode === 'PERCENT'
            ? `${r.int(1, 100)}.${r.int(0, 99)}`
            : null,
    },
    tax: {
      gstEnabled: gst,
      gstRatePercent: gst ? `${r.int(0, 40)}.${String(r.int(1, 99)).padStart(2, '0')}` : null,
      splitMode: r.pick(['CGST_SGST', 'IGST'] as const),
      taxableLineTypes: TAXABLE_LINE_TYPES.filter(() => r.next() < 0.6),
    },
    rounding: r.pick(ROUNDING_MODES),
    advancePercent: `${r.int(0, 100)}.00`,
    trip: {
      distanceKm: tripType === 'LOCAL' ? null : `${r.int(1, 2000)}.${r.int(0, 9)}`,
      durationMinutes: tripType === 'LOCAL' ? null : durationMinutes,
      pickupAt: new Date(pickup).toISOString(),
      returnAt:
        tripType === 'ROUND_TRIP'
          ? new Date(pickup + (durationMinutes + r.int(0, 10 * 24 * 60)) * 60_000).toISOString()
          : null,
    },
    estimates: {
      toll: r.pick([null, { perDirection: r.amount(900) }, { total: r.amount(2000) }]),
      parking: r.maybe(() => r.amount(500)),
      stateTax: r.maybe(() => r.amount(1500)),
      other: r.maybe(() => r.amount(300)),
    },
    nightsOverride: r.next() < 0.1 ? r.int(0, 5) : null,
  });
}

function randomActuals(seed: number, input: PricingEngineInput): PricingActuals {
  const r = generator(seed * 7919);
  const started = Date.parse(input.trip.pickupAt) + r.int(-120, 120) * 60_000;
  return {
    actualKm: `${r.int(0, 3000)}.${r.int(0, 9)}`,
    startedAt: new Date(started).toISOString(),
    endedAt: new Date(started + r.int(1, 5 * 24 * 60) * 60_000).toISOString(),
    nightsOverride: r.next() < 0.2 ? r.int(0, 4) : null,
    receipts: {
      toll: r.maybe(() => r.amount(900)),
      parking: r.maybe(() => r.amount(500)),
      stateTax: r.maybe(() => r.amount(1500)),
      other: r.maybe(() => r.amount(300)),
    },
  };
}

function assertInvariants(result: PricingResult, input: PricingEngineInput, label: string): void {
  const included = result.lines.filter((line) => line.included);
  const sum = included.reduce((acc, line) => acc.plus(line.amount), new Dec(0));
  const total = new Dec(result.total);
  const facts = {
    label,
    linesEqualTotal: sum.equals(total),
    subtotalPlusTaxPlusRoundOff: new Dec(result.subtotal)
      .plus(result.taxTotal)
      .plus(result.roundOff)
      .equals(total),
    paise: result.lines.every((line) => /^-?\d+\.\d{2}$/.test(line.amount)),
    roundOffSmall: new Dec(result.roundOff)
      .abs()
      .lessThanOrEqualTo(roundingUnit(input.rounding).dividedBy(2)),
    totalOnUnit: total.modulo(roundingUnit(input.rounding)).isZero(),
    advanceWithinTotal: new Dec(result.advanceAmount).lessThanOrEqualTo(total),
    excludedAreZero: result.lines
      .filter((line) => !line.included)
      .every((line) => line.amount === '0.00'),
  };
  expect(facts).toEqual({
    label,
    linesEqualTotal: true,
    subtotalPlusTaxPlusRoundOff: true,
    paise: true,
    roundOffSmall: true,
    totalOnUnit: true,
    advanceWithinTotal: true,
    excludedAreZero: true,
  });
}

describe('Lines = total on generated inputs (FR-PRC-05c)', () => {
  const CASES = 3000;

  it(`${CASES} estimates and final fares keep every invariant, and repeat exactly from their JSON snapshot`, () => {
    let priced = 0;
    let refused = 0;
    for (let seed = 1; seed <= CASES; seed += 1) {
      const input = randomInput(seed);
      let estimate: PricingResult;
      try {
        estimate = calculateEstimate(input);
      } catch (error) {
        // Only clear input problems may be refused (e.g. a trip longer than 60 days); never an invariant failure.
        expect([`case ${seed}`, error]).toEqual([`case ${seed}`, expect.any(PricingInputError)]);
        refused += 1;
        continue;
      }
      priced += 1;
      assertInvariants(estimate, input, `estimate ${seed}`);
      const snapshot = JSON.parse(JSON.stringify(input)) as PricingEngineInput;
      expect(calculateEstimate(snapshot)).toEqual(estimate);

      const actuals = randomActuals(seed, input);
      try {
        assertInvariants(calculateFinal(snapshot, actuals), input, `final ${seed}`);
      } catch (error) {
        if (!(error instanceof PricingInputError)) throw error;
      }
    }
    // The generator must mostly produce priceable trips, or this test proves little.
    expect(priced).toBeGreaterThan(CASES * 0.8);
    expect(refused).toBeLessThan(CASES * 0.2);
  });
});
