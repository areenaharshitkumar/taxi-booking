/**
 * Development seed: fills the LOCAL database with fake demo data.  Usage: npm run db:seed
 * Refuses to run in production or against a database that is not on this computer.
 */
import argon2 from 'argon2';
import { ARGON2_PRODUCTION } from '../auth/password/password.service';
import { loadConfig, loadRootEnvFile } from '../config/env';
import { createPrismaClient } from '../prisma/prisma.service';
import {
  DEMO_FLEET,
  DEMO_PASSWORD,
  DEMO_PLANS,
  DEMO_SUPER_ADMIN,
  DEMO_TENANTS,
  DEMO_USERS,
  demoEmail,
  seedDemoData,
} from './demo-data';
import { DEMO_PRICING } from './demo-pricing';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

async function main(): Promise<void> {
  loadRootEnvFile();
  const config = loadConfig();
  if (config.NODE_ENV === 'production') throw new Error('The demo seed never runs in production.');
  // The seed writes platform AND tenant rows for several tenants, so it runs as the table owner
  // (taxi_migrator, BYPASSRLS; ADR-0013). The running API never uses this role.
  const migrationUrl = process.env.MIGRATION_DATABASE_URL;
  if (!migrationUrl) throw new Error('MIGRATION_DATABASE_URL is not set (run: npm run setup:env)');
  const dbHost = new URL(migrationUrl).hostname;
  if (!LOOPBACK.has(dbHost) && !process.env.CI) {
    throw new Error(
      `MIGRATION_DATABASE_URL points to "${dbHost}". The demo seed only runs against a local database.`,
    );
  }

  const prisma = createPrismaClient(migrationUrl);
  try {
    const passwordHash = await argon2.hash(DEMO_PASSWORD, ARGON2_PRODUCTION);
    await prisma.$transaction((tx) => seedDemoData(tx, passwordHash, config.TENANT_BASE_DOMAIN), {
      timeout: 60_000,
    });
  } finally {
    await prisma.$disconnect();
  }

  const lines = [
    'Demo data is ready (FAKE data, local only).',
    '',
    `Password for every demo account: ${DEMO_PASSWORD}`,
    '',
    `Super Admin: ${DEMO_SUPER_ADMIN.email}  (2-step login is set up at the first login)`,
    `Admin panel: http://${config.PLATFORM_ADMIN_HOST}:3000`,
    '',
    `Placeholder plans: ${DEMO_PLANS.map((plan) => plan.name).join(', ')} (Lite = test plan with fewer modules)`,
    '',
    ...DEMO_TENANTS.flatMap((tenant) => [
      `Tenant "${tenant.displayName}"  slug: ${tenant.slug}  plan: ${tenant.plan}  dashboard: http://${tenant.slug}.${config.TENANT_BASE_DOMAIN}:3000/login`,
      `   demo fleet: ${DEMO_FLEET[tenant.slug].vehicles.length} vehicles, ${DEMO_FLEET[tenant.slug].drivers.length} drivers (created once; the "driver" login opens /driver)`,
      `   demo prices: ${DEMO_PRICING[tenant.slug].categories.length} categories × ${DEMO_PRICING[tenant.slug].tripTypes.length} trip types, ${DEMO_PRICING[tenant.slug].routes.length} routes (PLACEHOLDER rates, not real prices; created once)`,
      ...DEMO_USERS.map(
        (user) => `   ${user.role.padEnd(14)} ${demoEmail(tenant.slug, user.local)}`,
      ),
      '',
    ]),
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

main().catch((error: unknown) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
