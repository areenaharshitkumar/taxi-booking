'use client';

import type { SupportSessionView } from '@taxi/shared';
import { type FormEvent, type ReactNode, useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Loading,
  Table,
  Td,
  TextArea,
  TextInput,
} from '@/components/ui';
import { patch, post } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';
import type { CompanySettings } from './types';

const t = en.admin.support;

/**
 * FR-SA-11: changing a company's data only inside the admin's own support session (reason, 60 minutes,
 * logged in the company's own audit log). Without one, these forms are not shown at all.
 */
export function SupportTab({ tenantId }: { tenantId: string }) {
  const base = `/platform/tenants/${tenantId}`;
  const sessions = useApi<SupportSessionView[]>(`${base}/support-sessions`);
  const action = useAction();
  const [reason, setReason] = useState('');
  const mine = sessions.data?.find((s) => s.mine && s.active);

  async function start(event: FormEvent) {
    event.preventDefault();
    if (await action.run(() => post(`${base}/support-sessions`, { reason }))) {
      setReason('');
      sessions.reload();
    }
  }

  async function end(id: string) {
    if (await action.run(() => post(`${base}/support-sessions/${id}/end`))) sessions.reload();
  }

  if (sessions.error) return <ErrorNote error={sessions.error} />;
  if (!sessions.data) return <Loading label={en.common.loading} />;

  return (
    <div className="space-y-6">
      <Card title={t.title}>
        <div className="space-y-4">
          <p className="text-sm text-ink-muted">{t.intro}</p>
          <ErrorNote error={action.error} />
          {mine ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Alert tone="brand">{t.active(formatDateTime(mine.expiresAt))}</Alert>
              <Button variant="secondary" disabled={action.busy} onClick={() => void end(mine.id)}>
                {t.end}
              </Button>
            </div>
          ) : (
            <form className="space-y-3" onSubmit={(e) => void start(e)}>
              <Field label={en.common.reason} htmlFor="supportReason" hint={en.common.reasonHint}>
                <TextArea
                  id="supportReason"
                  required
                  minLength={10}
                  maxLength={500}
                  placeholder={t.reasonPlaceholder}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <Button type="submit" disabled={action.busy}>
                {t.start}
              </Button>
            </form>
          )}
        </div>
      </Card>

      {mine && <SupportForms key={mine.id} base={base} />}

      <Card title={t.history}>
        {sessions.data.length === 0 ? (
          <p className="text-sm text-ink-muted">{t.none}</p>
        ) : (
          <Table head={[t.admin, en.common.reason, t.started, t.ended]}>
            {sessions.data.map((s) => (
              <tr key={s.id}>
                <Td>{s.adminName}</Td>
                <Td>{s.reason}</Td>
                <Td className="whitespace-nowrap">{formatDateTime(s.startedAt)}</Td>
                <Td className="whitespace-nowrap">
                  {s.active ? (
                    <Badge tone="brand">{en.admin.status.ACTIVE}</Badge>
                  ) : (
                    formatDateTime(s.endedAt ?? s.expiresAt)
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

/** The changes a support session allows in Phase 5 (Q-P5-4). */
function SupportForms({ base }: { base: string }) {
  const settings = useApi<CompanySettings>(`${base}/settings`);
  if (settings.error) return <ErrorNote error={settings.error} />;
  if (!settings.data) return <Loading label={en.common.loading} />;
  return <Forms key={JSON.stringify(settings.data)} base={base} initial={settings.data} />;
}

function Forms({ base, initial }: { base: string; initial: CompanySettings }) {
  const action = useAction();
  const [saved, setSaved] = useState<string>();
  const [branding, setBranding] = useState({
    primaryColor: initial.branding.primaryColor ?? '',
    accentColor: initial.branding.accentColor ?? '',
    tagline: initial.branding.tagline ?? '',
  });
  const [contact, setContact] = useState({
    contactPhone: initial.contact.phone ?? '',
    contactEmail: initial.contact.email ?? '',
    contactAddress: initial.contact.address ?? '',
  });
  const [booking, setBooking] = useState({
    advancePercent: initial.booking.advancePercent,
    payLaterEnabled: initial.booking.payLaterEnabled,
    quoteValidityHours: String(initial.booking.quoteValidityHours),
    minLeadTimeMinutes: String(initial.booking.minLeadTimeMinutes),
    assignmentBufferMinutes: String(initial.booking.assignmentBufferMinutes),
  });

  const save = (label: string, fn: () => Promise<unknown>) => async (event: FormEvent) => {
    event.preventDefault();
    setSaved(undefined);
    if ((await action.run(fn)) !== undefined) setSaved(label);
  };

  const c = en.admin.company;
  return (
    <div className="space-y-4">
      <ErrorNote error={action.error} />
      {saved && <Alert tone="ok">{`${saved}: ${en.common.saved}`}</Alert>}
      <div className="grid gap-6 xl:grid-cols-3">
        <FormCard
          title={t.branding}
          onSubmit={save(t.branding, () =>
            patch(`${base}/support/branding`, {
              primaryColor: orNull(branding.primaryColor),
              accentColor: orNull(branding.accentColor),
              tagline: orNull(branding.tagline),
            }),
          )}
          busy={action.busy}
        >
          <Field label={t.primaryColor} htmlFor="primaryColor">
            <TextInput
              id="primaryColor"
              value={branding.primaryColor}
              onChange={(e) => setBranding((b) => ({ ...b, primaryColor: e.target.value }))}
            />
          </Field>
          <Field label={t.accentColor} htmlFor="accentColor">
            <TextInput
              id="accentColor"
              value={branding.accentColor}
              onChange={(e) => setBranding((b) => ({ ...b, accentColor: e.target.value }))}
            />
          </Field>
          <Field label={t.tagline} htmlFor="tagline">
            <TextInput
              id="tagline"
              maxLength={120}
              value={branding.tagline}
              onChange={(e) => setBranding((b) => ({ ...b, tagline: e.target.value }))}
            />
          </Field>
        </FormCard>

        <FormCard
          title={t.website}
          onSubmit={save(t.website, () =>
            patch(`${base}/support/website`, {
              contactPhone: orNull(contact.contactPhone),
              contactEmail: orNull(contact.contactEmail),
              contactAddress: orNull(contact.contactAddress),
            }),
          )}
          busy={action.busy}
        >
          <Field label={t.phone} htmlFor="contactPhone">
            <TextInput
              id="contactPhone"
              value={contact.contactPhone}
              onChange={(e) => setContact((x) => ({ ...x, contactPhone: e.target.value }))}
            />
          </Field>
          <Field label={t.email} htmlFor="contactEmail">
            <TextInput
              id="contactEmail"
              type="email"
              value={contact.contactEmail}
              onChange={(e) => setContact((x) => ({ ...x, contactEmail: e.target.value }))}
            />
          </Field>
          <Field label={t.address} htmlFor="contactAddress">
            <TextArea
              id="contactAddress"
              maxLength={300}
              value={contact.contactAddress}
              onChange={(e) => setContact((x) => ({ ...x, contactAddress: e.target.value }))}
            />
          </Field>
        </FormCard>

        <FormCard
          title={t.booking}
          onSubmit={save(t.booking, () =>
            patch(`${base}/support/settings`, {
              advancePercent: booking.advancePercent,
              payLaterEnabled: booking.payLaterEnabled,
              quoteValidityHours: Number(booking.quoteValidityHours),
              minLeadTimeMinutes: Number(booking.minLeadTimeMinutes),
              assignmentBufferMinutes: Number(booking.assignmentBufferMinutes),
            }),
          )}
          busy={action.busy}
        >
          <Field label={`${c.advance} (%)`} htmlFor="advancePercent">
            <TextInput
              id="advancePercent"
              inputMode="decimal"
              value={booking.advancePercent}
              onChange={(e) => setBooking((b) => ({ ...b, advancePercent: e.target.value }))}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={booking.payLaterEnabled}
              onChange={(e) => setBooking((b) => ({ ...b, payLaterEnabled: e.target.checked }))}
            />
            {c.payLater}
          </label>
          {(
            [
              ['quoteValidityHours', c.quoteValidity],
              ['minLeadTimeMinutes', c.leadTime],
              ['assignmentBufferMinutes', c.buffer],
            ] as const
          ).map(([key, label]) => (
            <Field key={key} label={label} htmlFor={key}>
              <TextInput
                id={key}
                type="number"
                min={0}
                value={booking[key]}
                onChange={(e) => setBooking((b) => ({ ...b, [key]: e.target.value }))}
              />
            </Field>
          ))}
        </FormCard>
      </div>
      <Card>
        <ResendInvite base={base} />
      </Card>
    </div>
  );
}

function FormCard({
  title,
  onSubmit,
  busy,
  children,
}: {
  title: string;
  onSubmit: (event: FormEvent) => Promise<void>;
  busy: boolean;
  children: ReactNode;
}) {
  return (
    <Card title={title}>
      <form className="space-y-3" onSubmit={(e) => void onSubmit(e)}>
        {children}
        <Button type="submit" disabled={busy}>
          {en.common.save}
        </Button>
      </form>
    </Card>
  );
}

function ResendInvite({ base }: { base: string }) {
  const action = useAction();
  const [sentTo, setSentTo] = useState<string>();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="secondary"
        disabled={action.busy}
        onClick={() =>
          void action
            .run(() =>
              post<{ email: string; emailSent: boolean }>(`${base}/support/resend-owner-invite`),
            )
            .then((result) => result && setSentTo(result.email))
        }
      >
        {t.resendInvite}
      </Button>
      {sentTo && <span className="text-sm text-ok">{t.inviteSent(sentTo)}</span>}
      <ErrorNote error={action.error} />
    </div>
  );
}
