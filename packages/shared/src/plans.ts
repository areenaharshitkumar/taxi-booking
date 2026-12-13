/**
 * Plans, subscriptions and Super Admin constants shared by the API and the admin panel (ADR-0014).
 */
import type { FeatureFlagKey } from './tenancy';
import type { ModuleKey } from './permissions';

/**
 * Modules every company always has, whatever its plan or overrides, so it can never lock itself out.
 * Keep in sync with the CHECK "tenant_module_overrides_core_stays_on" in the database.
 */
export const CORE_MODULES = [
  'company',
  'staff',
  'dashboard',
] as const satisfies readonly ModuleKey[];

export const SUBSCRIPTION_STATUSES = [
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'CANCELLED',
  'EXPIRED',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const BILLING_CYCLES = ['MONTHLY', 'YEARLY'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

/** Methods a Super Admin can record by hand. ONLINE exists in the database for later ("Coming soon"). */
export const RECORDABLE_PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER'] as const;
export type RecordablePaymentMethod = (typeof RECORDABLE_PAYMENT_METHODS)[number];

export const PLAN_LIMIT_KEYS = ['VEHICLES', 'DRIVERS', 'STAFF'] as const;
export type PlanLimitKey = (typeof PLAN_LIMIT_KEYS)[number];

/** All subscription dates are calendar dates in this time zone (ADR-0014 §1). */
export const PLATFORM_TIME_ZONE = 'Asia/Kolkata';

/** How long a Super Admin support session lasts (owner decision Q-P5-4). */
export const SUPPORT_SESSION_MINUTES = 60;

/** Money as it travels in the API: a decimal string with 2 places, e.g. "999.00". Never a JS number. */
export type MoneyString = string;
/** A calendar date "YYYY-MM-DD" (India time). */
export type DateString = string;

// ---------------------------------------------------------------- API shapes used by the admin panel

export interface PlanView {
  id: string;
  name: string;
  description: string | null;
  priceMonthly: MoneyString;
  priceYearly: MoneyString;
  trialDays: number;
  limits: Record<PlanLimitKey, number | null>;
  modules: ModuleKey[];
  isActive: boolean;
  /** How many companies are on this plan. */
  tenantCount: number;
}

export interface SubscriptionView {
  id: string;
  plan: { id: string; name: string };
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  trialEndsOn: DateString | null;
  periodStart: DateString | null;
  periodEnd: DateString | null;
  graceEndsOn: DateString | null;
  /** null = platform default. */
  graceDays: number | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  /** Price of the current plan for the current billing cycle. */
  price: MoneyString;
}

export interface PaymentView {
  id: string;
  amount: MoneyString;
  method: 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'ONLINE';
  paidOn: DateString;
  reference: string | null;
  note: string | null;
  coversUntil: DateString | null;
  createdAt: string;
}

export type TenantStatusKey = 'ACTIVE' | 'SUSPENDED';

export interface TenantListItem {
  id: string;
  slug: string;
  displayName: string;
  status: TenantStatusKey;
  setupComplete: boolean;
  primaryHost: string;
  subscription: {
    status: SubscriptionStatus;
    planName: string;
    /** The date that matters next: trial end, period end or grace end. */
    nextDate: DateString | null;
  } | null;
  createdAt: string;
}

export interface EffectiveAccess {
  modules: Record<ModuleKey, { enabled: boolean; source: 'core' | 'plan' | 'override' | 'none' }>;
  limits: Record<PlanLimitKey, { max: number | null; source: 'plan' | 'override' }>;
  features: Record<
    FeatureFlagKey,
    { enabled: boolean; platform: boolean; override: boolean | null }
  >;
}

export interface SupportSessionView {
  id: string;
  adminName: string;
  reason: string;
  startedAt: string;
  expiresAt: string;
  endedAt: string | null;
  active: boolean;
  /** Super Admin screens only: the session belongs to the admin who asks. */
  mine?: boolean;
}

export interface PlatformSettingsView {
  platformName: string;
  supportEmail: string | null;
  legalFooter: string | null;
  reminderTime: string;
  reminderDays: number[];
  defaultGraceDays: number;
  timeZone: string;
  /** Read-only: changing them needs a database migration. */
  reservedSubdomains: readonly string[];
  updatedAt: string;
}
