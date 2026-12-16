import type { PricingEngineInput, PricingResult } from '@taxi/shared';
import { baseInput } from '../../../test/helpers/pricing-input';
import { DEMO_RATE_CARD } from '../../seed/demo-pricing';
import { calculateEstimate, calculateFinal, ENGINE_VERSION, PricingInputError } from './engine';

/** Pricing rules beyond the worked examples (ADR-0017 §3, §7; SRS §H). */

const amountOf = (result: PricingResult, type: string) =>
  result.lines.find((line) => line.type === type && line.included)?.amount;
const types = (result: PricingResult) =>
  result.lines.filter((line) => line.included).map((line) => line.type);

/** A one-way Delhi trip leaving at 14:00, arriving 20:00 (no night with the customer). */
const afternoon = (overrides: Partial<PricingEngineInput> = {}) =>
  baseInput({
    trip: {
      distanceKm: '250.0',
      durationMinutes: 360,
      pickupAt: '2027-01-15T14:00:00+05:30',
      returnAt: null,
    },
    estimates: { toll: { perDirection: '450.00' }, parking: null, stateTax: null, other: null },
    ...overrides,
  });

describe('Pricing engine rules', () => {
  it('is pure: the same input gives the same output, also after a JSON round trip (snapshots)', () => {
    const input = afternoon();
    const first = calculateEstimate(input);
    expect(calculateEstimate(JSON.parse(JSON.stringify(input)) as PricingEngineInput)).toEqual(
      first,
    );
    expect(first.engineVersion).toBe(ENGINE_VERSION);
    expect(first.basis).toBe('ESTIMATED');
    expect(first.lines.every((line) => line.basis === 'ESTIMATED')).toBe(true);
  });

  describe('empty return (Q-P8-2)', () => {
    it.each([
      ['NONE', null, undefined],
      ['FULL', null, '3000.00'],
      ['FIXED_KM', '50.00', '600.00'],
      ['FIXED_KM', '400.00', '3000.00'], // never more than the distance itself
      ['PERCENT', '50.00', '1500.00'],
      ['PERCENT', '33.00', '990.00'], // 82.5 km × ₹12
    ] as const)('%s %s → %s', (mode, value, amount) => {
      const result = calculateEstimate(afternoon({ emptyReturn: { mode, value } }));
      expect(amountOf(result, 'EMPTY_RETURN')).toBe(amount);
    });

    it('round trips and local packages have no empty return', () => {
      const round = calculateEstimate(
        afternoon({
          tripType: 'ROUND_TRIP',
          trip: {
            distanceKm: '100.0',
            durationMinutes: 120,
            pickupAt: '2027-01-15T08:00:00+05:30',
            returnAt: '2027-01-15T15:00:00+05:30',
          },
        }),
      );
      expect(types(round)).not.toContain('EMPTY_RETURN');
      expect(amountOf(round, 'BASE_KM')).toBe('2400.00');
    });
  });

  it('Q-P8-7: the empty drive back adds a night only when the company switched that on', () => {
    // 14:00 → 20:00 with the customer; the empty drive back runs 20:00 → 02:00.
    const off = calculateEstimate(afternoon());
    expect(off.computed.nights).toBe(0);
    const on = calculateEstimate(
      afternoon({ settings: { ...afternoon().settings, emptyReturnNightCharge: true } }),
    );
    expect(on.computed.nights).toBe(1);
    expect(amountOf(on, 'NIGHT_CHARGE')).toBe('250.00');
    // Without an empty return there is no empty drive to count.
    const none = calculateEstimate(
      afternoon({
        settings: { ...afternoon().settings, emptyReturnNightCharge: true },
        emptyReturn: { mode: 'NONE', value: null },
      }),
    );
    expect(none.computed.nights).toBe(0);
  });

  it('Q-P8-8: the toll of the empty drive back only when the company switched that on', () => {
    expect(amountOf(calculateEstimate(afternoon()), 'TOLL')).toBe('450.00');
    const on = afternoon({ settings: { ...afternoon().settings, emptyReturnToll: true } });
    expect(amountOf(calculateEstimate(on), 'TOLL')).toBe('900.00');
    const noEmpty = { ...on, emptyReturn: { mode: 'NONE' as const, value: null } };
    expect(amountOf(calculateEstimate(noEmpty), 'TOLL')).toBe('450.00');
  });

  it('staff may replace an estimate for one quote (a total instead of per direction) and correct nights', () => {
    const result = calculateEstimate(
      afternoon({
        estimates: {
          toll: { total: '700.00' },
          parking: '50.00',
          stateTax: '400.00',
          other: '25.50',
        },
        nightsOverride: 2,
      }),
    );
    expect(amountOf(result, 'TOLL')).toBe('700.00');
    expect(amountOf(result, 'STATE_TAX')).toBe('400.00');
    expect(amountOf(result, 'OTHER')).toBe('25.50');
    expect(amountOf(result, 'NIGHT_CHARGE')).toBe('500.00');
    // 3000 + 3000 + 300 + 500 + 700 + 50 + 400 + 25.50 = 7975.50 → ₹7,976 with a +0.50 round-off.
    expect(result.total).toBe('7976.00');
    expect(result.roundOff).toBe('0.50');
  });

  it('airport transfer: km + flat charge, empty return, no driver allowance (Q-P8-4)', () => {
    const result = calculateEstimate(
      afternoon({
        tripType: 'AIRPORT_TRANSFER',
        rule: {
          ...DEMO_RATE_CARD.Sedan.rates,
          transferCharge: '200.00',
          driverAllowancePerDay: '300.00',
        },
        trip: {
          distanceKm: '90.0',
          durationMinutes: 120,
          pickupAt: '2027-01-15T04:00:00+05:30',
          returnAt: null,
        },
        estimates: { toll: null, parking: null, stateTax: null, other: null },
      }),
    );
    expect(types(result)).toEqual(['BASE_KM', 'EMPTY_RETURN', 'NIGHT_CHARGE', 'AIRPORT']);
    expect(amountOf(result, 'AIRPORT')).toBe('200.00');
    // 1080 + 1080 + 250 (04:00 is inside the night) + 200 = 2610.
    expect(result.total).toBe('2610.00');
    const railway = calculateEstimate({
      ...afternoon(),
      tripType: 'RAILWAY_TRANSFER',
      rule: { ...DEMO_RATE_CARD.Sedan.rates, transferCharge: '100.00' },
    });
    expect(amountOf(railway, 'RAILWAY')).toBe('100.00');
    expect(types(railway)).not.toContain('DRIVER_ALLOWANCE');
  });

  it('minimum km per day only for outstation trips, and the empty return counts towards it', () => {
    // One-way 250 km + 250 km empty = 500 km ≥ 300 km minimum: nothing added.
    const enough = calculateEstimate(
      afternoon({ rule: { ...DEMO_RATE_CARD.Sedan.rates, minKmPerDay: 300 } }),
    );
    expect(amountOf(enough, 'BASE_KM')).toBe('3000.00');
    // One-way 100 km, no empty return, minimum 250 km: the distance line shows 250 km.
    const short = calculateEstimate(
      afternoon({
        rule: { ...DEMO_RATE_CARD.Sedan.rates, minKmPerDay: 250 },
        emptyReturn: { mode: 'NONE', value: null },
        trip: {
          distanceKm: '100.0',
          durationMinutes: 150,
          pickupAt: '2027-01-15T08:00:00+05:30',
          returnAt: null,
        },
      }),
    );
    expect(short.lines[0]).toEqual(
      expect.objectContaining({ type: 'BASE_KM', quantity: '250.0', amount: '3000.00' }),
    );
    const transfer = calculateEstimate(
      afternoon({
        tripType: 'AIRPORT_TRANSFER',
        rule: { ...DEMO_RATE_CARD.Sedan.rates, minKmPerDay: 900 },
      }),
    );
    expect(amountOf(transfer, 'BASE_KM')).toBe('3000.00');
  });

  it('zero rates leave their line out (no allowance, no night charge)', () => {
    const result = calculateEstimate(
      baseInput({
        rule: {
          ...DEMO_RATE_CARD.Sedan.rates,
          driverAllowancePerDay: '0.00',
          nightCharge: '0.00',
          extraKmRate: '0.00',
        },
        trip: {
          distanceKm: '250.0',
          durationMinutes: 360,
          pickupAt: '2027-01-20T21:00:00+05:30',
          returnAt: null,
        },
      }),
    );
    expect(result.computed.nights).toBe(1);
    expect(types(result)).toEqual(['BASE_KM', 'EMPTY_RETURN']);
    expect(result.lines.map((line) => line.type)).not.toContain('EXTRA_KM');
  });

  describe('GST (Q-P8-5): the company chooses the rate and the taxed lines', () => {
    const withTax = (tax: Partial<PricingEngineInput['tax']>) =>
      calculateEstimate(
        afternoon({
          estimates: {
            toll: { perDirection: '450.00' },
            parking: '100.00',
            stateTax: null,
            other: null,
          },
          tax: { ...afternoon().tax, gstEnabled: true, gstRatePercent: '12.00', ...tax },
        }),
      );

    it('CGST + SGST on the default lines (toll and parking not taxed)', () => {
      const result = withTax({});
      // Taxed: 3000 + 3000 + 300 = 6300 → 6% each = 378.00.
      expect(amountOf(result, 'TAX_CGST')).toBe('378.00');
      expect(amountOf(result, 'TAX_SGST')).toBe('378.00');
      expect(result.taxTotal).toBe('756.00');
      expect(result.total).toBe('7606.00'); // 6850 + 756
    });

    it('IGST, and toll taxed when the company says so', () => {
      const result = withTax({ splitMode: 'IGST', taxableLineTypes: ['BASE_KM', 'TOLL'] });
      expect(types(result)).toContain('TAX_IGST');
      expect(types(result)).not.toContain('TAX_CGST');
      // (3000 + 450) × 12% = 414.00.
      expect(amountOf(result, 'TAX_IGST')).toBe('414.00');
      expect(result.lines.find((line) => line.type === 'TOLL')!.taxable).toBe(true);
      expect(result.lines.find((line) => line.type === 'EMPTY_RETURN')!.taxable).toBe(false);
    });

    it('each half is rounded to paise on its own', () => {
      // 6300 × 2.25% = 141.75 each with an odd rate of 4.50%.
      expect(amountOf(withTax({ gstRatePercent: '4.50' }), 'TAX_CGST')).toBe('141.75');
      // 6300 × 0.005% = 0.315 → 0.32 each (half-up).
      expect(amountOf(withTax({ gstRatePercent: '0.01' }), 'TAX_SGST')).toBe('0.32');
    });

    it('GST off: nothing is taxed, whatever the list says', () => {
      const result = withTax({ gstEnabled: false });
      expect(result.taxTotal).toBe('0.00');
      expect(result.lines.every((line) => !line.taxable)).toBe(true);
    });
  });

  describe('rounding rule of the company (FR-PRC-05a/b) and the advance', () => {
    const odd = (rounding: PricingEngineInput['rounding']) =>
      calculateEstimate(
        afternoon({
          rounding,
          estimates: {
            toll: { perDirection: '455.55' },
            parking: null,
            stateTax: null,
            other: null,
          },
        }),
      );

    it('nearest ₹1 (default), nearest ₹10, or none', () => {
      // 6300 + 455.55 = 6755.55.
      expect(odd('NEAREST_1_HALF_UP')).toEqual(
        expect.objectContaining({ total: '6756.00', roundOff: '0.45', advanceAmount: '1351.00' }),
      );
      expect(odd('NEAREST_10_HALF_UP')).toEqual(
        expect.objectContaining({ total: '6760.00', roundOff: '4.45', advanceAmount: '1350.00' }),
      );
      const none = odd('NONE');
      expect(none).toEqual(
        expect.objectContaining({ total: '6755.55', roundOff: '0.00', advanceAmount: '1351.11' }),
      );
      expect(none.lines.map((line) => line.type)).not.toContain('ROUND_OFF');
    });

    it('half-up: exactly half a rupee goes up', () => {
      const result = calculateEstimate(
        afternoon({
          estimates: {
            toll: { perDirection: '450.50' },
            parking: null,
            stateTax: null,
            other: null,
          },
        }),
      );
      expect(result.total).toBe('6751.00');
      expect(result.roundOff).toBe('0.50');
    });

    it('advance 0% and 100%', () => {
      expect(calculateEstimate(afternoon({ advancePercent: '0.00' })).advanceAmount).toBe('0.00');
      const full = calculateEstimate(afternoon({ advancePercent: '100.00' }));
      expect(full.advanceAmount).toBe(full.total);
    });
  });

  describe('refused inputs', () => {
    const refuse = (input: PricingEngineInput, code: string) => {
      try {
        calculateEstimate(input);
        throw new Error('expected a PricingInputError');
      } catch (error) {
        expect(error).toBeInstanceOf(PricingInputError);
        expect((error as PricingInputError).code).toBe(code);
      }
    };

    it('a round trip returning before it arrives, or lasting more than 60 days', () => {
      const trip = {
        distanceKm: '145.0',
        durationMinutes: 240,
        pickupAt: '2027-01-16T07:00:00+05:30',
      };
      refuse(
        afternoon({
          tripType: 'ROUND_TRIP',
          trip: { ...trip, returnAt: '2027-01-16T10:59:00+05:30' },
        }),
        'RETURN_BEFORE_ARRIVAL',
      );
      refuse(
        afternoon({
          tripType: 'ROUND_TRIP',
          trip: { ...trip, returnAt: '2027-03-30T10:00:00+05:30' },
        }),
        'TRIP_TOO_LONG',
      );
      // Starting back the moment it arrives is fine.
      expect(() =>
        calculateEstimate(
          afternoon({
            tripType: 'ROUND_TRIP',
            trip: { ...trip, returnAt: '2027-01-16T11:00:00+05:30' },
          }),
        ),
      ).not.toThrow();
    });

    it('a local trip without a package, a distance trip without km, a bad date or time zone', () => {
      refuse(afternoon({ tripType: 'LOCAL' }), 'PACKAGE_REQUIRED');
      refuse(
        afternoon({
          trip: {
            distanceKm: null,
            durationMinutes: null,
            pickupAt: '2027-01-15T08:00:00+05:30',
            returnAt: null,
          },
        }),
        'DISTANCE_REQUIRED',
      );
      refuse(afternoon({ trip: { ...afternoon().trip, pickupAt: 'tomorrow' } }), 'INVALID_INPUT');
      refuse(afternoon({ timeZone: 'Mars/Olympus' }), 'INVALID_INPUT');
      refuse(afternoon({ nightsOverride: -1 }), 'INVALID_INPUT');
    });

    it('impossible numbers: zero km, a round trip without its return time, bad rates and percentages', () => {
      refuse(afternoon({ trip: { ...afternoon().trip, distanceKm: '0.0' } }), 'INVALID_INPUT');
      refuse(afternoon({ trip: { ...afternoon().trip, durationMinutes: 0 } }), 'INVALID_INPUT');
      refuse(afternoon({ tripType: 'ROUND_TRIP' }), 'INVALID_INPUT');
      refuse(
        afternoon({ rule: { ...DEMO_RATE_CARD.Sedan.rates, minKmPerDay: 1.5 } }),
        'INVALID_INPUT',
      );
      refuse(afternoon({ advancePercent: '100.01' }), 'INVALID_INPUT');
      refuse(
        afternoon({ tax: { ...afternoon().tax, gstEnabled: true, gstRatePercent: '100.00' } }),
        'INVALID_INPUT',
      );
      // Money must be a plain positive decimal: never a float, a sign or an exponent.
      expect(() =>
        calculateEstimate(afternoon({ rule: { ...DEMO_RATE_CARD.Sedan.rates, perKmRate: '-12' } })),
      ).toThrow(RangeError);
      expect(() =>
        calculateEstimate(afternoon({ rule: { ...DEMO_RATE_CARD.Sedan.rates, perKmRate: '1e3' } })),
      ).toThrow(RangeError);
    });
  });

  describe('final fare from actuals (ADR-0017 §7; outstation rules confirmed in Phase 9)', () => {
    const delhi = afternoon();
    const actuals = (overrides: Partial<Parameters<typeof calculateFinal>[1]> = {}) => ({
      actualKm: '262',
      startedAt: '2027-01-15T14:00:00+05:30',
      endedAt: '2027-01-15T20:30:00+05:30',
      nightsOverride: null,
      receipts: { toll: '465.00', parking: null, stateTax: null, other: null },
      ...overrides,
    });

    it('outstation: quoted distance and empty return, extra km beyond the quote, toll from the receipt', () => {
      const result = calculateFinal(delhi, actuals());
      expect(result.basis).toBe('ACTUAL');
      expect(result.lines.every((line) => line.basis === 'ACTUAL' && line.included)).toBe(true);
      expect(types(result)).toEqual([
        'BASE_KM',
        'EMPTY_RETURN',
        'DRIVER_ALLOWANCE',
        'EXTRA_KM',
        'TOLL',
      ]);
      expect(amountOf(result, 'EXTRA_KM')).toBe('144.00'); // 12 km × ₹12
      expect(result.total).toBe('6909.00'); // 3000 + 3000 + 300 + 144 + 465
      expect(result.advanceAmount).toBe('0.00');
    });

    it('outstation: fewer km than quoted are not refunded; a longer trip adds allowance days, never fewer', () => {
      expect(types(calculateFinal(delhi, actuals({ actualKm: '240' })))).not.toContain('EXTRA_KM');
      const longer = calculateFinal(delhi, actuals({ endedAt: '2027-01-16T09:00:00+05:30' }));
      expect(amountOf(longer, 'DRIVER_ALLOWANCE')).toBe('600.00');
      // Quoted nights stay unless staff correct them.
      expect(longer.computed.nights).toBe(0);
      expect(calculateFinal(delhi, actuals({ nightsOverride: 1 })).computed.nights).toBe(1);
    });

    it('local: exact-minute and full-hour blocks (Q-P8-9 setting), and nights from the actual times', () => {
      const local = baseInput({
        tripType: 'LOCAL',
        package: { name: '8 h / 80 km', includedHours: 8, includedKm: 80, price: '2200.00' },
        trip: {
          distanceKm: null,
          durationMinutes: null,
          pickupAt: '2027-02-01T15:00:00+05:30',
          returnAt: null,
        },
      });
      const late = {
        actualKm: '80',
        startedAt: '2027-02-01T15:00:00+05:30',
        endedAt: '2027-02-02T00:20:00+05:30', // 9 h 20 min, past 22:00
        nightsOverride: null,
        receipts: { toll: null, parking: null, stateTax: null, other: null },
      };
      const exact = calculateFinal(
        { ...local, settings: { ...local.settings, extraTimeBlockMinutes: 1 } },
        late,
      );
      expect(amountOf(exact, 'EXTRA_HOUR')).toBe('160.00'); // 80 min × ₹120 / 60
      expect(amountOf(exact, 'NIGHT_CHARGE')).toBe('250.00');
      const hours = calculateFinal(
        { ...local, settings: { ...local.settings, extraTimeBlockMinutes: 60 } },
        late,
      );
      expect(amountOf(hours, 'EXTRA_HOUR')).toBe('240.00'); // 2 h
      expect(types(hours)).not.toContain('EXTRA_KM'); // exactly the included 80 km
    });

    it('refuses a trip that ends before it starts, lasts over 60 days, or has impossible nights', () => {
      for (const bad of [
        actuals({ endedAt: '2027-01-15T13:00:00+05:30' }),
        actuals({ endedAt: '2027-04-15T13:00:00+05:30' }),
        actuals({ nightsOverride: -2 }),
      ]) {
        expect(() => calculateFinal(delhi, bad)).toThrow(PricingInputError);
      }
    });
  });
});
