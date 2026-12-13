'use client';

import { ErrorNote } from '@/components/admin/bits';
import { Badge, Loading, PageHeader, Table, Td } from '@/components/ui';
import { formatDateTime } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.features;

interface Flag {
  key: string;
  description: string;
  enabled: boolean;
  providerReady: boolean;
  updatedAt: string;
}

/**
 * Platform switches of the paid services. They stay "Coming soon" until the owner writes
 * "ENABLE <service>" (CLAUDE.md); the API refuses to switch one on before that.
 */
export default function FeaturesPage() {
  const flags = useApi<Flag[]>('/platform/feature-flags');
  return (
    <>
      <PageHeader title={t.title} intro={t.intro} />
      <ErrorNote error={flags.error} />
      {!flags.data ? (
        <Loading label={en.common.loading} />
      ) : (
        <Table head={[t.title, en.admin.companies.status, t.updated]}>
          {flags.data.map((flag) => (
            <tr key={flag.key}>
              <Td>
                <p className="font-semibold">{flag.description}</p>
                <p className="font-mono text-xs text-ink-muted">{flag.key}</p>
              </Td>
              <Td>
                {flag.enabled ? (
                  <Badge tone="ok">{t.enabled}</Badge>
                ) : (
                  <Badge tone="neutral">{t.comingSoon}</Badge>
                )}
              </Td>
              <Td>{formatDateTime(flag.updatedAt)}</Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
