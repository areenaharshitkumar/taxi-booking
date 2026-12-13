'use client';

import type { PlanView } from '@taxi/shared';
import { useParams } from 'next/navigation';
import { ErrorNote } from '@/components/admin/bits';
import { PlanForm } from '@/components/admin/plan-form';
import { Loading, PageHeader } from '@/components/ui';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

export default function EditPlanPage() {
  const { id } = useParams<{ id: string }>();
  const plan = useApi<PlanView>(`/platform/plans/${id}`);
  if (plan.error) return <ErrorNote error={plan.error} />;
  if (!plan.data) return <Loading label={en.common.loading} />;
  return (
    <>
      <PageHeader title={plan.data.name} intro={en.admin.plans.intro} />
      <PlanForm plan={plan.data} />
    </>
  );
}
