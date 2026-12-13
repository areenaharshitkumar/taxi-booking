import type { CookieOptions, Response } from 'express';
import { loadConfig } from '../config/env';
import { generateToken, safeEqual, sha256 } from './crypto';
import { clearSessionCookies, COOKIES, setCsrfCookie, setSessionCookies } from './cookies';

const config = loadConfig({
  DATABASE_URL: 'postgresql://u:p@127.0.0.1/db',
  PLATFORM_DATABASE_URL: 'postgresql://u:p@127.0.0.1/db',
  REDIS_URL: 'redis://127.0.0.1:6379/1',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  TOTP_ENCRYPTION_KEY: 'ab'.repeat(32),
});

function fakeResponse() {
  const set: Record<string, { value: string; options: CookieOptions }> = {};
  const cleared: Record<string, CookieOptions> = {};
  const response = {
    cookie: (name: string, value: string, options: CookieOptions) => {
      set[name] = { value, options };
    },
    clearCookie: (name: string, options: CookieOptions) => {
      cleared[name] = options;
    },
  } as unknown as Response;
  return { response, set, cleared };
}

describe('session cookies', () => {
  const tokens = { accessToken: 'a', refreshToken: 'r', refreshExpiresAt: new Date('2030-01-01') };

  it('tenant cookies are httpOnly + Secure; refresh is SameSite=Strict and limited to /api/v1/auth', () => {
    const { response, set } = fakeResponse();
    setSessionCookies(response, config, 'tenant', tokens);
    expect(set[COOKIES.access]!.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/api',
      maxAge: 15 * 60 * 1000,
    });
    expect(set[COOKIES.refresh]!.options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/api/v1/auth',
      expires: tokens.refreshExpiresAt,
    });
  });

  it('Super Admin cookies have their own names and paths, all SameSite=Strict', () => {
    const { response, set } = fakeResponse();
    setSessionCookies(response, config, 'platform', tokens);
    expect(set[COOKIES.adminAccess]!.options).toMatchObject({
      httpOnly: true,
      sameSite: 'strict',
      path: '/api/v1/platform',
    });
    expect(set[COOKIES.adminRefresh]!.options).toMatchObject({
      httpOnly: true,
      sameSite: 'strict',
      path: '/api/v1/platform/auth',
    });
    expect(set[COOKIES.access]).toBeUndefined();
  });

  it('logout clears the same cookies with matching paths', () => {
    const { response, cleared } = fakeResponse();
    clearSessionCookies(response, config, 'tenant');
    expect(cleared[COOKIES.access]).toMatchObject({ path: '/api' });
    expect(cleared[COOKIES.refresh]).toMatchObject({ path: '/api/v1/auth' });
  });

  it('the CSRF cookie is readable by the page (not httpOnly) but SameSite=Strict', () => {
    const { response, set } = fakeResponse();
    setCsrfCookie(response, config, 'token');
    expect(set[COOKIES.csrf]!.options).toMatchObject({
      httpOnly: false,
      secure: true,
      sameSite: 'strict',
      path: '/',
    });
  });
});

describe('token helpers', () => {
  it('generate 256-bit URL-safe tokens that never repeat', () => {
    const tokens = new Set(Array.from({ length: 100 }, generateToken));
    expect(tokens.size).toBe(100);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hash with SHA-256 and compare in constant time', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(safeEqual('same', 'same')).toBe(true);
    expect(safeEqual('same', 'diff')).toBe(false);
    expect(safeEqual('short', 'longer value')).toBe(false);
  });
});
