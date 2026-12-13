import type { SystemRoleKey } from '@taxi/shared';
import { ensureSystemRoles } from '../auth/roles.service';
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
  },
  {
    slug: 'demo2',
    displayName: 'Second Demo Cabs',
    emailDomain: 'demo-two.test',
    tagline: 'Second demo company, used to test isolation',
    color: '#b45309',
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

export function demoEmail(slug: DemoTenantSlug, local: string): string {
  const tenant = DEMO_TENANTS.find((t) => t.slug === slug)!;
  return `${local}@${tenant.emailDomain}`;
}

export interface SeededData {
  superAdminId: string;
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

  const tenants = {} as SeededData['tenants'];
  for (const demo of DEMO_TENANTS) {
    const tenant = await db.tenant.upsert({
      where: { slug: demo.slug },
      create: { slug: demo.slug, displayName: demo.displayName, status: 'ACTIVE' },
      update: { displayName: demo.displayName, status: 'ACTIVE', suspensionReason: null },
      select: { id: true },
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
    }
    tenants[demo.slug] = { id: tenant.id, host, users };
  }
  return { superAdminId: admin.id, tenants };
}
