import { Injectable } from '@nestjs/common';
import {
  DEFAULT_ROLE_PERMISSIONS,
  type PermissionKey,
  SYSTEM_ROLE_KEYS,
  SYSTEM_ROLE_NAMES,
  type SystemRoleKey,
} from '@taxi/shared';
import type { Db } from '../prisma/prisma.service';
import { TenantDb } from '../tenancy/tenant-db.service';

/**
 * Creates the system roles of a tenant with their default permission bundles (SRS §4.N).
 * Idempotent: running it again adds missing roles/permissions and never removes anything, so an
 * Owner's later adjustments are kept. Used by tenant creation (Phase 5) and the dev seed.
 */
export async function ensureSystemRoles(
  db: Db,
  tenantId: string,
): Promise<Record<SystemRoleKey, string>> {
  const ids = {} as Record<SystemRoleKey, string>;
  for (const key of SYSTEM_ROLE_KEYS) {
    const role = await db.role.upsert({
      where: { tenantId_key: { tenantId, key } },
      create: { tenantId, key, name: SYSTEM_ROLE_NAMES[key], isSystem: true },
      update: {},
      select: { id: true },
    });
    ids[key] = role.id;
    await db.rolePermission.createMany({
      data: DEFAULT_ROLE_PERMISSIONS[key].map((permissionKey) => ({
        tenantId,
        roleId: role.id,
        permissionKey,
      })),
      skipDuplicates: true,
    });
  }
  return ids;
}

/** Reads a user's roles and effective permissions. Always scoped by tenant (filter + RLS via TenantDb). */
@Injectable()
export class RolesService {
  constructor(private readonly db: TenantDb) {}

  /**
   * The union of permissions of all the user's roles. Read from the database on every check, so a
   * role change takes effect on the next request (no stale permissions in tokens).
   */
  async permissionsOf(tenantId: string, userId: string): Promise<Set<PermissionKey>> {
    const rows = await this.db.transaction((tx) =>
      tx.rolePermission.findMany({
        where: { tenantId, role: { users: { some: { tenantId, userId } } } },
        select: { permissionKey: true },
        distinct: ['permissionKey'],
      }),
    );
    return new Set(rows.map((row) => row.permissionKey as PermissionKey));
  }

  async rolesOf(tenantId: string, userId: string): Promise<{ key: string; name: string }[]> {
    const rows = await this.db.transaction((tx) =>
      tx.userRole.findMany({
        where: { tenantId, userId },
        select: { role: { select: { key: true, name: true } } },
        orderBy: { role: { key: 'asc' } },
      }),
    );
    return rows.map((row) => row.role);
  }

  async assignRole(
    db: Db,
    tenantId: string,
    userId: string,
    roleKey: SystemRoleKey,
  ): Promise<void> {
    const role = await db.role.findUniqueOrThrow({
      where: { tenantId_key: { tenantId, key: roleKey } },
      select: { id: true },
    });
    await db.userRole.upsert({
      where: { userId_roleId: { userId, roleId: role.id } },
      create: { tenantId, userId, roleId: role.id },
      update: {},
    });
  }
}
