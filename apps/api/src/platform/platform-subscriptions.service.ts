import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  BillingCycle,
  PaymentView,
  RecordablePaymentMethod,
  SubscriptionStatus,
  SubscriptionView,
} from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import { fromDbDateOrNull, todayIn, toDbDate } from '../common/dates';
import type { ClientInfo } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import {
  paymentSelect,
  type SubscriptionRow,
  subscriptionSelect,
  toPaymentView,
  toSubscriptionView,
} from '../plans/plan-access.service';
import { PlatformDb } from '../prisma/platform-db.service';
import { type SubscriptionDates, suggestNextPeriod } from '../subscriptions/lifecycle';

export interface SubscriptionChangeInput {
  planId?: string;
  billingCycle?: BillingCycle;
  graceDays?: number | null;
  /** Give (more) trial time: allowed while the company has never paid for a period. */
  trialEndsOn?: string;
}

export interface PaymentInput {
  amount: string;
  paidOn: string;
  method: RecordablePaymentMethod;
  reference: string | null;
  note: string | null;
  /** Renew: the new last day of the paid period (the panel suggests one). Omit to only record the money. */
  newPeriodEnd: string | null;
}

export interface SubscriptionDetail {
  subscription: SubscriptionView;
  payments: PaymentView[];
  /** Next period if a payment were recorded today (owner decision Q-P5-3). */
  suggestion: { start: string; end: string };
}

export function datesOf(row: SubscriptionRow): SubscriptionDates {
  return {
    status: row.status,
    billingCycle: row.billingCycle,
    trialEndsOn: fromDbDateOrNull(row.trialEndsOn),
    periodStart: fromDbDateOrNull(row.periodStart),
    periodEnd: fromDbDateOrNull(row.periodEnd),
    graceEndsOn: fromDbDateOrNull(row.graceEndsOn),
    graceDays: row.graceDays,
  };
}

const invalid = (field: string, message: string) =>
  new AppError(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'Please check the highlighted fields.',
    {
      fields: [{ field, code: 'INVALID', message }],
    },
  );

/** Manual subscription management (FR-SA-05, Q-P5-3). Platform data: platform role only. */
@Injectable()
export class PlatformSubscriptionsService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly audit: AuditService,
  ) {}

  async detail(tenantId: string): Promise<SubscriptionDetail> {
    const row = await this.platformDb.tenantSubscription.findUnique({
      where: { tenantId },
      select: subscriptionSelect,
    });
    if (!row) throw AppError.notFound('This company has no subscription.');
    const payments = await this.platformDb.subscriptionPayment.findMany({
      where: { tenantId },
      select: paymentSelect,
      orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    return {
      subscription: toSubscriptionView(row),
      payments: payments.map(toPaymentView),
      suggestion: suggestNextPeriod(datesOf(row), todayIn()),
    };
  }

  /** Subscriptions by status, e.g. the "due / grace / expired" list. */
  async list(statuses: SubscriptionStatus[] | undefined) {
    const rows = await this.platformDb.tenantSubscription.findMany({
      where: statuses?.length ? { status: { in: statuses } } : {},
      select: {
        ...subscriptionSelect,
        tenant: { select: { id: true, slug: true, displayName: true, status: true } },
      },
      orderBy: [{ graceEndsOn: 'asc' }, { periodEnd: 'asc' }, { trialEndsOn: 'asc' }],
      take: 500,
    });
    return rows.map((row) => ({ tenant: row.tenant, subscription: toSubscriptionView(row) }));
  }

  async change(
    admin: AdminPrincipal,
    tenantId: string,
    input: SubscriptionChangeInput,
    client: ClientInfo,
  ): Promise<SubscriptionDetail> {
    await this.platformDb.$transaction(async (tx) => {
      const before = await this.load(tx, tenantId);
      const data: Prisma.TenantSubscriptionUncheckedUpdateInput = {};
      if (input.planId !== undefined && input.planId !== before.plan.id) {
        const plan = await tx.subscriptionPlan.findUnique({
          where: { id: input.planId },
          select: { isActive: true },
        });
        if (!plan) throw invalid('planId', 'Unknown plan');
        if (!plan.isActive) throw invalid('planId', 'This plan is no longer offered');
        data.planId = input.planId;
      }
      if (input.billingCycle !== undefined) data.billingCycle = input.billingCycle;
      if (input.graceDays !== undefined) data.graceDays = input.graceDays;
      if (input.trialEndsOn !== undefined) {
        if (before.periodEnd !== null) {
          throw invalid(
            'trialEndsOn',
            'This company already had a paid period; record a payment instead',
          );
        }
        if (before.status === 'CANCELLED') {
          throw invalid(
            'trialEndsOn',
            'The subscription is cancelled; record a payment to restart it',
          );
        }
        if (input.trialEndsOn < todayIn()) {
          throw invalid('trialEndsOn', 'The trial end cannot be in the past');
        }
        data.status = 'TRIAL';
        data.trialEndsOn = toDbDate(input.trialEndsOn);
        data.graceEndsOn = null;
      }
      const after = await tx.tenantSubscription.update({
        where: { tenantId },
        data,
        select: subscriptionSelect,
      });
      await this.auditChange(
        tx,
        admin,
        tenantId,
        'platform.subscription.updated',
        before,
        after,
        client,
      );
    });
    return this.detail(tenantId);
  }

  async cancel(
    admin: AdminPrincipal,
    tenantId: string,
    reason: string,
    client: ClientInfo,
  ): Promise<SubscriptionDetail> {
    await this.platformDb.$transaction(async (tx) => {
      const before = await this.load(tx, tenantId);
      if (before.status === 'CANCELLED') return;
      const after = await tx.tenantSubscription.update({
        where: { tenantId },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
        select: subscriptionSelect,
      });
      await this.auditChange(
        tx,
        admin,
        tenantId,
        'platform.subscription.cancelled',
        before,
        after,
        client,
        {
          reason,
        },
      );
    });
    return this.detail(tenantId);
  }

  /** Records money received by hand; optionally renews the subscription up to `newPeriodEnd`. */
  async recordPayment(
    admin: AdminPrincipal,
    tenantId: string,
    input: PaymentInput,
    client: ClientInfo,
  ): Promise<SubscriptionDetail> {
    if (input.paidOn > todayIn())
      throw invalid('paidOn', 'The payment date cannot be in the future');
    await this.platformDb.$transaction(async (tx) => {
      const before = await this.load(tx, tenantId);
      let renewal: { start: string; end: string } | null = null;
      if (input.newPeriodEnd !== null) {
        const { start } = suggestNextPeriod(datesOf(before), input.paidOn);
        if (input.newPeriodEnd < start) {
          throw invalid(
            'newPeriodEnd',
            `The new period starts on ${start}; it must end on or after that day`,
          );
        }
        renewal = { start, end: input.newPeriodEnd };
      }
      const payment = await tx.subscriptionPayment.create({
        data: {
          tenantId,
          subscriptionId: before.id,
          amount: new Prisma.Decimal(input.amount),
          method: input.method,
          paidOn: toDbDate(input.paidOn),
          reference: input.reference,
          note: input.note,
          coversUntil: renewal ? toDbDate(renewal.end) : null,
          recordedByAdminId: admin.adminId,
        },
        select: { id: true },
      });
      const after = renewal
        ? await tx.tenantSubscription.update({
            where: { tenantId },
            data: {
              status: 'ACTIVE',
              periodStart: toDbDate(renewal.start),
              periodEnd: toDbDate(renewal.end),
              graceEndsOn: null,
              cancelledAt: null,
              cancelReason: null,
            },
            select: subscriptionSelect,
          })
        : before;
      await this.auditChange(
        tx,
        admin,
        tenantId,
        'platform.subscription.payment_recorded',
        before,
        after,
        client,
        {
          paymentId: payment.id,
          amount: new Prisma.Decimal(input.amount).toFixed(2),
          method: input.method,
          paidOn: input.paidOn,
          ...(input.reference ? { reference: input.reference } : {}),
        },
      );
    });
    return this.detail(tenantId);
  }

  private async load(tx: Prisma.TransactionClient, tenantId: string): Promise<SubscriptionRow> {
    const row = await tx.tenantSubscription.findUnique({
      where: { tenantId },
      select: subscriptionSelect,
    });
    if (!row) throw AppError.notFound('This company has no subscription.');
    return row;
  }

  private async auditChange(
    tx: Prisma.TransactionClient,
    admin: AdminPrincipal,
    tenantId: string,
    action:
      | 'platform.subscription.updated'
      | 'platform.subscription.cancelled'
      | 'platform.subscription.payment_recorded',
    before: SubscriptionRow,
    after: SubscriptionRow,
    client: ClientInfo,
    extra: Record<string, string> = {},
  ): Promise<void> {
    const from = toSubscriptionView(before) as unknown as Record<string, unknown>;
    const to = toSubscriptionView(after) as unknown as Record<string, unknown>;
    const changes: Record<string, unknown> = { ...extra };
    for (const key of Object.keys(to)) {
      if (JSON.stringify(from[key]) !== JSON.stringify(to[key])) {
        changes[key] = { from: from[key], to: to[key] };
      }
    }
    if (Object.keys(changes).length === 0) return;
    await this.audit.record(
      {
        action,
        actorType: 'PLATFORM_ADMIN',
        actorId: admin.adminId,
        entityType: 'tenant',
        entityId: tenantId,
        changes: changes as Prisma.InputJsonValue,
        client,
      },
      tx,
    );
  }
}
