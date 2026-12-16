'use client';

import {
  DRIVER_STATUSES,
  type DriverLeaveView,
  type DriverStatus,
  type DriverView,
} from '@taxi/shared';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { DriverStatusBadge, ExpiryBadge } from '@/components/manage/fleet-badges';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import {
  Alert,
  Badge,
  Button,
  Card,
  Details,
  Field,
  Loading,
  PageHeader,
  Select,
  Table,
  Td,
  TextInput,
} from '@/components/ui';
import { del, patch, post } from '@/lib/api-client';
import { formatDate, formatDateTime, todayInIndia } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.drivers;

function EditDriver({
  driver,
  onSaved,
  onStale,
}: {
  driver: DriverView;
  onSaved: (value: DriverView) => void;
  onStale: () => void;
}) {
  const { can } = useManage();
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const { form, bind } = useFields({
    name: driver.name,
    mobile: driver.mobile,
    altMobile: driver.altMobile ?? '',
    address: driver.address ?? '',
    licenceNo: driver.licenceNo,
    licenceExpiry: driver.licenceExpiry,
    joiningDate: driver.joiningDate ?? '',
  });
  const [status, setStatus] = useState<DriverStatus>(driver.status);
  const errors = fieldErrorsOf(action.error);
  const stale = action.error?.code === 'STALE_UPDATE';

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      patch<DriverView>(`/drivers/${driver.id}`, {
        name: form.name,
        mobile: form.mobile,
        altMobile: orNull(form.altMobile),
        address: orNull(form.address),
        licenceNo: form.licenceNo,
        licenceExpiry: form.licenceExpiry,
        joiningDate: orNull(form.joiningDate),
        status,
        version: driver.updatedAt,
      }),
    );
    if (result) {
      setSaved(true);
      onSaved(result);
    }
  }

  return (
    <>
      {stale && (
        <Alert tone="warn">
          {t.stale}{' '}
          <Button variant="ghost" onClick={onStale}>
            {en.common.retry}
          </Button>
        </Alert>
      )}
      <SaveForm
        onSubmit={() => void submit()}
        error={stale ? undefined : action.error}
        busy={action.busy}
        saved={saved}
        disabled={!can('driver.manage')}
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
        <Field label={t.status} htmlFor="status" hint={t.inactiveLogsOut}>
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
    </>
  );
}

function Leave({ driverId }: { driverId: string }) {
  const { can } = useManage();
  const entries = useApi<DriverLeaveView[]>(`/drivers/${driverId}/unavailability`);
  const add = useAction();
  const remove = useAction();
  const today = todayInIndia();
  const { form, setForm, bind } = useFields({ fromDate: today, toDate: today, reason: '' });
  const errors = fieldErrorsOf(add.error);
  const manage = can('driver.manage');

  async function submit() {
    const result = await add.run(() =>
      post<DriverLeaveView>(`/drivers/${driverId}/unavailability`, {
        fromDate: form.fromDate,
        toDate: form.toDate,
        reason: orNull(form.reason),
      }),
    );
    if (result) {
      setForm({ fromDate: today, toDate: today, reason: '' });
      entries.reload();
    }
  }

  async function removeEntry(id: string) {
    if ((await remove.run(() => del(`/driver-unavailability/${id}`))) !== undefined) {
      entries.reload();
    }
  }

  return (
    <Card title={t.leaveTitle}>
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">{t.leaveIntro}</p>
        <ErrorNote error={entries.error ?? remove.error} />
        {!entries.data ? (
          !entries.error && <Loading label={en.common.loading} />
        ) : entries.data.length === 0 ? (
          <p className="text-sm text-ink-muted">{t.noLeave}</p>
        ) : (
          <Table head={[t.from, t.to, t.reason, '']}>
            {entries.data.map((entry) => (
              <tr key={entry.id}>
                <Td className="whitespace-nowrap">{formatDate(entry.fromDate)}</Td>
                <Td className="whitespace-nowrap">{formatDate(entry.toDate)}</Td>
                <Td>{entry.reason ?? en.common.none}</Td>
                <Td>
                  {manage && (
                    <Button
                      variant="ghost"
                      disabled={remove.busy}
                      onClick={() => void removeEntry(entry.id)}
                    >
                      {t.removeLeave}
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {manage && (
          <SaveForm
            onSubmit={() => void submit()}
            error={add.error}
            busy={add.busy}
            submitLabel={t.addLeave}
            className="grid gap-4 sm:grid-cols-3"
          >
            <Field label={t.from} htmlFor="fromDate" error={errors.fromDate}>
              <TextInput type="date" required {...bind('fromDate')} />
            </Field>
            <Field label={t.to} htmlFor="toDate" error={errors.toDate}>
              <TextInput type="date" required {...bind('toDate')} />
            </Field>
            <Field label={t.reason} htmlFor="reason" error={errors.reason}>
              <TextInput maxLength={200} {...bind('reason')} />
            </Field>
          </SaveForm>
        )}
      </div>
    </Card>
  );
}

function Login({ driver, onChanged }: { driver: DriverView; onChanged: (d: DriverView) => void }) {
  const { can, hasModule } = useManage();
  const action = useAction();
  const [email, setEmail] = useState('');
  const [note, setNote] = useState<string>();
  const manage = can('driver.manage');

  async function invite(body: { email?: string }) {
    setNote(undefined);
    const result = await action.run(() =>
      post<{ driver: DriverView; emailSent: boolean }>(`/drivers/${driver.id}/invite-login`, body),
    );
    if (result) {
      setNote(result.emailSent ? t.invited(result.driver.login?.email ?? '') : t.notSent);
      setEmail('');
      onChanged(result.driver);
    }
  }

  async function removeLogin() {
    if (!window.confirm(t.removeLoginConfirm)) return;
    const result = await action.run(() => post<DriverView>(`/drivers/${driver.id}/remove-login`));
    if (result) {
      setNote(undefined);
      onChanged(result);
    }
  }

  return (
    <Card title={t.loginTitle}>
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">{t.loginIntro}</p>
        <ErrorNote error={action.error} />
        {note && <Alert tone="ok">{note}</Alert>}
        {driver.login ? (
          <>
            <Details
              items={[
                [t.loginEmail, driver.login.email],
                [t.login, <Badge key="s">{t.loginStatuses[driver.login.status]}</Badge>],
                [
                  t.lastLogin,
                  driver.login.lastLoginAt ? formatDateTime(driver.login.lastLoginAt) : t.never,
                ],
              ]}
            />
            {manage && (
              <div className="flex flex-wrap gap-3">
                {driver.login.status === 'INVITED' && (
                  <Button
                    variant="secondary"
                    disabled={action.busy}
                    onClick={() => void invite({})}
                  >
                    {t.resend}
                  </Button>
                )}
                <Button variant="ghost" disabled={action.busy} onClick={() => void removeLogin()}>
                  {t.removeLogin}
                </Button>
              </div>
            )}
          </>
        ) : !hasModule('portals') ? (
          <Alert tone="warn">{t.loginNotInPlan}</Alert>
        ) : driver.status === 'INACTIVE' ? (
          <Alert tone="neutral">{t.loginInactive}</Alert>
        ) : (
          manage && (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void invite({ email });
              }}
            >
              <div className="w-full max-w-sm">
                <Field label={t.loginEmail} htmlFor="loginEmail">
                  <TextInput
                    id="loginEmail"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field>
              </div>
              <Button type="submit" disabled={action.busy}>
                {t.invite}
              </Button>
            </form>
          )
        )}
      </div>
    </Card>
  );
}

/** One driver: details and status, leave, the optional login (FR-DRV-01…03, Q-P7-2). */
export default function DriverPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useManage();
  const driver = useApi<DriverView>(`/drivers/${id}`);
  const remove = useAction();

  async function deleteDriver(name: string) {
    if (!window.confirm(t.removeConfirm(name))) return;
    if ((await remove.run(() => del(`/drivers/${id}`))) !== undefined) {
      router.replace('/manage/drivers');
    }
  }

  return (
    <Needs permission="driver.read" module="fleet">
      <p className="mb-2 text-sm">
        <Link href="/manage/drivers" className="text-brand underline underline-offset-4">
          ← {t.title}
        </Link>
      </p>
      <ErrorNote error={driver.error ?? remove.error} />
      {!driver.data ? (
        !driver.error && <Loading label={en.common.loading} />
      ) : (
        <div className="grid max-w-4xl gap-6">
          <PageHeader
            title={driver.data.name}
            actions={
              <span className="flex flex-wrap gap-2">
                <DriverStatusBadge status={driver.data.status} />
                {driver.data.onLeaveToday && <Badge tone="warn">{t.awayToday}</Badge>}
                {driver.data.licenceState !== 'OK' && (
                  <ExpiryBadge state={driver.data.licenceState} />
                )}
              </span>
            }
          />
          <Card title={t.details}>
            <EditDriver
              key={driver.data.updatedAt}
              driver={driver.data}
              onSaved={driver.setData}
              onStale={driver.reload}
            />
          </Card>
          <Leave driverId={driver.data.id} />
          <Login driver={driver.data} onChanged={driver.setData} />
          {can('driver.manage') && (
            <div>
              <Button
                variant="danger"
                disabled={remove.busy}
                onClick={() => void deleteDriver(driver.data!.name)}
              >
                {t.remove}
              </Button>
            </div>
          )}
        </div>
      )}
    </Needs>
  );
}
