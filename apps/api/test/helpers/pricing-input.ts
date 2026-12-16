import {
  DEFAULT_PRICING_SETTINGS,
  DEFAULT_TAXABLE_LINE_TYPES,
  type PricingEngineInput,
} from '@taxi/shared';
import { DEMO_RATE_CARD } from '../../src/seed/demo-pricing';

/** The company defaults without the empty-return rule (that one goes into `emptyReturn`). */
const settings: PricingEngineInput['settings'] = {
  emptyReturnNightCharge: DEFAULT_PRICING_SETTINGS.emptyReturnNightCharge,
  emptyReturnToll: DEFAULT_PRICING_SETTINGS.emptyReturnToll,
  nightStartMinute: DEFAULT_PRICING_SETTINGS.nightStartMinute,
  nightEndMinute: DEFAULT_PRICING_SETTINGS.nightEndMinute,
  extraTimeBlockMinutes: DEFAULT_PRICING_SETTINGS.extraTimeBlockMinutes,
};

/**
 * TEST-ONLY: a one-way Sedan input with the company defaults of docs/PRICING_EXAMPLES.md §3 (demo rates, GST off,
 * nearest ₹1, advance 20%). Override what a test needs.
 */
export function baseInput(overrides: Partial<PricingEngineInput> = {}): PricingEngineInput {
  return {
    tripType: 'ONE_WAY',
    timeZone: 'Asia/Kolkata',
    rule: DEMO_RATE_CARD.Sedan.rates,
    package: null,
    settings: { ...settings },
    emptyReturn: { mode: 'FULL', value: null },
    tax: {
      gstEnabled: false,
      gstRatePercent: null,
      splitMode: 'CGST_SGST',
      taxableLineTypes: [...DEFAULT_TAXABLE_LINE_TYPES],
    },
    rounding: 'NEAREST_1_HALF_UP',
    advancePercent: '20.00',
    trip: {
      distanceKm: '250.0',
      durationMinutes: 360,
      pickupAt: '2027-01-15T08:00:00+05:30',
      returnAt: null,
    },
    estimates: { toll: null, parking: null, stateTax: null, other: null },
    nightsOverride: null,
    ...overrides,
  };
}
