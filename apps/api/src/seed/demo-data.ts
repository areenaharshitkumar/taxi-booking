import {
  EXAMPLE_VEHICLE_CATEGORIES,
  type FuelType,
  MODULES,
  type ModuleKey,
  type SystemRoleKey,
  type VehicleDocType,
  type VehicleStatus,
} from '@taxi/shared';
import { ensureSystemRoles } from '../auth/roles.service';
import { addDays, todayIn, toDbDate } from '../common/dates';
import type { Db } from '../prisma/prisma.service';
import { seedDemoPricing } from './demo-pricing';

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

/**
 * FAKE demo fleet per company (Phase 7, ADR-0016). Registration and licence numbers are made up ("UP25" is
 * only the look of a Bareilly number). Expiry dates are relative to the day the seed runs, so the dashboard
 * shows expired and soon-expiring documents. Created once: later changes in the dashboard are kept.
 */
interface DemoVehicle {
  registrationNo: string;
  category: string;
  makeModel: string;
  seats: number;
  fuelType: FuelType;
  colour: string;
  status: VehicleStatus;
  /** Document type → days from today until it expires. */
  documents: Partial<Record<VehicleDocType, number>>;
}

interface DemoDriver {
  name: string;
  mobile: string;
  licenceNo: string;
  /** Days from today until the licence expires. */
  licenceDays: number;
  /** Linked to the demo "driver" login of the company. */
  withLogin: boolean;
  /** Leave: [first day, last day] in days from today. */
  leave?: [number, number];
}

export const DEMO_FLEET: Record<
  DemoTenantSlug,
  { categories: readonly string[]; vehicles: DemoVehicle[]; drivers: DemoDriver[] }
> = {
  bareilly: {
    categories: EXAMPLE_VEHICLE_CATEGORIES.map((category) => category.name),
    vehicles: [
      {
        registrationNo: 'UP25DM1001',
        category: 'Sedan',
        makeModel: 'Maruti Dzire',
        seats: 4,
        fuelType: 'CNG',
        colour: 'White',
        status: 'ACTIVE',
        documents: { RC: 1200, INSURANCE: -5, PUC: 10, PERMIT: 300, FITNESS: 400 },
      },
      {
        registrationNo: 'UP25DM1002',
        category: 'Sedan',
        makeModel: 'Hyundai Aura',
        seats: 4,
        fuelType: 'PETROL',
        colour: 'Silver',
        status: 'ACTIVE',
        documents: { RC: 1500, INSURANCE: 200 },
      },
      {
        registrationNo: 'UP25DM2001',
        category: 'SUV',
        makeModel: 'Mahindra Scorpio',
        seats: 6,
        fuelType: 'DIESEL',
        colour: 'Black',
        status: 'ACTIVE',
        documents: { PERMIT: 20 },
      },
      {
        registrationNo: 'UP25DM3001',
        category: 'Innova',
        makeModel: 'Toyota Innova Crysta',
        seats: 7,
        fuelType: 'DIESEL',
        colour: 'White',
        status: 'MAINTENANCE',
        documents: {},
      },
      {
        registrationNo: 'UP25DM4001',
        category: 'Tempo Traveller',
        makeModel: 'Force Traveller',
        seats: 12,
        fuelType: 'DIESEL',
        colour: 'White',
        status: 'ACTIVE',
        documents: { FITNESS: 90 },
      },
    ],
    drivers: [
      {
        name: 'Demo Driver',
        mobile: '+917000000011',
        licenceNo: 'DEMO00000000011',
        licenceDays: 900,
        withLogin: true,
      },
      {
        name: 'Demo Driver Two',
        mobile: '+917000000012',
        licenceNo: 'DEMO00000000012',
        licenceDays: 15,
        withLogin: false,
        leave: [7, 9],
      },
      {
        name: 'Demo Driver Three',
        mobile: '+917000000013',
        licenceNo: 'DEMO00000000013',
        licenceDays: 600,
        withLogin: false,
      },
    ],
  },
  demo2: {
    categories: ['Sedan'],
    vehicles: [
      {
        // The same number as in "bareilly" on purpose: numbers are unique per company only (T19).
        registrationNo: 'UP25DM1001',
        category: 'Sedan',
        makeModel: 'Maruti Dzire',
        seats: 4,
        fuelType: 'CNG',
        colour: 'Blue',
        status: 'ACTIVE',
        documents: { INSURANCE: 25 },
      },
    ],
    drivers: [
      {
        name: 'Second Demo Driver',
        mobile: '+917000000021',
        licenceNo: 'DEMO00000000021',
        licenceDays: 700,
        withLogin: true,
        leave: [3, 4],
      },
    ],
  },
};

/** Creates the demo fleet of one company, once (a company that already has categories or drivers is left alone). */
async function seedDemoFleet(
  db: Db,
  tenantId: string,
  slug: DemoTenantSlug,
  driverLoginId: string,
  today: string,
): Promise<void> {
  const [categories, drivers] = await Promise.all([
    db.vehicleCategory.count({ where: { tenantId } }),
    db.driver.count({ where: { tenantId } }),
  ]);
  if (categories > 0 || drivers > 0) return;
  const fleet = DEMO_FLEET[slug];
  const categoryIds = new Map<string, string>();
  for (const [index, name] of fleet.categories.entries()) {
    const example = EXAMPLE_VEHICLE_CATEGORIES.find((c) => c.name === name)!;
    const row = await db.vehicleCategory.create({
      data: {
        tenantId,
        name,
        seats: example.seats,
        isAc: example.isAc,
        description: example.description,
        sortOrder: (index + 1) * 10,
      },
      select: { id: true },
    });
    categoryIds.set(name, row.id);
  }
  for (const vehicle of fleet.vehicles) {
    const row = await db.vehicle.create({
      data: {
        tenantId,
        vehicleCategoryId: categoryIds.get(vehicle.category)!,
        registrationNo: vehicle.registrationNo,
        makeModel: vehicle.makeModel,
        seatingCapacity: vehicle.seats,
        fuelType: vehicle.fuelType,
        colour: vehicle.colour,
        status: vehicle.status,
      },
      select: { id: true },
    });
    for (const [docType, days] of Object.entries(vehicle.documents)) {
      await db.vehicleDocument.create({
        data: {
          tenantId,
          vehicleId: row.id,
          docType: docType as VehicleDocType,
          expiryDate: toDbDate(addDays(today, days)),
        },
      });
    }
  }
  for (const driver of fleet.drivers) {
    const row = await db.driver.create({
      data: {
        tenantId,
        userId: driver.withLogin ? driverLoginId : null,
        name: driver.name,
        mobile: driver.mobile,
        licenceNo: driver.licenceNo,
        licenceExpiry: toDbDate(addDays(today, driver.licenceDays)),
        joiningDate: toDbDate(addDays(today, -365)),
      },
      select: { id: true },
    });
    if (driver.leave) {
      await db.driverUnavailability.create({
        data: {
          tenantId,
          driverId: row.id,
          startsOn: toDbDate(addDays(today, driver.leave[0])),
          endsOn: toDbDate(addDays(today, driver.leave[1])),
          reason: 'Demo leave',
        },
      });
    }
  }
}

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
    await seedDemoFleet(db, tenant.id, demo.slug, users.driver, today);
    await seedDemoPricing(db, tenant.id, demo.slug, users.owner);
    tenants[demo.slug] = { id: tenant.id, host, users };
  }
  return { superAdminId: admin.id, plans, tenants };
}
