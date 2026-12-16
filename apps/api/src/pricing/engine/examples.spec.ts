import type { PricingEngineInput, PricingResult } from '@taxi/shared';
import { calculateEstimate, calculateFinal } from './engine';
import { baseInput } from '../../../test/helpers/pricing-input';
import { DEMO_RATE_CARD } from '../../seed/demo-pricing';

const DEMO_RATES = {
  Sedan: DEMO_RATE_CARD.Sedan.rates,
  SUV: DEMO_RATE_CARD.SUV.rates,
  Innova: DEMO_RATE_CARD.Innova.rates,
  TempoTraveller: DEMO_RATE_CARD['Tempo Traveller'].rates,
};

/**
 * The owner's worked examples (docs/PRICING_EXAMPLES.md), PROVISIONALLY approved on 2026-12-16 with DEMO rates.
 * Every number here must match the document exactly. When the real rate card arrives, the document and these
 * tests are recalculated together.
 */

/** The included lines as [type, quantity, amount]: what the owner checked line by line. */
const included = (result: PricingResult) =>
  result.lines
    .filter((line) => line.included)
    .map((line) => [line.type, line.quantity, line.amount]);
const totals = (result: PricingResult) => ({
  total: result.total,
  advance: result.advanceAmount,
  roundOff: result.roundOff,
});

const delhiOneWay = (overrides: Partial<PricingEngineInput> = {}) =>
  baseInput({
    trip: {
      distanceKm: '250.0',
      durationMinutes: 360,
      pickupAt: '2027-01-15T08:00:00+05:30',
      returnAt: null,
    },
    estimates: { toll: { perDirection: '450.00' }, parking: '100.00', stateTax: null, other: null },
    ...overrides,
  });

const lucknowRoundTrip = (minKmPerDay = 0) =>
  baseInput({
    tripType: 'ROUND_TRIP',
    rule: { ...DEMO_RATES.TempoTraveller, minKmPerDay },
    trip: {
      distanceKm: '255.0',
      durationMinutes: 300,
      pickupAt: '2027-01-25T07:00:00+05:30',
      returnAt: '2027-01-27T14:00:00+05:30',
    },
    estimates: { toll: { perDirection: '288.00' }, parking: '150.00', stateTax: null, other: null },
  });

const local8h80km = (gst = false) =>
  baseInput({
    tripType: 'LOCAL',
    rule: DEMO_RATES.Sedan,
    package: {
      name: '8 h / 80 km',
      includedHours: 8,
      includedKm: 80,
      price: DEMO_RATE_CARD.Sedan.local8h80km,
    },
    trip: {
      distanceKm: null,
      durationMinutes: null,
      pickupAt: '2027-02-01T10:00:00+05:30',
      returnAt: null,
    },
    tax: {
      gstEnabled: gst,
      // ⚠️ 5% is ONLY an example number to show the maths (PRICING_EXAMPLES.md 5b), not tax advice.
      gstRatePercent: gst ? '5.00' : null,
      splitMode: 'CGST_SGST',
      taxableLineTypes: [
        'BASE_KM',
        'EMPTY_RETURN',
        'PACKAGE',
        'EXTRA_KM',
        'EXTRA_HOUR',
        'DRIVER_ALLOWANCE',
        'NIGHT_CHARGE',
        'AIRPORT',
        'RAILWAY',
      ],
    },
  });

const local8h80kmActuals = {
  actualKm: '104',
  startedAt: '2027-02-01T10:00:00+05:30',
  endedAt: '2027-02-01T19:20:00+05:30',
  nightsOverride: null,
  receipts: { toll: null, parking: '60.00', stateTax: null, other: null },
};

describe('Worked examples (docs/PRICING_EXAMPLES.md, provisionally approved 2026-12-16)', () => {
  it('Example 1: one-way Bareilly → Delhi, Sedan: ₹6,850, advance ₹1,370', () => {
    const result = calculateEstimate(delhiOneWay());
    expect(included(result)).toEqual([
      ['BASE_KM', '250.0', '3000.00'],
      ['EMPTY_RETURN', '250.0', '3000.00'],
      ['DRIVER_ALLOWANCE', '1', '300.00'],
      ['TOLL', '1', '450.00'],
      ['PARKING', '1', '100.00'],
    ]);
    expect(totals(result)).toEqual({ total: '6850.00', advance: '1370.00', roundOff: '0.00' });
    expect(result.computed).toEqual(expect.objectContaining({ tripDays: 1, nights: 0 }));
    // Shown, not charged: state tax and extra km are paid on actuals.
    expect(result.lines.filter((line) => !line.included).map((line) => line.type)).toEqual([
      'EXTRA_KM',
      'STATE_TAX',
    ]);
  });

  it('Example 1b: the route says "no empty return": ₹3,850, advance ₹770', () => {
    const result = calculateEstimate(delhiOneWay({ emptyReturn: { mode: 'NONE', value: null } }));
    expect(included(result)).toEqual([
      ['BASE_KM', '250.0', '3000.00'],
      ['DRIVER_ALLOWANCE', '1', '300.00'],
      ['TOLL', '1', '450.00'],
      ['PARKING', '1', '100.00'],
    ]);
    expect(totals(result)).toEqual({ total: '3850.00', advance: '770.00', roundOff: '0.00' });
  });

  it('Example 2: round trip Bareilly → Nainital, SUV, 2 days: ₹5,640, advance ₹1,128', () => {
    const result = calculateEstimate(
      baseInput({
        tripType: 'ROUND_TRIP',
        rule: DEMO_RATES.SUV,
        trip: {
          distanceKm: '145.0',
          durationMinutes: 240,
          pickupAt: '2027-01-16T07:00:00+05:30',
          returnAt: '2027-01-17T15:00:00+05:30',
        },
        estimates: {
          toll: { perDirection: '100.00' },
          parking: '200.00',
          stateTax: null,
          other: null,
        },
      }),
    );
    expect(included(result)).toEqual([
      ['BASE_KM', '290.0', '4640.00'],
      ['DRIVER_ALLOWANCE', '2', '600.00'],
      ['TOLL', '2', '200.00'],
      ['PARKING', '1', '200.00'],
    ]);
    expect(totals(result)).toEqual({ total: '5640.00', advance: '1128.00', roundOff: '0.00' });
    // The night in Nainital has no driving: no night charge.
    expect(result.computed).toEqual(expect.objectContaining({ tripDays: 2, nights: 0 }));
  });

  it('Example 3: one-way at night (21:00 → 03:00), Innova: 2 days, 1 night, ₹10,550, advance ₹2,110', () => {
    const result = calculateEstimate(
      delhiOneWay({
        rule: DEMO_RATES.Innova,
        trip: {
          distanceKm: '250.0',
          durationMinutes: 360,
          pickupAt: '2027-01-20T21:00:00+05:30',
          returnAt: null,
        },
      }),
    );
    expect(included(result)).toEqual([
      ['BASE_KM', '250.0', '4500.00'],
      ['EMPTY_RETURN', '250.0', '4500.00'],
      ['DRIVER_ALLOWANCE', '2', '700.00'],
      ['NIGHT_CHARGE', '1', '300.00'],
      ['TOLL', '1', '450.00'],
      ['PARKING', '1', '100.00'],
    ]);
    expect(totals(result)).toEqual({ total: '10550.00', advance: '2110.00', roundOff: '0.00' });
  });

  it('Example 4: round trip Bareilly → Lucknow, Tempo Traveller, 3 days: ₹14,166, advance ₹2,833', () => {
    const result = calculateEstimate(lucknowRoundTrip());
    expect(included(result)).toEqual([
      ['BASE_KM', '510.0', '12240.00'],
      ['DRIVER_ALLOWANCE', '3', '1200.00'],
      ['TOLL', '2', '576.00'],
      ['PARKING', '1', '150.00'],
    ]);
    // 14,166 × 20% = 2,833.20 → rounded to ₹2,833.
    expect(totals(result)).toEqual({ total: '14166.00', advance: '2833.00', roundOff: '0.00' });
    expect(result.computed).toEqual(expect.objectContaining({ tripDays: 3, nights: 0 }));
  });

  it('Example 4b: the same with a minimum of 250 km per day: 750 km, ₹19,926, advance ₹3,985', () => {
    const result = calculateEstimate(lucknowRoundTrip(250));
    expect(included(result)).toEqual([
      ['BASE_KM', '750.0', '18000.00'],
      ['DRIVER_ALLOWANCE', '3', '1200.00'],
      ['TOLL', '2', '576.00'],
      ['PARKING', '1', '150.00'],
    ]);
    expect(result.lines[0]!.label).toContain('minimum 250 km/day × 3 days');
    expect(totals(result)).toEqual({ total: '19926.00', advance: '3985.00', roundOff: '0.00' });
  });

  it('Example 5: local 8 h / 80 km, Sedan: estimate ₹2,200 (advance ₹440), final ₹2,728', () => {
    const estimate = calculateEstimate(local8h80km());
    expect(included(estimate)).toEqual([['PACKAGE', '1', '2200.00']]);
    expect(totals(estimate)).toEqual({ total: '2200.00', advance: '440.00', roundOff: '0.00' });
    expect(estimate.lines.filter((line) => !line.included).map((line) => line.type)).toEqual([
      'EXTRA_KM',
      'EXTRA_HOUR',
      'PARKING',
    ]);

    // 104 km in 9 h 20 min: 24 km extra, 1 h 20 min extra charged as 1.5 h (30-minute blocks, Q-P8-9).
    const final = calculateFinal(local8h80km(), local8h80kmActuals);
    expect(final.basis).toBe('ACTUAL');
    expect(included(final)).toEqual([
      ['PACKAGE', '1', '2200.00'],
      ['EXTRA_KM', '24.0', '288.00'],
      ['EXTRA_HOUR', '1.50', '180.00'],
      ['PARKING', '1', '60.00'],
    ]);
    expect(totals(final)).toEqual({ total: '2728.00', advance: '0.00', roundOff: '0.00' });
  });

  it('Example 5b: the same with GST on (example rate 5%, CGST + SGST): estimate ₹2,310 (advance ₹462), final ₹2,861', () => {
    const estimate = calculateEstimate(local8h80km(true));
    expect(included(estimate)).toEqual([
      ['PACKAGE', '1', '2200.00'],
      ['TAX_CGST', '2.50', '55.00'],
      ['TAX_SGST', '2.50', '55.00'],
    ]);
    expect(totals(estimate)).toEqual({ total: '2310.00', advance: '462.00', roundOff: '0.00' });

    const final = calculateFinal(local8h80km(true), local8h80kmActuals);
    expect(included(final)).toEqual([
      ['PACKAGE', '1', '2200.00'],
      ['EXTRA_KM', '24.0', '288.00'],
      ['EXTRA_HOUR', '1.50', '180.00'],
      ['PARKING', '1', '60.00'],
      ['TAX_CGST', '2.50', '66.70'],
      ['TAX_SGST', '2.50', '66.70'],
      ['ROUND_OFF', null, '-0.40'],
    ]);
    expect(totals(final)).toEqual({ total: '2861.00', advance: '0.00', roundOff: '-0.40' });
    // Parking is passed on at cost: not taxed.
    expect(final.lines.find((line) => line.type === 'PARKING')!.taxable).toBe(false);
    expect(final.lines.find((line) => line.type === 'PACKAGE')!.taxable).toBe(true);
  });
});
