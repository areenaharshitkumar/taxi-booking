import { HttpStatus, Injectable } from '@nestjs/common';
import {
  COUNTED_DRIVER_STATUSES,
  COUNTED_VEHICLE_STATUSES,
  type DriverStatus,
  type LimitView,
  type VehicleStatus,
} from '@taxi/shared';
import { AppError } from '../common/app-error';
import { todayIn } from '../common/dates';
import { Prisma } from '../generated/prisma/client';
import { PlanAccessService } from '../plans/plan-access.service';
import type { Db } from '../prisma/prisma.service';
import { ensureSettings } from '../tenancy/tenant-settings.service';

export type FleetLimitKey = 'VEHICLES' | 'DRIVERS';

/** Owner decision Q-P7-1: ACTIVE and MAINTENANCE vehicles count towards the plan's vehicle limit. */
export function isCountedVehicle(status: VehicleStatus): boolean {
  return (COUNTED_VEHICLE_STATUSES as readonly VehicleStatus[]).includes(status);
}

/** Owner decision Q-P7-1: ACTIVE and ON_LEAVE drivers count towards the plan's driver limit. */
export function isCountedDriver(status: DriverStatus): boolean {
  return (COUNTED_DRIVER_STATUSES as readonly DriverStatus[]).includes(status);
}

/** Vehicles that count towards the limit. Runs inside the caller's tenant transaction (RLS: one company). */
export function countVehicles(tx: Db, tenantId: string): Promise<number> {
  return tx.vehicle.count({
    where: { tenantId, deletedAt: null, status: { in: [...COUNTED_VEHICLE_STATUSES] } },
  });
}

/** Drivers that count towards the limit. Runs inside the caller's tenant transaction (RLS: one company). */
export function countDrivers(tx: Db, tenantId: string): Promise<number> {
  return tx.driver.count({
    where: { tenantId, deletedAt: null, status: { in: [...COUNTED_DRIVER_STATUSES] } },
  });
}

/** Today's date ("YYYY-MM-DD") in the company's time zone (expiry dates and leave are whole local days). */
export async function companyToday(tx: Db, tenantId: string, now = new Date()): Promise<string> {
  const settings = await ensureSettings(tx, tenantId);
  return todayIn(settings.timezone, now);
}

/** A unique-index violation (e.g. two people saving the same registration number at the same moment). */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** 409 STALE_UPDATE when the screen sent the `updatedAt` it loaded and someone else saved in between (06 §8). */
export function assertFresh(version: string | undefined, updatedAt: Date, what: string): void {
  if (version !== undefined && new Date(version).getTime() !== updatedAt.getTime()) {
    throw new AppError(
      HttpStatus.CONFLICT,
      'STALE_UPDATE',
      `Someone else changed this ${what} after you opened it. Reload the page and try again.`,
      { currentVersion: updatedAt.toISOString() },
    );
  }
}

/** Plan limits for vehicles and drivers (ADR-0016 §2), checked like the staff limit (ADR-0015 §4). */
@Injectable()
export class FleetLimits {
  constructor(private readonly plans: PlanAccessService) {}

  /**
   * 403 PLAN_LIMIT_REACHED when one more counted vehicle / driver would pass the plan's limit. Takes a
   * per-company lock for the rest of the transaction, so two people adding at the same moment cannot both pass.
   */
  async assertRoom(tx: Db, tenantId: string, limit: FleetLimitKey): Promise<void> {
    const lockKey = `${limit === 'VEHICLES' ? 'vehicle' : 'driver'}-limit:${tenantId}`;
    // pg_advisory_xact_lock returns "void", which the client cannot read: count the one row instead.
    await tx.$queryRaw`SELECT count(*) FROM (SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))) AS l`;
    const max = await this.plans.limitOf(limit, tx);
    if (max === null) return;
    const used =
      limit === 'VEHICLES' ? await countVehicles(tx, tenantId) : await countDrivers(tx, tenantId);
    if (used < max) return;
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const message =
      limit === 'VEHICLES'
        ? `Your plan allows ${plural(max, 'vehicle')}, and ${used} ${used === 1 ? 'is' : 'are'} active or in maintenance. Set a vehicle to inactive or ask the platform team for a bigger plan.`
        : `Your plan allows ${plural(max, 'driver')}, and ${used} ${used === 1 ? 'is' : 'are'} active or on leave. Set a driver to inactive or ask the platform team for a bigger plan.`;
    throw new AppError(HttpStatus.FORBIDDEN, 'PLAN_LIMIT_REACHED', message, { limit, max, used });
  }

  /** Used and maximum for the list screens and the dashboard. */
  async view(tx: Db, tenantId: string, limit: FleetLimitKey): Promise<LimitView> {
    const [max, used] = await Promise.all([
      this.plans.limitOf(limit, tx),
      limit === 'VEHICLES' ? countVehicles(tx, tenantId) : countDrivers(tx, tenantId),
    ]);
    return { max, used };
  }
}
