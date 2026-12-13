'use client';

import type { PlanView } from '@taxi/shared';
import Link from 'next/link';
import { ErrorNote } from '@/components/admin/bits';
import { Badge, Loading, PageHeader, Table, Td } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.plans;

/** FR-SA-03: plans with prices, limits, modules and how many companies use them. */
export default function PlansPage() {
  const plans = useApi<PlanView[]>('/platform/plans');
  return (
    <>
      <PageHeader
        title={t.title}
        intro={t.intro}
        actions={
          <Link
            href="/plans/new"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink"
          >
            {t.new}
          </Link>
        }
      />
      <ErrorNote error={plans.error} />
      {!plans.data ? (
        <Loading label={en.common.loading} />
      ) : (
        <Table
          head={[t.name, t.monthly, t.yearly, en.admin.access.limits, t.modules, t.companies, '']}
        >
          {plans.data.map((plan) => (
            <tr key={plan.id}>
              <Td>
                <Link
                  href={`/plans/${plan.id}`}
                  className="font-semibold text-brand underline-offset-4 hover:underline"
                >
                  {plan.name}
                </Link>
                {plan.description && <p className="text-xs text-ink-muted">{plan.description}</p>}
              </Td>
              <Td>{formatMoney(plan.priceMonthly)}</Td>
              <Td>{formatMoney(plan.priceYearly)}</Td>
              <Td className="text-xs whitespace-nowrap">
                {(['VEHICLES', 'DRIVERS', 'STAFF'] as const)
                  .map(
                    (key) => `${en.admin.limit[key]}: ${plan.limits[key] ?? en.common.unlimited}`,
                  )
                  .join(' · ')}
              </Td>
              <Td className="text-xs">{plan.modules.join(', ')}</Td>
              <Td>{plan.tenantCount}</Td>
              <Td>
                <Badge tone={plan.isActive ? 'ok' : 'neutral'}>
                  {plan.isActive ? t.active : t.inactive}
                </Badge>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
