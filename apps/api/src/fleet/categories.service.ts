import { HttpStatus, Injectable } from '@nestjs/common';
import { EXAMPLE_VEHICLE_CATEGORIES, type VehicleCategoryView } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import type { VehicleCategory } from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import { TenantDb } from '../tenancy/tenant-db.service';
import { isUniqueViolation } from './fleet-rules';
import type { CreateCategoryInput, UpdateCategoryInput } from './fleet.schemas';

type Plain = string | number | boolean | null;

const nameTaken = (name: string): AppError =>
  new AppError(
    HttpStatus.CONFLICT,
    'ALREADY_EXISTS',
    `A vehicle category named "${name}" already exists.`,
    { fields: [{ field: 'name', code: 'ALREADY_EXISTS', message: 'is already used' }] },
  );

/**
 * Vehicle categories of the current company (FR-FLT-01, ADR-0016 §3). Never deleted from the database:
 * deleted_at hides a category, and its name can be used again.
 */
@Injectable()
export class CategoriesService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<VehicleCategoryView[]> {
    const tenantId = this.db.tenantId();
    const rows = await this.db.transaction((tx) =>
      tx.vehicleCategory.findMany({
        where: { tenantId, deletedAt: null },
        include: { _count: { select: { vehicles: { where: { deletedAt: null } } } } },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        take: 1000,
      }),
    );
    return rows.map((row) => toView(row, row._count.vehicles));
  }

  async create(
    user: UserPrincipal,
    input: CreateCategoryInput,
    client: ClientInfo,
  ): Promise<VehicleCategoryView> {
    const tenantId = this.requireOwnTenant(user);
    const row = await this.write(input.name, () =>
      this.db.transaction(async (tx) => {
        await this.assertNameFree(tx, tenantId, input.name);
        const row = await tx.vehicleCategory.create({
          data: {
            tenantId,
            name: input.name,
            seats: input.seats,
            isAc: input.isAc,
            description: input.description ?? null,
            sortOrder: input.sortOrder,
            isActive: input.isActive,
          },
        });
        await this.audit.record(
          {
            action: 'vehicle_category.created',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'vehicle_category',
            entityId: row.id,
            changes: { name: row.name, seats: row.seats, isAc: row.isAc },
            client,
          },
          tx,
        );
        return row;
      }),
    );
    return toView(row, 0);
  }

  async update(
    user: UserPrincipal,
    id: string,
    input: UpdateCategoryInput,
    client: ClientInfo,
  ): Promise<VehicleCategoryView> {
    const tenantId = this.requireOwnTenant(user);
    await this.write(input.name ?? '', () =>
      this.db.transaction(async (tx) => {
        const before = await this.find(tx, tenantId, id);
        const after: Record<string, Plain> = {
          name: input.name ?? before.name,
          seats: input.seats ?? before.seats,
          isAc: input.isAc ?? before.isAc,
          description: input.description !== undefined ? input.description : before.description,
          sortOrder: input.sortOrder ?? before.sortOrder,
          isActive: input.isActive ?? before.isActive,
        };
        const changes: Record<string, { from: Plain; to: Plain }> = {};
        for (const [key, value] of Object.entries(after)) {
          const old = before[key as keyof VehicleCategory] as Plain;
          if (old !== value) changes[key] = { from: old, to: value };
        }
        if (Object.keys(changes).length === 0) return;
        if (changes.name && input.name!.toLowerCase() !== before.name.toLowerCase()) {
          await this.assertNameFree(tx, tenantId, input.name!);
        }
        await tx.vehicleCategory.update({
          where: { id },
          data: {
            name: after.name as string,
            seats: after.seats as number,
            isAc: after.isAc as boolean,
            description: after.description as string | null,
            sortOrder: after.sortOrder as number,
            isActive: after.isActive as boolean,
          },
        });
        await this.audit.record(
          {
            action: 'vehicle_category.updated',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'vehicle_category',
            entityId: id,
            changes,
            client,
          },
          tx,
        );
      }),
    );
    return this.get(id);
  }

  /** Refused while a vehicle that is not deleted uses the category (409). */
  async remove(user: UserPrincipal, id: string, client: ClientInfo): Promise<void> {
    const tenantId = this.requireOwnTenant(user);
    await this.db.transaction(async (tx) => {
      const before = await this.find(tx, tenantId, id);
      const inUse = await tx.vehicle.count({
        where: { tenantId, vehicleCategoryId: id, deletedAt: null },
      });
      if (inUse > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'CONFLICT',
          `${inUse} vehicle${inUse === 1 ? ' is' : 's are'} in this category. Move or delete ${inUse === 1 ? 'it' : 'them'} first, or set the category to inactive.`,
          { vehicles: inUse },
        );
      }
      await tx.vehicleCategory.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.record(
        {
          action: 'vehicle_category.deleted',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'vehicle_category',
          entityId: id,
          changes: { name: before.name },
          client,
        },
        tx,
      );
    });
  }

  /** Owner decision Q-P7-3: four editable examples, only while the company has no categories. */
  async addExamples(user: UserPrincipal, client: ClientInfo): Promise<VehicleCategoryView[]> {
    const tenantId = this.requireOwnTenant(user);
    await this.db.transaction(async (tx) => {
      // Two clicks at the same moment must not add the examples twice.
      await tx.$queryRaw`SELECT count(*) FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`vehicle-categories:${tenantId}`}, 0))) AS l`;
      const existing = await tx.vehicleCategory.count({ where: { tenantId, deletedAt: null } });
      if (existing > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'CONFLICT',
          'Examples can only be added while you have no vehicle categories.',
        );
      }
      await tx.vehicleCategory.createMany({
        data: EXAMPLE_VEHICLE_CATEGORIES.map((example, index) => ({
          tenantId,
          name: example.name,
          seats: example.seats,
          isAc: example.isAc,
          description: example.description,
          sortOrder: (index + 1) * 10,
        })),
      });
      await this.audit.record(
        {
          action: 'vehicle_category.examples_added',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'vehicle_category',
          changes: { names: EXAMPLE_VEHICLE_CATEGORIES.map((example) => example.name) },
          client,
        },
        tx,
      );
    });
    return this.list();
  }

  async get(id: string): Promise<VehicleCategoryView> {
    const tenantId = this.db.tenantId();
    const row = await this.db.transaction((tx) =>
      tx.vehicleCategory.findFirst({
        where: { id, tenantId, deletedAt: null },
        include: { _count: { select: { vehicles: { where: { deletedAt: null } } } } },
      }),
    );
    if (!row) throw AppError.notFound();
    return toView(row, row._count.vehicles);
  }

  // ------------------------------------------------------------------ helpers

  private requireOwnTenant(user: UserPrincipal): string {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    return tenantId;
  }

  private async find(tx: Db, tenantId: string, id: string): Promise<VehicleCategory> {
    const row = await tx.vehicleCategory.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!row) throw AppError.notFound();
    return row;
  }

  private async assertNameFree(tx: Db, tenantId: string, name: string): Promise<void> {
    const taken = await tx.vehicleCategory.count({
      where: { tenantId, deletedAt: null, name: { equals: name, mode: 'insensitive' } },
    });
    if (taken > 0) throw nameTaken(name);
  }

  /** The database has the last word on names (two people saving the same name at the same moment). */
  private async write<T>(name: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isUniqueViolation(error)) throw nameTaken(name);
      throw error;
    }
  }
}

function toView(row: VehicleCategory, vehicleCount: number): VehicleCategoryView {
  return {
    id: row.id,
    name: row.name,
    seats: row.seats,
    isAc: row.isAc,
    description: row.description,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    vehicleCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
