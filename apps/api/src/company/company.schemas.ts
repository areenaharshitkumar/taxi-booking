import { isValidGstin, PAGE_BODY_MAX, PAYMENT_DISPLAY_MODES } from '@taxi/shared';
import { z } from 'zod';

/**
 * Request bodies of the company back office (ADR-0015). Strict: unknown fields (e.g. "tenantId") are refused.
 * The database CHECK constraints repeat the important rules.
 */

const NOTHING_TO_CHANGE = { message: 'Send at least one field to change' };

const line = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !/[\r\n]/.test(value), 'must be a single line');

export const profileSchema = z
  .strictObject({
    displayName: line(2, 100),
    legalName: line(2, 150).nullable(),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .refine(
        isValidGstin,
        'is not a valid GSTIN: 15 characters as printed on the GST registration certificate',
      )
      .nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, NOTHING_TO_CHANGE);

/** UPI ID "name@bank": stored lowercase. */
const upiId = z
  .string()
  .trim()
  .toLowerCase()
  .max(100)
  .regex(
    /^[a-z0-9][a-z0-9._-]{1,63}@[a-z][a-z0-9]{1,63}$/,
    'must look like name@bank, e.g. demotaxi@okaxis',
  );

const bank = z.strictObject({
  accountHolderName: line(2, 100),
  /** Spaces and dashes are ignored: "1234 5678 9012" → "123456789012". */
  accountNumber: z
    .string()
    .transform((value) => value.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^[0-9]{9,18}$/, 'must have 9 to 18 digits')),
  ifsc: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z]{4}0[A-Z0-9]{6}$/,
      'must look like SBIN0001234 (11 characters; the 5th one is a zero)',
    ),
  bankName: line(2, 100),
});

export const paymentDetailsSchema = z
  .strictObject({
    upiId,
    bank: bank.nullable(),
    displayMode: z.enum(PAYMENT_DISPLAY_MODES),
  })
  .refine((value) => value.displayMode === 'UPI_ONLY' || value.bank !== null, {
    message: 'Add the bank details to show them to customers',
    path: ['bank'],
  });

export const pageSchema = z.strictObject({
  title: line(1, 100),
  body: z
    .string()
    .max(PAGE_BODY_MAX)
    .refine((value) => value.trim().length > 0, 'is empty'),
});

export const reviewedSchema = z.strictObject({ reviewed: z.boolean() });
