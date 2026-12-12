import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_APP_NAME } from '@taxi/shared';
import { z } from 'zod';

/** Accepts only the literal strings "true" / "false" (no surprises like "yes" or "1"). */
const booleanFromString = z.enum(['true', 'false']).transform((value) => value === 'true');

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
    // Used from Phase 3 (database) and later phases. Validated now if present.
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.SWAGGER_ENABLED) {
      ctx.addIssue({
        code: 'custom',
        path: ['SWAGGER_ENABLED'],
        message: 'must be false in production (API docs are not public)',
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
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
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
