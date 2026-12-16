import {
  DRIVER_STATUSES,
  EXPIRY_MAX_DAYS,
  EXPIRY_WARNING_DAYS,
  FUEL_TYPES,
  LEAVE_MAX_DAYS,
  LICENCE_NO_PATTERN,
  normaliseLicenceNo,
  normaliseRegistrationNo,
  REGISTRATION_NO_PATTERN,
  VEHICLE_DOC_TYPES,
  VEHICLE_STATUSES,
} from '@taxi/shared';
import { z } from 'zod';
import { daysBetween, isDateString } from '../common/dates';
import { emailField, mobileField, personName } from '../common/zod';

/** Request bodies and queries of the fleet and driver endpoints (ADR-0016). Unknown fields are refused. */

/** Trimmed, 1..max characters, no line breaks. */
export const singleLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[\r\n]/.test(value), 'must be on one line');

/** A calendar date "YYYY-MM-DD" between the given years (the database checks the same range). */
export const dateField = (fromYear = 2000, toYear = 2100) =>
  z
    .string()
    .trim()
    .refine(isDateString, 'must be a date like 2027-03-31')
    .refine((value) => {
      const year = Number(value.slice(0, 4));
      return year >= fromYear && year <= toYear;
    }, `must be between ${fromYear} and ${toYear}`);

/** "up 25 ab-1234" → "UP25AB1234". */
export const registrationNoField = z
  .string()
  .trim()
  .transform(normaliseRegistrationNo)
  .pipe(
    z
      .string()
      .regex(REGISTRATION_NO_PATTERN, 'must have 4–12 letters and digits, e.g. UP 25 AB 1234'),
  );

export const licenceNoField = z
  .string()
  .trim()
  .transform(normaliseLicenceNo)
  .pipe(
    z
      .string()
      .regex(LICENCE_NO_PATTERN, 'must have 6–20 letters and digits, e.g. UP25 20190012345'),
  );

/** The `updatedAt` the screen loaded: a stale save answers 409 STALE_UPDATE (06 §8). */
export const versionField = z.iso.datetime({ offset: true });

const atLeastOne = { message: 'Send at least one field to change' };
const hasFields = (value: object) =>
  Object.keys(value).filter((key) => key !== 'version').length > 0;

// ---------------------------------------------------------------- categories

const categoryFields = {
  name: singleLine(40),
  seats: z.number().int().min(1).max(60),
  isAc: z.boolean(),
  description: z.string().trim().min(1).max(300).nullable(),
  sortOrder: z.number().int().min(0).max(999),
  isActive: z.boolean(),
};

export const createCategorySchema = z.strictObject({
  name: categoryFields.name,
  seats: categoryFields.seats,
  isAc: categoryFields.isAc.default(true),
  description: categoryFields.description.optional(),
  sortOrder: categoryFields.sortOrder.default(0),
  isActive: categoryFields.isActive.default(true),
});

export const updateCategorySchema = z
  .strictObject(categoryFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, atLeastOne);

// ---------------------------------------------------------------- vehicles

const vehicleFields = {
  categoryId: z.uuid(),
  registrationNo: registrationNoField,
  makeModel: singleLine(100),
  seatingCapacity: z.number().int().min(1).max(60),
  isAc: z.boolean(),
  fuelType: z.enum(FUEL_TYPES).nullable(),
  colour: singleLine(30).nullable(),
  status: z.enum(VEHICLE_STATUSES),
};

export const createVehicleSchema = z.strictObject({
  categoryId: vehicleFields.categoryId,
  registrationNo: vehicleFields.registrationNo,
  makeModel: vehicleFields.makeModel,
  seatingCapacity: vehicleFields.seatingCapacity,
  isAc: vehicleFields.isAc.default(true),
  fuelType: vehicleFields.fuelType.optional(),
  colour: vehicleFields.colour.optional(),
  status: vehicleFields.status.default('ACTIVE'),
});

export const updateVehicleSchema = z
  .strictObject({ ...vehicleFields, version: versionField })
  .partial()
  .refine(hasFields, atLeastOne);

export const vehicleListSchema = z.strictObject({
  status: z.enum(VEHICLE_STATUSES).optional(),
  categoryId: z.uuid().optional(),
  q: z.string().trim().min(1).max(40).optional(),
});

// ---------------------------------------------------------------- vehicle documents

export const createDocumentSchema = z.strictObject({
  docType: z.enum(VEHICLE_DOC_TYPES),
  docNumber: singleLine(50).nullable().optional(),
  expiryDate: dateField(),
  notes: z.string().trim().min(1).max(500).nullable().optional(),
});

export const updateDocumentSchema = z
  .strictObject({
    docNumber: singleLine(50).nullable(),
    expiryDate: dateField(),
    notes: z.string().trim().min(1).max(500).nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, atLeastOne);

export const expiringSchema = z.strictObject({
  days: z.coerce.number().int().min(1).max(EXPIRY_MAX_DAYS).default(EXPIRY_WARNING_DAYS),
});

// ---------------------------------------------------------------- drivers

const driverFields = {
  name: personName,
  mobile: mobileField,
  altMobile: mobileField.nullable(),
  address: z.string().trim().min(1).max(300).nullable(),
  licenceNo: licenceNoField,
  licenceExpiry: dateField(),
  joiningDate: dateField(1950).nullable(),
  status: z.enum(DRIVER_STATUSES),
};

export const createDriverSchema = z.strictObject({
  name: driverFields.name,
  mobile: driverFields.mobile,
  altMobile: driverFields.altMobile.optional(),
  address: driverFields.address.optional(),
  licenceNo: driverFields.licenceNo,
  licenceExpiry: driverFields.licenceExpiry,
  joiningDate: driverFields.joiningDate.optional(),
  status: driverFields.status.default('ACTIVE'),
});

export const updateDriverSchema = z
  .strictObject({ ...driverFields, version: versionField })
  .partial()
  .refine(hasFields, atLeastOne);

export const driverListSchema = z.strictObject({
  status: z.enum(DRIVER_STATUSES).optional(),
  q: z.string().trim().min(1).max(40).optional(),
});

export const inviteLoginSchema = z.strictObject({ email: emailField.optional() });

export const leaveSchema = z
  .strictObject({
    fromDate: dateField(),
    toDate: dateField(),
    reason: singleLine(200).nullable().optional(),
  })
  .refine((value) => value.toDate >= value.fromDate, {
    message: 'must be on or after the first day',
    path: ['toDate'],
  })
  .refine((value) => daysBetween(value.fromDate, value.toDate) < LEAVE_MAX_DAYS, {
    message: `a leave entry can be at most ${LEAVE_MAX_DAYS} days long`,
    path: ['toDate'],
  });

export const driverTripsSchema = z.strictObject({
  scope: z.enum(['upcoming', 'history']).default('upcoming'),
});

export type CreateCategoryInput = z.output<typeof createCategorySchema>;
export type UpdateCategoryInput = z.output<typeof updateCategorySchema>;
export type CreateVehicleInput = z.output<typeof createVehicleSchema>;
export type UpdateVehicleInput = z.output<typeof updateVehicleSchema>;
export type VehicleListQuery = z.output<typeof vehicleListSchema>;
export type CreateDocumentInput = z.output<typeof createDocumentSchema>;
export type UpdateDocumentInput = z.output<typeof updateDocumentSchema>;
export type CreateDriverInput = z.output<typeof createDriverSchema>;
export type UpdateDriverInput = z.output<typeof updateDriverSchema>;
export type DriverListQuery = z.output<typeof driverListSchema>;
export type LeaveInput = z.output<typeof leaveSchema>;
