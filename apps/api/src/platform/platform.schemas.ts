import {
  BILLING_CYCLES,
  MODULES,
  type ModuleKey,
  PLAN_LIMIT_KEYS,
  RECORDABLE_PAYMENT_METHODS,
  SUBSCRIPTION_STATUSES,
} from '@taxi/shared';
import { z } from 'zod';
import { auditQuerySchema } from '../audit/audit-query.service';
import { isDateString } from '../common/dates';
import { emailField, personName } from '../common/zod';
import { Prisma } from '../generated/prisma/client';

/** Request bodies of the Super Admin API (strict: unknown fields are refused). */

const atLeastOne = (value: object) => Object.keys(value).length > 0;
const NOTHING_TO_CHANGE = { message: 'Send at least one field to change' };

const singleLine = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !/[\r\n]/.test(value), 'must be a single line');

const reason = (min: number) => z.string().trim().min(min).max(500);

const dateField = z.string().trim().refine(isDateString, 'must be a date YYYY-MM-DD');

/** Money as a decimal string: "999", "999.5" or "999.50" (never a JS number). */
const moneyField = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, 'must be an amount like 999 or 999.50')
  .transform((value) => new Prisma.Decimal(value).toFixed(2));

const limitField = z.number().int().min(0).max(100_000).nullable();
const moduleKeys = Object.keys(MODULES) as [ModuleKey, ...ModuleKey[]];

export const createTenantSchema = z.strictObject({
  displayName: singleLine(2, 100),
  slug: z.string().trim().toLowerCase().max(30),
  legalName: singleLine(2, 150).nullable().default(null),
  ownerName: personName,
  ownerEmail: emailField,
  planId: z.uuid(),
  billingCycle: z.enum(BILLING_CYCLES).default('MONTHLY'),
  trialDays: z.number().int().min(1).max(90).nullable().default(null),
});

export const updateTenantSchema = z
  .strictObject({ displayName: singleLine(2, 100), legalName: singleLine(2, 150).nullable() })
  .partial()
  .refine(atLeastOne, NOTHING_TO_CHANGE);

export const ownerSchema = z.strictObject({ ownerName: personName, ownerEmail: emailField });

export const suspendSchema = z.strictObject({ reason: reason(3) });
export const cancelSchema = z.strictObject({ reason: reason(3) });
export const supportStartSchema = z.strictObject({ reason: reason(10) });

export const tenantListQuerySchema = z.strictObject({
  q: z.string().trim().max(60).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  subscriptionStatus: z.enum(SUBSCRIPTION_STATUSES).optional(),
});

export const subscriptionChangeSchema = z
  .strictObject({
    planId: z.uuid(),
    billingCycle: z.enum(BILLING_CYCLES),
    graceDays: z.number().int().min(0).max(60).nullable(),
    trialEndsOn: dateField,
  })
  .partial()
  .refine(atLeastOne, NOTHING_TO_CHANGE);

export const paymentSchema = z.strictObject({
  amount: moneyField.refine((value) => new Prisma.Decimal(value).gt(0), 'must be more than 0'),
  paidOn: dateField,
  method: z.enum(RECORDABLE_PAYMENT_METHODS),
  reference: singleLine(1, 100).nullable().default(null),
  note: z.string().trim().min(1).max(500).nullable().default(null),
  newPeriodEnd: dateField.nullable().default(null),
});

export const subscriptionListQuerySchema = z.strictObject({
  /** Comma-separated, e.g. "PAST_DUE,EXPIRED". */
  status: z
    .string()
    .trim()
    .transform((value) =>
      value
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(SUBSCRIPTION_STATUSES)).max(5))
    .optional(),
});

export const moduleOverrideSchema = z.strictObject({ enabled: z.boolean(), reason: reason(3) });
export const limitOverrideSchema = z.strictObject({ maxValue: limitField, reason: reason(3) });
export const featureOverrideSchema = z.strictObject({ enabled: z.boolean(), reason: reason(3) });
export const limitKeySchema = z.enum(PLAN_LIMIT_KEYS);

const planFields = {
  name: singleLine(1, 60),
  description: singleLine(1, 300).nullable(),
  priceMonthly: moneyField,
  priceYearly: moneyField,
  trialDays: z.number().int().min(1).max(90),
  maxVehicles: limitField,
  maxDrivers: limitField,
  maxStaff: limitField,
  modules: z
    .array(z.enum(moduleKeys))
    .max(moduleKeys.length)
    .refine((list) => new Set(list).size === list.length, 'must not repeat a module'),
  isActive: z.boolean(),
};

export const createPlanSchema = z.strictObject({
  ...planFields,
  description: planFields.description.default(null),
  trialDays: planFields.trialDays.default(30),
  isActive: planFields.isActive.default(true),
});

export const updatePlanSchema = z
  .strictObject(planFields)
  .partial()
  .refine(atLeastOne, NOTHING_TO_CHANGE);

export const settingsSchema = z
  .strictObject({
    platformName: singleLine(1, 60),
    supportEmail: emailField.nullable(),
    legalFooter: z.string().trim().min(1).max(500).nullable(),
    reminderTime: z
      .string()
      .trim()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time like 09:00 (24-hour clock)'),
    reminderDays: z
      .array(z.number().int().min(1).max(60))
      .min(1)
      .max(5)
      .transform((days) => [...new Set(days)].sort((a, b) => b - a)),
    defaultGraceDays: z.number().int().min(0).max(60),
  })
  .partial()
  .refine(atLeastOne, NOTHING_TO_CHANGE);

export const featureFlagSchema = z.strictObject({ enabled: z.boolean() });

export const platformAuditQuerySchema = auditQuerySchema
  .extend({
    scope: z.enum(['platform', 'tenant']).default('platform'),
    tenantId: z.uuid().optional(),
  })
  .refine((q) => q.scope === 'platform' || q.tenantId !== undefined, {
    message: 'Choose a company (tenantId) for scope=tenant',
    path: ['tenantId'],
  });
