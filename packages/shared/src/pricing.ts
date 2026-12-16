/**
 * Pricing, GST, route table and fare-quote constants and API shapes shared by the API and the website
 * (ADR-0017). Money is always a string with 2 decimals ("6850.00"), never a JS number.
 */
import type { RoundingModeKey } from './tenancy';

// ---------------------------------------------------------------- constants

/** A pricing rule exists per vehicle category and trip type (FR-PRC-01). */
export const TRIP_TYPES = [
  'ONE_WAY',
  'ROUND_TRIP',
  'LOCAL',
  'AIRPORT_TRANSFER',
  'RAILWAY_TRANSFER',
] as const;
export type TripType = (typeof TRIP_TYPES)[number];

/** Trip types priced by distance (they need a route or typed km). LOCAL uses packages instead. */
export const DISTANCE_TRIP_TYPES = [
  'ONE_WAY',
  'ROUND_TRIP',
  'AIRPORT_TRANSFER',
  'RAILWAY_TRANSFER',
] as const satisfies readonly TripType[];

/** Trip types with an empty drive back (Q-P8-2, Q-P8-4). */
export const EMPTY_RETURN_TRIP_TYPES = [
  'ONE_WAY',
  'AIRPORT_TRANSFER',
  'RAILWAY_TRANSFER',
] as const satisfies readonly TripType[];

/** Q-P8-2: none, a fixed number of km, a % of the distance, or the full distance back. */
export const EMPTY_RETURN_MODES = ['NONE', 'FIXED_KM', 'PERCENT', 'FULL'] as const;
export type EmptyReturnMode = (typeof EMPTY_RETURN_MODES)[number];

/** Q-P8-5: CGST + SGST (each half of the rate) or IGST. */
export const GST_SPLIT_MODES = ['CGST_SGST', 'IGST'] as const;
export type GstSplitMode = (typeof GST_SPLIT_MODES)[number];

/** ADR-0008: GOOGLE_MAPS is "Coming soon" and always answers NOT_ENABLED. */
export const DISTANCE_SOURCES = ['ROUTE_TABLE', 'MANUAL', 'GOOGLE_MAPS'] as const;
export type DistanceSource = (typeof DISTANCE_SOURCES)[number];

/** Line types of a quote (05 §3.5). DISCOUNT comes with quote overrides in Phase 9. */
export const LINE_TYPES = [
  'BASE_KM',
  'EMPTY_RETURN',
  'PACKAGE',
  'EXTRA_KM',
  'EXTRA_HOUR',
  'DRIVER_ALLOWANCE',
  'NIGHT_CHARGE',
  'AIRPORT',
  'RAILWAY',
  'TOLL',
  'PARKING',
  'STATE_TAX',
  'OTHER',
  'DISCOUNT',
  'TAX_CGST',
  'TAX_SGST',
  'TAX_IGST',
  'ROUND_OFF',
] as const;
export type LineType = (typeof LINE_TYPES)[number];

/**
 * Line types a company may choose to tax (Q-P8-5). Keep in sync with the CHECK
 * "tax_config_versions_taxable_line_types" in the Phase 8 migration.
 */
export const TAXABLE_LINE_TYPES = [
  'BASE_KM',
  'EMPTY_RETURN',
  'PACKAGE',
  'EXTRA_KM',
  'EXTRA_HOUR',
  'DRIVER_ALLOWANCE',
  'NIGHT_CHARGE',
  'AIRPORT',
  'RAILWAY',
  'TOLL',
  'PARKING',
  'STATE_TAX',
  'OTHER',
] as const satisfies readonly LineType[];
export type TaxableLineType = (typeof TAXABLE_LINE_TYPES)[number];

/** Owner decision Q-P8-5 (default): fare lines are taxed; toll, parking, state tax and other are passed on at cost. */
export const DEFAULT_TAXABLE_LINE_TYPES: readonly TaxableLineType[] = [
  'BASE_KM',
  'EMPTY_RETURN',
  'PACKAGE',
  'EXTRA_KM',
  'EXTRA_HOUR',
  'DRIVER_ALLOWANCE',
  'NIGHT_CHARGE',
  'AIRPORT',
  'RAILWAY',
];

export type LineBasis = 'ESTIMATED' | 'ACTUAL';
export type LineUnit = 'KM' | 'DAY' | 'NIGHT' | 'HOUR' | 'DIRECTION' | 'TRIP' | 'PERCENT';

/** The rate fields of a pricing rule version (ADR-0017 §2). */
export const RATE_FIELDS = [
  'perKmRate',
  'minKmPerDay',
  'driverAllowancePerDay',
  'nightCharge',
  'extraKmRate',
  'extraHourRate',
  'transferCharge',
] as const;
export type RateField = (typeof RATE_FIELDS)[number];

/** Which rate fields a trip type uses (ADR-0017 §2). The others are stored as 0. */
export const TRIP_TYPE_FIELDS: Record<TripType, readonly RateField[]> = {
  ONE_WAY: ['perKmRate', 'minKmPerDay', 'driverAllowancePerDay', 'nightCharge', 'extraKmRate'],
  ROUND_TRIP: ['perKmRate', 'minKmPerDay', 'driverAllowancePerDay', 'nightCharge', 'extraKmRate'],
  LOCAL: ['nightCharge', 'extraKmRate', 'extraHourRate'],
  AIRPORT_TRANSFER: ['perKmRate', 'nightCharge', 'extraKmRate', 'transferCharge'],
  RAILWAY_TRANSFER: ['perKmRate', 'nightCharge', 'extraKmRate', 'transferCharge'],
};

/** A LOCAL rule has 1 to this many packages. */
export const LOCAL_PACKAGES_MAX = 10;

/** Longest trip the calculator accepts (calendar days). */
export const MAX_TRIP_DAYS = 60;

export interface PricingSettingsValues {
  emptyReturnMode: EmptyReturnMode;
  /** km (FIXED_KM) or % (PERCENT), else null. */
  emptyReturnValue: string | null;
  /** Q-P8-7: the empty drive back also counts for the night charge. */
  emptyReturnNightCharge: boolean;
  /** Q-P8-8: the customer also pays the toll of the empty drive back. */
  emptyReturnToll: boolean;
  /** Minutes of the day in the company's time zone (22:00 = 1320). */
  nightStartMinute: number;
  nightEndMinute: number;
  /** Q-P8-9: extra time is charged in blocks of this many minutes, rounded up (1 = exact minutes). */
  extraTimeBlockMinutes: number;
}

/** Built-in defaults when a company has not saved its pricing settings yet (ADR-0017 §3). */
export const DEFAULT_PRICING_SETTINGS: PricingSettingsValues = {
  emptyReturnMode: 'FULL',
  emptyReturnValue: null,
  emptyReturnNightCharge: false,
  emptyReturnToll: false,
  nightStartMinute: 22 * 60,
  nightEndMinute: 6 * 60,
  extraTimeBlockMinutes: 30,
};

/** 1320 → "22:00". */
export function minutesToClock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "22:00" → 1320, or null when it is not a valid 24-hour time. */
export function clockToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

// ---------------------------------------------------------------- API shapes: settings, rules, GST, routes

export interface VersionMeta {
  /** null = the built-in defaults (nothing saved yet). */
  id: string | null;
  /** 0 = the built-in defaults. */
  versionNo: number;
  note: string | null;
  createdAt: string | null;
  /** Name of the user who saved it. */
  createdBy: string | null;
}

export type PricingSettingsView = PricingSettingsValues & VersionMeta;

export interface PricingSettingsOverview {
  current: PricingSettingsView;
  /** Newest first. */
  history: PricingSettingsView[];
}

/** Rates of one rule version. Money as strings. */
export interface RateValues {
  perKmRate: string;
  minKmPerDay: number;
  driverAllowancePerDay: string;
  nightCharge: string;
  extraKmRate: string;
  extraHourRate: string;
  transferCharge: string;
}

export interface LocalPackageValues {
  name: string;
  includedHours: number;
  includedKm: number;
  price: string;
}

export interface LocalPackageView extends LocalPackageValues {
  id: string;
  sortOrder: number;
}

export interface PricingRuleVersionView extends RateValues {
  id: string;
  versionNo: number;
  note: string | null;
  packages: LocalPackageView[];
  createdAt: string;
  createdBy: string | null;
}

export interface PricingRuleView {
  id: string;
  vehicleCategory: { id: string; name: string; isActive: boolean };
  tripType: TripType;
  isActive: boolean;
  current: PricingRuleVersionView;
  updatedAt: string;
}

export interface PricingRuleDetailView extends PricingRuleView {
  /** Every version, newest first (they never change). */
  history: PricingRuleVersionView[];
}

/** GET /pricing-rules: every category (not deleted) and every rule. */
export interface PricingOverview {
  categories: { id: string; name: string; seats: number; isActive: boolean }[];
  rules: PricingRuleView[];
}

export interface TaxConfigValues {
  gstEnabled: boolean;
  /** Typed by the company; no rate is built in. */
  gstRatePercent: string | null;
  splitMode: GstSplitMode;
  sacCode: string | null;
  taxableLineTypes: TaxableLineType[];
  /** The Owner confirmed that a CA checked these settings. */
  caConfirmed: boolean;
}

export type TaxConfigView = TaxConfigValues & VersionMeta;

export interface TaxConfigOverview {
  current: TaxConfigView;
  history: TaxConfigView[];
  /** GSTIN from the company profile: required to switch GST on. */
  companyGstin: string | null;
}

export const DEFAULT_TAX_CONFIG: TaxConfigValues = {
  gstEnabled: false,
  gstRatePercent: null,
  splitMode: 'CGST_SGST',
  sacCode: null,
  taxableLineTypes: [...DEFAULT_TAXABLE_LINE_TYPES],
  caConfirmed: false,
};

export interface RouteView {
  id: string;
  fromCity: string;
  toCity: string;
  distanceKm: string;
  durationMinutes: number;
  bidirectional: boolean;
  /** For ONE direction. */
  tollEstimate: string | null;
  /** For the whole trip. */
  parkingEstimate: string | null;
  /** null = the company setting applies. */
  emptyReturnMode: EmptyReturnMode | null;
  emptyReturnValue: string | null;
  notes: string | null;
  createdAt: string;
  /** Send back as `version` when editing (409 STALE_UPDATE if someone else saved in between). */
  updatedAt: string;
}

// ---------------------------------------------------------------- the engine's input and output

/**
 * Everything the pricing engine needs, as plain JSON (money and km as strings). A fare snapshot stores exactly
 * this: running the engine again on it gives the same result, whatever changed in the company's prices since.
 */
export interface PricingEngineInput {
  tripType: TripType;
  /** IANA time zone of the company (calendar days and the night window). */
  timeZone: string;
  rule: RateValues;
  /** LOCAL only. */
  package: LocalPackageValues | null;
  settings: Omit<PricingSettingsValues, 'emptyReturnMode' | 'emptyReturnValue'>;
  /** The empty-return rule that applies: the route's override, else the company setting. */
  emptyReturn: { mode: EmptyReturnMode; value: string | null };
  tax: {
    gstEnabled: boolean;
    gstRatePercent: string | null;
    splitMode: GstSplitMode;
    taxableLineTypes: TaxableLineType[];
  };
  rounding: RoundingModeKey;
  advancePercent: string;
  trip: {
    /** One direction; null for LOCAL. */
    distanceKm: string | null;
    /** Driving time for one direction; null for LOCAL. */
    durationMinutes: number | null;
    /** ISO 8601. */
    pickupAt: string;
    /** ROUND_TRIP: when the return drive starts. */
    returnAt: string | null;
  };
  estimates: {
    /** From the route (per direction) or typed by staff (whole trip). null = paid on actual receipts. */
    toll: { perDirection: string } | { total: string } | null;
    parking: string | null;
    stateTax: string | null;
    other: string | null;
  };
  /** Staff correction of the estimated nights. */
  nightsOverride: number | null;
}

/** What happened on the trip (final fare, Phase 9). */
export interface PricingActuals {
  /** Km driven with the customer (odometer). */
  actualKm: string;
  startedAt: string;
  endedAt: string;
  /** Staff correction of the nights; outstation trips otherwise keep the quoted nights. */
  nightsOverride: number | null;
  /** Receipts. null = none. */
  receipts: {
    toll: string | null;
    parking: string | null;
    stateTax: string | null;
    other: string | null;
  };
}

export interface QuoteLine {
  type: LineType;
  /** English description, e.g. "250 km × ₹12.00". The website builds its own text from type and numbers. */
  label: string;
  quantity: string | null;
  unit: LineUnit | null;
  unitRate: string | null;
  /** "0.00" for excluded lines. */
  amount: string;
  basis: LineBasis;
  /** false = shown for information only, not part of the total (e.g. "extra km: on actuals"). */
  included: boolean;
  taxable: boolean;
}

export interface PricingComputed {
  tripDays: number;
  nights: number;
  /** Km with the customer (one-way: the distance; round trip: twice). "0.0" for LOCAL. */
  customerKm: string;
  emptyReturnKm: string;
  /** Km on the distance line (after the minimum km per day). */
  distanceLineKm: string;
  /** When the customer's last drive ends (ISO). */
  endsAt: string;
}

export interface PricingResult {
  engineVersion: string;
  basis: LineBasis;
  lines: QuoteLine[];
  /** Included lines before tax and round-off. */
  subtotal: string;
  taxTotal: string;
  roundOff: string;
  total: string;
  /** ESTIMATED only; "0.00" for a final fare. */
  advanceAmount: string;
  computed: PricingComputed;
}

/** Where every value of a snapshot came from (ids of immutable versions; ADR-0017 §8). */
export interface FareSnapshot {
  engineVersion: string;
  input: PricingEngineInput;
  source: {
    vehicleCategory: { id: string; name: string };
    pricingRule: { id: string; versionId: string; versionNo: number };
    package: { id: string; name: string } | null;
    pricingSettings: { id: string | null; versionNo: number };
    taxConfig: { id: string | null; versionNo: number };
    distance: {
      source: Exclude<DistanceSource, 'GOOGLE_MAPS'> | null;
      routeId: string | null;
      from: string | null;
      to: string | null;
    };
  };
  calculatedAt: string;
  quoteValidityHours: number;
  validUntil: string;
}

export type QuoteOnRequestReason = 'ROUTE_NOT_FOUND' | 'PRICING_NOT_SET' | 'CATEGORY_INACTIVE';

/** POST /quotes/calculate */
export type CalculateQuoteView =
  | { outcome: 'QUOTED'; quote: PricingResult & { validUntil: string }; snapshot: FareSnapshot }
  | { outcome: 'QUOTE_ON_REQUEST'; reason: QuoteOnRequestReason };
