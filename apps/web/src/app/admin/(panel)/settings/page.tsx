'use client';

import type { PlatformSettingsView } from '@taxi/shared';
import { type FormEvent, useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { Alert, Button, Card, Field, Loading, PageHeader, TextInput } from '@/components/ui';
import { patch } from '@/lib/api-client';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.settings;

/** FR-SA-09 + owner request (Q-P5-5): name, support email, footer, reminder time/days, grace days. */
export default function SettingsPage() {
  const settings = useApi<PlatformSettingsView>('/platform/settings');
  if (settings.error) return <ErrorNote error={settings.error} />;
  if (!settings.data) return <Loading label={en.common.loading} />;
  return (
    <>
      <PageHeader title={t.title} />
      <SettingsForm
        key={settings.data.updatedAt}
        initial={settings.data}
        onSaved={settings.setData}
      />
    </>
  );
}

function SettingsForm({
  initial,
  onSaved,
}: {
  initial: PlatformSettingsView;
  onSaved: (value: PlatformSettingsView) => void;
}) {
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState({
    platformName: initial.platformName,
    supportEmail: initial.supportEmail ?? '',
    legalFooter: initial.legalFooter ?? '',
    reminderTime: initial.reminderTime,
    reminderDays: initial.reminderDays.join(', '),
    defaultGraceDays: String(initial.defaultGraceDays),
  });
  const fieldErrors = action.error?.fieldErrors() ?? {};
  const bind = (key: keyof typeof form) => ({
    id: key,
    value: form[key],
    onChange: (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const result = await action.run(() =>
      patch<PlatformSettingsView>('/platform/settings', {
        platformName: form.platformName,
        supportEmail: orNull(form.supportEmail),
        legalFooter: orNull(form.legalFooter),
        reminderTime: form.reminderTime,
        reminderDays: form.reminderDays
          .split(',')
          .map((d) => d.trim())
          .filter(Boolean)
          .map(Number),
        defaultGraceDays: Number(form.defaultGraceDays),
      }),
    );
    if (result) {
      setSaved(true);
      onSaved(result);
    }
  }

  return (
    <form className="grid max-w-3xl gap-6" onSubmit={(e) => void submit(e)}>
      <ErrorNote error={action.error} />
      {saved && <Alert tone="ok">{en.common.saved}</Alert>}
      <Card title={t.title}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t.platformName} htmlFor="platformName" error={fieldErrors.platformName}>
            <TextInput required {...bind('platformName')} />
          </Field>
          <Field label={t.supportEmail} htmlFor="supportEmail" error={fieldErrors.supportEmail}>
            <TextInput type="email" {...bind('supportEmail')} />
          </Field>
          <div className="sm:col-span-2">
            <Field label={t.legalFooter} htmlFor="legalFooter" error={fieldErrors.legalFooter}>
              <TextInput maxLength={500} {...bind('legalFooter')} />
            </Field>
          </div>
        </div>
      </Card>
      <Card title={t.reminders}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t.reminderTime} htmlFor="reminderTime" error={fieldErrors.reminderTime}>
            <TextInput type="time" required {...bind('reminderTime')} />
          </Field>
          <Field label={t.reminderDays} htmlFor="reminderDays" error={fieldErrors.reminderDays}>
            <TextInput required {...bind('reminderDays')} />
          </Field>
          <Field
            label={t.graceDays}
            htmlFor="defaultGraceDays"
            error={fieldErrors.defaultGraceDays}
          >
            <TextInput type="number" min={0} max={60} required {...bind('defaultGraceDays')} />
          </Field>
        </div>
      </Card>
      <Card title={t.reserved}>
        <p className="font-mono text-sm">{initial.reservedSubdomains.join(', ')}</p>
      </Card>
      <div>
        <Button type="submit" disabled={action.busy}>
          {action.busy ? en.common.saving : en.common.save}
        </Button>
      </div>
    </form>
  );
}
