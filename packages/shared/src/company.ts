/**
 * Taxi Owner dashboard constants and API shapes shared by the API and the website (ADR-0015).
 */
import type { PermissionKey, StaffRoleKey } from './permissions';

// ---------------------------------------------------------------- constants

export const PAGE_SLUGS = ['TERMS', 'PRIVACY', 'CANCELLATION', 'ABOUT'] as const;
export type PageSlugKey = (typeof PAGE_SLUGS)[number];

/** Owner decision Q-P6-5: when a customer may see the assigned driver's phone. */
export const DRIVER_CONTACT_VISIBILITIES = ['ASSIGNED_UNTIL_COMPLETE', 'NEVER'] as const;
export type DriverContactVisibility = (typeof DRIVER_CONTACT_VISIBILITIES)[number];

/** Owner decision Q-P6-5: the number itself, or only a "Call driver" button. */
export const DRIVER_CONTACT_MODES = ['SHOW_NUMBER', 'CALL_BUTTON'] as const;
export type DriverContactMode = (typeof DRIVER_CONTACT_MODES)[number];

/** Owner decision Q-P6-4: what customers see in the payment instructions. */
export const PAYMENT_DISPLAY_MODES = ['UPI_ONLY', 'UPI_AND_BANK'] as const;
export type PaymentDisplayMode = (typeof PAYMENT_DISPLAY_MODES)[number];

/** Logo upload limits (owner decision D2, 07 §8). */
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const LOGO_MAX_PIXELS = 4000;

/** Longest policy page text (characters). */
export const PAGE_BODY_MAX = 20_000;

const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * True for a well-formed GSTIN with a correct check character (Luhn mod 36 over the first 14 characters).
 * Format: 2-digit state code, PAN, entity code, "Z", check character.
 */
export function isValidGstin(value: string): boolean {
  if (!GSTIN_PATTERN.test(value)) return false;
  let factor = 2;
  let sum = 0;
  for (let i = 13; i >= 0; i -= 1) {
    let addend = factor * GSTIN_CHARS.indexOf(value[i]!);
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / 36) + (addend % 36);
    sum += addend;
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === value[14];
}

/** Last 4 digits only, e.g. "XXXXXX1234" (audit log and lists never show a full account number). */
export function maskAccountNumber(value: string): string {
  return `${'X'.repeat(Math.max(0, value.length - 4))}${value.slice(-4)}`;
}

// ---------------------------------------------------------------- API shapes

export interface CompanyProfileView {
  slug: string;
  displayName: string;
  legalName: string | null;
  gstin: string | null;
  primaryHost: string;
}

export interface PaymentDetailsView {
  upiId: string;
  bank: { accountHolderName: string; accountNumber: string; ifsc: string; bankName: string } | null;
  displayMode: PaymentDisplayMode;
  updatedAt: string;
}

export interface PageView {
  slug: PageSlugKey;
  title: string;
  body: string;
  /** false = never saved: the text is the template filled with the company's current details. */
  saved: boolean;
  /** The text is still exactly the template. */
  isTemplate: boolean;
  /** When the Owner confirmed a lawyer reviewed it (cleared when the text changes). */
  reviewedAt: string | null;
  updatedAt: string | null;
}

export interface PublicPageView {
  slug: PageSlugKey;
  title: string;
  body: string;
  /** Show "Template — get lawyer review before going live" while not reviewed. */
  reviewed: boolean;
}

export type StaffStatus = 'INVITED' | 'ACTIVE' | 'DISABLED';

export interface StaffMemberView {
  id: string;
  name: string;
  email: string;
  mobile: string | null;
  status: StaffStatus;
  /** Main role: owner, manager, booking_staff or accountant. */
  role: 'owner' | StaffRoleKey;
  lastLoginAt: string | null;
  createdAt: string;
  activeSessions: number;
  /** The caller may edit / deactivate / log out this person (never themselves, never an Owner, never someone with more rights). */
  manageable: boolean;
  isMe: boolean;
}

export interface StaffLimitView {
  /** null = no limit. */
  max: number | null;
  used: number;
}

export interface StaffListView {
  staff: StaffMemberView[];
  limit: StaffLimitView;
}

export interface RolePermissionView {
  key: PermissionKey;
  module: string;
  description: string;
  granted: boolean;
  /** false: Owner-only, or not part of the plan (cannot be switched on). */
  canGrant: boolean;
  inPlan: boolean;
}

export interface RoleView {
  id: string;
  key: string;
  name: string;
  /** Only Manager, Booking staff and Accountant can be changed. */
  editable: boolean;
  members: number;
  permissions: RolePermissionView[];
}

export interface CustomerView {
  id: string;
  name: string;
  mobile: string | null;
  email: string | null;
  notes: string | null;
  /** Registered on the website (has a login); its email cannot be changed by staff. */
  registered: boolean;
  anonymised: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerListView {
  customers: CustomerView[];
  page: number;
  pageSize: number;
  total: number;
}

export type ChecklistStepKey =
  | 'profile'
  | 'logo'
  | 'payment'
  | 'pages'
  | 'booking'
  | 'staff'
  | 'categories'
  | 'pricing'
  | 'routes'
  | 'vehicles'
  | 'drivers';

export interface ChecklistStep {
  key: ChecklistStepKey;
  done: boolean;
  optional: boolean;
  /** Not built yet: the phase that brings it. */
  availableInPhase: number | null;
}

export interface SetupChecklistView {
  steps: ChecklistStep[];
  /** Required steps that exist today. */
  doneCount: number;
  totalCount: number;
  complete: boolean;
}

export interface DashboardView {
  company: { name: string; logoUrl: string | null };
  /** null = the user may not see the subscription. */
  plan: {
    name: string | null;
    status: string | null;
    /** Days left in the trial (TRIAL only). */
    trialDaysLeft: number | null;
    nextDate: string | null;
  } | null;
  staff: StaffLimitView | null;
  customers: { total: number; newThisMonth: number } | null;
  /** Phase 7: vehicles counted towards the limit (ACTIVE + MAINTENANCE) and how many are in maintenance. */
  vehicles: { used: number; max: number | null; maintenance: number } | null;
  /** Phase 7: drivers counted towards the limit (ACTIVE + ON_LEAVE) and how many are away today. */
  drivers: { used: number; max: number | null; onLeaveToday: number } | null;
  /** Phase 7: vehicle documents (and driver licences, if the user may see drivers) expired / expiring soon. */
  documents: { expired: number; expiringSoon: number } | null;
  /** An open platform support session, so the company always knows. */
  supportSession: { adminName: string; reason: string; expiresAt: string } | null;
  checklist: { doneCount: number; totalCount: number; complete: boolean } | null;
}
