import type { RateValues } from '@taxi/shared';

/**
 * FAKE demo prices (Phase 8, ADR-0017 §13): the DEMO rate card and demo routes of docs/PRICING_EXAMPLES.md
 * (owner decision Q-P8-1: placeholders, NOT real prices; the real rate card comes from the Bareilly client).
 * Used by the demo seed and by the worked-example tests. Distances, tolls and parking are approximate demo values.
 */

export type DemoCategoryName = 'Sedan' | 'SUV' | 'Innova' | 'Tempo Traveller';

/** The extra-km rate is the same as the per-km rate (Q-P8-1). Minimum km per day is off (owner decision B 7). */
function rates(perKm: string, allowance: string, night: string, extraHour: string): RateValues {
  return {
    perKmRate: perKm,
    minKmPerDay: 0,
    driverAllowancePerDay: allowance,
    nightCharge: night,
    extraKmRate: perKm,
    extraHourRate: extraHour,
    transferCharge: '0.00',
  };
}

export const DEMO_RATE_CARD: Record<DemoCategoryName, { rates: RateValues; local8h80km: string }> =
  {
    Sedan: { rates: rates('12.00', '300.00', '250.00', '120.00'), local8h80km: '2200.00' },
    SUV: { rates: rates('16.00', '300.00', '250.00', '160.00'), local8h80km: '2800.00' },
    Innova: { rates: rates('18.00', '350.00', '300.00', '180.00'), local8h80km: '3200.00' },
    'Tempo Traveller': {
      rates: rates('24.00', '400.00', '350.00', '250.00'),
      local8h80km: '4800.00',
    },
  };

export interface DemoRoute {
  fromCity: string;
  toCity: string;
  distanceKm: string;
  durationMinutes: number;
  /** One direction. */
  tollEstimate: string;
  /** Whole trip. */
  parkingEstimate: string;
}

/** Approximate demo values, not road data: each company enters its own routes. */
export const DEMO_ROUTES: readonly DemoRoute[] = [
  {
    fromCity: 'Bareilly',
    toCity: 'Delhi',
    distanceKm: '250.0',
    durationMinutes: 360,
    tollEstimate: '450.00',
    parkingEstimate: '100.00',
  },
  {
    fromCity: 'Bareilly',
    toCity: 'Nainital',
    distanceKm: '145.0',
    durationMinutes: 240,
    tollEstimate: '100.00',
    parkingEstimate: '200.00',
  },
  {
    fromCity: 'Bareilly',
    toCity: 'Lucknow',
    distanceKm: '255.0',
    durationMinutes: 300,
    tollEstimate: '288.00',
    parkingEstimate: '150.00',
  },
];
