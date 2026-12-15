'use client';

import type { CustomerView } from '@taxi/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { CustomerBadges } from '@/components/manage/customer-badges';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import { Alert, Button, Card, Field, Loading, PageHeader, TextInput } from '@/components/ui';
import { patch, post } from '@/lib/api-client';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.customers;

function EditForm({
  customer,
  onSaved,
}: {
  customer: CustomerView;
  onSaved: (value: CustomerView) => void;
}) {
  const { can } = useManage();
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const { form, bind } = useFields({
    name: customer.name,
    mobile: customer.mobile ?? '',
    email: customer.email ?? '',
    notes: customer.notes ?? '',
  });
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      patch<CustomerView>(`/customers/${customer.id}`, {
        name: form.name,
        mobile: orNull(form.mobile),
        ...(customer.registered ? {} : { email: orNull(form.email) }),
        notes: orNull(form.notes),
      }),
    );
    if (result) {
      setSaved(true);
      onSaved(result);
    }
  }

  return (
    <SaveForm
      onSubmit={() => void submit()}
      error={action.error}
      busy={action.busy}
      saved={saved}
      disabled={customer.anonymised || !can('customer.manage')}
    >
      <Field label={t.name} htmlFor="name" error={errors.name}>
        <TextInput required maxLength={100} {...bind('name')} />
      </Field>
      <Field label={t.mobile} htmlFor="mobile" error={errors.mobile}>
        <TextInput type="tel" {...bind('mobile')} />
      </Field>
      <Field
        label={t.email}
        htmlFor="email"
        hint={customer.registered ? t.emailLocked : undefined}
        error={errors.email}
      >
        <TextInput type="email" disabled={customer.registered} {...bind('email')} />
      </Field>
      <Field label={t.notes} htmlFor="notes" error={errors.notes}>
        <TextInput maxLength={1000} {...bind('notes')} />
      </Field>
    </SaveForm>
  );
}

function Anonymise({
  customer,
  onDone,
}: {
  customer: CustomerView;
  onDone: (value: CustomerView) => void;
}) {
  const action = useAction();
  const [reason, setReason] = useState('');

  async function submit() {
    const result = await action.run(() =>
      post<CustomerView>(`/customers/${customer.id}/anonymise`, { reason }),
    );
    if (result) onDone(result);
  }

  return (
    <Card title={t.anonymise}>
      <div className="space-y-3">
        <Alert tone="warn">{t.anonymiseIntro}</Alert>
        <ErrorNote error={action.error} />
        <Field label={t.anonymiseReason} htmlFor="reason">
          <TextInput
            id="reason"
            minLength={5}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Button
          variant="danger"
          disabled={action.busy || reason.trim().length < 5}
          onClick={() => void submit()}
        >
          {t.anonymiseConfirm}
        </Button>
      </div>
    </Card>
  );
}

/** One customer: details, edit, and (Owner only) anonymise on request. */
export default function CustomerPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useManage();
  const customer = useApi<CustomerView>(`/customers/${id}`);
  return (
    <Needs permission="customer.read" module="customers">
      <p className="mb-2 text-sm">
        <Link href="/manage/customers" className="text-brand underline underline-offset-4">
          ← {t.title}
        </Link>
      </p>
      <ErrorNote error={customer.error} />
      {!customer.data ? (
        !customer.error && <Loading label={en.common.loading} />
      ) : (
        <div className="grid max-w-3xl gap-6">
          <PageHeader
            title={customer.data.name}
            actions={<CustomerBadges customer={customer.data} />}
          />
          <Card>
            <EditForm
              key={customer.data.updatedAt}
              customer={customer.data}
              onSaved={customer.setData}
            />
          </Card>
          <Alert tone="neutral">{t.bookingsLater}</Alert>
          {can('customer.anonymise') && !customer.data.anonymised && (
            <Anonymise customer={customer.data} onDone={customer.setData} />
          )}
        </div>
      )}
    </Needs>
  );
}
