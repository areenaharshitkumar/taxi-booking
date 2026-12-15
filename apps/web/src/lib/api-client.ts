'use client';

import type { ApiErrorBody, ErrorCode } from '@taxi/shared';

/**
 * Browser calls to the API on the SAME origin (/api/v1/...): the host of the page decides who the API talks
 * to (admin.localhost → Super Admin). Cookies are httpOnly; the CSRF token comes from GET /auth/csrf and is
 * sent back in X-CSRF-Token on every change (double submit, 07 §6).
 */
export const API_BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Field messages of a VALIDATION_FAILED answer: { fieldName: message }. */
  fieldErrors(): Record<string, string> {
    const fields = (this.details?.fields ?? []) as { field: string; message: string }[];
    return Object.fromEntries(fields.map((f) => [f.field, f.message]));
  }
}

let csrfToken: string | null = null;

/** Login steps and the session calls themselves never trigger a refresh. */
const NO_REFRESH =
  /^\/(platform\/)?auth\/(login|totp|refresh|logout|csrf|register|verify-email|forgot-password|reset-password|accept-invite)/;

async function ensureCsrf(): Promise<string> {
  if (csrfToken) return csrfToken;
  const body = (await raw('GET', '/auth/csrf')) as { data: { csrfToken: string } };
  csrfToken = body.data.csrfToken;
  return csrfToken;
}

async function raw(method: string, path: string, body?: unknown): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const isForm = body instanceof FormData;
  if (method !== 'GET') {
    headers['X-CSRF-Token'] = await ensureCsrf();
    // A FormData upload sets its own multipart Content-Type (with the boundary).
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  }
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'The server cannot be reached. Is "npm run dev" running?',
    );
  }
  if (response.status === 204) return null;
  const json = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const error = (json as Partial<ApiErrorBody> | null)?.error;
    throw new ApiError(
      response.status,
      error?.code ?? 'INTERNAL_ERROR',
      error?.message ?? 'Something went wrong. Please try again.',
      error?.details,
    );
  }
  return json;
}

/**
 * One API call. A call that answers 401 (access token expired after 15 minutes) refreshes the session once
 * and retries: Super Admin calls with the Super Admin session, company calls with the company session.
 * A CSRF_INVALID answer gets a new token once and retries.
 */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  try {
    return ((await raw(method, path, body)) as { data: T } | null)?.data as T;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === 'CSRF_INVALID') {
      csrfToken = null;
      return ((await raw(method, path, body)) as { data: T } | null)?.data as T;
    }
    if (error.status === 401 && !NO_REFRESH.test(path)) {
      await raw('POST', path.startsWith('/platform/') ? '/platform/auth/refresh' : '/auth/refresh');
      return ((await raw(method, path, body)) as { data: T } | null)?.data as T;
    }
    throw error;
  }
}

export const get = <T>(path: string) => api<T>('GET', path);
export const post = <T>(path: string, body?: unknown) => api<T>('POST', path, body ?? {});
export const patch = <T>(path: string, body: unknown) => api<T>('PATCH', path, body);
export const put = <T>(path: string, body: unknown) => api<T>('PUT', path, body);
export const del = <T>(path: string) => api<T>('DELETE', path);
/** Uploads one file as multipart/form-data in the field "file". */
export const upload = <T>(path: string, file: File) => {
  const form = new FormData();
  form.append('file', file);
  return api<T>('POST', path, form);
};

/** Forget the CSRF token (after logout the API issues a new one). */
export function resetCsrf(): void {
  csrfToken = null;
}
