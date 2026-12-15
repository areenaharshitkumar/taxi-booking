'use client';

import {
  type EffectiveAccess,
  MODULES,
  type ModuleKey,
  type PaymentView,
  PLAN_LIMIT_KEYS,
  type SubscriptionView,
  type SupportSessionView,
} from '@taxi/shared';
import { ErrorNote, SubscriptionBadge } from '@/components/admin/bits';
import { Needs } from '@/components/manage/manage-shell';
import { Badge, Card, Details, Loading, PageHeader, Table, Td } from '@/components/ui';
import { formatDate, formatDateTime, formatMoney } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.plan;

interface PlanResponse {
  subscription: SubscriptionView | null;
  plan: { name: string; description: string | null } | null;
  access: EffectiveAccess;
  payments: PaymentView[];
}

function SupportAccess() {
  const sessions = useApi<SupportSessionView[]>('/tenant/support-access');
  return (
    <Card title={t.support}>
      <ErrorNote error={sessions.error} />
      {!sessions.data ? (
        <Loading label={en.common.loading} />
      ) : sessions.data.length === 0 ? (
        <p className="text-sm text-ink-muted">{t.supportEmpty}</p>
      ) : (
        <Table
          head={[
            en.admin.support.admin,
            en.common.reason,
            en.admin.support.started,
            en.admin.support.ended,
          ]}
        >
          {sessions.data.map((s) => (
            <tr key={s.id}>
              <Td>{s.adminName}</Td>
              <Td>{s.reason}</Td>
              <Td className="whitespace-nowrap">{formatDateTime(s.startedAt)}</Td>
              <Td className="whitespace-nowrap">
                {s.active ? (
                  <Badge tone="warn">{en.admin.support.active(formatDateTime(s.expiresAt))}</Badge>
                ) : (
                  formatDateTime(s.endedAt ?? s.expiresAt)
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

/** The company's own plan, limits and payments to the platform, and every support access (ADR-0014). */
export default function PlanPage() {
  const plan = useApi<PlanResponse>('/tenant/subscription');
  const data = plan.data;
  return (
    <Needs permission="subscription.read">
      <PageHeader title={t.title} />
      <ErrorNote error={plan.error} />
      {!data ? (
        <Loading label={en.common.loading} />
      ) : (
        <div className="grid max-w-4xl gap-6">
          <Card title={t.plan}>
            {!data.subscription ? (
              <p className="text-sm text-ink-muted">{t.noPlan}</p>
            ) : (
              <div className="space-y-4">
                <Details
                  items={[
                    [t.plan, data.plan?.name ?? en.common.none],
                    [t.status, <SubscriptionBadge key="s" status={data.subscription.status} />],
                    [t.trialEnds, formatDate(data.subscription.trialEndsOn)],
                    [t.periodEnds, formatDate(data.subscription.periodEnd)],
                    [
                      t.limits,
                      PLAN_LIMIT_KEYS.map(
                        (key) =>
                          `${en.admin.limit[key]}: ${data.access.limits[key].max ?? en.common.unlimited}`,
                      ).join(' · '),
                    ],
                  ]}
                />
                <div>
                  <p className="mb-2 text-sm font-medium">{t.modules}</p>
                  <div className="flex flex-wrap gap-2">
                    {(Object.keys(MODULES) as ModuleKey[]).map((key) => (
                      <Badge key={key} tone={data.access.modules[key].enabled ? 'ok' : 'neutral'}>
                        {en.manage.modules[key]}
                        {!data.access.modules[key].enabled && ` · ${en.manage.notInPlan}`}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </Card>
          {data.payments.length > 0 && (
            <Card title={t.payments}>
              <Table
                head={[
                  en.admin.subscription.paidOn,
                  en.admin.subscription.amount,
                  en.admin.subscription.method,
                ]}
              >
                {data.payments.map((p) => (
                  <tr key={p.id}>
                    <Td>{formatDate(p.paidOn)}</Td>
                    <Td>{formatMoney(p.amount)}</Td>
                    <Td>{en.admin.method[p.method]}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          )}
          <SupportAccess />
        </div>
      )}
    </Needs>
  );
}
