import { HttpStatus, Injectable } from '@nestjs/common';
import type { CustomerListView, CustomerView } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../auth/principal';
import { SessionService } from '../auth/session.service';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import type { Customer, Prisma } from '../generated/prisma/client';
import { TenantDb } from '../tenancy/tenant-db.service';

export interface CustomerQuery {
  q?: string;
  page: number;
  pageSize: number;
}

export interface CustomerInput {
  name: string;
  mobile: string;
  email?: string | null;
  notes?: string | null;
}

export interface CustomerUpdate {
  name?: string;
  mobile?: string | null;
  email?: string | null;
  notes?: string | null;
}

const ANONYMISED_NAME = 'Anonymised customer';

const anonymisedConflict = (): AppError =>
  new AppError(
    HttpStatus.CONFLICT,
    'CONFLICT',
    'This customer was anonymised and cannot be changed.',
  );

/**
 * Customers of the current company (FR-OWN-05, ADR-0015 §9): phone customers entered by staff and customers who
 * registered on the website. Audit entries name the changed fields only, never the personal values (07 §14).
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly db: TenantDb,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async list(query: CustomerQuery): Promise<CustomerListView> {
    const tenantId = this.db.tenantId();
    const where: Prisma.CustomerWhereInput = { tenantId };
    if (query.q) {
      const digits = query.q.replace(/\D/g, '');
      where.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        { email: { contains: query.q.toLowerCase() } },
        ...(digits.length >= 3 ? [{ mobile: { contains: digits } }] : []),
      ];
    }
    const { rows, total } = await this.db.transaction(async (tx) => ({
      rows: await tx.customer.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      total: await tx.customer.count({ where }),
    }));
    return {
      customers: rows.map(toView),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** Customers with this exact mobile number: a warning before adding a duplicate (never a block). */
  async lookup(mobile: string): Promise<CustomerView[]> {
    const tenantId = this.db.tenantId();
    const rows = await this.db.transaction((tx) =>
      tx.customer.findMany({
        where: { tenantId, mobile, anonymisedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 10,
      }),
    );
    return rows.map(toView);
  }

  async get(id: string): Promise<CustomerView> {
    return toView(await this.find(id));
  }

  async create(
    user: UserPrincipal,
    input: CustomerInput,
    client: ClientInfo,
  ): Promise<CustomerView> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    const row = await this.db.transaction(async (tx) => {
      const row = await tx.customer.create({
        data: {
          tenantId,
          name: input.name,
          mobile: input.mobile,
          email: input.email ?? null,
          notes: input.notes ?? null,
          createdByUserId: user.userId,
        },
      });
      await this.audit.record(
        {
          action: 'customer.created',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'customer',
          entityId: row.id,
          changes: { source: 'staff' },
          client,
        },
        tx,
      );
      return row;
    });
    return toView(row);
  }

  async update(
    user: UserPrincipal,
    id: string,
    input: CustomerUpdate,
    client: ClientInfo,
  ): Promise<CustomerView> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    const row = await this.db.transaction(async (tx) => {
      const before = await tx.customer.findFirst({ where: { id, tenantId } });
      if (!before) throw AppError.notFound();
      if (before.anonymisedAt) throw anonymisedConflict();
      if (before.userId) {
        // A registered customer logs in with this email: staff cannot change it.
        if (input.email !== undefined && input.email !== before.email) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            'VALIDATION_FAILED',
            'The email of a registered customer is their login and cannot be changed here.',
            {
              fields: [
                {
                  field: 'email',
                  code: 'READ_ONLY',
                  message: 'is the customer’s login and cannot be changed here',
                },
              ],
            },
          );
        }
        // Removing the mobile is allowed: it is optional at registration.
      } else if (input.mobile === null) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_FAILED',
          'A customer entered by staff needs a mobile number.',
          { fields: [{ field: 'mobile', code: 'REQUIRED', message: 'is required' }] },
        );
      }
      const data: {
        name?: string;
        mobile?: string | null;
        email?: string | null;
        notes?: string | null;
      } = {};
      if (input.name !== undefined && input.name !== before.name) data.name = input.name;
      for (const key of ['mobile', 'email', 'notes'] as const) {
        if (input[key] !== undefined && input[key] !== before[key]) data[key] = input[key];
      }
      const fields = Object.keys(data);
      if (fields.length === 0) return before;
      const after = await tx.customer.update({ where: { id }, data });
      // Keep the login account's name and mobile in step with the customer record.
      if (before.userId && (data.name !== undefined || data.mobile !== undefined)) {
        await tx.user.update({
          where: { id: before.userId },
          data: {
            ...(data.name !== undefined ? { name: after.name } : {}),
            ...(data.mobile !== undefined ? { mobile: after.mobile } : {}),
          },
        });
      }
      await this.audit.record(
        {
          action: 'customer.updated',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'customer',
          entityId: id,
          changes: { fields },
          client,
        },
        tx,
      );
      return after;
    });
    return toView(row);
  }

  /**
   * On a customer's request (05 §10): personal details are replaced, a login account is closed and logged out.
   * Cannot be undone. Bookings and payments (later phases) stay for accounting.
   */
  async anonymise(
    user: UserPrincipal,
    id: string,
    reason: string,
    client: ClientInfo,
  ): Promise<CustomerView> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    const now = new Date();
    const row = await this.db.transaction(async (tx) => {
      const before = await tx.customer.findFirst({ where: { id, tenantId } });
      if (!before) throw AppError.notFound();
      if (before.anonymisedAt) throw anonymisedConflict();
      const after = await tx.customer.update({
        where: { id },
        data: { name: ANONYMISED_NAME, mobile: null, email: null, notes: null, anonymisedAt: now },
      });
      if (before.userId) {
        await tx.user.update({
          where: { id: before.userId },
          data: {
            name: ANONYMISED_NAME,
            email: `anonymised-${before.userId}@anonymised.invalid`,
            mobile: null,
            passwordHash: null,
            emailVerifiedAt: null,
            status: 'DISABLED',
            deletedAt: now,
          },
        });
        await tx.authToken.updateMany({
          where: { tenantId, userId: before.userId, usedAt: null },
          data: { usedAt: now },
        });
      }
      await this.audit.record(
        {
          action: 'customer.anonymised',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'customer',
          entityId: id,
          changes: { reason, hadAccount: before.userId !== null },
          client,
        },
        tx,
      );
      return after;
    });
    if (row.userId) {
      await this.sessions.revokeAll({ kind: 'user', tenantId, userId: row.userId }, 'ANONYMISED');
    }
    return toView(row);
  }

  private async find(id: string): Promise<Customer> {
    const tenantId = this.db.tenantId();
    const row = await this.db.transaction((tx) =>
      tx.customer.findFirst({ where: { id, tenantId } }),
    );
    if (!row) throw AppError.notFound();
    return row;
  }
}

function toView(row: Customer): CustomerView {
  return {
    id: row.id,
    name: row.name,
    mobile: row.mobile,
    email: row.email,
    notes: row.notes,
    registered: row.userId !== null,
    anonymised: row.anonymisedAt !== null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
