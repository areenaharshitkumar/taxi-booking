'use client';

import { type FormEvent, useState } from 'react';
import { CompanyBadge, ErrorNote } from '@/components/admin/bits';
import {
  Badge,
  Button,
  Card,
  Details,
  Field,
  Loading,
  Table,
  Td,
  TextInput,
} from '@/components/ui';
import { get, patch, post } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';
import { type CompanyDetail, type CompanySettings, siteUrl } from './types';

const t = en.admin.company;

interface Staff {
  staff: {
    id: string;
    name: string;
    email: string;
    status: string;
    lastLoginAt: string | null;
    roles: string[];
  }[];
  customerCount: number;
}

/** Company facts, status actions (suspend / reactivate / finish setup), and read-only staff and settings. */
export function OverviewTab({
  company,
  onChange,
}: {
  company: CompanyDetail;
  onChange: (company: CompanyDetail) => void;
}) {
  const base = `/platform/tenants/${company.id}`;
  const staff = useApi<Staff>(company.setupComplete ? `${base}/users` : null);
  const settings = useApi<CompanySettings>(company.setupComplete ? `${base}/settings` : null);
  const action = useAction();
  const [name, setName] = useState(company.displayName);
  const [reason, setReason] = useState('');
  const [owner, setOwner] = useState({ ownerName: '', ownerEmail: '' });

  const submit = (fn: () => Promise<CompanyDetail>) => async (event: FormEvent) => {
    event.preventDefault();
    const updated = await action.run(fn);
    if (updated) onChange(updated);
  };

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card title={en.admin.companies.name}>
        <Details
          items={[
            [en.admin.companies.status, <CompanyBadge key="s" {...company} />],
            [
              en.admin.companies.address,
              <a
                key="a"
                href={siteUrl(company.primaryHost)}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-brand underline underline-offset-4"
              >
                {company.primaryHost}
              </a>,
            ],
            [t.legalName, company.legalName ?? en.common.none],
            [t.created, formatDateTime(company.createdAt)],
            ...(company.suspensionReason
              ? [[t.suspensionReason, company.suspensionReason] as [string, string]]
              : []),
          ]}
        />
      </Card>

      <Card title={en.common.edit}>
        <div className="space-y-5">
          <ErrorNote error={action.error} />
          <form
            className="flex items-end gap-3"
            onSubmit={(e) => void submit(() => patch(base, { displayName: name }))(e)}
          >
            <div className="flex-1">
              <Field label={t.editName} htmlFor="name">
                <TextInput id="name" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            </div>
            <Button type="submit" variant="secondary" disabled={action.busy}>
              {en.common.save}
            </Button>
          </form>

          {!company.setupComplete && (
            <form
              className="space-y-3 rounded-lg border border-warn/40 p-4"
              onSubmit={(e) =>
                void submit(async () => {
                  await post(`${base}/finish-setup`, owner);
                  return get<CompanyDetail>(base);
                })(e)
              }
            >
              <p className="text-sm">{t.finishSetupHint}</p>
              <Field label={en.admin.create.ownerName} htmlFor="ownerName">
                <TextInput
                  id="ownerName"
                  required
                  value={owner.ownerName}
                  onChange={(e) => setOwner((o) => ({ ...o, ownerName: e.target.value }))}
                />
              </Field>
              <Field label={en.admin.create.ownerEmail} htmlFor="ownerEmail">
                <TextInput
                  id="ownerEmail"
                  type="email"
                  required
                  value={owner.ownerEmail}
                  onChange={(e) => setOwner((o) => ({ ...o, ownerEmail: e.target.value }))}
                />
              </Field>
              <Button type="submit" disabled={action.busy}>
                {t.finishSetup}
              </Button>
            </form>
          )}

          {company.status === 'ACTIVE' ? (
            <form
              className="space-y-3 rounded-lg border border-danger/30 p-4"
              onSubmit={(e) => void submit(() => post(`${base}/suspend`, { reason }))(e)}
            >
              <p className="text-sm text-ink-muted">{t.suspendHint}</p>
              <Field label={en.common.reason} htmlFor="suspendReason" hint={en.common.reasonHint}>
                <TextInput
                  id="suspendReason"
                  required
                  minLength={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <Button type="submit" variant="danger" disabled={action.busy}>
                {t.suspend}
              </Button>
            </form>
          ) : (
            <Button
              disabled={action.busy}
              onClick={() =>
                void action
                  .run(() => post<CompanyDetail>(`${base}/reactivate`))
                  .then((c) => {
                    if (c) onChange(c);
                  })
              }
            >
              {t.reactivate}
            </Button>
          )}
        </div>
      </Card>

      {company.setupComplete && (
        <Card title={t.staff} className="xl:col-span-2">
          <ErrorNote error={staff.error} />
          {!staff.data ? (
            <Loading label={en.common.loading} />
          ) : (
            <div className="space-y-2">
              <Table
                head={[
                  en.admin.companies.name,
                  en.admin.login.email,
                  t.roles,
                  en.admin.companies.status,
                  t.lastLogin,
                ]}
              >
                {staff.data.staff.map((user) => (
                  <tr key={user.id}>
                    <Td>{user.name}</Td>
                    <Td className="text-xs">{user.email}</Td>
                    <Td>{user.roles.join(', ')}</Td>
                    <Td>
                      <Badge tone={user.status === 'ACTIVE' ? 'ok' : 'neutral'}>
                        {user.status}
                      </Badge>
                    </Td>
                    <Td>{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : t.never}</Td>
                  </tr>
                ))}
              </Table>
              <p className="text-sm text-ink-muted">{t.customers(staff.data.customerCount)}</p>
            </div>
          )}
        </Card>
      )}

      {settings.data && (
        <Card title={t.settings} className="xl:col-span-2">
          <Details
            items={[
              [t.advance, `${settings.data.booking.advancePercent}%`],
              [t.payLater, settings.data.booking.payLaterEnabled ? en.common.yes : en.common.no],
              [t.quoteValidity, settings.data.booking.quoteValidityHours],
              [t.leadTime, settings.data.booking.minLeadTimeMinutes],
              [t.buffer, settings.data.booking.assignmentBufferMinutes],
              [t.tagline, settings.data.branding.tagline ?? en.common.none],
              [
                t.colours,
                [settings.data.branding.primaryColor, settings.data.branding.accentColor]
                  .filter(Boolean)
                  .join(' · ') || en.common.none,
              ],
              [
                t.contact,
                [
                  settings.data.contact.phone,
                  settings.data.contact.email,
                  settings.data.contact.address,
                ]
                  .filter(Boolean)
                  .join(' · ') || en.common.none,
              ],
            ]}
          />
        </Card>
      )}
    </div>
  );
}
