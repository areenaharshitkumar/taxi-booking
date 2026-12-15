import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_APP_NAME } from '@taxi/shared';
import { z } from 'zod';

/** Accepts only the literal strings "true" / "false" (no surprises like "yes" or "1"). */
const booleanFromString = z.enum(['true', 'false']).transform((value) => value === 'true');

const hostName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9.-]+$/, 'must be a plain host name such as "localhost" or "example.com"');

/**
 * Every environment variable the API reads, validated at startup.
 * If anything is missing or wrong, the API refuses to start and prints which variable is the problem.
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_NAME: z.string().trim().min(1).default(DEFAULT_APP_NAME),
    API_HOST: z.string().trim().min(1).default('127.0.0.1'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    WEB_ORIGIN: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
    SWAGGER_ENABLED: booleanFromString.default(false),

    /** Tenant sites live at <slug>.<TENANT_BASE_DOMAIN> (locally: bareilly.localhost). */
    TENANT_BASE_DOMAIN: hostName.default('localhost'),
    /** Host of the Super Admin panel (ADR-0003). */
    PLATFORM_ADMIN_HOST: hostName.default('admin.localhost'),
    /**
     * Hosts that serve the API without a tenant in the address (ADR-0013). There the tenant comes from the
     * X-Tenant header. Comma-separated, e.g. "localhost,127.0.0.1".
     */
    API_HOSTS: z
      .string()
      .default('localhost,127.0.0.1')
      .transform((value) =>
        value
          .split(',')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(z.array(hostName).min(1)),

    /** Runtime connection for tenant data: the restricted app role (taxi_app, RLS applies), never the migrator. */
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** Runtime connection for platform data only (taxi_platform): tenant lookup and Super Admin. */
    PLATFORM_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),

    /** HS256 key for access tokens. At least 32 characters of randomness (npm run setup:env makes 64). */
    JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
    /** 32-byte AES-256-GCM key, as 64 hex characters, used to encrypt Super Admin TOTP secrets. */
    TOTP_ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, 'must be exactly 64 hexadecimal characters (32 bytes)'),
    /** Cookies get the Secure flag. Browsers accept Secure cookies on http://localhost too. */
    COOKIE_SECURE: booleanFromString.default(true),

    /**
     * Folder for uploaded files (logos). Outside the web root; empty = "storage" in the repository folder
     * (git-ignored). Relative paths are resolved from the repository folder.
     */
    FILE_STORAGE_DIR: z.string().trim().optional(),

    SMTP_HOST: z.string().trim().min(1).default('127.0.0.1'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    MAIL_FROM: z.string().trim().min(3).default('TaxiPlatform <no-reply@taxiplatform.localhost>'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.SWAGGER_ENABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['SWAGGER_ENABLED'],
        message: 'must be false in production (API docs are not public)',
      });
    }
    if (env.NODE_ENV === 'production' && !env.COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SECURE'],
        message: 'must be true in production',
      });
    }
    for (const host of env.API_HOSTS) {
      if (host === env.PLATFORM_ADMIN_HOST || host.endsWith(`.${env.TENANT_BASE_DOMAIN}`)) {
        ctx.addIssue({
          code: 'custom',
          path: ['API_HOSTS'],
          message: `"${host}" cannot be an API host: it is the admin host or a tenant host`,
        });
      }
    }
    if (/CHANGE_ME/.test(env.JWT_ACCESS_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_ACCESS_SECRET'],
        message: 'still has the CHANGE_ME placeholder (run: npm run setup:env)',
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

/** Dependency-injection token for the validated configuration. */
export const APP_CONFIG = Symbol('APP_CONFIG');

export class InvalidConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'InvalidConfigError';
  }
}

/**
 * Validates the given environment. Error messages name the variable but never print its value
 * (values may be passwords).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new InvalidConfigError(
      result.error.issues.map((issue) => {
        const name = issue.path.join('.') || '(root)';
        // Zod's "expected string, received undefined" is unclear for beginners.
        const message =
          issue.code === 'invalid_type' && issue.input === undefined ? 'is missing' : issue.message;
        return `${name}: ${message}`;
      }),
    );
  }
  return result.data;
}

/**
 * Loads the repository-root ".env" file into process.env, if it exists.
 * Variables that are already set (for example by CI) are not overwritten.
 */
export function loadRootEnvFile(): void {
  // src/config -> apps/api -> repo root (same depth from dist/config at runtime).
  const envPath = resolve(__dirname, '..', '..', '..', '..', '.env');
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}

/** Absolute folder for uploaded files (FILE_STORAGE_DIR, default <repository>/storage). */
export function fileStorageRoot(config: AppConfig): string {
  // src/config -> apps/api -> repo root (same depth from dist/config at runtime).
  const repoRoot = resolve(__dirname, '..', '..', '..', '..');
  return resolve(repoRoot, config.FILE_STORAGE_DIR || 'storage');
}

/** Base URL of the website for a given host, keeping the scheme and port of WEB_ORIGIN (for email links). */
export function webUrlForHost(config: AppConfig, host: string): string {
  const origin = new URL(config.WEB_ORIGIN);
  origin.hostname = host;
  return origin.origin;
}
