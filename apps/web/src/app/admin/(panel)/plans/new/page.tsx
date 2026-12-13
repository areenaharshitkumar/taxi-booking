import { PlanForm } from '@/components/admin/plan-form';
import { PageHeader } from '@/components/ui';
import { en } from '@/messages/en';

export default function NewPlanPage() {
  return (
    <>
      <PageHeader title={en.admin.plans.new} intro={en.admin.plans.coreHint} />
      <PlanForm />
    </>
  );
}
