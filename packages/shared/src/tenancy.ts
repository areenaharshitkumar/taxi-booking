/**
 * Multi-tenant constants shared by the API and the website (ADR-0003, ADR-0013).
 */

/** Tenant slug = subdomain label: 3–30 characters, lowercase letters, digits and inner dashes. */
export const TENANT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

/**
 * Subdomains that can never belong to a tenant (owner decision 2026-12-13).
 * Keep in sync with the CHECK constraint "tenants_slug_not_reserved" in the database.
 */
export const RESERVED_SUBDOMAINS = [
  'admin',
  'www',
  'api',
  'app',
  'mail',
  'support',
  'help',
  'static',
  'assets',
  'cdn',
  'status',
  'billing',
] as const;

/** Header that names the tenant on API hosts (mobile apps, tools). Value = tenant slug. */
export const TENANT_HEADER = 'X-Tenant';

/**
 * Platform switches for capabilities that are "Coming soon" (CLAUDE.md scope decisions). All OFF until
 * the owner says "ENABLE <service>". Keep in sync with the platform_feature_flags rows in the database.
 */
export const FEATURE_FLAGS = {
  sms: 'SMS notifications',
  whatsapp: 'Automated WhatsApp messages',
  push: 'Push notifications to the mobile apps',
  online_payment: 'Online payment (Razorpay)',
  google_maps: 'Distance and travel time from Google Maps',
  mobile_otp: 'Login with a mobile OTP',
} as const;

export type FeatureFlagKey = keyof typeof FEATURE_FLAGS;
export const FEATURE_FLAG_KEYS = Object.keys(FEATURE_FLAGS) as FeatureFlagKey[];

export const ROUNDING_MODES = ['NONE', 'NEAREST_1_HALF_UP', 'NEAREST_10_HALF_UP'] as const;
export type RoundingModeKey = (typeof ROUNDING_MODES)[number];

/** Public information about a tenant, shown on its website (GET /api/v1/tenant/public-profile). */
export interface TenantPublicProfile {
  slug: string;
  name: string;
  branding: {
    primaryColor: string | null;
    accentColor: string | null;
    tagline: string | null;
    /** Same-origin path of the current logo (/api/v1/public/logo/<file>), or null. */
    logoUrl: string | null;
  };
  website: { heroHeading: string | null; heroSubtext: string | null };
  contact: { phone: string | null; email: string | null; address: string | null };
  locale: string;
  timezone: string;
  /** Effective on/off per capability for this tenant. */
  features: Record<FeatureFlagKey, boolean>;
}
