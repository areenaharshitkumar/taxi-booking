'use client';

import { SUBSCRIPTION_STATUSES, type TenantListItem } from '@taxi/shared';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { CompanyBadge, ErrorNote, SubscriptionBadge } from '@/components/admin/bits';
import { Button, Loading, PageHeader, Select, Table, Td, TextInput } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.companies;

/** FR-SA-01/02: all companies, searchable. */
export default function CompaniesPage() {
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({ q: '', status: '', subscriptionStatus: '' });
  const query = new URLSearchParams(
    Object.entries(filters).filter(([, value]) => value !== ''),
  ).toString();
  const list = useApi<TenantListItem[]>(`/platform/tenants${query ? `?${query}` : ''}`);

  function search(event: FormEvent) {
    event.preventDefault();
    setFilters((f) => ({ ...f, q: q.trim() }));
  }

  return (
    <>
      <PageHeader
        title={t.title}
        actions={
          <Link
            href="/companies/new"
            className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            {t.new}
          </Link>
        }
      />
      <form onSubmit={search} className="mb-4 flex flex-wrap items-end gap-3">
        <div className="w-64">
          <TextInput
            aria-label={en.common.search}
            placeholder={t.searchPlaceholder}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="w-40">
          <Select
            aria-label={t.status}
            value={filters.status}
            onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
          >
            <option value="">{en.common.all}</option>
            <option value="ACTIVE">{en.admin.status.ACTIVE}</option>
            <option value="SUSPENDED">{en.admin.status.SUSPENDED}</option>
          </Select>
        </div>
        <div className="w-44">
          <Select
            aria-label={t.subscription}
            value={filters.subscriptionStatus}
            onChange={(e) => setFilters((f) => ({ ...f, subscriptionStatus: e.target.value }))}
          >
            <option value="">{en.common.all}</option>
            {SUBSCRIPTION_STATUSES.map((status) => (
              <option key={status} value={status}>
                {en.admin.status[status]}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" variant="secondary">
          {en.common.search}
        </Button>
      </form>

      <ErrorNote error={list.error} />
      {!list.data ? (
        <Loading label={en.common.loading} />
      ) : list.data.length === 0 ? (
        <p className="text-sm text-ink-muted">{t.empty}</p>
      ) : (
        <Table head={[t.name, t.address, t.status, t.plan, t.subscription, t.nextDate]}>
          {list.data.map((company) => (
            <tr key={company.id}>
              <Td>
                <Link
                  href={`/companies/${company.id}`}
                  className="font-semibold text-brand underline-offset-4 hover:underline"
                >
                  {company.displayName}
                </Link>
              </Td>
              <Td className="font-mono text-xs">{company.primaryHost}</Td>
              <Td>
                <CompanyBadge status={company.status} setupComplete={company.setupComplete} />
              </Td>
              <Td>{company.subscription?.planName ?? en.common.none}</Td>
              <Td>
                {company.subscription ? (
                  <SubscriptionBadge status={company.subscription.status} />
                ) : (
                  en.common.none
                )}
              </Td>
              <Td>{formatDate(company.subscription?.nextDate)}</Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
