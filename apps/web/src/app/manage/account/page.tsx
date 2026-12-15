'use client';

import { useRouter } from 'next/navigation';
import { ErrorNote } from '@/components/admin/bits';
import { Badge, Button, Loading, PageHeader, Table, Td } from '@/components/ui';
import { del, post, resetCsrf } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.account;

interface SessionRow {
  id: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

/** FR-AUTH-08: my devices; log out one device or all of them. */
export default function AccountPage() {
  const router = useRouter();
  const sessions = useApi<SessionRow[]>('/auth/sessions');
  const action = useAction();

  async function logoutAll() {
    if ((await action.run(() => post('/auth/logout-all'))) !== undefined) {
      resetCsrf();
      router.replace('/login');
    }
  }

  return (
    <>
      <PageHeader
        title={t.title}
        intro={t.intro}
        actions={
          <Button variant="danger" disabled={action.busy} onClick={() => void logoutAll()}>
            {t.logoutAll}
          </Button>
        }
      />
      <ErrorNote error={sessions.error ?? action.error} />
      {!sessions.data ? (
        <Loading label={en.common.loading} />
      ) : (
        <Table head={[t.device, t.since, t.lastSeen, '']}>
          {sessions.data.map((s) => (
            <tr key={s.id}>
              <Td>
                <p className="max-w-md truncate">{s.userAgent ?? en.common.none}</p>
                <p className="text-xs text-ink-muted">{s.ip ?? ''}</p>
              </Td>
              <Td className="whitespace-nowrap">{formatDateTime(s.createdAt)}</Td>
              <Td className="whitespace-nowrap">{formatDateTime(s.lastSeenAt)}</Td>
              <Td>
                {s.current ? (
                  <Badge tone="brand">{t.current}</Badge>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={action.busy}
                    onClick={() =>
                      void action.run(() => del(`/auth/sessions/${s.id}`)).then(sessions.reload)
                    }
                  >
                    {t.logoutDevice}
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
