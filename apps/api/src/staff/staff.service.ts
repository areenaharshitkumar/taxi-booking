import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type PermissionKey,
  STAFF_ROLE_KEYS,
  type StaffListView,
  type StaffMemberView,
  type StaffRoleKey,
} from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import type { UserPrincipal } from '../auth/principal';
import { RolesService } from '../auth/roles.service';
import { SessionService } from '../auth/session.service';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { PlanAccessService } from '../plans/plan-access.service';
import type { Db } from '../prisma/prisma.service';
import { currentTenant, type ResolvedTenant } from '../tenancy/tenant-context';
import { TenantDb } from '../tenancy/tenant-db.service';
import { countStaff } from './staff-count';

/** Roles shown on the staff screen. Drivers come with fleet management (Phase 7), customers have their own list. */
const STAFF_SCREEN_ROLES = ['owner', ...STAFF_ROLE_KEYS] as const;
type ScreenRole = (typeof STAFF_SCREEN_ROLES)[number];

const memberSelect = {
  id: true,
  name: true,
  email: true,
  mobile: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
  passwordHash: true,
  roles: { select: { role: { select: { key: true } } } },
} as const;

interface MemberRow {
  id: string;
  name: string;
  email: string;
  mobile: string | null;
  status: 'INVITED' | 'ACTIVE' | 'DISABLED';
  lastLoginAt: Date | null;
  createdAt: Date;
  passwordHash: string | null;
  roles: { role: { key: string } }[];
}

export interface InviteInput {
  name: string;
  email: string;
  mobile?: string | null;
  role: StaffRoleKey;
}

export interface StaffUpdateInput {
  name?: string;
  mobile?: string | null;
  role?: StaffRoleKey;
}

/** Main role for the screen: Owner first, then the strongest staff role. */
function mainRole(row: MemberRow): ScreenRole | null {
  const keys = new Set(row.roles.map((r) => r.role.key));
  return STAFF_SCREEN_ROLES.find((key) => keys.has(key)) ?? null;
}

function requireTenant(): ResolvedTenant {
  const tenant = currentTenant();
  if (!tenant) throw AppError.notFound();
  return tenant;
}

const cannotAct = (): AppError =>
  AppError.forbidden(
    'You cannot change this person: it is your own account, an Owner, or someone with more rights than you.',
  );

/**
 * Staff management of the current company (FR-OWN-04, FR-AUTH-08/11, ADR-0015 §4).
 *
 * No one can raise their own power: nobody acts on themselves or on an Owner here, and a user may give a
 * role to someone (or act on someone) only if every permission of that role is one the user has too.
 */
@Injectable()
export class StaffService {
  constructor(
    private readonly db: TenantDb,
    private readonly auth: AuthService,
    private readonly roles: RolesService,
    private readonly plans: PlanAccessService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async list(actor: UserPrincipal): Promise<StaffListView> {
    const tenantId = this.db.tenantId();
    const [actorPermissions, rolePermissions] = await Promise.all([
      this.roles.permissionsOf(tenantId, actor.userId),
      this.rolePermissions(),
    ]);
    const { rows, used, sessions } = await this.db.transaction(async (tx) => {
      const rows = (await tx.user.findMany({
        where: {
          tenantId,
          deletedAt: null,
          roles: { some: { role: { key: { in: [...STAFF_SCREEN_ROLES] } } } },
        },
        select: memberSelect,
        orderBy: [{ status: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      })) as MemberRow[];
      const sessions = await tx.authSession.groupBy({
        by: ['userId'],
        where: {
          tenantId,
          userId: { in: rows.map((r) => r.id) },
          revokedAt: null,
          refreshTokens: { some: { usedAt: null, expiresAt: { gt: new Date() } } },
        },
        _count: { _all: true },
      });
      return { rows, used: await countStaff(tx, tenantId), sessions };
    });
    const sessionCount = new Map(sessions.map((s) => [s.userId, s._count._all]));
    return {
      staff: rows.map((row) =>
        this.view(row, actor, actorPermissions, rolePermissions, sessionCount.get(row.id) ?? 0),
      ),
      limit: { max: await this.plans.limitOf('STAFF'), used },
    };
  }

  async invite(
    actor: UserPrincipal,
    input: InviteInput,
    client: ClientInfo,
  ): Promise<{ member: StaffMemberView; emailSent: boolean }> {
    const tenant = requireTenant();
    if (actor.tenantId !== tenant.id) throw AppError.notFound();
    await this.assertCanGive(actor, input.role);
    const result = await this.auth.invite(
      tenant,
      { email: input.email, name: input.name, roleKey: input.role, mobile: input.mobile ?? null },
      { actorType: 'USER', actorId: actor.userId },
      client,
      { requireNew: true, beforeCreate: (tx) => this.assertBelowLimit(tx, tenant.id) },
    );
    return { member: await this.member(actor, result.userId), emailSent: result.emailSent };
  }

  async update(
    actor: UserPrincipal,
    id: string,
    input: StaffUpdateInput,
    client: ClientInfo,
  ): Promise<StaffMemberView> {
    const tenantId = this.db.tenantId();
    const target = await this.requireManageable(actor, id);
    if (input.role) await this.assertCanGive(actor, input.role);
    await this.db.transaction(async (tx) => {
      const changes: Record<string, { from: string | null; to: string | null }> = {};
      const data: { name?: string; mobile?: string | null } = {};
      if (input.name !== undefined && input.name !== target.row.name) {
        data.name = input.name;
        changes.name = { from: target.row.name, to: input.name };
      }
      if (input.mobile !== undefined && input.mobile !== target.row.mobile) {
        data.mobile = input.mobile;
        changes.mobile = { from: target.row.mobile, to: input.mobile };
      }
      if (Object.keys(data).length > 0) await tx.user.update({ where: { id }, data });
      if (input.role && input.role !== target.role) {
        // One staff role at a time: the new one replaces the old one(s).
        await tx.userRole.deleteMany({
          where: {
            tenantId,
            userId: id,
            role: { key: { in: STAFF_ROLE_KEYS.filter((key) => key !== input.role) } },
          },
        });
        await this.roles.assignRole(tx, tenantId, id, input.role);
        changes.role = { from: target.role, to: input.role };
      }
      if (Object.keys(changes).length > 0) {
        await this.audit.record(
          {
            action: 'staff.updated',
            tenantId,
            actorType: 'USER',
            actorId: actor.userId,
            entityType: 'user',
            entityId: id,
            changes,
            client,
          },
          tx,
        );
      }
    });
    return this.member(actor, id);
  }

  /** Never deletes (FR-OWN-04): the person is logged out everywhere at once and cannot log in again. */
  async deactivate(actor: UserPrincipal, id: string, client: ClientInfo): Promise<StaffMemberView> {
    const tenantId = this.db.tenantId();
    const target = await this.requireManageable(actor, id);
    if (target.row.status !== 'DISABLED') {
      await this.db.transaction(async (tx) => {
        await tx.user.update({ where: { id }, data: { status: 'DISABLED' } });
        // Pending invitation and password reset links stop working.
        await tx.authToken.updateMany({
          where: { tenantId, userId: id, usedAt: null },
          data: { usedAt: new Date() },
        });
        await this.audit.record(
          {
            action: 'staff.deactivated',
            tenantId,
            actorType: 'USER',
            actorId: actor.userId,
            entityType: 'user',
            entityId: id,
            changes: { status: { from: target.row.status, to: 'DISABLED' } },
            client,
          },
          tx,
        );
      });
      await this.sessions.revokeAll({ kind: 'user', tenantId, userId: id }, 'DEACTIVATED');
    }
    return this.member(actor, id);
  }

  /**
   * Back to work: with a password → ACTIVE; never accepted the invitation → a new invitation.
   * Counts towards the staff limit again, so the limit is checked.
   */
  async reactivate(
    actor: UserPrincipal,
    id: string,
    client: ClientInfo,
  ): Promise<{ member: StaffMemberView; emailSent: boolean | null }> {
    const tenant = requireTenant();
    const target = await this.requireManageable(actor, id);
    if (target.row.status !== 'DISABLED') {
      throw new AppError(HttpStatus.CONFLICT, 'CONFLICT', 'This person is not deactivated.');
    }
    const status = target.row.passwordHash ? 'ACTIVE' : 'INVITED';
    await this.db.transaction(async (tx) => {
      await this.assertBelowLimit(tx, tenant.id);
      await tx.user.update({
        where: { id },
        data: { status, failedLoginCount: 0, lockedUntil: null },
      });
      await this.audit.record(
        {
          action: 'staff.reactivated',
          tenantId: tenant.id,
          actorType: 'USER',
          actorId: actor.userId,
          entityType: 'user',
          entityId: id,
          changes: { status: { from: 'DISABLED', to: status } },
          client,
        },
        tx,
      );
    });
    const emailSent =
      status === 'INVITED'
        ? (
            await this.auth.resendInvite(
              tenant,
              id,
              { actorType: 'USER', actorId: actor.userId },
              client,
            )
          ).emailSent
        : null;
    return { member: await this.member(actor, id), emailSent };
  }

  async resendInvite(
    actor: UserPrincipal,
    id: string,
    client: ClientInfo,
  ): Promise<{ emailSent: boolean }> {
    const tenant = requireTenant();
    await this.requireManageable(actor, id);
    return this.auth.resendInvite(tenant, id, { actorType: 'USER', actorId: actor.userId }, client);
  }

  /** FR-AUTH-08: ends every session of a staff member (they must log in again). */
  async forceLogout(
    actor: UserPrincipal,
    id: string,
    client: ClientInfo,
  ): Promise<{ sessionsEnded: number }> {
    const tenantId = this.db.tenantId();
    await this.requireManageable(actor, id);
    const sessionsEnded = await this.sessions.revokeAll(
      { kind: 'user', tenantId, userId: id },
      'FORCE_LOGOUT',
    );
    await this.audit.record({
      action: 'staff.force_logout',
      tenantId,
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'user',
      entityId: id,
      changes: { sessionsEnded },
      client,
    });
    return { sessionsEnded };
  }

  // ------------------------------------------------------------------ rules

  /** 403 PLAN_LIMIT_REACHED when the staff limit is full. Takes a per-company lock for this transaction. */
  private async assertBelowLimit(tx: Db, tenantId: string): Promise<void> {
    // pg_advisory_xact_lock returns "void", which the client cannot read: count the one row instead.
    await tx.$queryRaw`SELECT count(*) FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`staff-limit:${tenantId}`}, 0))) AS l`;
    const max = await this.plans.limitOf('STAFF', tx);
    if (max === null) return;
    const used = await countStaff(tx, tenantId);
    if (used >= max) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        'PLAN_LIMIT_REACHED',
        `Your plan allows ${max} staff member${max === 1 ? '' : 's'}, and ${used} ${used === 1 ? 'is' : 'are'} already invited or active. Deactivate someone or ask the platform team for a bigger plan.`,
        { limit: 'STAFF', max, used },
      );
    }
  }

  /** The actor may give this role only if they have every permission it has (no escalation). */
  private async assertCanGive(actor: UserPrincipal, role: StaffRoleKey): Promise<void> {
    const [actorPermissions, rolePermissions] = await Promise.all([
      this.roles.permissionsOf(actor.tenantId, actor.userId),
      this.rolePermissions(),
    ]);
    if (!isSubset(rolePermissions.get(role), actorPermissions)) {
      throw AppError.forbidden('You cannot give someone a role with more rights than you have.');
    }
  }

  /** A staff member the actor may act on, or 404 (not staff of this company) / 403 (see cannotAct). */
  private async requireManageable(
    actor: UserPrincipal,
    id: string,
  ): Promise<{ row: MemberRow; role: ScreenRole }> {
    const tenantId = this.db.tenantId();
    if (actor.tenantId !== tenantId) throw AppError.notFound();
    const row: MemberRow | null = await this.db.transaction((tx) =>
      tx.user.findFirst({ where: { id, tenantId, deletedAt: null }, select: memberSelect }),
    );
    const role = row ? mainRole(row) : null;
    if (!row || !role) throw AppError.notFound();
    const [actorPermissions, rolePermissions] = await Promise.all([
      this.roles.permissionsOf(tenantId, actor.userId),
      this.rolePermissions(),
    ]);
    if (!this.canManage(row, role, actor, actorPermissions, rolePermissions)) throw cannotAct();
    return { row, role };
  }

  private canManage(
    row: MemberRow,
    role: ScreenRole,
    actor: UserPrincipal,
    actorPermissions: Set<PermissionKey>,
    rolePermissions: Map<string, Set<PermissionKey>>,
  ): boolean {
    if (row.id === actor.userId || role === 'owner') return false;
    // Every staff role the person holds must be within the actor's rights.
    return row.roles
      .filter((r) => (STAFF_ROLE_KEYS as readonly string[]).includes(r.role.key))
      .every((r) => isSubset(rolePermissions.get(r.role.key), actorPermissions));
  }

  private async rolePermissions(): Promise<Map<string, Set<PermissionKey>>> {
    const tenantId = this.db.tenantId();
    const roles = await this.db.transaction((tx) =>
      tx.role.findMany({
        where: { tenantId },
        select: { key: true, permissions: { select: { permissionKey: true } } },
      }),
    );
    return new Map(
      roles.map((r) => [
        r.key,
        new Set(r.permissions.map((p) => p.permissionKey as PermissionKey)),
      ]),
    );
  }

  private async member(actor: UserPrincipal, id: string): Promise<StaffMemberView> {
    const list = await this.list(actor);
    const member = list.staff.find((m) => m.id === id);
    if (!member) throw AppError.notFound();
    return member;
  }

  private view(
    row: MemberRow,
    actor: UserPrincipal,
    actorPermissions: Set<PermissionKey>,
    rolePermissions: Map<string, Set<PermissionKey>>,
    activeSessions: number,
  ): StaffMemberView {
    const role = mainRole(row)!;
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      mobile: row.mobile,
      status: row.status,
      role,
      lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      activeSessions,
      manageable: this.canManage(row, role, actor, actorPermissions, rolePermissions),
      isMe: row.id === actor.userId,
    };
  }
}

function isSubset(needed: Set<PermissionKey> | undefined, available: Set<PermissionKey>): boolean {
  if (!needed) return false;
  for (const permission of needed) if (!available.has(permission)) return false;
  return true;
}
