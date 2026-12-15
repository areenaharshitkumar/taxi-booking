import { MODULES, type ModuleKey, type SystemRoleKey } from '@taxi/shared';
import { ensureSystemRoles } from '../auth/roles.service';
import { addDays, todayIn, toDbDate } from '../common/dates';
import type { Db } from '../prisma/prisma.service';

/**
 * FAKE development data. No real people, companies or passwords.
 * Two tenants exist so isolation can always be tested (05 §8).
 */
export const DEMO_PASSWORD = 'DevOnly-Taxi-2026!';

export const DEMO_SUPER_ADMIN = { email: 'superadmin@taxiplatform.test', name: 'Demo Super Admin' };

export const DEMO_TENANTS = [
  {
    slug: 'bareilly',
    displayName: 'Demo Taxi Co.',
    emailDomain: 'demo-bareilly.test',
    tagline: 'Demo tagline: outstation trips across North India',
    color: '#1d4ed8',
    plan: 'Pro',
  },
  {
    slug: 'demo2',
    displayName: 'Second Demo Cabs',
    emailDomain: 'demo-two.test',
    tagline: 'Second demo company, used to test isolation',
    color: '#b45309',
    plan: 'Lite',
  },
] as const;

export type DemoTenantSlug = (typeof DEMO_TENANTS)[number]['slug'];

export const DEMO_USERS: readonly { role: SystemRoleKey; local: string; name: string }[] = [
  { role: 'owner', local: 'owner', name: 'Demo Owner' },
  { role: 'manager', local: 'manager', name: 'Demo Manager' },
  { role: 'booking_staff', local: 'staff', name: 'Demo Booking Staff' },
  { role: 'accountant', local: 'accountant', name: 'Demo Accountant' },
  { role: 'driver', local: 'driver', name: 'Demo Driver' },
  { role: 'customer', local: 'customer', name: 'Demo Customer' },
];

const ALL_MODULES = Object.keys(MODULES) as ModuleKey[];

/**
 * PLACEHOLDER plans (owner decision Q-P5-2): real names and prices are decided later in the panel.
 * "Lite" is a TEST plan without some modules, so MODULE_NOT_IN_PLAN can be seen (demo2 is on it).
 */
export const DEMO_PLANS = [
  {
    name: 'Basic',
    description: 'Placeholder plan for a small fleet',
    priceMonthly: '999.00',
    priceYearly: '9990.00',
    maxVehicles: 5,
    maxDrivers: 8,
    maxStaff: 3,
    modules: ALL_MODULES,
  },
  {
    name: 'Pro',
    description: 'Placeholder plan for a larger fleet',
    priceMonthly: '1999.00',
    priceYearly: '19990.00',
    maxVehicles: 25,
    maxDrivers: 40,
    maxStaff: 15,
    modules: ALL_MODULES,
  },
  {
    name: 'Lite',
    description: 'TEST plan: no full audit log, notifications or driver/customer areas',
    priceMonthly: '499.00',
    priceYearly: '4990.00',
    maxVehicles: 2,
    maxDrivers: 3,
    maxStaff: 1,
    modules: ALL_MODULES.filter((m) => !['audit', 'notifications', 'portals'].includes(m)),
  },
] as const satisfies readonly {
  name: string;
  description: string;
  priceMonthly: string;
  priceYearly: string;
  maxVehicles: number;
  maxDrivers: number;
  maxStaff: number;
  modules: readonly ModuleKey[];
}[];

export type DemoPlanName = (typeof DEMO_PLANS)[number]['name'];

/**
 * FAKE phone customers per demo company (Phase 6), so the customer list is not empty. Made-up names and
 * numbers; the mobile numbers are in the 7000 00000xx range.
 */
export const DEMO_PHONE_CUSTOMERS = [
  { name: 'Demo Phone Customer One', mobile: '+917000000001', email: null },
  { name: 'Demo Phone Customer Two', mobile: '+917000000002', email: 'phone.two@example.test' },
] as const;

export function demoEmail(slug: DemoTenantSlug, local: string): string {
  const tenant = DEMO_TENANTS.find((t) => t.slug === slug)!;
  return `${local}@${tenant.emailDomain}`;
}

export interface SeededData {
  superAdminId: string;
  plans: Record<DemoPlanName, string>;
  tenants: Record<
    DemoTenantSlug,
    { id: string; host: string; users: Record<SystemRoleKey, string> }
  >;
}

/**
 * Creates or refreshes the demo data. Safe to run again: passwords are reset to the demo password,
 * lockouts are cleared, and the Super Admin's 2-step login is left as it is.
 */
export async function seedDemoData(
  db: Db,
  passwordHash: string,
  baseDomain: string,
): Promise<SeededData> {
  const admin = await db.platformAdmin.upsert({
    where: { email: DEMO_SUPER_ADMIN.email },
    create: { ...DEMO_SUPER_ADMIN, passwordHash, status: 'ACTIVE' },
    update: { passwordHash, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null },
    select: { id: true },
  });

  // Plans are created once; changes made later in the admin panel are kept when the seed runs again.
  const plans = {} as SeededData['plans'];
  for (const demoPlan of DEMO_PLANS) {
    const { modules, ...fields } = demoPlan;
    const existing = await db.subscriptionPlan.findUnique({
      where: { name: demoPlan.name },
      select: { id: true },
    });
    const plan =
      existing ??
      (await db.subscriptionPlan.create({
        data: {
          ...fields,
          trialDays: 30,
          modules: { create: modules.map((moduleKey) => ({ moduleKey })) },
        },
        select: { id: true },
      }));
    plans[demoPlan.name] = plan.id;
  }
  const today = todayIn();

  const tenants = {} as SeededData['tenants'];
  for (const demo of DEMO_TENANTS) {
    const tenant = await db.tenant.upsert({
      where: { slug: demo.slug },
      create: {
        slug: demo.slug,
        displayName: demo.displayName,
        status: 'ACTIVE',
        setupCompletedAt: new Date(),
      },
      update: { displayName: demo.displayName, status: 'ACTIVE', suspensionReason: null },
      select: { id: true, setupCompletedAt: true },
    });
    if (!tenant.setupCompletedAt) {
      await db.tenant.update({ where: { id: tenant.id }, data: { setupCompletedAt: new Date() } });
    }
    // A 30-day trial on the demo plan, created once (later changes made in the panel are kept).
    await db.tenantSubscription.upsert({
      where: { tenantId: tenant.id },
      create: {
        tenantId: tenant.id,
        planId: plans[demo.plan],
        status: 'TRIAL',
        billingCycle: 'MONTHLY',
        trialEndsOn: toDbDate(addDays(today, 29)),
      },
      update: {},
    });
    const host = `${demo.slug}.${baseDomain}`;
    await db.tenantDomain.upsert({
      where: { host },
      create: {
        tenantId: tenant.id,
        host,
        type: 'SUBDOMAIN',
        isPrimary: true,
        verifiedAt: new Date(),
      },
      update: {},
    });
    // Settings row with the defaults (05 §3.1); demo branding so the two sites look different.
    await db.tenantSettings.upsert({
      where: { tenantId: tenant.id },
      create: { tenantId: tenant.id, tagline: demo.tagline, brandPrimaryColor: demo.color },
      update: { tagline: demo.tagline, brandPrimaryColor: demo.color },
    });
    const roleIds = await ensureSystemRoles(db, tenant.id);

    const users = {} as Record<SystemRoleKey, string>;
    for (const demoUser of DEMO_USERS) {
      const email = demoEmail(demo.slug, demoUser.local);
      const existing = await db.user.findFirst({
        where: { tenantId: tenant.id, email, deletedAt: null },
        select: { id: true },
      });
      const fields = {
        name: demoUser.name,
        passwordHash,
        status: 'ACTIVE' as const,
        emailVerifiedAt: new Date(),
        failedLoginCount: 0,
        lockedUntil: null,
      };
      const user = existing
        ? await db.user.update({ where: { id: existing.id }, data: fields, select: { id: true } })
        : await db.user.create({
            data: { tenantId: tenant.id, email, ...fields },
            select: { id: true },
          });
      await db.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: roleIds[demoUser.role] } },
        create: { tenantId: tenant.id, userId: user.id, roleId: roleIds[demoUser.role] },
        update: {},
      });
      users[demoUser.role] = user.id;
      // A registered customer always has a customer record (ADR-0015 §9).
      if (demoUser.role === 'customer') {
        await db.customer.upsert({
          where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
          create: { tenantId: tenant.id, userId: user.id, name: demoUser.name, email },
          update: { name: demoUser.name, email, anonymisedAt: null },
        });
      }
    }
    for (const phoneCustomer of DEMO_PHONE_CUSTOMERS) {
      const exists = await db.customer.findFirst({
        where: { tenantId: tenant.id, userId: null, mobile: phoneCustomer.mobile },
        select: { id: true },
      });
      if (!exists) await db.customer.create({ data: { tenantId: tenant.id, ...phoneCustomer } });
    }
    tenants[demo.slug] = { id: tenant.id, host, users };
  }
  return { superAdminId: admin.id, plans, tenants };
}
