import { Injectable } from '@nestjs/common';
import { type DriverPortalProfile, type DriverTripsView, expiryState } from '@taxi/shared';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import { fromDbDate, toDbDate } from '../common/dates';
import type { Driver } from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { TenantDb } from '../tenancy/tenant-db.service';
import { toLeaveView } from './drivers.service';
import { companyToday } from './fleet-rules';

/**
 * The driver area (06 §11.4, ADR-0016 §7): a driver sees only their OWN record, found through their login.
 * There is no driver id in any path, so a driver cannot ask for anybody else.
 */
@Injectable()
export class DriverPortalService {
  constructor(private readonly db: TenantDb) {}

  async me(user: UserPrincipal): Promise<DriverPortalProfile> {
    const tenantId = this.requireOwnTenant(user);
    const { driver, today, leave } = await this.db.transaction(async (tx) => {
      const driver = await this.driverOf(tx, tenantId, user.userId);
      const today = await companyToday(tx, tenantId);
      return {
        driver,
        today,
        leave: await tx.driverUnavailability.findMany({
          where: { tenantId, driverId: driver.id, endsOn: { gte: toDbDate(today) } },
          orderBy: [{ startsOn: 'asc' }, { id: 'asc' }],
          take: 20,
        }),
      };
    });
    const licenceExpiry = fromDbDate(driver.licenceExpiry);
    return {
      name: driver.name,
      mobile: driver.mobile,
      licenceExpiry,
      licenceState: expiryState(today, licenceExpiry),
      status: driver.status,
      company: currentTenant()?.displayName ?? '',
      upcomingLeave: leave.map(toLeaveView),
    };
  }

  /** Trips exist from Phase 9: then this lists the trips of this driver only (T10). */
  async trips(user: UserPrincipal, scope: 'upcoming' | 'history'): Promise<DriverTripsView> {
    const tenantId = this.requireOwnTenant(user);
    await this.db.transaction((tx) => this.driverOf(tx, tenantId, user.userId));
    return { scope, trips: [], availableFromPhase: 9 };
  }

  private requireOwnTenant(user: UserPrincipal): string {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    return tenantId;
  }

  /** The driver record linked to this login; none (e.g. the login was removed) → 404. */
  private async driverOf(tx: Db, tenantId: string, userId: string): Promise<Driver> {
    const driver = await tx.driver.findFirst({ where: { tenantId, userId, deletedAt: null } });
    if (!driver) throw AppError.notFound('No driver profile is linked to this login.');
    return driver;
  }
}
