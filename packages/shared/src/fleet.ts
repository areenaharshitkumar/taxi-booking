/**
 * Fleet and driver constants and API shapes shared by the API and the website (ADR-0016).
 */
import type { DateString } from './plans';

// ---------------------------------------------------------------- constants

/** MAINTENANCE and INACTIVE vehicles cannot be assigned to trips (FR-FLT-05). */
export const VEHICLE_STATUSES = ['ACTIVE', 'MAINTENANCE', 'INACTIVE'] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

/** Owner decision Q-P7-1: these vehicle statuses count towards the plan's vehicle limit. */
export const COUNTED_VEHICLE_STATUSES = [
  'ACTIVE',
  'MAINTENANCE',
] as const satisfies readonly VehicleStatus[];

export const FUEL_TYPES = ['PETROL', 'DIESEL', 'CNG', 'LPG', 'ELECTRIC', 'HYBRID'] as const;
export type FuelType = (typeof FUEL_TYPES)[number];

/** Owner decision Q-P7-4: one document of each type per vehicle. */
export const VEHICLE_DOC_TYPES = ['RC', 'INSURANCE', 'PERMIT', 'FITNESS', 'PUC'] as const;
export type VehicleDocType = (typeof VEHICLE_DOC_TYPES)[number];

export const DRIVER_STATUSES = ['ACTIVE', 'ON_LEAVE', 'INACTIVE'] as const;
export type DriverStatus = (typeof DRIVER_STATUSES)[number];

/** Owner decision Q-P7-1: these driver statuses count towards the plan's driver limit. */
export const COUNTED_DRIVER_STATUSES = [
  'ACTIVE',
  'ON_LEAVE',
] as const satisfies readonly DriverStatus[];

/** Owner decision Q-P7-5: when the assigned driver may see the customer's phone (applied in Phase 9). */
export const CUSTOMER_CONTACTS_FOR_DRIVER = ['ASSIGNED_UNTIL_COMPLETE', 'HIDDEN'] as const;
export type CustomerContactForDriver = (typeof CUSTOMER_CONTACTS_FOR_DRIVER)[number];

/** Owner decision Q-P7-4: documents and licences are "expiring soon" this many days ahead. */
export const EXPIRY_WARNING_DAYS = 30;
/** Largest window the "expiring" list accepts (GET /fleet/expiring?days=). */
export const EXPIRY_MAX_DAYS = 90;

/** Longest leave entry: 366 days, both ends included. */
export const LEAVE_MAX_DAYS = 366;

/** Owner decision Q-P7-3: the editable examples added by one button when a company has no categories. */
export const EXAMPLE_VEHICLE_CATEGORIES = [
  { name: 'Sedan', seats: 4, isAc: true, description: 'Comfortable car for up to 4 passengers.' },
  { name: 'SUV', seats: 6, isAc: true, description: 'Roomy car for families and luggage.' },
  { name: 'Innova', seats: 7, isAc: true, description: 'Spacious 7-seater for longer trips.' },
  {
    name: 'Tempo Traveller',
    seats: 12,
    isAc: true,
    description: 'Mini-bus for groups and family outings.',
  },
] as const;

/** Stored form of a registration number: upper case, letters and digits only. */
export const REGISTRATION_NO_PATTERN = /^[A-Z0-9]{4,12}$/;
/** Stored form of a driving licence number: upper case, letters and digits only. */
export const LICENCE_NO_PATTERN = /^[A-Z0-9]{6,20}$/;

/** "up 25 ab-1234" → "UP25AB1234": spaces, dashes, dots and slashes are dropped, letters upper-cased. */
export function normaliseRegistrationNo(value: string): string {
  return value.replace(/[\s\-./]/g, '').toUpperCase();
}

/** Driving licence numbers are written in many ways ("UP25 20190012345", "UP-2520190012345"): same rule. */
export const normaliseLicenceNo = normaliseRegistrationNo;

export type ExpiryState = 'OK' | 'EXPIRING_SOON' | 'EXPIRED';

const DAY_MS = 86_400_000;

/** Whole days from `today` to `expiry` (both "YYYY-MM-DD"); negative when already past. */
export function daysUntil(today: DateString, expiry: DateString): number {
  return Math.round(
    (Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS,
  );
}

/**
 * The expiry date is the last valid day: expired only from the day after. "Expiring soon" = today up to
 * `warnDays` ahead (ADR-0016 §5).
 */
export function expiryState(
  today: DateString,
  expiry: DateString,
  warnDays = EXPIRY_WARNING_DAYS,
): ExpiryState {
  const days = daysUntil(today, expiry);
  if (days < 0) return 'EXPIRED';
  return days <= warnDays ? 'EXPIRING_SOON' : 'OK';
}

// ---------------------------------------------------------------- API shapes

export interface LimitView {
  /** null = no limit. */
  max: number | null;
  used: number;
}

export interface VehicleCategoryView {
  id: string;
  name: string;
  seats: number;
  isAc: boolean;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  /** Vehicles (not deleted) in this category: the category cannot be deleted while > 0. */
  vehicleCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface VehicleDocumentView {
  id: string;
  vehicleId: string;
  docType: VehicleDocType;
  docNumber: string | null;
  expiryDate: DateString;
  notes: string | null;
  state: ExpiryState;
  /** Days from today (company time zone) to the expiry date; negative = expired that many days ago. */
  daysLeft: number;
  updatedAt: string;
}

export interface VehicleView {
  id: string;
  registrationNo: string;
  category: { id: string; name: string };
  makeModel: string;
  seatingCapacity: number;
  isAc: boolean;
  fuelType: FuelType | null;
  colour: string | null;
  status: VehicleStatus;
  /** Documents of this vehicle that are expired or expiring soon. */
  documentAlerts: { expired: number; expiringSoon: number };
  createdAt: string;
  /** Send back as `version` when editing (409 STALE_UPDATE if someone else saved in between). */
  updatedAt: string;
}

export interface VehicleListView {
  vehicles: VehicleView[];
  limit: LimitView;
}

export interface ExpiryItem {
  kind: 'VEHICLE_DOCUMENT' | 'DRIVER_LICENCE';
  /** The document id, or the driver id for a licence. */
  id: string;
  docType: VehicleDocType | 'LICENCE';
  /** The vehicle (registration number) or the driver (name). */
  subject: { id: string; label: string };
  expiryDate: DateString;
  daysLeft: number;
  state: Exclude<ExpiryState, 'OK'>;
}

export interface ExpiringView {
  /** Today in the company's time zone. */
  today: DateString;
  days: number;
  /** Driver licences are listed only for users who may see drivers. */
  includesLicences: boolean;
  items: ExpiryItem[];
}

export type DriverLoginStatus = 'INVITED' | 'ACTIVE' | 'DISABLED';

export interface DriverView {
  id: string;
  name: string;
  mobile: string;
  altMobile: string | null;
  address: string | null;
  licenceNo: string;
  licenceExpiry: DateString;
  licenceState: ExpiryState;
  joiningDate: DateString | null;
  status: DriverStatus;
  /** null = no login (the office runs everything for this driver). */
  login: { email: string; status: DriverLoginStatus; lastLoginAt: string | null } | null;
  /** A leave entry covering today, if any. */
  onLeaveToday: boolean;
  createdAt: string;
  /** Send back as `version` when editing (409 STALE_UPDATE if someone else saved in between). */
  updatedAt: string;
}

export interface DriverListView {
  drivers: DriverView[];
  limit: LimitView;
}

export interface DriverLeaveView {
  id: string;
  /** First and last day of the leave (both included). */
  fromDate: DateString;
  toDate: DateString;
  reason: string | null;
  createdAt: string;
}

/** GET /driver/me: the driver's own profile in the driver area. */
export interface DriverPortalProfile {
  name: string;
  mobile: string;
  licenceExpiry: DateString;
  licenceState: ExpiryState;
  status: DriverStatus;
  company: string;
  upcomingLeave: DriverLeaveView[];
}

/** GET /driver/trips: empty until trips exist (Phase 9). */
export interface DriverTripsView {
  scope: 'upcoming' | 'history';
  trips: never[];
  availableFromPhase: number;
}
