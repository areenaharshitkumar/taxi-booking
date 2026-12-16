import { HttpStatus, Injectable } from '@nestjs/common';
import type { EmptyReturnMode, RouteView } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { assertFresh, isUniqueViolation } from '../fleet/fleet-rules';
import { Prisma, type RouteDistance } from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import { TenantDb } from '../tenancy/tenant-db.service';
import { Dec } from './engine/decimal';
import { changedFields, invalid, requireOwnTenant } from './pricing-common';
import type { CreateRouteInput, UpdateRouteInput } from './pricing.schemas';

const MAX_ROUTES = 1000;

const routeTaken = (from: string, to: string, reverse: boolean): AppError =>
  new AppError(
    HttpStatus.CONFLICT,
    'ALREADY_EXISTS',
    reverse
      ? `The route ${to} → ${from} already exists, and one of the two works both ways. Edit that route instead.`
      : `The route ${from} → ${to} already exists.`,
    { fields: [{ field: 'toCity', code: 'ALREADY_EXISTS', message: 'this route already exists' }] },
  );

/** Case-insensitive equality on a city column (city names never contain % or _, see cityField). */
const sameCity = (value: string) => ({ equals: value, mode: 'insensitive' as const });

/**
 * Finds the route for a trip (ADR-0017 §5): the exact direction first, then the reverse of a route that works both
 * ways. Runs inside the caller's tenant transaction (RLS: one company).
 */
export async function findRoute(
  tx: Db,
  tenantId: string,
  from: string,
  to: string,
): Promise<RouteDistance | null> {
  const exact = await tx.routeDistance.findFirst({
    where: { tenantId, deletedAt: null, fromCity: sameCity(from), toCity: sameCity(to) },
  });
  if (exact) return exact;
  return tx.routeDistance.findFirst({
    where: {
      tenantId,
      deletedAt: null,
      bidirectional: true,
      fromCity: sameCity(to),
      toCity: sameCity(from),
    },
  });
}

/** Routes of the company that are not deleted (setup checklist, ADR-0017 §12). */
export async function routeCount(tx: Db, tenantId: string): Promise<number> {
  return tx.routeDistance.count({ where: { tenantId, deletedAt: null } });
}

/** The company's route table (FR-QTE-02, ADR-0017 §5). Routes are hidden with deleted_at, never deleted. */
@Injectable()
export class RoutesService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async list(q?: string): Promise<RouteView[]> {
    const tenantId = this.db.tenantId();
    const rows = await this.db.transaction((tx) =>
      tx.routeDistance.findMany({
        where: {
          tenantId,
          deletedAt: null,
          ...(q
            ? {
                OR: [
                  { fromCity: { contains: q, mode: 'insensitive' } },
                  { toCity: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        orderBy: [{ fromCity: 'asc' }, { toCity: 'asc' }, { id: 'asc' }],
        take: MAX_ROUTES,
      }),
    );
    return rows.map(toView);
  }

  async get(id: string): Promise<RouteView> {
    const tenantId = this.db.tenantId();
    return toView(await this.db.transaction((tx) => this.find(tx, tenantId, id)));
  }

  async create(
    user: UserPrincipal,
    input: CreateRouteInput,
    client: ClientInfo,
  ): Promise<RouteView> {
    const tenantId = requireOwnTenant(this.db, user);
    const row = await this.write(input.fromCity, input.toCity, () =>
      this.db.transaction(async (tx) => {
        await this.assertFree(tx, tenantId, input.fromCity, input.toCity, input.bidirectional);
        const row = await tx.routeDistance.create({
          data: {
            tenantId,
            fromCity: input.fromCity,
            toCity: input.toCity,
            distanceKm: input.distanceKm,
            durationMinutes: input.durationMinutes,
            bidirectional: input.bidirectional,
            tollEstimate: input.tollEstimate,
            parkingEstimate: input.parkingEstimate,
            emptyReturnMode: input.emptyReturnMode,
            emptyReturnValue: input.emptyReturnValue,
            notes: input.notes,
          },
        });
        await this.audit.record(
          {
            action: 'route.created',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'route',
            entityId: row.id,
            changes: auditable(row),
            client,
          },
          tx,
        );
        return row;
      }),
    );
    return toView(row);
  }

  async update(
    user: UserPrincipal,
    id: string,
    input: UpdateRouteInput,
    client: ClientInfo,
  ): Promise<RouteView> {
    const tenantId = requireOwnTenant(this.db, user);
    const row = await this.write(input.fromCity ?? '', input.toCity ?? '', () =>
      this.db.transaction(async (tx) => {
        const before = await this.find(tx, tenantId, id);
        assertFresh(input.version, before.updatedAt, 'route');
        const next = {
          fromCity: input.fromCity ?? before.fromCity,
          toCity: input.toCity ?? before.toCity,
          bidirectional: input.bidirectional ?? before.bidirectional,
          emptyReturnMode:
            input.emptyReturnMode !== undefined ? input.emptyReturnMode : before.emptyReturnMode,
          // A new mode without a value (e.g. back to NONE or the company rule) drops the old value.
          emptyReturnValue:
            input.emptyReturnValue !== undefined
              ? input.emptyReturnValue
              : input.emptyReturnMode !== undefined
                ? null
                : (before.emptyReturnValue?.toFixed(2) ?? null),
        };
        // The empty-return pair is checked as a whole (one of the two may come from the stored route).
        const issues = emptyReturnIssues(next.emptyReturnMode, next.emptyReturnValue);
        if (next.fromCity.toLowerCase() === next.toCity.toLowerCase()) {
          issues.push({ path: ['toCity'], message: 'must differ from the "from" city' });
        }
        if (issues.length > 0) throw invalid(issues);
        const renamed =
          next.fromCity.toLowerCase() !== before.fromCity.toLowerCase() ||
          next.toCity.toLowerCase() !== before.toCity.toLowerCase();
        if (renamed || next.bidirectional !== before.bidirectional) {
          await this.assertFree(tx, tenantId, next.fromCity, next.toCity, next.bidirectional, id);
        }
        const after = await tx.routeDistance.update({
          where: { id },
          data: {
            ...next,
            distanceKm: input.distanceKm,
            durationMinutes: input.durationMinutes,
            tollEstimate: input.tollEstimate,
            parkingEstimate: input.parkingEstimate,
            notes: input.notes,
          },
        });
        const changes = changedFields(auditable(before), auditable(after));
        if (Object.keys(changes).length > 0) {
          await this.audit.record(
            {
              action: 'route.updated',
              tenantId,
              actorType: 'USER',
              actorId: user.userId,
              entityType: 'route',
              entityId: id,
              changes: changes as Prisma.InputJsonValue,
              client,
            },
            tx,
          );
        }
        return after;
      }),
    );
    return toView(row);
  }

  /** Hidden from the table and from new quotes; quotes already made keep their snapshot. */
  async remove(user: UserPrincipal, id: string, client: ClientInfo): Promise<void> {
    const tenantId = requireOwnTenant(this.db, user);
    await this.db.transaction(async (tx) => {
      const before = await this.find(tx, tenantId, id);
      await tx.routeDistance.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.record(
        {
          action: 'route.deleted',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'route',
          entityId: id,
          changes: { fromCity: before.fromCity, toCity: before.toCity },
          client,
        },
        tx,
      );
    });
  }

  // ------------------------------------------------------------------ helpers

  private async find(tx: Db, tenantId: string, id: string): Promise<RouteDistance> {
    const row = await tx.routeDistance.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!row) throw AppError.notFound();
    return row;
  }

  /**
   * The same direction may exist once. The reverse direction may exist as its own route only when neither of the two
   * works both ways (otherwise a lookup could find two answers).
   */
  private async assertFree(
    tx: Db,
    tenantId: string,
    from: string,
    to: string,
    bidirectional: boolean,
    exceptId?: string,
  ): Promise<void> {
    const notSelf = exceptId ? { id: { not: exceptId } } : {};
    const same = await tx.routeDistance.count({
      where: {
        tenantId,
        deletedAt: null,
        fromCity: sameCity(from),
        toCity: sameCity(to),
        ...notSelf,
      },
    });
    if (same > 0) throw routeTaken(from, to, false);
    const reverse = await tx.routeDistance.findFirst({
      where: {
        tenantId,
        deletedAt: null,
        fromCity: sameCity(to),
        toCity: sameCity(from),
        ...notSelf,
      },
      select: { bidirectional: true },
    });
    if (reverse && (reverse.bidirectional || bidirectional)) throw routeTaken(from, to, true);
  }

  /** The database has the last word (two people saving the same route at the same moment). */
  private async write<T>(from: string, to: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isUniqueViolation(error)) throw routeTaken(from, to, false);
      throw error;
    }
  }
}

function emptyReturnIssues(mode: EmptyReturnMode | null, value: string | null) {
  const issues: { path: string[]; message: string }[] = [];
  if (mode === 'FIXED_KM' || mode === 'PERCENT') {
    const max = mode === 'FIXED_KM' ? 5000 : 100;
    if (value === null || new Dec(value).lessThan(1) || new Dec(value).greaterThan(max)) {
      issues.push({
        path: ['emptyReturnValue'],
        message:
          mode === 'FIXED_KM' ? 'enter the km (1–5000)' : 'enter the % of the distance (1–100)',
      });
    }
  } else if (value !== null) {
    issues.push({ path: ['emptyReturnValue'], message: 'only for a fixed km or a % empty return' });
  }
  return issues;
}

/** Plain values for the audit log (no personal data in routes). */
function auditable(row: RouteDistance) {
  return {
    fromCity: row.fromCity,
    toCity: row.toCity,
    distanceKm: row.distanceKm.toFixed(1),
    durationMinutes: row.durationMinutes,
    bidirectional: row.bidirectional,
    tollEstimate: row.tollEstimate?.toFixed(2) ?? null,
    parkingEstimate: row.parkingEstimate?.toFixed(2) ?? null,
    emptyReturnMode: row.emptyReturnMode,
    emptyReturnValue: row.emptyReturnValue?.toFixed(2) ?? null,
    notes: row.notes,
  };
}

export function toView(row: RouteDistance): RouteView {
  return {
    id: row.id,
    fromCity: row.fromCity,
    toCity: row.toCity,
    distanceKm: row.distanceKm.toFixed(1),
    durationMinutes: row.durationMinutes,
    bidirectional: row.bidirectional,
    tollEstimate: row.tollEstimate?.toFixed(2) ?? null,
    parkingEstimate: row.parkingEstimate?.toFixed(2) ?? null,
    emptyReturnMode: row.emptyReturnMode,
    emptyReturnValue: row.emptyReturnValue?.toFixed(2) ?? null,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
