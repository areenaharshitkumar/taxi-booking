'use client';

import type { SubscriptionStatus } from '@taxi/shared';
import { Alert, Badge } from '@/components/ui';
import type { ApiError } from '@/lib/api-client';
import { en } from '@/messages/en';

const t = en.admin;

/** The API's message (safe to show) for a failed action. */
export function ErrorNote({ error }: { error: ApiError | undefined }) {
  if (!error) return null;
  const fields = Object.entries(error.fieldErrors());
  return (
    <Alert tone="danger">
      <p>{error.message}</p>
      {fields.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {fields.map(([field, message]) => (
            <li key={field}>
              <span className="font-semibold">{field}</span>: {message}
            </li>
          ))}
        </ul>
      )}
    </Alert>
  );
}

const SUBSCRIPTION_TONE: Record<
  SubscriptionStatus,
  'ok' | 'brand' | 'warn' | 'danger' | 'neutral'
> = {
  ACTIVE: 'ok',
  TRIAL: 'brand',
  PAST_DUE: 'warn',
  EXPIRED: 'danger',
  CANCELLED: 'neutral',
};

export function SubscriptionBadge({ status }: { status: SubscriptionStatus }) {
  return <Badge tone={SUBSCRIPTION_TONE[status]}>{t.status[status]}</Badge>;
}

export function CompanyBadge({
  status,
  setupComplete,
}: {
  status: 'ACTIVE' | 'SUSPENDED';
  setupComplete: boolean;
}) {
  if (!setupComplete) return <Badge tone="warn">{t.status.setupIncomplete}</Badge>;
  return <Badge tone={status === 'ACTIVE' ? 'ok' : 'danger'}>{t.status[status]}</Badge>;
}

/** Empty text box → null; otherwise the trimmed text. */
export const orNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

/** Empty box → null (no limit); otherwise a whole number. */
export const numberOrNull = (value: string): number | null =>
  value.trim() === '' ? null : Number(value);
