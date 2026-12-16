'use client';

import type { ChecklistStepKey, DashboardView, SetupChecklistView } from '@taxi/shared';
import Link from 'next/link';
import { ErrorNote, SubscriptionBadge } from '@/components/admin/bits';
import { Needs, useManage } from '@/components/manage/manage-shell';
import { Alert, Badge, Card, Loading, PageHeader } from '@/components/ui';
import { formatDate, formatDateTime } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.dashboard;

/** Where each checklist step is done. */
const STEP_LINKS: Partial<Record<ChecklistStepKey, string>> = {
  profile: '/manage/profile',
  logo: '/manage/branding',
  payment: '/manage/website',
  pages: '/manage/pages',
  booking: '/manage/booking',
  staff: '/manage/staff',
  categories: '/manage/categories',
  vehicles: '/manage/vehicles',
  drivers: '/manage/drivers',
  pricing: '/manage/pricing',
  routes: '/manage/routes',
};

function Tile({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <p className="text-xs font-semibold tracking-wide text-ink-muted uppercase">{title}</p>
      <div className="mt-2 space-y-1">{children}</div>
    </Card>
  );
}

function Checklist() {
  const checklist = useApi<SetupChecklistView>('/tenant/setup-checklist');
  if (checklist.error) return <ErrorNote error={checklist.error} />;
  if (!checklist.data) return <Loading label={en.common.loading} />;
  const { steps, doneCount, totalCount, complete } = checklist.data;
  return (
    <Card
      title={t.checklist}
      actions={
        <Badge tone={complete ? 'ok' : 'brand'}>{t.checklistProgress(doneCount, totalCount)}</Badge>
      }
    >
      {complete && (
        <div className="mb-4">
          <Alert tone="ok">{t.checklistDone}</Alert>
        </div>
      )}
      <ol className="space-y-2">
        {steps.map((step, index) => {
          const link = STEP_LINKS[step.key];
          const later = step.availableInPhase !== null;
          return (
            <li
              key={step.key}
              className={`flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-sm ${
                later ? 'opacity-60' : ''
              }`}
            >
              <span className="flex items-center gap-3">
                <span
                  aria-hidden
                  className={`flex size-6 items-center justify-center rounded-full text-xs font-bold ${
                    step.done ? 'bg-ok text-white' : 'bg-surface-sunken text-ink-muted'
                  }`}
                >
                  {step.done ? '✓' : index + 1}
                </span>
                <span className={step.done ? 'line-through decoration-ink-muted/50' : ''}>
                  {t.steps[step.key]}
                </span>
                {step.optional && <Badge>{t.optional}</Badge>}
                {later && <Badge>{t.comingIn(step.availableInPhase!)}</Badge>}
              </span>
              {link && !step.done && (
                <Link href={link} className="font-semibold text-brand underline underline-offset-4">
                  {t.open}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** Company dashboard: tiles (each only if the user may see it) and the setup checklist. */
export default function DashboardPage() {
  const { me, can } = useManage();
  const dashboard = useApi<DashboardView>('/tenant/dashboard');

  return (
    <Needs permission="dashboard.read">
      <PageHeader title={t.title} intro={t.welcome(me.user.name)} />
      {dashboard.error && <ErrorNote error={dashboard.error} />}
      {!dashboard.data ? (
        !dashboard.error && <Loading label={en.common.loading} />
      ) : (
        <div className="space-y-6">
          {dashboard.data.supportSession && (
            <Alert tone="warn">
              <p className="font-semibold">
                {t.support(
                  dashboard.data.supportSession.adminName,
                  formatDateTime(dashboard.data.supportSession.expiresAt),
                )}
              </p>
              <p>
                {t.supportReason}: {dashboard.data.supportSession.reason}
              </p>
            </Alert>
          )}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {dashboard.data.plan && (
              <Tile title={t.plan}>
                <p className="text-lg font-bold">{dashboard.data.plan.name ?? en.common.none}</p>
                {dashboard.data.plan.status && (
                  <SubscriptionBadge
                    status={
                      dashboard.data.plan.status as Parameters<
                        typeof SubscriptionBadge
                      >[0]['status']
                    }
                  />
                )}
                {dashboard.data.plan.trialDaysLeft !== null ? (
                  <p className="text-sm text-ink-muted">
                    {t.trialLeft(dashboard.data.plan.trialDaysLeft)}
                  </p>
                ) : (
                  dashboard.data.plan.nextDate && (
                    <p className="text-sm text-ink-muted">
                      {t.nextDate}: {formatDate(dashboard.data.plan.nextDate)}
                    </p>
                  )
                )}
              </Tile>
            )}
            {dashboard.data.staff && (
              <Tile title={t.staff}>
                <p className="text-lg font-bold">
                  {t.staffUsed(dashboard.data.staff.used, dashboard.data.staff.max)}
                </p>
              </Tile>
            )}
            {dashboard.data.customers && (
              <Tile title={t.customers}>
                <p className="text-lg font-bold">{dashboard.data.customers.total}</p>
                <p className="text-sm text-ink-muted">
                  {t.customersNew(dashboard.data.customers.newThisMonth)}
                </p>
              </Tile>
            )}
            {dashboard.data.vehicles && (
              <Tile title={t.vehicles}>
                <p className="text-lg font-bold">
                  {t.used(dashboard.data.vehicles.used, dashboard.data.vehicles.max)}
                </p>
                {dashboard.data.vehicles.maintenance > 0 && (
                  <p className="text-sm text-ink-muted">
                    {t.maintenance(dashboard.data.vehicles.maintenance)}
                  </p>
                )}
              </Tile>
            )}
            {dashboard.data.drivers && (
              <Tile title={t.drivers}>
                <p className="text-lg font-bold">
                  {t.used(dashboard.data.drivers.used, dashboard.data.drivers.max)}
                </p>
                {dashboard.data.drivers.onLeaveToday > 0 && (
                  <p className="text-sm text-ink-muted">
                    {t.awayToday(dashboard.data.drivers.onLeaveToday)}
                  </p>
                )}
              </Tile>
            )}
            {dashboard.data.documents && (
              <Tile title={t.documents}>
                {dashboard.data.documents.expired > 0 ? (
                  <Badge tone="danger">{t.expired(dashboard.data.documents.expired)}</Badge>
                ) : null}
                <p className="text-sm text-ink-muted">
                  {t.expiringSoon(dashboard.data.documents.expiringSoon)}
                </p>
                {dashboard.data.documents.expired + dashboard.data.documents.expiringSoon > 0 && (
                  <Link
                    href="/manage/expiring"
                    className="text-sm font-semibold text-brand underline underline-offset-4"
                  >
                    {t.seeList}
                  </Link>
                )}
              </Tile>
            )}
            <Tile title={t.bookings}>
              <p className="text-sm text-ink-muted">{t.bookingsLater}</p>
            </Tile>
          </div>
          {can('company.read') && <Checklist />}
        </div>
      )}
    </Needs>
  );
}
