'use client';

import type { DriverPortalProfile, DriverTripsView } from '@taxi/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { DriverStatusBadge, ExpiryBadge } from '@/components/manage/fleet-badges';
import { Alert, Button, Card, Details, Loading } from '@/components/ui';
import { post, resetCsrf } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.driverArea;

function Trips() {
  const [scope, setScope] = useState<'upcoming' | 'history'>('upcoming');
  const trips = useApi<DriverTripsView>(`/driver/trips?scope=${scope}`);
  return (
    <Card title={t.trips}>
      <div className="space-y-4">
        <div className="flex gap-2" role="tablist" aria-label={t.trips}>
          {(['upcoming', 'history'] as const).map((value) => (
            <Button
              key={value}
              role="tab"
              aria-selected={scope === value}
              variant={scope === value ? 'primary' : 'secondary'}
              className="flex-1"
              onClick={() => setScope(value)}
            >
              {value === 'upcoming' ? t.upcoming : t.history}
            </Button>
          ))}
        </div>
        <ErrorNote error={trips.error} />
        {!trips.data ? (
          !trips.error && <Loading label={en.common.loading} />
        ) : (
          <p className="text-sm text-ink-muted">{t.tripsLater}</p>
        )}
      </div>
    </Card>
  );
}

/**
 * The driver's own page (06 §11.4): their trips (from Phase 9) and their details. The API only ever answers
 * with the driver linked to this login; there is no driver id anywhere in the page.
 */
export default function DriverAreaPage() {
  const router = useRouter();
  const me = useApi<DriverPortalProfile>('/driver/me');
  const status = me.error?.status;

  useEffect(() => {
    if (status === 401) router.replace('/login');
  }, [status, router]);

  async function logout() {
    await post('/auth/logout').catch(() => undefined);
    resetCsrf();
    router.replace('/login');
  }

  let problem: React.ReactNode = null;
  if (me.error && status !== 401) {
    if (status === 404) problem = <Alert tone="warn">{t.notLinked}</Alert>;
    else if (me.error.code === 'MODULE_NOT_IN_PLAN')
      problem = <Alert tone="warn">{t.notInPlan}</Alert>;
    else if (me.error.code === 'FORBIDDEN')
      problem = (
        <Alert tone="neutral">
          {t.staffHere}{' '}
          <Link href="/manage" className="font-semibold underline">
            {t.toDashboard}
          </Link>
        </Alert>
      );
    else problem = <ErrorNote error={me.error} />;
  }

  return (
    <main className="mx-auto flex max-w-lg flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-wide text-ink-muted uppercase">
            {me.data ? `${me.data.company} · ${t.brand}` : t.brand}
          </p>
          {me.data && <h1 className="text-xl font-bold">{t.title(me.data.name)}</h1>}
        </div>
        <Button variant="secondary" onClick={() => void logout()}>
          {t.logout}
        </Button>
      </header>
      {problem}
      {!me.data ? (
        !me.error && <Loading label={en.common.loading} />
      ) : (
        <>
          <Trips />
          <Card title={t.profile}>
            <Details
              items={[
                [t.mobile, me.data.mobile],
                [
                  t.licence,
                  <span key="licence" className="flex flex-wrap items-center gap-2">
                    {formatDate(me.data.licenceExpiry)}
                    {me.data.licenceState !== 'OK' && <ExpiryBadge state={me.data.licenceState} />}
                  </span>,
                ],
                [t.status, <DriverStatusBadge key="status" status={me.data.status} />],
              ]}
            />
          </Card>
          <Card title={t.leave}>
            {me.data.upcomingLeave.length === 0 ? (
              <p className="text-sm text-ink-muted">{t.noLeave}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {me.data.upcomingLeave.map((entry) => (
                  <li key={entry.id} className="rounded-lg border border-line px-3 py-2">
                    {formatDate(entry.fromDate)} – {formatDate(entry.toDate)}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </main>
  );
}
