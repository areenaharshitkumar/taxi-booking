'use client';

import type { CompanyProfileView, TenantPublicProfile } from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import { Card, Details, Field, Loading, PageHeader, TextInput } from '@/components/ui';
import { patch } from '@/lib/api-client';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.profile;

function NamesForm({ initial }: { initial: CompanyProfileView }) {
  const { can } = useManage();
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const { form, bind } = useFields({
    displayName: initial.displayName,
    legalName: initial.legalName ?? '',
    gstin: initial.gstin ?? '',
  });
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      patch<CompanyProfileView>('/tenant/profile', {
        displayName: form.displayName,
        legalName: orNull(form.legalName),
        gstin: orNull(form.gstin),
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
      disabled={!can('company.update')}
    >
      <Field label={t.displayName} htmlFor="displayName" error={errors.displayName}>
        <TextInput required maxLength={100} {...bind('displayName')} />
      </Field>
      <Field label={t.legalName} htmlFor="legalName" error={errors.legalName}>
        <TextInput maxLength={150} {...bind('legalName')} />
      </Field>
      <Field label={t.gstin} htmlFor="gstin" hint={t.gstinHint} error={errors.gstin}>
        <TextInput maxLength={15} className="font-mono uppercase" {...bind('gstin')} />
      </Field>
    </SaveForm>
  );
}

function ContactForm({ initial }: { initial: TenantPublicProfile['contact'] }) {
  const { can } = useManage();
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const { form, bind } = useFields({
    contactPhone: initial.phone ?? '',
    contactEmail: initial.email ?? '',
    contactAddress: initial.address ?? '',
  });
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      patch('/tenant/website', {
        contactPhone: orNull(form.contactPhone),
        contactEmail: orNull(form.contactEmail),
        contactAddress: orNull(form.contactAddress),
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
      <Field label={t.phone} htmlFor="contactPhone" error={errors.contactPhone}>
        <TextInput type="tel" {...bind('contactPhone')} />
      </Field>
      <Field label={t.email} htmlFor="contactEmail" error={errors.contactEmail}>
        <TextInput type="email" {...bind('contactEmail')} />
      </Field>
      <Field label={t.postal} htmlFor="contactAddress" error={errors.contactAddress}>
        <TextInput maxLength={300} {...bind('contactAddress')} />
      </Field>
    </SaveForm>
  );
}

/** FR-OWN-01: names, GSTIN and the contact details shown on the website. */
export default function ProfilePage() {
  const profile = useApi<CompanyProfileView>('/tenant/profile');
  const site = useApi<TenantPublicProfile>('/tenant/public-profile');
  return (
    <Needs permission="company.read">
      <PageHeader title={t.title} />
      <ErrorNote error={profile.error ?? site.error} />
      {!profile.data || !site.data ? (
        <Loading label={en.common.loading} />
      ) : (
        <div className="grid max-w-3xl gap-6">
          <Card title={t.names}>
            <div className="mb-4">
              <Details items={[[t.address, profile.data.primaryHost]]} />
            </div>
            <NamesForm initial={profile.data} />
          </Card>
          <Card title={t.contact}>
            <ContactForm initial={site.data.contact} />
          </Card>
        </div>
      )}
    </Needs>
  );
}
