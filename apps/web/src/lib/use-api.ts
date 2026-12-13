'use client';

import { useCallback, useEffect, useState } from 'react';
import { ApiError, get } from './api-client';

const asApiError = (reason: unknown): ApiError =>
  reason instanceof ApiError
    ? reason
    : new ApiError(0, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');

/**
 * Loads `path` (GET) when the component appears and whenever `reload()` is called. While reloading, the
 * previous data stays visible. `null` = do not load yet.
 */
export function useApi<T>(path: string | null): {
  data: T | undefined;
  error: ApiError | undefined;
  loading: boolean;
  reload: () => void;
  setData: (value: T) => void;
} {
  const [version, setVersion] = useState(0);
  const key = path === null ? null : `${path}#${version}`;
  const [result, setResult] = useState<{ key: string | null; data?: T; error?: ApiError }>({
    key: null,
  });

  useEffect(() => {
    if (path === null || key === null) return;
    let cancelled = false;
    get<T>(path).then(
      (data) => {
        if (!cancelled) setResult({ key, data });
      },
      (reason: unknown) => {
        if (!cancelled) setResult((previous) => ({ ...previous, key, error: asApiError(reason) }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [path, key]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const setData = useCallback(
    (data: T) => setResult((previous) => ({ ...previous, data, error: undefined })),
    [],
  );
  return {
    data: result.data,
    error: result.key === key ? result.error : undefined,
    loading: key !== null && result.key !== key,
    reload,
    setData,
  };
}

/** Runs an action, keeping its busy state and error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError>();

  const run = useCallback(async <T>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(undefined);
    try {
      return await action();
    } catch (reason) {
      setError(asApiError(reason));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  const clearError = useCallback(() => setError(undefined), []);
  return { busy, error, run, clearError };
}
