import { STAFF_ROLE_KEYS } from '@taxi/shared';
import type { Db } from '../prisma/prisma.service';

/**
 * How many people count towards the plan's staff limit (owner decision Q-P6-1, ADR-0015 §4): users with a
 * staff role (Manager, Booking staff, Accountant) who are invited or active. Owners, drivers, customers and
 * deactivated users do not count. Runs inside the caller's tenant transaction (RLS: one company only).
 */
export function countStaff(tx: Db, tenantId: string): Promise<number> {
  return tx.user.count({
    where: {
      tenantId,
      deletedAt: null,
      status: { in: ['INVITED', 'ACTIVE'] },
      roles: { some: { role: { key: { in: [...STAFF_ROLE_KEYS] } } } },
      NOT: { roles: { some: { role: { key: 'owner' } } } },
    },
  });
}
