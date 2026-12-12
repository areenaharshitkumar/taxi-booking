// Prisma CLI configuration (migrate, generate, seed). The running API does NOT read this file.
// Migrations always run as the taxi_migrator role (MIGRATION_DATABASE_URL), never as the app role.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

const envFile = path.resolve('.env');
if (existsSync(envFile)) process.loadEnvFile(envFile); // never overwrites variables already set (CI, tests)

const migrationUrl = process.env.MIGRATION_DATABASE_URL;

/** The shadow database (scratch DB for `prisma migrate dev`) is "<base>_shadow" next to "<base>_dev". */
function shadowUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const parsed = new URL(url);
  parsed.pathname = `/${parsed.pathname.slice(1).replace(/_dev$/, '')}_shadow`;
  return parsed.toString();
}

export default defineConfig({
  schema: path.join('prisma', 'schema.prisma'),
  migrations: {
    path: path.join('prisma', 'migrations'),
    seed: 'npm run db:seed',
  },
  datasource: {
    url: migrationUrl,
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL ?? shadowUrl(migrationUrl),
  },
});
