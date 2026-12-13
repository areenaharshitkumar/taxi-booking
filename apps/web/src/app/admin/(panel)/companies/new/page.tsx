'use client';

import { BILLING_CYCLES, type BillingCycle, type PlanView } from '@taxi/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ErrorNote, numberOrNull, orNull } from '@/components/admin/bits';
import { Alert, Button, Card, Field, PageHeader, Select, TextInput } from '@/components/ui';
import { post } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.create;

/** FR-SA-01: new company with subdomain, trial on a plan, and the Owner invitation. */
export default function NewCompanyPage() {
  const router = useRouter();
  const plans = useApi<PlanView[]>('/platform/plans');
  const action = useAction();
  const [form, setForm] = useState({
    displayName: '',
    slug: '',
    legalName: '',
    ownerName: '',
    ownerEmail: '',
    planId: '',
    billingCycle: 'MONTHLY' as BillingCycle,
    trialDays: '',
  });
  const [created, setCreated] = useState<{ id: string; inviteEmailSent: boolean } | null>(null);
  const set = (key: keyof typeof form) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));
  const activePlans = (plans.data ?? []).filter((plan) => plan.isActive);
  const fieldErrors = action.error?.fieldErrors() ?? {};

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() =>
      post<{ id: string; inviteEmailSent: boolean }>('/platform/tenants', {
        displayName: form.displayName,
        slug: form.slug,
        legalName: orNull(form.legalName),
        ownerName: form.ownerName,
        ownerEmail: form.ownerEmail,
        planId: form.planId || activePlans[0]?.id,
        billingCycle: form.billingCycle,
        trialDays: numberOrNull(form.trialDays),
      }),
    );
    if (!result) return;
    if (result.inviteEmailSent) router.push(`/companies/${result.id}`);
    else setCreated(result);
  }

  if (created) {
    return (
      <>
        <PageHeader title={t.title} />
        <Alert tone="warn">{t.inviteFailed}</Alert>
        <Link
          href={`/companies/${created.id}`}
          className="mt-4 inline-block font-semibold text-brand underline underline-offset-4"
        >
          {en.admin.companies.title} →
        </Link>
      </>
    );
  }

  return (
    <>
      <PageHeader title={t.title} intro={t.intro} />
      <Card className="max-w-2xl">
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => void submit(e)}>
          <div className="sm:col-span-2">
            <ErrorNote error={action.error} />
          </div>
          <Field label={t.displayName} htmlFor="displayName" error={fieldErrors.displayName}>
            <TextInput
              id="displayName"
              required
              value={form.displayName}
              onChange={(e) => set('displayName')(e.target.value)}
            />
          </Field>
          <Field label={t.slug} htmlFor="slug" hint={t.slugHint} error={fieldErrors.slug}>
            <div className="flex items-center gap-1">
              <TextInput
                id="slug"
                required
                value={form.slug}
                onChange={(e) => set('slug')(e.target.value.toLowerCase())}
              />
              <span className="text-sm whitespace-nowrap text-ink-muted">.localhost</span>
            </div>
          </Field>
          <Field label={t.legalName} htmlFor="legalName" error={fieldErrors.legalName}>
            <TextInput
              id="legalName"
              value={form.legalName}
              onChange={(e) => set('legalName')(e.target.value)}
            />
          </Field>
          <div />
          <Field label={t.ownerName} htmlFor="ownerName" error={fieldErrors.ownerName}>
            <TextInput
              id="ownerName"
              required
              value={form.ownerName}
              onChange={(e) => set('ownerName')(e.target.value)}
            />
          </Field>
          <Field label={t.ownerEmail} htmlFor="ownerEmail" error={fieldErrors.ownerEmail}>
            <TextInput
              id="ownerEmail"
              type="email"
              required
              value={form.ownerEmail}
              onChange={(e) => set('ownerEmail')(e.target.value)}
            />
          </Field>
          <Field label={t.plan} htmlFor="planId" error={fieldErrors.planId}>
            <Select
              id="planId"
              value={form.planId || activePlans[0]?.id || ''}
              onChange={(e) => set('planId')(e.target.value)}
            >
              {activePlans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name} · {formatMoney(plan.priceMonthly)} / {en.admin.cycle.MONTHLY}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t.cycle} htmlFor="billingCycle">
            <Select
              id="billingCycle"
              value={form.billingCycle}
              onChange={(e) => set('billingCycle')(e.target.value)}
            >
              {BILLING_CYCLES.map((cycle) => (
                <option key={cycle} value={cycle}>
                  {en.admin.cycle[cycle]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t.trialDays} htmlFor="trialDays" error={fieldErrors.trialDays}>
            <TextInput
              id="trialDays"
              type="number"
              min={1}
              max={90}
              value={form.trialDays}
              onChange={(e) => set('trialDays')(e.target.value)}
            />
          </Field>
          <div className="flex items-end justify-end gap-3 sm:col-span-2">
            <Link href="/companies" className="px-4 py-2 text-sm font-semibold text-ink-muted">
              {en.common.cancel}
            </Link>
            <Button type="submit" disabled={action.busy || activePlans.length === 0}>
              {action.busy ? en.common.saving : t.submit}
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}
