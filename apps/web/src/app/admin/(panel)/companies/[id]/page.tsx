'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AuditTable } from '@/components/admin/audit-table';
import { CompanyBadge, ErrorNote, SubscriptionBadge } from '@/components/admin/bits';
import { AccessTab } from '@/components/admin/company/access-tab';
import { OverviewTab } from '@/components/admin/company/overview-tab';
import { SubscriptionTab } from '@/components/admin/company/subscription-tab';
import { SupportTab } from '@/components/admin/company/support-tab';
import type { CompanyDetail } from '@/components/admin/company/types';
import { Loading, PageHeader } from '@/components/ui';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.company;
const TABS = ['overview', 'subscription', 'access', 'support', 'audit'] as const;
type Tab = (typeof TABS)[number];

/** One company: overview, subscription and payments, modules/limits, support, its audit log. */
export default function CompanyPage() {
  const { id } = useParams<{ id: string }>();
  const company = useApi<CompanyDetail>(`/platform/tenants/${id}`);
  const [tab, setTab] = useState<Tab>('overview');

  if (company.error) return <ErrorNote error={company.error} />;
  if (!company.data) return <Loading label={en.common.loading} />;
  const data = company.data;

  return (
    <>
      <Link href="/companies" className="mb-3 inline-block text-sm text-brand">
        ← {en.admin.companies.title}
      </Link>
      <PageHeader
        title={data.displayName}
        intro={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{data.primaryHost}</span>
            <CompanyBadge status={data.status} setupComplete={data.setupComplete} />
            {data.subscription && (
              <>
                <span>{data.subscription.planName}</span>
                <SubscriptionBadge status={data.subscription.status} />
              </>
            )}
          </span>
        }
      />
      <div
        role="tablist"
        aria-label={data.displayName}
        className="mb-6 flex flex-wrap gap-1 border-b border-line"
      >
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-brand ${
              tab === key
                ? 'border-brand text-brand'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {t.tabs[key]}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'overview' && (
          <OverviewTab key={JSON.stringify(data)} company={data} onChange={company.setData} />
        )}
        {tab === 'subscription' && <SubscriptionTab tenantId={data.id} />}
        {tab === 'access' && <AccessTab tenantId={data.id} />}
        {tab === 'support' && <SupportTab tenantId={data.id} />}
        {tab === 'audit' && <AuditTable path={`/platform/tenants/${data.id}/audit-logs`} />}
      </div>
    </>
  );
}
