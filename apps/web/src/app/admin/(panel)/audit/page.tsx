'use client';

import type { TenantListItem } from '@taxi/shared';
import { type FormEvent, useState } from 'react';
import { AuditTable } from '@/components/admin/audit-table';
import { Button, Field, PageHeader, Select, TextInput } from '@/components/ui';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.audit;

/**
 * FR-SA-08: platform actions, or the log of ONE company. The API never mixes several companies' entries.
 */
export default function AuditPage() {
  const companies = useApi<TenantListItem[]>('/platform/tenants');
  const [form, setForm] = useState({
    scope: 'platform',
    tenantId: '',
    action: '',
    from: '',
    to: '',
  });
  const [applied, setApplied] = useState(form);

  const params = new URLSearchParams();
  params.set('scope', applied.scope);
  if (applied.scope === 'tenant' && applied.tenantId) params.set('tenantId', applied.tenantId);
  for (const key of ['action', 'from', 'to'] as const) {
    if (applied[key].trim()) params.set(key, applied[key].trim());
  }
  const ready = applied.scope === 'platform' || applied.tenantId !== '';

  function submit(event: FormEvent) {
    event.preventDefault();
    setApplied(form);
  }

  return (
    <>
      <PageHeader title={t.title} />
      <form onSubmit={submit} className="mb-6 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Field label={t.scope} htmlFor="scope">
          <Select
            id="scope"
            value={form.scope}
            onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))}
          >
            <option value="platform">{t.platform}</option>
            <option value="tenant">{t.company}</option>
          </Select>
        </Field>
        {form.scope === 'tenant' && (
          <Field label={t.company} htmlFor="tenantId">
            <Select
              id="tenantId"
              value={form.tenantId}
              onChange={(e) => setForm((f) => ({ ...f, tenantId: e.target.value }))}
            >
              <option value="">{t.chooseCompany}</option>
              {(companies.data ?? []).map((company) => (
                <option key={company.id} value={company.id}>
                  {company.displayName}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t.action} htmlFor="action">
          <TextInput
            id="action"
            placeholder="auth."
            value={form.action}
            onChange={(e) => setForm((f) => ({ ...f, action: e.target.value }))}
          />
        </Field>
        <Field label={t.from} htmlFor="from">
          <TextInput
            id="from"
            type="date"
            value={form.from}
            onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))}
          />
        </Field>
        <Field label={t.to} htmlFor="to">
          <TextInput
            id="to"
            type="date"
            value={form.to}
            onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))}
          />
        </Field>
        <div className="flex items-end">
          <Button type="submit" variant="secondary">
            {en.common.search}
          </Button>
        </div>
      </form>
      {ready ? (
        <AuditTable path={`/platform/audit-logs?${params.toString()}`} />
      ) : (
        <p className="text-sm text-ink-muted">{t.chooseCompany}</p>
      )}
    </>
  );
}
