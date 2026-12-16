/**
 * Error codes returned by the API in { error: { code, message, details?, requestId } }
 * (docs/06-API-ARCHITECTURE.md §5–6). Shared so the website can translate them.
 */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'PASSWORD_TOO_WEAK',
  'UNAUTHENTICATED',
  'TOKEN_EXPIRED',
  'INVALID_CREDENTIALS',
  'INVALID_TOKEN',
  'TOTP_INVALID',
  'FORBIDDEN',
  'CSRF_INVALID',
  'TENANT_SUSPENDED',
  'MODULE_NOT_IN_PLAN',
  'PLAN_LIMIT_REACHED',
  'FILE_TOO_LARGE',
  'FILE_TYPE_NOT_ALLOWED',
  'SUPPORT_SESSION_REQUIRED',
  'CONFLICT',
  'STALE_UPDATE',
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'RATE_LIMITED',
  'NOT_ENABLED',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
    requestId?: string;
  };
}
