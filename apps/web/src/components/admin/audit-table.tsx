'use client';

import { useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { Button, Loading, Table, Td } from '@/components/ui';
import { get } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.audit;

export interface AuditEntry {
  id: string;
  action: string;
  actorType: string;
  actorName: string | null;
  changes: unknown;
  createdAt: string;
}

interface AuditPage {
  entries: AuditEntry[];
  nextBefore: string | null;
}

/** Audit entries from `path` (which may already have filters), newest first, with "older entries". */
export function AuditTable({ path }: { path: string }) {
  const first = useApi<AuditPage>(path);
  const more = useAction();
  const [older, setOlder] = useState<{
    forPath: string;
    entries: AuditEntry[];
    next: string | null;
  }>();
  const extra = older?.forPath === path ? older : undefined;
  const entries = [...(first.data?.entries ?? []), ...(extra?.entries ?? [])];
  const next = extra ? extra.next : (first.data?.nextBefore ?? null);

  async function loadMore() {
    if (!next) return;
    const page = await more.run(() =>
      get<AuditPage>(`${path}${path.includes('?') ? '&' : '?'}before=${next}`),
    );
    if (page) {
      setOlder({
        forPath: path,
        entries: [...(extra?.entries ?? []), ...page.entries],
        next: page.nextBefore,
      });
    }
  }

  if (first.error) return <ErrorNote error={first.error} />;
  if (!first.data) return <Loading label={en.common.loading} />;
  if (entries.length === 0) return <p className="text-sm text-ink-muted">{t.empty}</p>;

  return (
    <div className="space-y-3">
      <Table head={[t.time, t.who, t.what, t.details]}>
        {entries.map((entry) => (
          <tr key={entry.id}>
            <Td className="whitespace-nowrap">{formatDateTime(entry.createdAt)}</Td>
            <Td>{entry.actorName ?? entry.actorType}</Td>
            <Td className="font-mono text-xs">{entry.action}</Td>
            <Td>
              {entry.changes ? (
                <details>
                  <summary className="cursor-pointer text-xs text-brand">{t.details}</summary>
                  <pre className="mt-1 max-w-md overflow-x-auto rounded bg-surface-sunken p-2 text-xs">
                    {JSON.stringify(entry.changes, null, 2)}
                  </pre>
                </details>
              ) : (
                en.common.none
              )}
            </Td>
          </tr>
        ))}
      </Table>
      <ErrorNote error={more.error} />
      {next && (
        <Button variant="secondary" onClick={() => void loadMore()} disabled={more.busy}>
          {more.busy ? en.common.loading : en.common.next}
        </Button>
      )}
    </div>
  );
}
