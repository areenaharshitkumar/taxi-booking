'use client';

import type { HealthResponse } from '@taxi/shared';
import { useEffect, useState } from 'react';
import { en } from '@/messages/en';

type Status = 'checking' | 'online' | 'offline';

const t = en.apiStatus;

/** Calls GET /health on the API from the browser and shows whether it answers. */
export function ApiStatus({ apiUrl }: { apiUrl: string }) {
  const [status, setStatus] = useState<Status>('checking');

  useEffect(() => {
    let cancelled = false; // true once this component no longer needs the result
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    fetch(`${apiUrl}/health`, { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        const body = (await response.json()) as Partial<HealthResponse>;
        if (!cancelled) setStatus(response.ok && body.status === 'ok' ? 'online' : 'offline');
      })
      .catch(() => {
        // Network error, timeout or invalid JSON: the API is not usable, so say so clearly.
        if (!cancelled) setStatus('offline');
      })
      .finally(() => clearTimeout(timeout));

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [apiUrl]);

  const tone = status === 'online' ? 'bg-ok' : status === 'offline' ? 'bg-warn' : 'bg-ink-muted';

  return (
    <div
      className="flex items-center gap-3 rounded-card bg-surface-raised p-4 shadow-sm"
      role="status"
      aria-live="polite"
    >
      <span aria-hidden="true" className={`size-3 shrink-0 rounded-full ${tone}`} />
      <span className="font-medium">{t.label}:</span>
      <span className="text-ink-muted">{t[status]}</span>
    </div>
  );
}
