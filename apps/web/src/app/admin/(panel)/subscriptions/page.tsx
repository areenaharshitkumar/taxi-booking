'use client';

import {
  SUBSCRIPTION_STATUSES,
  type SubscriptionStatus,
  type SubscriptionView,
} from '@taxi/shared';
import Link from 'next/link';
import { useState } from 'react';
import { ErrorNote, SubscriptionBadge } from '@/components/admin/bits';
import { Button, Loading, PageHeader, Table, Td } from '@/components/ui';
import { formatDate, formatMoney } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin;

type Row = {
  tenant: { id: string; slug: string; displayName: string; status: 'ACTIVE' | 'SUSPENDED' };
  subscription: SubscriptionView;
};

/** Trials and subscriptions by status: what is due, in grace, or expired (FR-SA-06a). */
export default function SubscriptionsPage() {
  const [statuses, setStatuses] = useState<SubscriptionStatus[]>(['PAST_DUE', 'EXPIRED']);
  const rows = useApi<Row[]>(`/platform/subscriptions?status=${statuses.join(',')}`);

  const toggle = (status: SubscriptionStatus) =>
    setStatuses((current) =>
      current.includes(status) ? current.filter((s) => s !== status) : [...current, status],
    );

  return (
    <>
      <PageHeader title={t.subscriptions.title} intro={t.subscriptions.intro} />
      <div className="mb-4 flex flex-wrap gap-2" role="group">
        {SUBSCRIPTION_STATUSES.map((status) => (
          <Button
            key={status}
            variant={statuses.includes(status) ? 'primary' : 'secondary'}
            aria-pressed={statuses.includes(status)}
            onClick={() => toggle(status)}
          >
            {t.status[status]}
          </Button>
        ))}
      </div>
      <ErrorNote error={rows.error} />
      {!rows.data ? (
        <Loading label={en.common.loading} />
      ) : rows.data.length === 0 ? (
        <p className="text-sm text-ink-muted">{t.dashboard.noAttention}</p>
      ) : (
        <Table
          head={[
            t.companies.name,
            t.companies.subscription,
            t.subscription.plan,
            t.subscription.price,
            t.subscription.trialEnds,
            t.subscription.period,
            t.subscription.graceEnds,
          ]}
        >
          {rows.data.map((row) => (
            <tr key={row.tenant.id}>
              <Td>
                <Link
                  href={`/companies/${row.tenant.id}`}
                  className="font-semibold text-brand underline-offset-4 hover:underline"
                >
                  {row.tenant.displayName}
                </Link>
              </Td>
              <Td>
                <SubscriptionBadge status={row.subscription.status} />
              </Td>
              <Td>{row.subscription.plan.name}</Td>
              <Td>{formatMoney(row.subscription.price)}</Td>
              <Td>{formatDate(row.subscription.trialEndsOn)}</Td>
              <Td>{formatDate(row.subscription.periodEnd)}</Td>
              <Td>{formatDate(row.subscription.graceEndsOn)}</Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
