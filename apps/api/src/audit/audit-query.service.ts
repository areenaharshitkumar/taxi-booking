import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { isDateString } from '../common/dates';
import type { Prisma } from '../generated/prisma/client';
import { PlatformDb } from '../prisma/platform-db.service';
import type { Db } from '../prisma/prisma.service';
import { TenantDb } from '../tenancy/tenant-db.service';

/** Filters of the audit log viewers (FR-SA-08 and the company's own audit log). */
export const auditQuerySchema = z.strictObject({
  /** Exact action or a prefix such as "auth." */
  action: z
    .string()
    .trim()
    .regex(/^[a-z0-9_.]{1,80}$/, 'must be an action name such as "auth.login.failed" or "auth."')
    .optional(),
  actorId: z.uuid().optional(),
  /** Entries about one record, e.g. the platform entries about one company. */
  entityId: z.uuid().optional(),
  /** India-time calendar dates, both included. */
  from: z.string().refine(isDateString, 'must be a date YYYY-MM-DD').optional(),
  to: z.string().refine(isDateString, 'must be a date YYYY-MM-DD').optional(),
  /** Id of the last entry of the previous page. */
  before: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AuditQuery = z.output<typeof auditQuerySchema>;

export interface AuditEntryView {
  id: string;
  action: string;
  actorType: string;
  actorId: string | null;
  actorName: string | null;
  entityType: string | null;
  entityId: string | null;
  changes: unknown;
  createdAt: string;
}

export interface AuditPage {
  entries: AuditEntryView[];
  /** Pass as `before` to get the next (older) page; null = no more entries. */
  nextBefore: string | null;
}

/** Start of an India-time day as a UTC instant. */
const startOfIndiaDay = (date: string): Date => new Date(`${date}T00:00:00+05:30`);

const entrySelect = {
  id: true,
  action: true,
  actorType: true,
  actorId: true,
  entityType: true,
  entityId: true,
  changes: true,
  createdAt: true,
} as const satisfies Prisma.AuditLogSelect;

/**
 * Reads the audit log for one scope at a time: the platform entries (platform role) or ONE company's
 * entries (TenantDb, RLS). Never several companies at once.
 */
@Injectable()
export class AuditQueryService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly platformDb: PlatformDb,
  ) {}

  /**
   * The current tenant's own entries. Super Admin actors are shown as "Platform support" to the company;
   * with `showAdminNames` (Super Admin viewers) their names are shown instead.
   */
  async forCurrentTenant(query: AuditQuery, showAdminNames = false): Promise<AuditPage> {
    const tenantId = this.tenantDb.tenantId();
    const { page, names } = await this.tenantDb.transaction(async (tx) => {
      const result = await this.page(tx, { tenantId }, query);
      const userIds = [
        ...new Set(
          result.rows.filter((r) => r.actorType === 'USER' && r.actorId).map((r) => r.actorId!),
        ),
      ];
      const users = userIds.length
        ? await tx.user.findMany({
            where: { tenantId, id: { in: userIds } },
            select: { id: true, name: true },
          })
        : [];
      return { page: result, names: new Map(users.map((u) => [u.id, u.name])) };
    });
    const adminNames = showAdminNames
      ? await this.adminNames(
          page.rows
            .filter((r) => r.actorType === 'PLATFORM_ADMIN' && r.actorId)
            .map((r) => r.actorId!),
        )
      : new Map<string, string>();
    return this.toPage(page, (row) => {
      if (row.actorType === 'USER' && row.actorId) return names.get(row.actorId) ?? null;
      if (row.actorType === 'PLATFORM_ADMIN') {
        return (row.actorId && adminNames.get(row.actorId)) || 'Platform support';
      }
      return row.actorType === 'SYSTEM' ? 'System' : null;
    });
  }

  /** Platform entries (logins of Super Admins, company management, ...). */
  async platformEntries(query: AuditQuery): Promise<AuditPage> {
    const page = await this.page(this.platformDb, { tenantId: null }, query);
    const names = await this.adminNames(
      page.rows.filter((r) => r.actorType === 'PLATFORM_ADMIN' && r.actorId).map((r) => r.actorId!),
    );
    return this.toPage(page, (row) =>
      row.actorType === 'PLATFORM_ADMIN' && row.actorId
        ? (names.get(row.actorId) ?? null)
        : row.actorType === 'SYSTEM'
          ? 'System'
          : null,
    );
  }

  /** Names of Super Admins (platform role), e.g. to label support actions in a company's log. */
  async adminNames(ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const admins = await this.platformDb.platformAdmin.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, name: true },
    });
    return new Map(admins.map((a) => [a.id, a.name]));
  }

  private async page(db: Db, scope: { tenantId: string | null }, query: AuditQuery) {
    const where: Prisma.AuditLogWhereInput = { tenantId: scope.tenantId };
    if (query.action) {
      where.action = query.action.endsWith('.') ? { startsWith: query.action } : query.action;
    }
    if (query.actorId) where.actorId = query.actorId;
    if (query.entityId) where.entityId = query.entityId;
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: startOfIndiaDay(query.from) } : {}),
        ...(query.to ? { lt: new Date(startOfIndiaDay(query.to).getTime() + 86_400_000) } : {}),
      };
    }
    const conditions: Prisma.AuditLogWhereInput[] = [where];
    if (query.before) {
      const cursor = await db.auditLog.findFirst({
        where: { id: query.before, tenantId: scope.tenantId },
        select: { id: true, createdAt: true },
      });
      // An unknown cursor (or one of another scope) gives an empty page, never another scope's rows.
      if (!cursor) return { rows: [], hasMore: false };
      conditions.push({
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      });
    }
    const rows = await db.auditLog.findMany({
      where: { AND: conditions },
      select: entrySelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    return { rows: rows.slice(0, query.limit), hasMore: rows.length > query.limit };
  }

  private toPage(
    page: { rows: Prisma.AuditLogGetPayload<{ select: typeof entrySelect }>[]; hasMore: boolean },
    nameOf: (row: { actorType: string; actorId: string | null }) => string | null,
  ): AuditPage {
    const entries = page.rows.map((row) => ({
      id: row.id,
      action: row.action,
      actorType: row.actorType,
      actorId: row.actorId,
      actorName: nameOf(row),
      entityType: row.entityType,
      entityId: row.entityId,
      changes: row.changes,
      createdAt: row.createdAt.toISOString(),
    }));
    return {
      entries,
      nextBefore: page.hasMore && entries.length > 0 ? entries[entries.length - 1]!.id : null,
    };
  }
}
