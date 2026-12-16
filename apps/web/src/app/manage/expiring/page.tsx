'use client';

import { EXPIRY_WARNING_DAYS, type ExpiringView } from '@taxi/shared';
import Link from 'next/link';
import { useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { ExpiryBadge } from '@/components/manage/fleet-badges';
import { Needs } from '@/components/manage/manage-shell';
import { Alert, Field, Loading, PageHeader, Select, Table, Td } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.fleet;
const WINDOWS = [EXPIRY_WARNING_DAYS, 60, 90];

/** FR-FLT-04 / FR-DRV-02: expired and soon-expiring vehicle documents and driving licences. */
export default function ExpiringPage() {
  const [days, setDays] = useState(EXPIRY_WARNING_DAYS);
  const list = useApi<ExpiringView>(`/fleet/expiring?days=${days}`);

  return (
    <Needs permission="fleet.read" module="fleet">
      <PageHeader title={t.expiringTitle} intro={t.expiringIntro(days)} />
      <div className="grid max-w-4xl gap-6">
        <div className="max-w-xs">
          <Field label={t.window} htmlFor="days">
            <Select id="days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {WINDOWS.map((value) => (
                <option key={value} value={value}>
                  {t.windowDays(value)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <ErrorNote error={list.error} />
        {!list.data ? (
          !list.error && <Loading label={en.common.loading} />
        ) : list.data.items.length === 0 ? (
          <Alert tone="ok">{t.nothingExpiring}</Alert>
        ) : (
          <Table head={[t.what, t.vehicleOrDriver, t.expiryDate, '']}>
            {list.data.items.map((item) => (
              <tr key={`${item.kind}-${item.id}`}>
                <Td>{t.docTypes[item.docType]}</Td>
                <Td>
                  <Link
                    href={
                      item.kind === 'DRIVER_LICENCE'
                        ? `/manage/drivers/${item.subject.id}`
                        : `/manage/vehicles/${item.subject.id}`
                    }
                    className={`font-medium text-brand underline underline-offset-4 ${
                      item.kind === 'VEHICLE_DOCUMENT' ? 'font-mono' : ''
                    }`}
                  >
                    {item.subject.label}
                  </Link>
                </Td>
                <Td className="whitespace-nowrap">{formatDate(item.expiryDate)}</Td>
                <Td>
                  <ExpiryBadge state={item.state} daysLeft={item.daysLeft} />
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {list.data && !list.data.includesLicences && (
          <p className="text-xs text-ink-muted">{t.licencesHidden}</p>
        )}
      </div>
    </Needs>
  );
}
