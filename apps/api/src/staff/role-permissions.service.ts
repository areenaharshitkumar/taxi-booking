import { HttpStatus, Injectable } from '@nestjs/common';
import {
  DELEGABLE_PERMISSIONS,
  PERMISSIONS,
  type PermissionKey,
  type RoleView,
  STAFF_ROLE_KEYS,
  SYSTEM_ROLE_KEYS,
} from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { PlanAccessService } from '../plans/plan-access.service';
import { TenantDb } from '../tenancy/tenant-db.service';

const DELEGABLE = new Set<PermissionKey>(DELEGABLE_PERMISSIONS);
const EDITABLE = new Set<string>(STAFF_ROLE_KEYS);
/** Roles shown on the roles screen: Owner (read-only) and the three staff roles. */
const SHOWN = SYSTEM_ROLE_KEYS.filter((key) => key === 'owner' || EDITABLE.has(key));

/**
 * The Owner switches permissions of Manager / Booking staff / Accountant on and off (FR-AUTH-11, Q-P6-2,
 * ADR-0015 §5). Owner-only permissions can never be given; a permission outside the plan cannot be switched on.
 * Permissions are read on every request, so a change works at once.
 */
@Injectable()
export class RolePermissionsService {
  constructor(
    private readonly db: TenantDb,
    private readonly plans: PlanAccessService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<RoleView[]> {
    const tenantId = this.db.tenantId();
    const modules = await this.plans.enabledModules();
    const roles = await this.db.transaction((tx) =>
      tx.role.findMany({
        where: { tenantId, key: { in: [...SHOWN] } },
        select: {
          id: true,
          key: true,
          name: true,
          permissions: { select: { permissionKey: true } },
          _count: { select: { users: { where: { user: { deletedAt: null } } } } },
        },
      }),
    );
    return SHOWN.flatMap((key) => {
      const role = roles.find((r) => r.key === key);
      if (!role) return [];
      const granted = new Set(role.permissions.map((p) => p.permissionKey));
      const editable = EDITABLE.has(role.key);
      return [
        {
          id: role.id,
          key: role.key,
          name: role.name,
          editable,
          members: role._count.users,
          permissions: (Object.keys(PERMISSIONS) as PermissionKey[])
            .filter((p) => !p.endsWith('_portal.access'))
            .map((p) => {
              const inPlan = modules.has(PERMISSIONS[p].module);
              return {
                key: p,
                module: PERMISSIONS[p].module,
                description: PERMISSIONS[p].description,
                granted: granted.has(p),
                canGrant: editable && DELEGABLE.has(p) && inPlan,
                inPlan,
              };
            }),
        },
      ];
    });
  }

  /** Replaces the permission set of one staff role. */
  async update(
    actor: UserPrincipal,
    roleId: string,
    wanted: PermissionKey[],
    client: ClientInfo,
  ): Promise<RoleView> {
    const tenantId = this.db.tenantId();
    if (actor.tenantId !== tenantId) throw AppError.notFound();
    const notDelegable = wanted.filter((p) => !DELEGABLE.has(p));
    if (notDelegable.length > 0) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'Some of these permissions stay with the Owner and cannot be given to another role.',
        { permissions: notDelegable },
      );
    }
    const modules = await this.plans.enabledModules();
    const changes = await this.db.transaction(async (tx) => {
      const role = await tx.role.findFirst({
        where: { id: roleId, tenantId },
        select: { id: true, key: true, permissions: { select: { permissionKey: true } } },
      });
      if (!role) throw AppError.notFound();
      if (!EDITABLE.has(role.key)) {
        throw AppError.forbidden('Only Manager, Booking staff and Accountant can be changed.');
      }
      const before = new Set(role.permissions.map((p) => p.permissionKey as PermissionKey));
      const after = new Set(wanted);
      const added = [...after].filter((p) => !before.has(p)).sort();
      const removed = [...before].filter((p) => !after.has(p)).sort();
      // Never beyond the plan: a permission of a module the plan does not include cannot be switched ON.
      const outsidePlan = added.filter((p) => !modules.has(PERMISSIONS[p].module));
      if (outsidePlan.length > 0) {
        throw new AppError(
          HttpStatus.FORBIDDEN,
          'MODULE_NOT_IN_PLAN',
          'Some of these permissions are not part of your plan.',
          { permissions: outsidePlan },
        );
      }
      if (removed.length > 0) {
        await tx.rolePermission.deleteMany({
          where: { tenantId, roleId: role.id, permissionKey: { in: removed } },
        });
      }
      if (added.length > 0) {
        await tx.rolePermission.createMany({
          data: added.map((permissionKey) => ({ tenantId, roleId: role.id, permissionKey })),
        });
      }
      if (added.length > 0 || removed.length > 0) {
        await this.audit.record(
          {
            action: 'role.permissions.updated',
            tenantId,
            actorType: 'USER',
            actorId: actor.userId,
            entityType: 'role',
            entityId: role.id,
            changes: { role: role.key, added, removed },
            client,
          },
          tx,
        );
      }
      return role.id;
    });
    const view = (await this.list()).find((r) => r.id === changes);
    if (!view) throw AppError.notFound();
    return view;
  }
}
