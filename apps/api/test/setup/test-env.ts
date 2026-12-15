import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Test settings derived from the normal .env, pointing at SEPARATE test resources:
 *   database  <base>_test (e.g. taxi_test) - wiped by the tests
 *   Redis     database 1 (development uses database 0) - flushed by the tests
 * So running the tests never touches your development data.
 */
export function applyTestEnv(): void {
  const envFile = resolve(__dirname, '..', '..', '..', '..', '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const toTestDb = (name: string): void => {
    const raw = process.env[name];
    if (!raw) throw new Error(`${name} is not set (run: npm run setup:env)`);
    const url = new URL(raw);
    const base = url.pathname.slice(1).replace(/_(dev|test)$/, '');
    url.pathname = `/${base}_test`;
    process.env[name] = url.toString();
  };
  toTestDb('DATABASE_URL');
  toTestDb('PLATFORM_DATABASE_URL');
  toTestDb('MIGRATION_DATABASE_URL');

  const redis = new URL(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
  redis.pathname = '/1';
  process.env.REDIS_URL = redis.toString();

  // Uploaded files of the tests go to a git-ignored scratch folder, never to the development "storage".
  process.env.FILE_STORAGE_DIR = resolve(
    __dirname,
    '..',
    '..',
    '..',
    '..',
    '.local',
    'test-storage',
  );

  process.env.NODE_ENV = 'test';
  // supertest's cookie jar does not send Secure cookies over plain http; cookie flags are unit-tested.
  process.env.COOKIE_SECURE = 'false';
  process.env.SWAGGER_ENABLED = 'true';
  process.env.TENANT_BASE_DOMAIN = 'localhost';
  process.env.PLATFORM_ADMIN_HOST = 'admin.localhost';
  process.env.API_HOSTS = 'localhost,127.0.0.1';
  process.env.JWT_ACCESS_SECRET ??= 'test-only-jwt-secret-0123456789abcdef0123456789';
  process.env.TOTP_ENCRYPTION_KEY ??= '0'.repeat(64);
}
