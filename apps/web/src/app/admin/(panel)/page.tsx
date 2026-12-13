'use client';

import type { SubscriptionStatus, SubscriptionView } from '@taxi/shared';
import Link from 'next/link';
import { ErrorNote, SubscriptionBadge } from '@/components/admin/bits';
import { Card, Loading, PageHeader, Table, Td } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.dashboard;

interface Summary {
  tenants: { total: number; active: number; suspended: number; setupIncomplete: number };
  subscriptions: Record<SubscriptionStatus, number>;
  trialsEndingWithin7Days: number;
  bookingsThisMonth: number | null;
}

type DueRow = {
  tenant: { id: string; slug: string; displayName: string };
  subscription: SubscriptionView;
};

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div className="rounded-card border border-line bg-surface-raised p-4">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-1 text-3xl font-bold">{value}</p>
      {note && <p className="mt-1 text-xs text-ink-muted">{note}</p>}
    </div>
  );
}

/** FR-SA-10: basic counts and what needs attention (payment due / expired). */
export default function DashboardPage() {
  const summary = useApi<Summary>('/platform/dashboard');
  const due = useApi<DueRow[]>('/platform/subscriptions?status=PAST_DUE,EXPIRED');

  return (
    <>
      <PageHeader title={t.title} />
      <ErrorNote error={summary.error ?? due.error} />
      {!summary.data ? (
        <Loading label={en.common.loading} />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label={t.companies} value={summary.data.tenants.total} />
            <Stat label={t.active} value={summary.data.tenants.active} />
            <Stat label={t.suspended} value={summary.data.tenants.suspended} />
            <Stat label={t.setupIncomplete} value={summary.data.tenants.setupIncomplete} />
            <Stat label={t.trialsEnding} value={summary.data.trialsEndingWithin7Days} />
            {(['TRIAL', 'ACTIVE', 'PAST_DUE', 'EXPIRED'] as const).map((status) => (
              <Stat
                key={status}
                label={`${t.subscriptions}: ${en.admin.status[status]}`}
                value={summary.data!.subscriptions[status]}
              />
            ))}
            <Stat
              label={t.bookings}
              value={summary.data.bookingsThisMonth ?? en.common.none}
              note={summary.data.bookingsThisMonth === null ? t.bookingsLater : undefined}
            />
          </div>

          <Card title={t.attention}>
            {!due.data ? (
              <Loading label={en.common.loading} />
            ) : due.data.length === 0 ? (
              <p className="text-sm text-ink-muted">{t.noAttention}</p>
            ) : (
              <Table
                head={[
                  en.admin.companies.name,
                  en.admin.companies.subscription,
                  en.admin.subscription.graceEnds,
                ]}
              >
                {due.data.map((row) => (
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
                    <Td>{formatDate(row.subscription.graceEndsOn)}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
