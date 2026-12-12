import type { CookieOptions, Response } from 'express';
import type { AppConfig } from '../config/env';

/**
 * Cookie names and scopes (ADR-0006, 06 §3). Tokens live only in httpOnly cookies: page JavaScript
 * can never read them, so an XSS bug cannot steal a session.
 * Tenant users and Super Admins use different cookies and paths, so the two never mix.
 */
export const COOKIES = {
  csrf: 'taxi_csrf',
  access: 'taxi_at',
  refresh: 'taxi_rt',
  adminAccess: 'taxi_pat',
  adminRefresh: 'taxi_prt',
} as const;

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Super Admin sessions end after 8 hours whatever happens (07 §4). */
export const ADMIN_SESSION_TTL_SECONDS = 8 * 60 * 60;

const PATHS = {
  access: '/api',
  refresh: '/api/v1/auth',
  adminAccess: '/api/v1/platform',
  adminRefresh: '/api/v1/platform/auth',
} as const;

export type Audience = 'tenant' | 'platform';

function base(config: AppConfig): CookieOptions {
  return { httpOnly: true, secure: config.COOKIE_SECURE };
}

export function setSessionCookies(
  response: Response,
  config: AppConfig,
  audience: Audience,
  tokens: { accessToken: string; refreshToken: string; refreshExpiresAt: Date },
): void {
  const admin = audience === 'platform';
  response.cookie(admin ? COOKIES.adminAccess : COOKIES.access, tokens.accessToken, {
    ...base(config),
    sameSite: admin ? 'strict' : 'lax',
    path: admin ? PATHS.adminAccess : PATHS.access,
    maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
  response.cookie(admin ? COOKIES.adminRefresh : COOKIES.refresh, tokens.refreshToken, {
    ...base(config),
    sameSite: 'strict',
    path: admin ? PATHS.adminRefresh : PATHS.refresh,
    expires: tokens.refreshExpiresAt,
  });
}

export function clearSessionCookies(
  response: Response,
  config: AppConfig,
  audience: Audience,
): void {
  const admin = audience === 'platform';
  response.clearCookie(admin ? COOKIES.adminAccess : COOKIES.access, {
    ...base(config),
    sameSite: admin ? 'strict' : 'lax',
    path: admin ? PATHS.adminAccess : PATHS.access,
  });
  response.clearCookie(admin ? COOKIES.adminRefresh : COOKIES.refresh, {
    ...base(config),
    sameSite: 'strict',
    path: admin ? PATHS.adminRefresh : PATHS.refresh,
  });
}

/** The CSRF cookie must be readable by the page (double-submit pattern), so it is NOT httpOnly. */
export function setCsrfCookie(response: Response, config: AppConfig, token: string): void {
  response.cookie(COOKIES.csrf, token, {
    httpOnly: false,
    secure: config.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/',
  });
}

/** Reads one cookie as a string (cookie-parser types values as any). */
export function readCookie(cookies: unknown, name: string): string | undefined {
  if (typeof cookies !== 'object' || cookies === null) return undefined;
  const value = (cookies as Record<string, unknown>)[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
