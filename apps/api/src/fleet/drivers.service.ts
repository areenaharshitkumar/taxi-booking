import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type DriverLeaveView,
  type DriverListView,
  type DriverView,
  expiryState,
  normaliseLicenceNo,
} from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import type { UserPrincipal } from '../auth/principal';
import { SessionService } from '../auth/session.service';
import { AppError } from '../common/app-error';
import { fromDbDate, fromDbDateOrNull, toDbDate } from '../common/dates';
import type { ClientInfo } from '../common/request-context';
import type { Driver, DriverUnavailability, Prisma } from '../generated/prisma/client';
import { PlanAccessService } from '../plans/plan-access.service';
import type { Db } from '../prisma/prisma.service';
import { currentTenant, type ResolvedTenant } from '../tenancy/tenant-context';
import { TenantDb } from '../tenancy/tenant-db.service';
import {
  assertFresh,
  companyToday,
  FleetLimits,
  isCountedDriver,
  isUniqueViolation,
} from './fleet-rules';
import type {
  CreateDriverInput,
  DriverListQuery,
  LeaveInput,
  UpdateDriverInput,
} from './fleet.schemas';

const driverInclude = {
  user: { select: { email: true, status: true, lastLoginAt: true } },
} as const satisfies Prisma.DriverInclude;

type DriverRow = Prisma.DriverGetPayload<{ include: typeof driverInclude }>;

/** Personal text fields: the audit log names them when they change, never their values (07 §14). */
type PersonalTextField = 'name' | 'mobile' | 'altMobile' | 'address' | 'licenceNo';

const licenceTaken = (): AppError =>
  new AppError(
    HttpStatus.CONFLICT,
    'ALREADY_EXISTS',
    'A driver with this driving licence number already exists.',
    { fields: [{ field: 'licenceNo', code: 'ALREADY_EXISTS', message: 'is already used' }] },
  );

/** Leave overlaps are decided by the database (exclusion constraint driver_unavailability_no_overlap). */
function isOverlapViolation(error: unknown): boolean {
  return error instanceof Error && /driver_unavailability_no_overlap|23P01/.test(error.message);
}

const overlap = (from?: string, to?: string): AppError =>
  new AppError(
    HttpStatus.CONFLICT,
    'CONFLICT',
    from && to
      ? `This leave overlaps another leave of the driver (${from} to ${to}).`
      : 'This leave overlaps another leave of the driver.',
    { fields: [{ field: 'fromDate', code: 'OVERLAP', message: 'overlaps another leave' }] },
  );

function requireTenant(): ResolvedTenant {
  const tenant = currentTenant();
  if (!tenant) throw AppError.notFound();
  return tenant;
}

/**
 * Drivers of the current company, their leave and their optional login (FR-DRV-01…03, ADR-0016 §6–7).
 * Everything runs through TenantDb (RLS: the company of the request); another company's id is simply 404.
 */
@Injectable()
export class DriversService {
  constructor(
    private readonly db: TenantDb,
    private readonly limits: FleetLimits,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly plans: PlanAccessService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ drivers

  async list(query: DriverListQuery): Promise<DriverListView> {
    const tenantId = this.db.tenantId();
    const where: Prisma.DriverWhereInput = { tenantId, deletedAt: null };
    if (query.status) where.status = query.status;
    if (query.q) {
      const digits = query.q.replace(/\D/g, '');
      const licence = normaliseLicenceNo(query.q);
      where.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        ...(digits.length >= 3 ? [{ mobile: { contains: digits } }] : []),
        ...(licence.length >= 3 ? [{ licenceNo: { contains: licence } }] : []),
      ];
    }
    const { rows, limit, today, away } = await this.db.transaction(async (tx) => {
      const today = await companyToday(tx, tenantId);
      return {
        rows: await tx.driver.findMany({
          where,
          include: driverInclude,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: 1000,
        }),
        limit: await this.limits.view(tx, tenantId, 'DRIVERS'),
        today,
        away: await this.onLeave(tx, tenantId, today),
      };
    });
    return { drivers: rows.map((row) => toDriverView(row, today, away.has(row.id))), limit };
  }

  async get(id: string): Promise<DriverView> {
    const tenantId = this.db.tenantId();
    const { row, today, away } = await this.db.transaction(async (tx) => {
      const today = await companyToday(tx, tenantId);
      return {
        row: await tx.driver.findFirst({
          where: { id, tenantId, deletedAt: null },
          include: driverInclude,
        }),
        today,
        away: await this.onLeave(tx, tenantId, today, id),
      };
    });
    if (!row) throw AppError.notFound();
    return toDriverView(row, today, away.has(row.id));
  }

  async create(
    user: UserPrincipal,
    input: CreateDriverInput,
    client: ClientInfo,
  ): Promise<DriverView> {
    const tenantId = this.requireOwnTenant(user);
    const id = await this.write(() =>
      this.db.transaction(async (tx) => {
        if (isCountedDriver(input.status)) await this.limits.assertRoom(tx, tenantId, 'DRIVERS');
        await this.assertLicenceFree(tx, tenantId, input.licenceNo);
        const row = await tx.driver.create({
          data: {
            tenantId,
            name: input.name,
            mobile: input.mobile,
            altMobile: input.altMobile ?? null,
            address: input.address ?? null,
            licenceNo: input.licenceNo,
            licenceExpiry: toDbDate(input.licenceExpiry),
            joiningDate: input.joiningDate ? toDbDate(input.joiningDate) : null,
            status: input.status,
          },
        });
        await this.audit.record(
          {
            action: 'driver.created',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'driver',
            entityId: row.id,
            changes: { status: row.status },
            client,
          },
          tx,
        );
        return row.id;
      }),
    );
    return this.get(id);
  }

  /**
   * Edits the profile or the status. INACTIVE → counted status checks the plan's limit (Q-P7-1). Becoming INACTIVE
   * disables the login and ends its sessions at once; becoming active again re-enables a login with a password.
   */
  async update(
    user: UserPrincipal,
    id: string,
    input: UpdateDriverInput,
    client: ClientInfo,
  ): Promise<DriverView> {
    const tenantId = this.requireOwnTenant(user);
    const loginToEnd = await this.write(() =>
      this.db.transaction(async (tx) => {
        const before = await this.findDriver(tx, tenantId, id);
        assertFresh(input.version, before.updatedAt, 'driver');
        const data: Prisma.DriverUncheckedUpdateInput = {};
        const fields: string[] = [];
        const set = (field: PersonalTextField, value: unknown, old: unknown) => {
          if (value === undefined || value === old) return;
          (data as Record<string, unknown>)[field] = value;
          fields.push(field);
        };
        set('name', input.name, before.name);
        set('mobile', input.mobile, before.mobile);
        set('altMobile', input.altMobile, before.altMobile);
        set('address', input.address, before.address);
        set('licenceNo', input.licenceNo, before.licenceNo);
        if (
          input.licenceExpiry !== undefined &&
          input.licenceExpiry !== fromDbDate(before.licenceExpiry)
        ) {
          data.licenceExpiry = toDbDate(input.licenceExpiry);
          fields.push('licenceExpiry');
        }
        if (
          input.joiningDate !== undefined &&
          input.joiningDate !== fromDbDateOrNull(before.joiningDate)
        ) {
          data.joiningDate = input.joiningDate ? toDbDate(input.joiningDate) : null;
          fields.push('joiningDate');
        }
        const statusChange =
          input.status !== undefined && input.status !== before.status
            ? { from: before.status, to: input.status }
            : null;
        if (statusChange) data.status = statusChange.to;
        if (fields.length === 0 && !statusChange) return null;

        if (data.licenceNo !== undefined) {
          await this.assertLicenceFree(tx, tenantId, data.licenceNo as string);
        }
        let loginToEnd: string | null = null;
        if (statusChange) {
          if (!isCountedDriver(statusChange.from) && isCountedDriver(statusChange.to)) {
            await this.limits.assertRoom(tx, tenantId, 'DRIVERS');
          }
          if (before.userId) {
            if (statusChange.to === 'INACTIVE') {
              await this.disableLogin(tx, tenantId, before.userId, false);
              loginToEnd = before.userId;
            } else if (statusChange.from === 'INACTIVE') {
              await this.enableLogin(tx, tenantId, before.userId);
            }
          }
        }
        await tx.driver.update({ where: { id }, data });
        await this.audit.record(
          {
            action: 'driver.updated',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'driver',
            entityId: id,
            changes: {
              ...(fields.length > 0 ? { fields } : {}),
              ...(statusChange ? { status: statusChange } : {}),
            },
            client,
          },
          tx,
        );
        return loginToEnd;
      }),
    );
    if (loginToEnd) {
      await this.sessions.revokeAll({ kind: 'user', tenantId, userId: loginToEnd }, 'DEACTIVATED');
    }
    return this.get(id);
  }

  /** Soft delete: hidden everywhere, the licence number is free again, a login is removed. */
  async remove(user: UserPrincipal, id: string, client: ClientInfo): Promise<void> {
    const tenantId = this.requireOwnTenant(user);
    const userId = await this.db.transaction(async (tx) => {
      const before = await this.findDriver(tx, tenantId, id);
      if (before.userId) await this.disableLogin(tx, tenantId, before.userId, true);
      await tx.driver.update({ where: { id }, data: { deletedAt: new Date(), userId: null } });
      await this.audit.record(
        {
          action: 'driver.deleted',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'driver',
          entityId: id,
          changes: { status: before.status, hadLogin: before.userId !== null },
          client,
        },
        tx,
      );
      return before.userId;
    });
    if (userId) {
      await this.sessions.revokeAll({ kind: 'user', tenantId, userId }, 'DEACTIVATED');
    }
  }

  // ------------------------------------------------------------------ login (Q-P7-2)

  /**
   * Invites the driver to log in (the staff invitation email, a single-use link). A pending invitation is sent
   * again. Needs the plan module "portals" (the driver area).
   */
  async inviteLogin(
    user: UserPrincipal,
    id: string,
    email: string | undefined,
    client: ClientInfo,
  ): Promise<{ driver: DriverView; emailSent: boolean }> {
    const tenant = requireTenant();
    const tenantId = this.requireOwnTenant(user);
    if (!(await this.plans.enabledModules()).has('portals')) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        'MODULE_NOT_IN_PLAN',
        'Driver logins need the driver area, which is not part of your plan.',
        { module: 'portals' },
      );
    }
    const driver = await this.db.transaction((tx) =>
      tx.driver.findFirst({ where: { id, tenantId, deletedAt: null }, include: driverInclude }),
    );
    if (!driver) throw AppError.notFound();
    if (driver.status === 'INACTIVE') {
      throw new AppError(
        HttpStatus.CONFLICT,
        'CONFLICT',
        'This driver is inactive. Make the driver active first.',
      );
    }
    const actor = { actorType: 'USER' as const, actorId: user.userId };

    if (driver.userId && driver.user) {
      if (driver.user.status !== 'INVITED') {
        throw new AppError(
          HttpStatus.CONFLICT,
          'CONFLICT',
          'This driver already has a login. Remove it first to invite another email address.',
        );
      }
      if (email !== undefined && email !== driver.user.email) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'CONFLICT',
          `An invitation was already sent to ${driver.user.email}. Remove the login first to use another email address.`,
        );
      }
      const { emailSent } = await this.auth.resendInvite(tenant, driver.userId, actor, client);
      await this.audit.record({
        action: 'driver.login.invited',
        tenantId,
        actorType: 'USER',
        actorId: user.userId,
        entityType: 'driver',
        entityId: id,
        changes: { resent: true },
        client,
      });
      return { driver: await this.get(id), emailSent };
    }

    if (email === undefined) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Enter the email address the driver will log in with.',
        { fields: [{ field: 'email', code: 'REQUIRED', message: 'is required' }] },
      );
    }
    const { emailSent } = await this.auth.invite(
      tenant,
      { email, name: driver.name, roleKey: 'driver', mobile: driver.mobile },
      actor,
      client,
      {
        requireNew: true,
        afterCreate: async (tx, userId) => {
          // Lock the driver row: two invitations at the same moment must not both link a login.
          const [locked] = await tx.$queryRaw<
            { user_id: string | null; deleted_at: Date | null }[]
          >`
            SELECT user_id, deleted_at FROM drivers WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
          if (!locked || locked.deleted_at) throw AppError.notFound();
          if (locked.user_id) {
            throw new AppError(HttpStatus.CONFLICT, 'CONFLICT', 'This driver already has a login.');
          }
          await tx.driver.update({ where: { id }, data: { userId } });
          await this.audit.record(
            {
              action: 'driver.login.invited',
              tenantId,
              actorType: 'USER',
              actorId: user.userId,
              entityType: 'driver',
              entityId: id,
              changes: { resent: false },
              client,
            },
            tx,
          );
        },
      },
    );
    return { driver: await this.get(id), emailSent };
  }

  /** Ends the login: the account is disabled and released (its email can be used again), sessions end at once. */
  async removeLogin(user: UserPrincipal, id: string, client: ClientInfo): Promise<DriverView> {
    const tenantId = this.requireOwnTenant(user);
    const userId = await this.db.transaction(async (tx) => {
      const before = await this.findDriver(tx, tenantId, id);
      if (!before.userId) {
        throw new AppError(HttpStatus.CONFLICT, 'CONFLICT', 'This driver has no login.');
      }
      await this.disableLogin(tx, tenantId, before.userId, true);
      await tx.driver.update({ where: { id }, data: { userId: null } });
      await this.audit.record(
        {
          action: 'driver.login.removed',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'driver',
          entityId: id,
          client,
        },
        tx,
      );
      return before.userId;
    });
    await this.sessions.revokeAll({ kind: 'user', tenantId, userId }, 'LOGIN_REMOVED');
    return this.get(id);
  }

  // ------------------------------------------------------------------ leave (FR-DRV-03)

  async leave(driverId: string): Promise<DriverLeaveView[]> {
    const tenantId = this.db.tenantId();
    const rows = await this.db.transaction(async (tx) => {
      await this.findDriver(tx, tenantId, driverId);
      return tx.driverUnavailability.findMany({
        where: { tenantId, driverId },
        orderBy: [{ startsOn: 'desc' }, { id: 'asc' }],
        take: 200,
      });
    });
    return rows.map(toLeaveView);
  }

  async addLeave(
    user: UserPrincipal,
    driverId: string,
    input: LeaveInput,
    client: ClientInfo,
  ): Promise<DriverLeaveView> {
    const tenantId = this.requireOwnTenant(user);
    try {
      const row = await this.db.transaction(async (tx) => {
        await this.findDriver(tx, tenantId, driverId);
        // A friendly message with the dates; the exclusion constraint still decides (two saves at once).
        const clash = await tx.driverUnavailability.findFirst({
          where: {
            tenantId,
            driverId,
            startsOn: { lte: toDbDate(input.toDate) },
            endsOn: { gte: toDbDate(input.fromDate) },
          },
        });
        if (clash) throw overlap(fromDbDate(clash.startsOn), fromDbDate(clash.endsOn));
        const row = await tx.driverUnavailability.create({
          data: {
            tenantId,
            driverId,
            startsOn: toDbDate(input.fromDate),
            endsOn: toDbDate(input.toDate),
            reason: input.reason ?? null,
            createdByUserId: user.userId,
          },
        });
        // The dates are logged, never the reason (it may be medical).
        await this.audit.record(
          {
            action: 'driver.leave.added',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'driver',
            entityId: driverId,
            changes: { fromDate: input.fromDate, toDate: input.toDate },
            client,
          },
          tx,
        );
        return row;
      });
      return toLeaveView(row);
    } catch (error) {
      if (isOverlapViolation(error)) throw overlap();
      throw error;
    }
  }

  async removeLeave(user: UserPrincipal, id: string, client: ClientInfo): Promise<void> {
    const tenantId = this.requireOwnTenant(user);
    await this.db.transaction(async (tx) => {
      const row = await tx.driverUnavailability.findFirst({
        where: { id, tenantId, driver: { deletedAt: null } },
      });
      if (!row) throw AppError.notFound();
      await tx.driverUnavailability.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'driver.leave.removed',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'driver',
          entityId: row.driverId,
          changes: { fromDate: fromDbDate(row.startsOn), toDate: fromDbDate(row.endsOn) },
          client,
        },
        tx,
      );
    });
  }

  // ------------------------------------------------------------------ helpers

  private requireOwnTenant(user: UserPrincipal): string {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    return tenantId;
  }

  private async findDriver(tx: Db, tenantId: string, id: string): Promise<Driver> {
    const row = await tx.driver.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!row) throw AppError.notFound();
    return row;
  }

  /** Ids of drivers with a leave entry covering `today` (company time zone). */
  private async onLeave(
    tx: Db,
    tenantId: string,
    today: string,
    driverId?: string,
  ): Promise<Set<string>> {
    const day = toDbDate(today);
    const rows = await tx.driverUnavailability.findMany({
      where: {
        tenantId,
        ...(driverId ? { driverId } : {}),
        startsOn: { lte: day },
        endsOn: { gte: day },
      },
      select: { driverId: true },
    });
    return new Set(rows.map((row) => row.driverId));
  }

  private async assertLicenceFree(tx: Db, tenantId: string, licenceNo: string): Promise<void> {
    const taken = await tx.driver.count({ where: { tenantId, licenceNo, deletedAt: null } });
    if (taken > 0) throw licenceTaken();
  }

  /**
   * The login stops working: DISABLED and open links cancelled. `release` also frees the email (deleted_at),
   * for "remove login" and a deleted driver. Sessions are ended by the caller after the transaction.
   */
  private async disableLogin(tx: Db, tenantId: string, userId: string, release: boolean) {
    const now = new Date();
    await tx.user.update({
      where: { id: userId },
      data: { status: 'DISABLED', ...(release ? { deletedAt: now } : {}) },
    });
    await tx.authToken.updateMany({
      where: { tenantId, userId, usedAt: null },
      data: { usedAt: now },
    });
  }

  /** Back to work: a login with a password is ACTIVE again; one that never set a password stays INVITED. */
  private async enableLogin(tx: Db, tenantId: string, userId: string) {
    const login = await tx.user.findFirst({
      where: { id: userId, tenantId, deletedAt: null },
      select: { passwordHash: true },
    });
    if (!login) return;
    await tx.user.update({
      where: { id: userId },
      data: {
        status: login.passwordHash ? 'ACTIVE' : 'INVITED',
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
  }

  /** The database has the last word on licence numbers (two people saving at the same moment). */
  private async write<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isUniqueViolation(error)) throw licenceTaken();
      throw error;
    }
  }
}

export function toDriverView(row: DriverRow, today: string, onLeaveToday: boolean): DriverView {
  const licenceExpiry = fromDbDate(row.licenceExpiry);
  return {
    id: row.id,
    name: row.name,
    mobile: row.mobile,
    altMobile: row.altMobile,
    address: row.address,
    licenceNo: row.licenceNo,
    licenceExpiry,
    licenceState: expiryState(today, licenceExpiry),
    joiningDate: fromDbDateOrNull(row.joiningDate),
    status: row.status,
    login: row.user
      ? {
          email: row.user.email,
          status: row.user.status,
          lastLoginAt: row.user.lastLoginAt?.toISOString() ?? null,
        }
      : null,
    onLeaveToday,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toLeaveView(row: DriverUnavailability): DriverLeaveView {
  return {
    id: row.id,
    fromDate: fromDbDate(row.startsOn),
    toDate: fromDbDate(row.endsOn),
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}
