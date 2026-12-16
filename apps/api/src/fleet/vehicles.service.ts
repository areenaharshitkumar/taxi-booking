import { HttpStatus, Injectable } from '@nestjs/common';
import {
  daysUntil,
  type ExpiringView,
  type ExpiryItem,
  expiryState,
  normaliseRegistrationNo,
  VEHICLE_DOC_TYPES,
  type VehicleDocumentView,
  type VehicleListView,
  type VehicleView,
} from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../auth/principal';
import { RolesService } from '../auth/roles.service';
import { AppError } from '../common/app-error';
import { addDays, fromDbDate, toDbDate } from '../common/dates';
import type { ClientInfo } from '../common/request-context';
import type { Prisma, Vehicle, VehicleDocument } from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import { TenantDb } from '../tenancy/tenant-db.service';
import {
  assertFresh,
  companyToday,
  FleetLimits,
  isCountedVehicle,
  isUniqueViolation,
} from './fleet-rules';
import type {
  CreateDocumentInput,
  CreateVehicleInput,
  UpdateDocumentInput,
  UpdateVehicleInput,
  VehicleListQuery,
} from './fleet.schemas';

type Plain = string | number | boolean | null;
type Changes = Record<string, { from: Plain; to: Plain }>;

const vehicleInclude = {
  category: { select: { id: true, name: true } },
  documents: { select: { expiryDate: true } },
} as const satisfies Prisma.VehicleInclude;

type VehicleRow = Prisma.VehicleGetPayload<{ include: typeof vehicleInclude }>;

const DOC_ORDER = new Map<string, number>(VEHICLE_DOC_TYPES.map((type, index) => [type, index]));

const registrationTaken = (registrationNo: string): AppError =>
  new AppError(
    HttpStatus.CONFLICT,
    'ALREADY_EXISTS',
    `A vehicle with registration number ${registrationNo} already exists.`,
    {
      fields: [{ field: 'registrationNo', code: 'ALREADY_EXISTS', message: 'is already used' }],
    },
  );

const unknownCategory = (): AppError =>
  new AppError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Please choose a vehicle category.', {
    fields: [{ field: 'categoryId', code: 'NOT_FOUND', message: 'is not one of your categories' }],
  });

/**
 * Vehicles and their document expiry dates (FR-FLT-02…06, ADR-0016 §4–5). Everything runs through TenantDb
 * (the company of the request, RLS); ids of another company simply do not exist here (404).
 */
@Injectable()
export class VehiclesService {
  constructor(
    private readonly db: TenantDb,
    private readonly limits: FleetLimits,
    private readonly roles: RolesService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ vehicles

  async list(query: VehicleListQuery): Promise<VehicleListView> {
    const tenantId = this.db.tenantId();
    const where: Prisma.VehicleWhereInput = { tenantId, deletedAt: null };
    if (query.status) where.status = query.status;
    if (query.categoryId) where.vehicleCategoryId = query.categoryId;
    if (query.q) {
      const plate = normaliseRegistrationNo(query.q);
      where.OR = [
        { makeModel: { contains: query.q, mode: 'insensitive' } },
        ...(plate ? [{ registrationNo: { contains: plate } }] : []),
      ];
    }
    const { rows, limit, today } = await this.db.transaction(async (tx) => ({
      rows: await tx.vehicle.findMany({
        where,
        include: vehicleInclude,
        orderBy: [{ registrationNo: 'asc' }, { id: 'asc' }],
        take: 1000,
      }),
      limit: await this.limits.view(tx, tenantId, 'VEHICLES'),
      today: await companyToday(tx, tenantId),
    }));
    return { vehicles: rows.map((row) => toVehicleView(row, today)), limit };
  }

  async get(id: string): Promise<VehicleView> {
    const tenantId = this.db.tenantId();
    const { row, today } = await this.db.transaction(async (tx) => ({
      row: await tx.vehicle.findFirst({
        where: { id, tenantId, deletedAt: null },
        include: vehicleInclude,
      }),
      today: await companyToday(tx, tenantId),
    }));
    if (!row) throw AppError.notFound();
    return toVehicleView(row, today);
  }

  async create(
    user: UserPrincipal,
    input: CreateVehicleInput,
    client: ClientInfo,
  ): Promise<VehicleView> {
    const tenantId = this.requireOwnTenant(user);
    const id = await this.write(input.registrationNo, () =>
      this.db.transaction(async (tx) => {
        await this.assertCategory(tx, tenantId, input.categoryId);
        if (isCountedVehicle(input.status)) await this.limits.assertRoom(tx, tenantId, 'VEHICLES');
        await this.assertRegistrationFree(tx, tenantId, input.registrationNo);
        const row = await tx.vehicle.create({
          data: {
            tenantId,
            vehicleCategoryId: input.categoryId,
            registrationNo: input.registrationNo,
            makeModel: input.makeModel,
            seatingCapacity: input.seatingCapacity,
            isAc: input.isAc,
            fuelType: input.fuelType ?? null,
            colour: input.colour ?? null,
            status: input.status,
          },
        });
        await this.audit.record(
          {
            action: 'vehicle.created',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'vehicle',
            entityId: row.id,
            changes: { registrationNo: row.registrationNo, status: row.status },
            client,
          },
          tx,
        );
        return row.id;
      }),
    );
    return this.get(id);
  }

  async update(
    user: UserPrincipal,
    id: string,
    input: UpdateVehicleInput,
    client: ClientInfo,
  ): Promise<VehicleView> {
    const tenantId = this.requireOwnTenant(user);
    await this.write(input.registrationNo ?? '', () =>
      this.db.transaction(async (tx) => {
        const before = await this.findVehicle(tx, tenantId, id);
        assertFresh(input.version, before.updatedAt, 'vehicle');
        const after = {
          vehicleCategoryId: input.categoryId ?? before.vehicleCategoryId,
          registrationNo: input.registrationNo ?? before.registrationNo,
          makeModel: input.makeModel ?? before.makeModel,
          seatingCapacity: input.seatingCapacity ?? before.seatingCapacity,
          isAc: input.isAc ?? before.isAc,
          fuelType: input.fuelType !== undefined ? input.fuelType : before.fuelType,
          colour: input.colour !== undefined ? input.colour : before.colour,
          status: input.status ?? before.status,
        };
        const changes: Changes = {};
        for (const [key, value] of Object.entries(after)) {
          const old = before[key as keyof Vehicle] as Plain;
          if (old !== value) changes[key] = { from: old, to: value };
        }
        if (Object.keys(changes).length === 0) return;
        if (changes.vehicleCategoryId)
          await this.assertCategory(tx, tenantId, after.vehicleCategoryId);
        if (changes.registrationNo)
          await this.assertRegistrationFree(tx, tenantId, after.registrationNo);
        // Back from INACTIVE into a counted status: one more vehicle against the plan's limit (Q-P7-1).
        if (!isCountedVehicle(before.status) && isCountedVehicle(after.status)) {
          await this.limits.assertRoom(tx, tenantId, 'VEHICLES');
        }
        await tx.vehicle.update({ where: { id }, data: after });
        await this.audit.record(
          {
            action: 'vehicle.updated',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'vehicle',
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

  /** Soft delete: hidden everywhere, the registration number is free again; the documents stay for the record. */
  async remove(user: UserPrincipal, id: string, client: ClientInfo): Promise<void> {
    const tenantId = this.requireOwnTenant(user);
    await this.db.transaction(async (tx) => {
      const before = await this.findVehicle(tx, tenantId, id);
      await tx.vehicle.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.record(
        {
          action: 'vehicle.deleted',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'vehicle',
          entityId: id,
          changes: { registrationNo: before.registrationNo, status: before.status },
          client,
        },
        tx,
      );
    });
  }

  // ------------------------------------------------------------------ documents

  async documents(vehicleId: string): Promise<VehicleDocumentView[]> {
    const tenantId = this.db.tenantId();
    const { rows, today } = await this.db.transaction(async (tx) => {
      await this.findVehicle(tx, tenantId, vehicleId);
      return {
        rows: await tx.vehicleDocument.findMany({ where: { tenantId, vehicleId } }),
        today: await companyToday(tx, tenantId),
      };
    });
    return rows
      .sort((a, b) => DOC_ORDER.get(a.docType)! - DOC_ORDER.get(b.docType)!)
      .map((row) => toDocumentView(row, today));
  }

  async addDocument(
    user: UserPrincipal,
    vehicleId: string,
    input: CreateDocumentInput,
    client: ClientInfo,
  ): Promise<VehicleDocumentView> {
    const tenantId = this.requireOwnTenant(user);
    const taken = () =>
      new AppError(
        HttpStatus.CONFLICT,
        'ALREADY_EXISTS',
        'This vehicle already has this document. Edit it to change the expiry date.',
        { fields: [{ field: 'docType', code: 'ALREADY_EXISTS', message: 'is already added' }] },
      );
    try {
      const { row, today } = await this.db.transaction(async (tx) => {
        await this.findVehicle(tx, tenantId, vehicleId);
        const exists = await tx.vehicleDocument.count({
          where: { tenantId, vehicleId, docType: input.docType },
        });
        if (exists > 0) throw taken();
        const row = await tx.vehicleDocument.create({
          data: {
            tenantId,
            vehicleId,
            docType: input.docType,
            docNumber: input.docNumber ?? null,
            expiryDate: toDbDate(input.expiryDate),
            notes: input.notes ?? null,
          },
        });
        await this.audit.record(
          {
            action: 'vehicle.document.added',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'vehicle',
            entityId: vehicleId,
            changes: { docType: row.docType, expiryDate: input.expiryDate },
            client,
          },
          tx,
        );
        return { row, today: await companyToday(tx, tenantId) };
      });
      return toDocumentView(row, today);
    } catch (error) {
      if (isUniqueViolation(error)) throw taken();
      throw error;
    }
  }

  /** A renewal: the new expiry date replaces the old one; both are in the audit log (Q-P7-4). */
  async updateDocument(
    user: UserPrincipal,
    id: string,
    input: UpdateDocumentInput,
    client: ClientInfo,
  ): Promise<VehicleDocumentView> {
    const tenantId = this.requireOwnTenant(user);
    const { row, today } = await this.db.transaction(async (tx) => {
      const before = await this.findDocument(tx, tenantId, id);
      const data: Prisma.VehicleDocumentUncheckedUpdateInput = {};
      const changes: Changes = {};
      const fields: string[] = [];
      if (input.expiryDate !== undefined && input.expiryDate !== fromDbDate(before.expiryDate)) {
        data.expiryDate = toDbDate(input.expiryDate);
        changes.expiryDate = { from: fromDbDate(before.expiryDate), to: input.expiryDate };
      }
      // Document numbers and notes: only the field names are logged.
      for (const key of ['docNumber', 'notes'] as const) {
        if (input[key] !== undefined && input[key] !== before[key]) {
          data[key] = input[key];
          fields.push(key);
        }
      }
      if (Object.keys(data).length === 0) {
        return { row: before, today: await companyToday(tx, tenantId) };
      }
      const row = await tx.vehicleDocument.update({ where: { id }, data });
      await this.audit.record(
        {
          action: 'vehicle.document.updated',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'vehicle',
          entityId: before.vehicleId,
          changes: { docType: before.docType, ...changes, ...(fields.length ? { fields } : {}) },
          client,
        },
        tx,
      );
      return { row, today: await companyToday(tx, tenantId) };
    });
    return toDocumentView(row, today);
  }

  async removeDocument(user: UserPrincipal, id: string, client: ClientInfo): Promise<void> {
    const tenantId = this.requireOwnTenant(user);
    await this.db.transaction(async (tx) => {
      const before = await this.findDocument(tx, tenantId, id);
      await tx.vehicleDocument.delete({ where: { id } });
      await this.audit.record(
        {
          action: 'vehicle.document.removed',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'vehicle',
          entityId: before.vehicleId,
          changes: { docType: before.docType, expiryDate: fromDbDate(before.expiryDate) },
          client,
        },
        tx,
      );
    });
  }

  // ------------------------------------------------------------------ expiring soon (FR-FLT-04, FR-DRV-02)

  /**
   * Expired and soon-expiring vehicle documents, oldest first; driver licences too when the user may see drivers.
   * Deleted and INACTIVE vehicles and drivers are left out: they are not on the road.
   */
  async expiring(user: UserPrincipal, days: number): Promise<ExpiringView> {
    const tenantId = this.requireOwnTenant(user);
    const includesLicences = (await this.roles.permissionsOf(tenantId, user.userId)).has(
      'driver.read',
    );
    const { today, documents, drivers } = await this.db.transaction(async (tx) => {
      const today = await companyToday(tx, tenantId);
      const until = toDbDate(addDays(today, days));
      return {
        today,
        documents: await tx.vehicleDocument.findMany({
          where: {
            tenantId,
            expiryDate: { lte: until },
            vehicle: { deletedAt: null, status: { not: 'INACTIVE' } },
          },
          include: { vehicle: { select: { id: true, registrationNo: true } } },
          orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
          take: 1000,
        }),
        drivers: includesLicences
          ? await tx.driver.findMany({
              where: {
                tenantId,
                deletedAt: null,
                status: { not: 'INACTIVE' },
                licenceExpiry: { lte: until },
              },
              select: { id: true, name: true, licenceExpiry: true },
              orderBy: [{ licenceExpiry: 'asc' }, { id: 'asc' }],
              take: 1000,
            })
          : [],
      };
    });
    const item = (
      kind: ExpiryItem['kind'],
      id: string,
      docType: ExpiryItem['docType'],
      subject: ExpiryItem['subject'],
      expiry: Date,
    ): ExpiryItem => {
      const expiryDate = fromDbDate(expiry);
      return {
        kind,
        id,
        docType,
        subject,
        expiryDate,
        daysLeft: daysUntil(today, expiryDate),
        state: expiryState(today, expiryDate, days) === 'EXPIRED' ? 'EXPIRED' : 'EXPIRING_SOON',
      };
    };
    const items = [
      ...documents.map((doc) =>
        item(
          'VEHICLE_DOCUMENT',
          doc.id,
          doc.docType,
          { id: doc.vehicle.id, label: doc.vehicle.registrationNo },
          doc.expiryDate,
        ),
      ),
      ...drivers.map((driver) =>
        item(
          'DRIVER_LICENCE',
          driver.id,
          'LICENCE',
          { id: driver.id, label: driver.name },
          driver.licenceExpiry,
        ),
      ),
    ].sort((a, b) => a.daysLeft - b.daysLeft || a.subject.label.localeCompare(b.subject.label));
    return { today, days, includesLicences, items };
  }

  // ------------------------------------------------------------------ helpers

  private requireOwnTenant(user: UserPrincipal): string {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    return tenantId;
  }

  private async findVehicle(tx: Db, tenantId: string, id: string): Promise<Vehicle> {
    const row = await tx.vehicle.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!row) throw AppError.notFound();
    return row;
  }

  /** A document of a vehicle that is not deleted. */
  private async findDocument(tx: Db, tenantId: string, id: string): Promise<VehicleDocument> {
    const row = await tx.vehicleDocument.findFirst({
      where: { id, tenantId, vehicle: { deletedAt: null } },
    });
    if (!row) throw AppError.notFound();
    return row;
  }

  /** The category must be one of the company's, not deleted (an inactive one is fine). */
  private async assertCategory(tx: Db, tenantId: string, categoryId: string): Promise<void> {
    const found = await tx.vehicleCategory.count({
      where: { id: categoryId, tenantId, deletedAt: null },
    });
    if (found === 0) throw unknownCategory();
  }

  private async assertRegistrationFree(tx: Db, tenantId: string, registrationNo: string) {
    const taken = await tx.vehicle.count({ where: { tenantId, registrationNo, deletedAt: null } });
    if (taken > 0) throw registrationTaken(registrationNo);
  }

  /** The database has the last word on registration numbers (two people saving at the same moment). */
  private async write<T>(registrationNo: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isUniqueViolation(error)) throw registrationTaken(registrationNo);
      throw error;
    }
  }
}

function toVehicleView(row: VehicleRow, today: string): VehicleView {
  const alerts = { expired: 0, expiringSoon: 0 };
  for (const doc of row.documents) {
    const state = expiryState(today, fromDbDate(doc.expiryDate));
    if (state === 'EXPIRED') alerts.expired += 1;
    else if (state === 'EXPIRING_SOON') alerts.expiringSoon += 1;
  }
  return {
    id: row.id,
    registrationNo: row.registrationNo,
    category: { id: row.category.id, name: row.category.name },
    makeModel: row.makeModel,
    seatingCapacity: row.seatingCapacity,
    isAc: row.isAc,
    fuelType: row.fuelType,
    colour: row.colour,
    status: row.status,
    documentAlerts: alerts,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toDocumentView(row: VehicleDocument, today: string): VehicleDocumentView {
  const expiryDate = fromDbDate(row.expiryDate);
  return {
    id: row.id,
    vehicleId: row.vehicleId,
    docType: row.docType,
    docNumber: row.docNumber,
    expiryDate,
    notes: row.notes,
    state: expiryState(today, expiryDate),
    daysLeft: daysUntil(today, expiryDate),
    updatedAt: row.updatedAt.toISOString(),
  };
}
