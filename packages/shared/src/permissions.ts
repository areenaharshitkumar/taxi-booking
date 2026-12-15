/**
 * Permission catalogue and default role bundles (docs/06-API-ARCHITECTURE.md §10, docs/02-SRS.md §4.N).
 *
 * The same modules and permissions are inserted into the database by the migrations; an integration
 * test checks that both lists stay identical. Adding a permission = add it here + a new migration.
 */

export const MODULES = {
  company: 'Company profile, branding, website and settings',
  staff: 'Staff, roles and sessions',
  customers: 'Customer management',
  fleet: 'Vehicles and drivers',
  pricing: 'Pricing, taxes, policies and route table',
  bookings: 'Quotes, bookings and trips',
  payments: 'Payments, refunds and invoices',
  notifications: 'Notification settings and log',
  audit: 'Audit log',
  dashboard: 'Dashboard',
  portals: 'Driver and customer self-service areas',
} as const;

export type ModuleKey = keyof typeof MODULES;

export const PERMISSIONS = {
  'company.read': { module: 'company', description: 'View company profile' },
  'company.update': { module: 'company', description: 'Edit company profile' },
  'branding.update': { module: 'company', description: 'Edit logo and colours' },
  'website.update': { module: 'company', description: 'Edit website text and contact details' },
  'payment_details.manage': {
    module: 'company',
    description: 'Change payment instructions (UPI / bank details)',
  },
  'settings.read': { module: 'company', description: 'View booking settings' },
  'settings.update': { module: 'company', description: 'Edit booking settings' },
  'pages.manage': { module: 'company', description: 'Edit policy pages' },
  'subscription.read': { module: 'company', description: 'View the subscription and billing' },

  'staff.read': { module: 'staff', description: 'View staff' },
  'staff.manage': { module: 'staff', description: 'Invite, edit and deactivate staff' },
  'roles.manage': { module: 'staff', description: 'Change role permissions' },
  'sessions.force_logout': { module: 'staff', description: 'Log out other users' },

  'customer.read': { module: 'customers', description: 'View customers' },
  'customer.manage': { module: 'customers', description: 'Create and edit customers' },
  'customer.anonymise': { module: 'customers', description: 'Anonymise a customer on request' },

  'fleet.read': { module: 'fleet', description: 'View vehicles and categories' },
  'fleet.manage': { module: 'fleet', description: 'Manage vehicles and categories' },
  'driver.read': { module: 'fleet', description: 'View drivers' },
  'driver.manage': { module: 'fleet', description: 'Manage drivers' },

  'pricing.read': { module: 'pricing', description: 'View pricing rules' },
  'pricing.manage': { module: 'pricing', description: 'Change pricing rules' },
  'tax.manage': { module: 'pricing', description: 'Change GST settings' },
  'cancellation_policy.manage': {
    module: 'pricing',
    description: 'Change the cancellation policy',
  },
  'route.read': { module: 'pricing', description: 'View the route table' },
  'route.manage': { module: 'pricing', description: 'Edit the route table' },

  'quote.create': { module: 'bookings', description: 'Create fare quotes' },
  'quote.override': { module: 'bookings', description: 'Override a quoted fare (with reason)' },
  'booking.read': { module: 'bookings', description: 'View bookings' },
  'booking.create': { module: 'bookings', description: 'Create bookings' },
  'booking.update': { module: 'bookings', description: 'Edit bookings' },
  'booking.confirm': { module: 'bookings', description: 'Confirm bookings' },
  'booking.reject': { module: 'bookings', description: 'Reject bookings' },
  'booking.cancel': { module: 'bookings', description: 'Cancel bookings' },
  'booking.assign': { module: 'bookings', description: 'Assign driver and vehicle' },
  'trip.operate': { module: 'bookings', description: 'Start and complete trips, add expenses' },
  'trip.correct': { module: 'bookings', description: 'Correct trip actuals before invoicing' },

  'payment.read': { module: 'payments', description: 'View payments' },
  'payment.record': { module: 'payments', description: 'Record payments' },
  'payment.verify': { module: 'payments', description: 'Verify payments against the bank/UPI app' },
  'payment.refund': { module: 'payments', description: 'Record refunds' },
  'refund.override': {
    module: 'payments',
    description: 'Override the policy refund amount (with reason)',
  },
  'invoice.read': { module: 'payments', description: 'View invoices' },
  'invoice.issue': { module: 'payments', description: 'Issue invoices' },

  'notification.settings': { module: 'notifications', description: 'Turn notifications on or off' },
  'notification.read': { module: 'notifications', description: 'View the notification log' },

  'audit.read': { module: 'audit', description: 'View the audit log' },

  'dashboard.read': { module: 'dashboard', description: 'View the dashboard' },

  'driver_portal.access': { module: 'portals', description: 'Driver area: own trips only' },
  'customer_portal.access': { module: 'portals', description: 'Customer area: own bookings only' },
} as const satisfies Record<string, { module: ModuleKey; description: string }>;

export type PermissionKey = keyof typeof PERMISSIONS;

export const ALL_PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

/** System role keys created in every tenant. */
export const SYSTEM_ROLE_KEYS = [
  'owner',
  'manager',
  'booking_staff',
  'accountant',
  'driver',
  'customer',
] as const;

export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];

const PORTAL_PERMISSIONS: readonly PermissionKey[] = [
  'driver_portal.access',
  'customer_portal.access',
];

/**
 * Default permission bundles per system role (SRS §4.N). These are proposed defaults; the Owner can
 * adjust Manager / Booking Staff / Accountant later (FR-AUTH-11, Phase 6).
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<SystemRoleKey, readonly PermissionKey[]> = {
  owner: ALL_PERMISSION_KEYS.filter((key) => !PORTAL_PERMISSIONS.includes(key)),
  manager: [
    'company.read',
    'settings.read',
    'staff.read',
    'staff.manage',
    'sessions.force_logout',
    'customer.read',
    'customer.manage',
    'fleet.read',
    'fleet.manage',
    'driver.read',
    'driver.manage',
    'pricing.read',
    'pricing.manage',
    'route.read',
    'route.manage',
    'quote.create',
    'quote.override',
    'booking.read',
    'booking.create',
    'booking.update',
    'booking.confirm',
    'booking.reject',
    'booking.cancel',
    'booking.assign',
    'trip.operate',
    'trip.correct',
    'payment.read',
    'payment.record',
    'payment.verify',
    'payment.refund',
    'refund.override',
    'invoice.read',
    'invoice.issue',
    'notification.read',
    'audit.read',
    'dashboard.read',
  ],
  booking_staff: [
    'customer.read',
    'customer.manage',
    'fleet.read',
    'driver.read',
    'pricing.read',
    'route.read',
    'quote.create',
    'booking.read',
    'booking.create',
    'booking.update',
    'booking.confirm',
    'booking.reject',
    'booking.cancel',
    'booking.assign',
    'trip.operate',
    'trip.correct',
    'payment.read',
    'payment.record',
    'invoice.read',
    'dashboard.read',
  ],
  accountant: [
    'customer.read',
    'pricing.read',
    'route.read',
    'booking.read',
    'payment.read',
    'payment.record',
    'payment.verify',
    'payment.refund',
    'refund.override',
    'invoice.read',
    'invoice.issue',
    'dashboard.read',
  ],
  driver: ['driver_portal.access'],
  customer: ['customer_portal.access'],
};

/** Staff roles: the Owner can change their permissions (FR-AUTH-11) and they count towards the staff limit (Q-P6-1). */
export const STAFF_ROLE_KEYS = ['manager', 'booking_staff', 'accountant'] as const;
export type StaffRoleKey = (typeof STAFF_ROLE_KEYS)[number];

/**
 * Permissions that stay with the Owner and can never be switched on for another role (ADR-0015 §3):
 * role permissions, payment details (Q-P6-4), GST and cancellation policy (Q-P3-1), anonymising a customer.
 */
export const OWNER_ONLY_PERMISSIONS = [
  'roles.manage',
  'payment_details.manage',
  'tax.manage',
  'cancellation_policy.manage',
  'customer.anonymise',
] as const satisfies readonly PermissionKey[];

/** Permissions the Owner may switch on or off for a staff role (the plan still decides what works). */
export const DELEGABLE_PERMISSIONS: readonly PermissionKey[] = ALL_PERMISSION_KEYS.filter(
  (key) =>
    !(OWNER_ONLY_PERMISSIONS as readonly string[]).includes(key) &&
    !PORTAL_PERMISSIONS.includes(key),
);

export const SYSTEM_ROLE_NAMES: Record<SystemRoleKey, string> = {
  owner: 'Owner',
  manager: 'Manager',
  booking_staff: 'Booking staff',
  accountant: 'Accountant',
  driver: 'Driver',
  customer: 'Customer',
};
