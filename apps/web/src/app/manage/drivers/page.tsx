'use client';

import {
  DRIVER_STATUSES,
  type DriverListView,
  type DriverStatus,
  type DriverView,
} from '@taxi/shared';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { DriverStatusBadge, ExpiryBadge } from '@/components/manage/fleet-badges';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Loading,
  PageHeader,
  Select,
  Table,
  Td,
  TextInput,
} from '@/components/ui';
import { post } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.drivers;

function AddDriver({ onAdded }: { onAdded: () => void }) {
  const action = useAction();
  const empty = {
    name: '',
    mobile: '',
    altMobile: '',
    address: '',
    licenceNo: '',
    licenceExpiry: '',
    joiningDate: '',
  };
  const { form, setForm, bind } = useFields(empty);
  const [status, setStatus] = useState<DriverStatus>('ACTIVE');
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    const result = await action.run(() =>
      post<DriverView>('/drivers', {
        name: form.name,
        mobile: form.mobile,
        altMobile: orNull(form.altMobile),
        address: orNull(form.address),
        licenceNo: form.licenceNo,
        licenceExpiry: form.licenceExpiry,
        joiningDate: orNull(form.joiningDate),
        status,
      }),
    );
    if (result) {
      setForm(empty);
      setStatus('ACTIVE');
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
          <TextInput type="tel" required {...bind('mobile')} />
        </Field>
        <Field label={t.licenceNo} htmlFor="licenceNo" error={errors.licenceNo}>
          <TextInput required maxLength={30} {...bind('licenceNo')} />
        </Field>
        <Field label={t.licenceExpiry} htmlFor="licenceExpiry" error={errors.licenceExpiry}>
          <TextInput type="date" required {...bind('licenceExpiry')} />
        </Field>
        <Field label={t.altMobile} htmlFor="altMobile" error={errors.altMobile}>
          <TextInput type="tel" {...bind('altMobile')} />
        </Field>
        <Field label={t.joiningDate} htmlFor="joiningDate" error={errors.joiningDate}>
          <TextInput type="date" {...bind('joiningDate')} />
        </Field>
        <Field label={t.address} htmlFor="address" error={errors.address}>
          <TextInput maxLength={300} {...bind('address')} />
        </Field>
        <Field label={t.status} htmlFor="status">
          <Select
            id="status"
            value={status}
            onChange={(e) => setStatus(e.target.value as DriverStatus)}
          >
            {DRIVER_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t.statuses[value]}
              </option>
            ))}
          </Select>
        </Field>
      </SaveForm>
    </Card>
  );
}

/** FR-DRV-01: the company's drivers, with search, status filter and the plan's driver limit. */
export default function DriversPage() {
  const { can } = useManage();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<DriverStatus | ''>('');
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (status) params.set('status', status);
  const list = useApi<DriverListView>(`/drivers?${params.toString()}`);
  const limit = list.data?.limit;
  const full = limit && limit.max !== null && limit.used >= limit.max;

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setQuery(search.trim());
  }

  return (
    <Needs permission="driver.read" module="fleet">
      <PageHeader
        title={t.title}
        intro={t.intro}
        actions={
          limit && <Badge tone={full ? 'warn' : 'brand'}>{t.limit(limit.used, limit.max)}</Badge>
        }
      />
      <div className="grid gap-6">
        <form className="flex flex-wrap gap-3" onSubmit={submitSearch}>
          <div className="w-full max-w-xs">
            <TextInput
              aria-label={t.search}
              placeholder={t.search}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            aria-label={t.status}
            className="w-auto"
            value={status}
            onChange={(e) => setStatus(e.target.value as DriverStatus | '')}
          >
            <option value="">{t.allStatuses}</option>
            {DRIVER_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t.statuses[value]}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="secondary">
            {en.common.search}
          </Button>
        </form>
        <ErrorNote error={list.error} />
        {!list.data ? (
          !list.error && <Loading label={en.common.loading} />
        ) : list.data.drivers.length === 0 ? (
          <p className="text-sm text-ink-muted">{t.empty}</p>
        ) : (
          <Table head={[t.name, t.mobile, t.licence, t.status, t.login]}>
            {list.data.drivers.map((driver) => (
              <tr key={driver.id}>
                <Td>
                  <Link
                    href={`/manage/drivers/${driver.id}`}
                    className="font-medium text-brand underline underline-offset-4"
                  >
                    {driver.name}
                  </Link>
                </Td>
                <Td>{driver.mobile}</Td>
                <Td>
                  <p className="text-xs text-ink-muted">{formatDate(driver.licenceExpiry)}</p>
                  {driver.licenceState !== 'OK' && <ExpiryBadge state={driver.licenceState} />}
                </Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    <DriverStatusBadge status={driver.status} />
                    {driver.onLeaveToday && <Badge tone="warn">{t.awayToday}</Badge>}
                  </span>
                </Td>
                <Td>{driver.login ? t.loginStatuses[driver.login.status] : t.noLogin}</Td>
              </tr>
            ))}
          </Table>
        )}
        {can('driver.manage') && (
          <div className="max-w-3xl space-y-3">
            {full && <Alert tone="warn">{t.limitFull}</Alert>}
            <AddDriver onAdded={list.reload} />
          </div>
        )}
      </div>
    </Needs>
  );
}
