'use client';

import { AuditTable } from '@/components/admin/audit-table';
import { Needs } from '@/components/manage/manage-shell';
import { PageHeader } from '@/components/ui';
import { en } from '@/messages/en';

/** The company's own audit log (plan module "Audit"). */
export default function AuditPage() {
  return (
    <Needs permission="audit.read" module="audit">
      <PageHeader title={en.manage.nav.audit} />
      <AuditTable path="/tenant/audit-logs" />
    </Needs>
  );
}
