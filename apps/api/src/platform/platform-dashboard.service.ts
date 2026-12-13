import { Injectable } from '@nestjs/common';
import { SUBSCRIPTION_STATUSES, type SubscriptionStatus } from '@taxi/shared';
import { addDays, todayIn, toDbDate } from '../common/dates';
import { PlatformDb } from '../prisma/platform-db.service';

/** FR-SA-10: basic counts only (rich analytics are "Later"). Platform data only. */
@Injectable()
export class PlatformDashboardService {
  constructor(private readonly platformDb: PlatformDb) {}

  async summary() {
    const today = todayIn();
    const [byStatus, setupIncomplete, bySubscription, trialsEndingSoon] = await Promise.all([
      this.platformDb.tenant.groupBy({ by: ['status'], _count: { _all: true } }),
      this.platformDb.tenant.count({ where: { setupCompletedAt: null } }),
      this.platformDb.tenantSubscription.groupBy({ by: ['status'], _count: { _all: true } }),
      this.platformDb.tenantSubscription.count({
        where: {
          status: 'TRIAL',
          trialEndsOn: { gte: toDbDate(today), lte: toDbDate(addDays(today, 7)) },
        },
      }),
    ]);
    const tenants = { ACTIVE: 0, SUSPENDED: 0 };
    for (const row of byStatus) tenants[row.status] = row._count._all;
    const subscriptions = Object.fromEntries(SUBSCRIPTION_STATUSES.map((s) => [s, 0])) as Record<
      SubscriptionStatus,
      number
    >;
    for (const row of bySubscription) subscriptions[row.status] = row._count._all;
    return {
      tenants: {
        total: tenants.ACTIVE + tenants.SUSPENDED,
        active: tenants.ACTIVE,
        suspended: tenants.SUSPENDED,
        setupIncomplete,
      },
      subscriptions,
      trialsEndingWithin7Days: trialsEndingSoon,
      /** Bookings arrive in Phase 9; until then there is nothing to count. */
      bookingsThisMonth: null,
      today,
    };
  }
}
