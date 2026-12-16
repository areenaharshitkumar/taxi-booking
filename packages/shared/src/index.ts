/**
 * Shared constants and types used by both the API (apps/api) and the website (apps/web).
 * Keep this package free of heavy runtime dependencies.
 */

/** Fallback product name. The real name always comes from configuration (APP_NAME). */
export const DEFAULT_APP_NAME = 'TaxiPlatform';

/** All REST endpoints live under /api/v{version}/ (see docs/06-API-ARCHITECTURE.md). */
export const API_PREFIX = 'api';
export const API_VERSION = '1';

export * from './company';
export * from './errors';
export * from './fleet';
export * from './permissions';
export * from './plans';
export * from './pricing';
export * from './tenancy';

/** Response of GET /api/v1/health. Deliberately minimal: no internal details are leaked. */
export interface HealthResponse {
  status: 'ok';
  /** Server time in ISO-8601 (UTC). */
  timestamp: string;
}
