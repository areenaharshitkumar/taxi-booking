'use client';

import type { CustomerListView, CustomerView } from '@taxi/shared';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { CustomerBadges } from '@/components/manage/customer-badges';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import {
  Alert,
  Button,
  Card,
  Field,
  Loading,
  PageHeader,
  Table,
  Td,
  TextInput,
} from '@/components/ui';
import { get, post } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.customers;
const PAGE_SIZE = 20;

function AddCustomer({ onAdded }: { onAdded: () => void }) {
  const action = useAction();
  const [duplicates, setDuplicates] = useState<string>();
  const { form, setForm, bind } = useFields({ name: '', mobile: '', email: '', notes: '' });
  const errors = fieldErrorsOf(action.error);

  async function checkMobile() {
    setDuplicates(undefined);
    if (form.mobile.replace(/\D/g, '').length < 10) return;
    const matches = await get<CustomerView[]>(
      `/customers/lookup?mobile=${encodeURIComponent(form.mobile)}`,
    ).catch(() => []);
    if (matches.length > 0) setDuplicates(matches.map((m) => m.name).join(', '));
  }

  async function submit() {
    const result = await action.run(() =>
      post<CustomerView>('/customers', {
        name: form.name,
        mobile: form.mobile,
        email: orNull(form.email),
        notes: orNull(form.notes),
      }),
    );
    if (result) {
      setForm({ name: '', mobile: '', email: '', notes: '' });
      setDuplicates(undefined);
      onAdded();
    }
  }

  return (
    <Card title={t.add}>
      <SaveForm
        onSubmit={() => void submit()}
        error={action.error}
        busy={action.busy}
        submitLabel={t.add}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Field label={t.name} htmlFor="name" error={errors.name}>
          <TextInput required maxLength={100} {...bind('name')} />
        </Field>
        <Field label={t.mobile} htmlFor="mobile" error={errors.mobile}>
          <TextInput type="tel" required {...bind('mobile')} onBlur={() => void checkMobile()} />
        </Field>
        <Field label={t.email} htmlFor="email" error={errors.email}>
          <TextInput type="email" {...bind('email')} />
        </Field>
        <Field label={t.notes} htmlFor="notes" error={errors.notes}>
          <TextInput maxLength={1000} {...bind('notes')} />
        </Field>
        {duplicates && (
          <div className="sm:col-span-2">
            <Alert tone="warn">{t.duplicate(duplicates)}</Alert>
          </div>
        )}
      </SaveForm>
    </Card>
  );
}

/** FR-OWN-05: list and search customers; staff add phone customers. */
export default function CustomersPage() {
  const { can } = useManage();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (query) params.set('q', query);
  const list = useApi<CustomerListView>(`/customers?${params.toString()}`);
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / PAGE_SIZE)) : 1;

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setQuery(search.trim().length >= 2 ? search.trim() : '');
  }

  return (
    <Needs permission="customer.read" module="customers">
      <PageHeader title={t.title} />
      <div className="grid gap-6">
        <form className="flex max-w-xl gap-3" onSubmit={submitSearch}>
          <TextInput
            aria-label={t.search}
            placeholder={t.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button type="submit" variant="secondary">
            {en.common.search}
          </Button>
        </form>
        <ErrorNote error={list.error} />
        {!list.data ? (
          <Loading label={en.common.loading} />
        ) : list.data.customers.length === 0 ? (
          <p className="text-sm text-ink-muted">{t.empty}</p>
        ) : (
          <>
            <Table head={[t.name, t.mobile, t.email, '', t.created]}>
              {list.data.customers.map((customer) => (
                <tr key={customer.id}>
                  <Td>
                    <Link
                      href={`/manage/customers/${customer.id}`}
                      className="font-medium text-brand underline underline-offset-4"
                    >
                      {customer.name}
                    </Link>
                  </Td>
                  <Td>{customer.mobile ?? en.common.none}</Td>
                  <Td>{customer.email ?? en.common.none}</Td>
                  <Td>
                    <CustomerBadges customer={customer} />
                  </Td>
                  <Td className="whitespace-nowrap">{formatDateTime(customer.createdAt)}</Td>
                </tr>
              ))}
            </Table>
            <div className="flex items-center gap-3 text-sm">
              <Button
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                {t.previous}
              </Button>
              <span>{t.pageOf(page, pages)}</span>
              <Button
                variant="secondary"
                disabled={page >= pages}
                onClick={() => setPage((p) => p + 1)}
              >
                {t.next}
              </Button>
            </div>
          </>
        )}
        {can('customer.manage') && (
          <div className="max-w-3xl">
            <AddCustomer onAdded={list.reload} />
          </div>
        )}
      </div>
    </Needs>
  );
}
