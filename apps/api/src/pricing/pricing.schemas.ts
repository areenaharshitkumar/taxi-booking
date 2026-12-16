import {
  EMPTY_RETURN_MODES,
  GST_SPLIT_MODES,
  LOCAL_PACKAGES_MAX,
  MAX_TRIP_DAYS,
  RATE_FIELDS,
  type RateField,
  TAXABLE_LINE_TYPES,
  TRIP_TYPE_FIELDS,
  TRIP_TYPES,
} from '@taxi/shared';
import { z } from 'zod';
import { singleLine, versionField } from '../fleet/fleet.schemas';
import { Dec } from './engine/decimal';

/**
 * Request bodies of the pricing, GST, route and calculator endpoints (ADR-0017). Unknown fields are refused. Money
 * is sent as a string ("12" or "12.50") and comes out normalised to 2 decimals ("12.00"): never a JS number.
 */

/** A money amount up to `max` rupees, with at most 2 decimals. */
export const moneyField = (max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,8}(\.\d{1,2})?$/, 'must be an amount like 12 or 12.50')
    .refine((value) => new Dec(value).lessThanOrEqualTo(max), `must be at most ${max}`)
    .transform((value) => new Dec(value).toFixed(2));

/** Km with at most 1 decimal, above 0 and up to 5000. */
export const kmField = z
  .string()
  .trim()
  .regex(/^\d{1,4}(\.\d)?$/, 'must be km like 250 or 250.5')
  .refine((value) => new Dec(value).greaterThan(0) && new Dec(value).lessThanOrEqualTo(5000), {
    message: 'must be above 0 and at most 5000',
  })
  .transform((value) => new Dec(value).toFixed(1));

/** A percentage with at most 2 decimals. */
const percentField = (min: number, max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, 'must be a percentage like 5 or 2.5')
    .refine(
      (value) => new Dec(value).greaterThanOrEqualTo(min) && new Dec(value).lessThanOrEqualTo(max),
      { message: `must be between ${min} and ${max}` },
    )
    .transform((value) => new Dec(value).toFixed(2));

const noteField = singleLine(200).nullable().optional();

/**
 * City names: trimmed, single spaces, letters (any script), digits and . , ' ( ) & / -. No % or _, so a
 * case-insensitive lookup can never act as a wildcard.
 */
export const cityField = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(1)
      .max(60)
      .regex(
        /^[\p{L}\p{N} .,'()&/-]+$/u,
        "may contain letters, digits, spaces and . , ' ( ) & / -",
      ),
  );

// ---------------------------------------------------------------- company pricing settings (ADR-0017 §3)

const emptyReturnRule = <
  T extends { emptyReturnMode?: string | null; emptyReturnValue?: string | null },
>(
  value: T,
  ctx: z.core.$RefinementCtx<T>,
) => {
  const mode = value.emptyReturnMode ?? null;
  const amount = value.emptyReturnValue ?? null;
  if (mode === 'FIXED_KM' || mode === 'PERCENT') {
    const max = mode === 'FIXED_KM' ? 5000 : 100;
    if (amount === null || new Dec(amount).lessThan(1) || new Dec(amount).greaterThan(max)) {
      ctx.addIssue({
        code: 'custom',
        path: ['emptyReturnValue'],
        message:
          mode === 'FIXED_KM' ? 'enter the km (1–5000)' : 'enter the % of the distance (1–100)',
      });
    }
  } else if (amount !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['emptyReturnValue'],
      message: 'only for a fixed km or a % empty return',
    });
  }
};

const emptyReturnValueField = z
  .string()
  .trim()
  .regex(/^\d{1,4}(\.\d{1,2})?$/, 'must be a number like 50 or 33.5')
  .transform((value) => new Dec(value).toFixed(2));

export const pricingSettingsSchema = z
  .strictObject({
    /** The version the screen loaded (0 = the built-in defaults): 409 STALE_UPDATE if someone saved since. */
    basedOnVersionNo: z.number().int().min(0),
    emptyReturnMode: z.enum(EMPTY_RETURN_MODES),
    emptyReturnValue: emptyReturnValueField.nullable().default(null),
    emptyReturnNightCharge: z.boolean(),
    emptyReturnToll: z.boolean(),
    nightStartMinute: z.number().int().min(0).max(1439),
    nightEndMinute: z.number().int().min(0).max(1439),
    extraTimeBlockMinutes: z.number().int().min(1).max(60),
    note: noteField,
  })
  .superRefine(emptyReturnRule)
  .refine((value) => value.nightStartMinute !== value.nightEndMinute, {
    message: 'the night must start and end at different times',
    path: ['nightEndMinute'],
  });

// ---------------------------------------------------------------- pricing rules and versions (ADR-0017 §4)

const RATE_LIMITS: Record<Exclude<RateField, 'minKmPerDay'>, number> = {
  perKmRate: 10_000,
  driverAllowancePerDay: 100_000,
  nightCharge: 100_000,
  extraKmRate: 10_000,
  extraHourRate: 100_000,
  transferCharge: 100_000,
};

const ratesSchema = z.strictObject({
  perKmRate: moneyField(RATE_LIMITS.perKmRate).optional(),
  minKmPerDay: z.number().int().min(0).max(2000).optional(),
  driverAllowancePerDay: moneyField(RATE_LIMITS.driverAllowancePerDay).optional(),
  nightCharge: moneyField(RATE_LIMITS.nightCharge).optional(),
  extraKmRate: moneyField(RATE_LIMITS.extraKmRate).optional(),
  extraHourRate: moneyField(RATE_LIMITS.extraHourRate).optional(),
  transferCharge: moneyField(RATE_LIMITS.transferCharge).optional(),
});

const packageSchema = z.strictObject({
  name: singleLine(40),
  includedHours: z.number().int().min(1).max(24),
  includedKm: z.number().int().min(1).max(1000),
  price: moneyField(1_000_000).refine((value) => new Dec(value).greaterThan(0), 'must be above 0'),
});

const versionBody = {
  rates: ratesSchema,
  packages: z.array(packageSchema).max(LOCAL_PACKAGES_MAX).optional(),
  note: noteField,
};

type RuleVersionShape = {
  rates: z.output<typeof ratesSchema>;
  packages?: z.output<typeof packageSchema>[];
};

export interface FieldIssue {
  path: (string | number)[];
  message: string;
}

/**
 * The fields of the trip type are required; the others must be left out or 0 (ADR-0017 §2). A LOCAL rule needs
 * 1–10 packages with different names; other trip types have none. Returns the problems (empty = fine).
 */
export function ruleVersionIssues(
  tripType: (typeof TRIP_TYPES)[number],
  value: RuleVersionShape,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const used = TRIP_TYPE_FIELDS[tripType];
  for (const field of RATE_FIELDS) {
    const given = value.rates[field];
    if (used.includes(field)) {
      if (given === undefined) issues.push({ path: ['rates', field], message: 'is required' });
    } else if (given !== undefined && new Dec(given).greaterThan(0)) {
      issues.push({
        path: ['rates', field],
        message: 'is not used for this trip type (leave it out or 0)',
      });
    }
  }
  const packages = value.packages ?? [];
  if (tripType === 'LOCAL') {
    if (packages.length === 0)
      issues.push({ path: ['packages'], message: 'add at least one package' });
    const names = packages.map((p) => p.name.toLowerCase());
    names.forEach((name, index) => {
      if (names.indexOf(name) !== index) {
        issues.push({ path: ['packages', index, 'name'], message: 'is used twice' });
      }
    });
  } else if (packages.length > 0) {
    issues.push({ path: ['packages'], message: 'only local trips have packages' });
  }
  return issues;
}

export const createRuleSchema = z
  .strictObject({ vehicleCategoryId: z.uuid(), tripType: z.enum(TRIP_TYPES), ...versionBody })
  .superRefine((value, ctx) => {
    for (const issue of ruleVersionIssues(value.tripType, value)) {
      ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
    }
  });

/** The trip type is the rule's; the service checks the fields against it (ruleVersionIssues). */
export const ruleVersionSchema = z.strictObject({
  basedOnVersionNo: z.number().int().min(1),
  ...versionBody,
});

export const ruleUpdateSchema = z.strictObject({ isActive: z.boolean() });

// ---------------------------------------------------------------- GST (ADR-0017 §6)

export const taxConfigSchema = z
  .strictObject({
    basedOnVersionNo: z.number().int().min(0),
    gstEnabled: z.boolean(),
    /** Typed by the company: no rate is built in. */
    gstRatePercent: percentField(0.01, 99.99).nullable(),
    splitMode: z.enum(GST_SPLIT_MODES),
    sacCode: z
      .string()
      .trim()
      .regex(/^\d{4,8}$/, 'must have 4–8 digits')
      .nullable()
      .default(null),
    taxableLineTypes: z
      .array(z.enum(TAXABLE_LINE_TYPES))
      .max(TAXABLE_LINE_TYPES.length)
      .refine((list) => new Set(list).size === list.length, 'each line type once'),
    caConfirmed: z.boolean(),
    note: noteField,
  })
  .refine((value) => !value.gstEnabled || value.gstRatePercent !== null, {
    message: 'enter the GST rate your CA confirmed',
    path: ['gstRatePercent'],
  })
  .refine((value) => !value.gstEnabled || value.taxableLineTypes.length > 0, {
    message: 'choose at least one line to tax',
    path: ['taxableLineTypes'],
  });

// ---------------------------------------------------------------- routes (ADR-0017 §5)

const routeFields = {
  fromCity: cityField,
  toCity: cityField,
  distanceKm: kmField,
  durationMinutes: z.number().int().min(1).max(6000),
  bidirectional: z.boolean(),
  tollEstimate: moneyField(100_000).nullable(),
  parkingEstimate: moneyField(100_000).nullable(),
  emptyReturnMode: z.enum(EMPTY_RETURN_MODES).nullable(),
  emptyReturnValue: emptyReturnValueField.nullable(),
  notes: singleLine(200).nullable(),
};

const differentCities = (value: { fromCity?: string; toCity?: string }) =>
  value.fromCity === undefined ||
  value.toCity === undefined ||
  value.fromCity.toLowerCase() !== value.toCity.toLowerCase();

export const createRouteSchema = z
  .strictObject({
    fromCity: routeFields.fromCity,
    toCity: routeFields.toCity,
    distanceKm: routeFields.distanceKm,
    durationMinutes: routeFields.durationMinutes,
    bidirectional: routeFields.bidirectional.default(true),
    tollEstimate: routeFields.tollEstimate.default(null),
    parkingEstimate: routeFields.parkingEstimate.default(null),
    emptyReturnMode: routeFields.emptyReturnMode.default(null),
    emptyReturnValue: routeFields.emptyReturnValue.default(null),
    notes: routeFields.notes.default(null),
  })
  .superRefine(emptyReturnRule)
  .refine(differentCities, { message: 'must differ from the "from" city', path: ['toCity'] });

/** The service checks the empty-return pair against the stored values when only one of them is sent. */
export const updateRouteSchema = z
  .strictObject({ ...routeFields, version: versionField })
  .partial()
  .refine((value) => Object.keys(value).filter((key) => key !== 'version').length > 0, {
    message: 'Send at least one field to change',
  })
  .refine(differentCities, { message: 'must differ from the "from" city', path: ['toCity'] });

export const routeListSchema = z.strictObject({
  q: z.string().trim().min(1).max(60).optional(),
});

// ---------------------------------------------------------------- fare calculator (ADR-0017 §9)

const isoDateTime = z.iso.datetime({ offset: true });

const distanceSchema = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('ROUTE_TABLE'), from: cityField, to: cityField }),
  z.strictObject({
    source: z.literal('MANUAL'),
    km: kmField,
    durationMinutes: z.number().int().min(1).max(6000),
  }),
  z.strictObject({ source: z.literal('GOOGLE_MAPS'), from: cityField, to: cityField }),
]);

/** Leave a key out to use the route's estimate; null = no estimate (paid on receipts); an amount = for this quote. */
const estimatesSchema = z.strictObject({
  toll: moneyField(100_000).nullable().optional(),
  parking: moneyField(100_000).nullable().optional(),
  stateTax: moneyField(100_000).nullable().optional(),
  other: moneyField(100_000).nullable().optional(),
});

export const calculateSchema = z
  .strictObject({
    tripType: z.enum(TRIP_TYPES),
    vehicleCategoryId: z.uuid(),
    packageId: z.uuid().optional(),
    distance: distanceSchema.optional(),
    pickupAt: isoDateTime,
    returnAt: isoDateTime.optional(),
    estimates: estimatesSchema.default({}),
    nights: z.number().int().min(0).max(MAX_TRIP_DAYS).optional(),
  })
  .superRefine((value, ctx) => {
    const local = value.tripType === 'LOCAL';
    if (local && value.packageId === undefined) {
      ctx.addIssue({ code: 'custom', path: ['packageId'], message: 'choose a package' });
    }
    if (!local && value.packageId !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['packageId'], message: 'only for local trips' });
    }
    if (!local && value.distance === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['distance'],
        message: 'choose a route or type the km',
      });
    }
    if (local && value.distance !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['distance'], message: 'local trips use the package' });
    }
    if (value.tripType === 'ROUND_TRIP' && value.returnAt === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['returnAt'],
        message: 'enter when the return drive starts',
      });
    }
    if (value.tripType !== 'ROUND_TRIP' && value.returnAt !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['returnAt'], message: 'only for round trips' });
    }
    if (value.distance && value.distance.source !== 'MANUAL') {
      if (value.distance.from.toLowerCase() === value.distance.to.toLowerCase()) {
        ctx.addIssue({
          code: 'custom',
          path: ['distance', 'to'],
          message: 'must differ from "from"',
        });
      }
    }
  });

export type PricingSettingsInput = z.output<typeof pricingSettingsSchema>;
export type CreateRuleInput = z.output<typeof createRuleSchema>;
export type RuleVersionInput = z.output<typeof ruleVersionSchema>;
export type TaxConfigInput = z.output<typeof taxConfigSchema>;
export type CreateRouteInput = z.output<typeof createRouteSchema>;
export type UpdateRouteInput = z.output<typeof updateRouteSchema>;
export type CalculateInput = z.output<typeof calculateSchema>;
