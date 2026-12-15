import type { CustomerView } from '@taxi/shared';
import { Badge } from '@/components/ui';
import { en } from '@/messages/en';

const t = en.manage.customers;

/** Website account / added by staff / anonymised. */
export function CustomerBadges({ customer }: { customer: CustomerView }) {
  if (customer.anonymised) return <Badge>{t.anonymised}</Badge>;
  return customer.registered ? (
    <Badge tone="brand">{t.registered}</Badge>
  ) : (
    <Badge>{t.phone}</Badge>
  );
}
