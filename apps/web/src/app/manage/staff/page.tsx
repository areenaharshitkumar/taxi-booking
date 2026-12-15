'use client';

import {
  STAFF_ROLE_KEYS,
  type StaffListView,
  type StaffMemberView,
  type StaffRoleKey,
} from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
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
import { patch, post } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.staff;

const STATUS_TONE = { INVITED: 'brand', ACTIVE: 'ok', DISABLED: 'neutral' } as const;

function InviteForm({ onInvited }: { onInvited: () => void }) {
  const action = useAction();
  const [note, setNote] = useState<string>();
  const [role, setRole] = useState<StaffRoleKey>('booking_staff');
  const { form, setForm, bind } = useFields({ name: '', email: '', mobile: '' });
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    setNote(undefined);
    const result = await action.run(() =>
      post<{ member: StaffMemberView; emailSent: boolean }>('/staff', {
        name: form.name,
        email: form.email,
        mobile: orNull(form.mobile),
        role,
      }),
    );
    if (result) {
      setNote(result.emailSent ? t.sent(result.member.email) : t.notSent);
      setForm({ name: '', email: '', mobile: '' });
      onInvited();
    }
  }

  return (
    <Card title={t.invite}>
      <SaveForm
        onSubmit={() => void submit()}
        error={action.error}
        busy={action.busy}
        submitLabel={t.send}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Field label={t.name} htmlFor="name" error={errors.name}>
          <TextInput required maxLength={100} {...bind('name')} />
        </Field>
        <Field label={t.email} htmlFor="email" error={errors.email}>
          <TextInput type="email" required {...bind('email')} />
        </Field>
        <Field label={t.mobile} htmlFor="mobile" error={errors.mobile}>
          <TextInput type="tel" {...bind('mobile')} />
        </Field>
        <Field label={t.role} htmlFor="role">
          <Select id="role" value={role} onChange={(e) => setRole(e.target.value as StaffRoleKey)}>
            {STAFF_ROLE_KEYS.map((key) => (
              <option key={key} value={key}>
                {t.roles[key]}
              </option>
            ))}
          </Select>
        </Field>
      </SaveForm>
      {note && (
        <div className="mt-3">
          <Alert tone="ok">{note}</Alert>
        </div>
      )}
    </Card>
  );
}

function MemberRow({ member, onChanged }: { member: StaffMemberView; onChanged: () => void }) {
  const { can } = useManage();
  const action = useAction();
  const [note, setNote] = useState<string>();
  const manage = member.manageable && can('staff.manage');
  const path = `/staff/${member.id}`;

  async function run<T>(call: () => Promise<T>, after?: (result: T) => void) {
    setNote(undefined);
    const result = await action.run(call);
    if (result !== undefined) {
      after?.(result);
      onChanged();
    }
  }

  return (
    <tr>
      <Td>
        <p className="font-medium">
          {member.name} {member.isMe && <span className="text-ink-muted">({t.you})</span>}
        </p>
        <p className="text-xs text-ink-muted">{member.email}</p>
        {member.mobile && <p className="text-xs text-ink-muted">{member.mobile}</p>}
      </Td>
      <Td>
        {manage && member.role !== 'owner' ? (
          <Select
            aria-label={t.role}
            value={member.role}
            disabled={action.busy}
            onChange={(e) => void run(() => patch(path, { role: e.target.value }))}
          >
            {STAFF_ROLE_KEYS.map((key) => (
              <option key={key} value={key}>
                {t.roles[key]}
              </option>
            ))}
          </Select>
        ) : (
          t.roles[member.role]
        )}
      </Td>
      <Td>
        <Badge tone={STATUS_TONE[member.status]}>{t.statuses[member.status]}</Badge>
      </Td>
      <Td className="whitespace-nowrap">
        {member.lastLoginAt ? formatDateTime(member.lastLoginAt) : t.never}
      </Td>
      <Td>{member.activeSessions}</Td>
      <Td>
        <div className="flex flex-wrap gap-2">
          {manage && member.status !== 'DISABLED' && (
            <Button
              variant="danger"
              disabled={action.busy}
              onClick={() => {
                if (window.confirm(t.deactivateConfirm(member.name)))
                  void run(() => post(`${path}/deactivate`));
              }}
            >
              {t.deactivate}
            </Button>
          )}
          {manage && member.status === 'DISABLED' && (
            <Button
              variant="secondary"
              disabled={action.busy}
              onClick={() => void run(() => post(`${path}/reactivate`))}
            >
              {t.reactivate}
            </Button>
          )}
          {manage && member.status === 'INVITED' && (
            <Button
              variant="secondary"
              disabled={action.busy}
              onClick={() =>
                void run(
                  () => post<{ emailSent: boolean }>(`${path}/resend-invite`),
                  (r) => setNote(r.emailSent ? t.sent(member.email) : t.notSent),
                )
              }
            >
              {t.resend}
            </Button>
          )}
          {member.manageable && can('sessions.force_logout') && member.activeSessions > 0 && (
            <Button
              variant="ghost"
              disabled={action.busy}
              onClick={() =>
                void run(
                  () => post<{ sessionsEnded: number }>(`${path}/force-logout`),
                  (r) => setNote(t.loggedOut(r.sessionsEnded)),
                )
              }
            >
              {t.forceLogout}
            </Button>
          )}
        </div>
        <ErrorNote error={action.error} />
        {note && <p className="mt-1 text-xs text-ok">{note}</p>}
      </Td>
    </tr>
  );
}

/** FR-OWN-04: invite, change role, deactivate / reactivate, log out (within the plan's staff limit). */
export default function StaffPage() {
  const { can } = useManage();
  const list = useApi<StaffListView>('/staff');
  const full =
    list.data && list.data.limit.max !== null && list.data.limit.used >= list.data.limit.max;
  return (
    <Needs permission="staff.read">
      <PageHeader
        title={t.title}
        intro={list.data ? t.limit(list.data.limit.used, list.data.limit.max) : undefined}
      />
      <ErrorNote error={list.error} />
      {!list.data ? (
        <Loading label={en.common.loading} />
      ) : (
        <div className="grid gap-6">
          {full && <Alert tone="warn">{t.limitFull}</Alert>}
          <Table head={[t.name, t.role, t.status, t.lastLogin, t.sessions, '']}>
            {list.data.staff.map((member) => (
              <MemberRow
                key={`${member.id}:${member.status}:${member.role}`}
                member={member}
                onChanged={list.reload}
              />
            ))}
          </Table>
          {can('staff.manage') && !full && (
            <div className="max-w-3xl">
              <InviteForm onInvited={list.reload} />
            </div>
          )}
        </div>
      )}
    </Needs>
  );
}
