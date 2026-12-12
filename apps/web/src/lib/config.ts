import { DEFAULT_APP_NAME } from '@taxi/shared';

/**
 * Public website settings. NEXT_PUBLIC_* values are built into the browser bundle,
 * so they must never contain secrets.
 */
export const publicConfig = {
  appName: process.env.NEXT_PUBLIC_APP_NAME?.trim() || DEFAULT_APP_NAME,
  apiUrl: (process.env.NEXT_PUBLIC_API_URL?.trim() || 'http://localhost:4000/api/v1').replace(
    /\/+$/,
    '',
  ),
} as const;
