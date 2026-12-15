'use client';

import {
  PAYMENT_DISPLAY_MODES,
  type PaymentDetailsView,
  type PaymentDisplayMode,
  type TenantPublicProfile,
} from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import {
  Alert,
  Button,
  Card,
  Details,
  Field,
  Loading,
  PageHeader,
  TextInput,
} from '@/components/ui';
import { del, patch, put } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.website;

function HeroForm({ initial }: { initial: TenantPublicProfile['website'] }) {
  const { can } = useManage();
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const { form, bind } = useFields({
    heroHeading: initial.heroHeading ?? '',
    heroSubtext: initial.heroSubtext ?? '',
  });
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      patch('/tenant/website', {
        heroHeading: orNull(form.heroHeading),
        heroSubtext: orNull(form.heroSubtext),
      }),
    );
    setSaved(result !== undefined);
  }

  return (
    <SaveForm
      onSubmit={() => void submit()}
      error={action.error}
      busy={action.busy}
      saved={saved}
      disabled={!can('website.update')}
    >
      <Field label={t.heroHeading} htmlFor="heroHeading" error={errors.heroHeading}>
        <TextInput maxLength={80} {...bind('heroHeading')} />
      </Field>
      <Field label={t.heroSubtext} htmlFor="heroSubtext" error={errors.heroSubtext}>
        <TextInput maxLength={200} {...bind('heroSubtext')} />
      </Field>
    </SaveForm>
  );
}

/** What a customer will see, from the saved details and the chosen display mode. */
function Preview({ details }: { details: PaymentDetailsView }) {
  const items: [string, string][] = [[t.upiId, details.upiId]];
  if (details.displayMode === 'UPI_AND_BANK' && details.bank) {
    items.push(
      [t.holder, details.bank.accountHolderName],
      [t.accountNumber, details.bank.accountNumber],
      [t.ifsc, details.bank.ifsc],
      [t.bankName, details.bank.bankName],
    );
  }
  return (
    <div className="space-y-2 rounded-lg border border-line bg-surface-sunken p-4">
      <p className="text-xs font-semibold tracking-wide text-ink-muted uppercase">{t.preview}</p>
      <Details items={items} />
      <p className="text-xs text-ink-muted">{t.qrLater}</p>
    </div>
  );
}

function PaymentForm({
  initial,
  onSaved,
}: {
  initial: PaymentDetailsView | null;
  onSaved: (value: PaymentDetailsView | null) => void;
}) {
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const [withBank, setWithBank] = useState(initial?.bank !== null && initial !== null);
  const [mode, setMode] = useState<PaymentDisplayMode>(initial?.displayMode ?? 'UPI_ONLY');
  const { form, bind } = useFields({
    upiId: initial?.upiId ?? '',
    accountHolderName: initial?.bank?.accountHolderName ?? '',
    accountNumber: initial?.bank?.accountNumber ?? '',
    ifsc: initial?.bank?.ifsc ?? '',
    bankName: initial?.bank?.bankName ?? '',
  });
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      put<PaymentDetailsView>('/tenant/payment-details', {
        upiId: form.upiId,
        bank: withBank
          ? {
              accountHolderName: form.accountHolderName,
              accountNumber: form.accountNumber,
              ifsc: form.ifsc,
              bankName: form.bankName,
            }
          : null,
        displayMode: withBank ? mode : 'UPI_ONLY',
      }),
    );
    if (result) {
      setSaved(true);
      onSaved(result);
    }
  }

  async function removeAll() {
    if ((await action.run(() => del('/tenant/payment-details'))) !== undefined) onSaved(null);
  }

  return (
    <SaveForm onSubmit={() => void submit()} error={action.error} busy={action.busy} saved={saved}>
      <Field label={t.upiId} htmlFor="upiId" hint={t.upiHint} error={errors.upiId}>
        <TextInput required maxLength={100} className="font-mono" {...bind('upiId')} />
      </Field>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={withBank} onChange={(e) => setWithBank(e.target.checked)} />
        {t.addBank}
      </label>
      {withBank && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t.holder}
            htmlFor="accountHolderName"
            error={errors['bank.accountHolderName']}
          >
            <TextInput required maxLength={100} {...bind('accountHolderName')} />
          </Field>
          <Field
            label={t.accountNumber}
            htmlFor="accountNumber"
            error={errors['bank.accountNumber']}
          >
            <TextInput
              required
              inputMode="numeric"
              className="font-mono"
              {...bind('accountNumber')}
            />
          </Field>
          <Field label={t.ifsc} htmlFor="ifsc" error={errors['bank.ifsc']}>
            <TextInput required maxLength={11} className="font-mono uppercase" {...bind('ifsc')} />
          </Field>
          <Field label={t.bankName} htmlFor="bankName" error={errors['bank.bankName']}>
            <TextInput required maxLength={100} {...bind('bankName')} />
          </Field>
        </div>
      )}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t.show}</legend>
        {PAYMENT_DISPLAY_MODES.map((value) => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="displayMode"
              value={value}
              checked={(withBank ? mode : 'UPI_ONLY') === value}
              disabled={!withBank && value === 'UPI_AND_BANK'}
              onChange={() => setMode(value)}
            />
            {t[value]}
          </label>
        ))}
      </fieldset>
      {initial && (
        <Button variant="secondary" disabled={action.busy} onClick={() => void removeAll()}>
          {t.removeAll}
        </Button>
      )}
    </SaveForm>
  );
}

function PaymentCard() {
  const { can } = useManage();
  const details = useApi<PaymentDetailsView | null>('/tenant/payment-details');
  const owner = can('payment_details.manage');
  if (details.error) return <ErrorNote error={details.error} />;
  if (details.data === undefined) return <Loading label={en.common.loading} />;
  return (
    <Card title={t.payment}>
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">{t.paymentIntro}</p>
        {!owner && <Alert tone="neutral">{en.manage.ownerOnly}</Alert>}
        {details.data ? (
          <>
            <Preview details={details.data} />
            <p className="text-xs text-ink-muted">{formatDateTime(details.data.updatedAt)}</p>
          </>
        ) : (
          <p className="text-sm text-ink-muted">{t.none}</p>
        )}
        {owner && (
          <PaymentForm
            key={details.data?.updatedAt ?? 'new'}
            initial={details.data}
            onSaved={details.setData}
          />
        )}
      </div>
    </Card>
  );
}

/** FR-OWN-03: website text, and the payment details customers pay to (Owner only, Q-P6-4). */
export default function WebsitePage() {
  const site = useApi<TenantPublicProfile>('/tenant/public-profile');
  return (
    <Needs permission="company.read">
      <PageHeader title={t.title} />
      <div className="grid max-w-3xl gap-6">
        <Card title={t.hero}>
          <ErrorNote error={site.error} />
          {site.data ? (
            <HeroForm initial={site.data.website} />
          ) : (
            <Loading label={en.common.loading} />
          )}
        </Card>
        <PaymentCard />
      </div>
    </Needs>
  );
}
