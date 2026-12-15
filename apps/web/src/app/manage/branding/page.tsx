'use client';

import { LOGO_MAX_BYTES, type TenantPublicProfile } from '@taxi/shared';
import Image from 'next/image';
import { type ChangeEvent, useRef, useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs } from '@/components/manage/manage-shell';
import { Button, Card, Field, Loading, PageHeader, TextInput } from '@/components/ui';
import { del, patch, upload } from '@/lib/api-client';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.branding;

function LogoCard({ logoUrl, onChanged }: { logoUrl: string | null; onChanged: () => void }) {
  const action = useAction();
  const input = useRef<HTMLInputElement>(null);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    // The server checks the real content; this only avoids a pointless upload of a very big file.
    if (file.size > LOGO_MAX_BYTES * 2) return;
    if ((await action.run(() => upload('/tenant/logo', file))) !== undefined) onChanged();
  }

  async function remove() {
    if ((await action.run(() => del('/tenant/logo'))) !== undefined) onChanged();
  }

  return (
    <Card title={t.logo}>
      <div className="space-y-4">
        <ErrorNote error={action.error} />
        <div className="flex min-h-24 items-center justify-center rounded-lg border border-dashed border-line bg-surface-sunken p-4">
          {logoUrl ? (
            <Image
              src={logoUrl}
              alt=""
              width={240}
              height={96}
              unoptimized
              className="h-24 w-auto object-contain"
            />
          ) : (
            <p className="text-sm text-ink-muted">{t.noLogo}</p>
          )}
        </div>
        <p className="text-xs text-ink-muted">{t.rules}</p>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => void choose(e)}
        />
        <div className="flex flex-wrap gap-3">
          <Button disabled={action.busy} onClick={() => input.current?.click()}>
            {action.busy ? en.common.saving : logoUrl ? t.replace : t.upload}
          </Button>
          {logoUrl && (
            <Button variant="secondary" disabled={action.busy} onClick={() => void remove()}>
              {t.remove}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

function ColoursForm({ initial }: { initial: TenantPublicProfile['branding'] }) {
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const { form, bind } = useFields({
    primaryColor: initial.primaryColor ?? '',
    accentColor: initial.accentColor ?? '',
    tagline: initial.tagline ?? '',
  });
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      patch('/tenant/branding', {
        primaryColor: orNull(form.primaryColor),
        accentColor: orNull(form.accentColor),
        tagline: orNull(form.tagline),
      }),
    );
    setSaved(result !== undefined);
  }

  const swatch = (value: string) =>
    /^#[0-9a-fA-F]{6}$/.test(value) ? (
      <span
        aria-hidden
        className="inline-block size-8 shrink-0 rounded-md border border-line"
        style={{ backgroundColor: value }}
      />
    ) : null;

  return (
    <SaveForm onSubmit={() => void submit()} error={action.error} busy={action.busy} saved={saved}>
      {(['primaryColor', 'accentColor'] as const).map((key) => (
        <Field key={key} label={t[key]} htmlFor={key} hint={t.colourHint} error={errors[key]}>
          <div className="flex items-center gap-3">
            <TextInput placeholder="#1a73e8" maxLength={7} className="font-mono" {...bind(key)} />
            {swatch(form[key])}
          </div>
        </Field>
      ))}
      <Field label={t.tagline} htmlFor="tagline" error={errors.tagline}>
        <TextInput maxLength={120} {...bind('tagline')} />
      </Field>
    </SaveForm>
  );
}

/** FR-OWN-02: logo (07 §8 upload rules) and colour tokens. */
export default function BrandingPage() {
  const site = useApi<TenantPublicProfile>('/tenant/public-profile');
  return (
    <Needs permission="branding.update">
      <PageHeader title={t.title} />
      <ErrorNote error={site.error} />
      {!site.data ? (
        <Loading label={en.common.loading} />
      ) : (
        <div className="grid max-w-3xl gap-6">
          <LogoCard logoUrl={site.data.branding.logoUrl} onChanged={site.reload} />
          <Card title={t.colours}>
            <ColoursForm initial={site.data.branding} />
          </Card>
        </div>
      )}
    </Needs>
  );
}
