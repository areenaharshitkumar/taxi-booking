import { Injectable } from '@nestjs/common';
import type {
  EffectiveAccess,
  ModuleKey,
  PaymentView,
  PlanLimitKey,
  SubscriptionView,
} from '@taxi/shared';
import { fromDbDate, fromDbDateOrNull } from '../common/dates';
import type { Prisma } from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import type { SubscriptionDates } from '../subscriptions/lifecycle';
import { FeatureFlagsService } from '../tenancy/feature-flags.service';
import { TenantDb } from '../tenancy/tenant-db.service';
import { effectiveLimits, effectiveModules, enabledModuleSet } from './access-rules';

/** Fields of a subscription needed for its API view. */
export const subscriptionSelect = {
  id: true,
  billingCycle: true,
  status: true,
  trialEndsOn: true,
  periodStart: true,
  periodEnd: true,
  graceEndsOn: true,
  graceDays: true,
  cancelledAt: true,
  cancelReason: true,
  plan: {
    select: {
      id: true,
      name: true,
      description: true,
      priceMonthly: true,
      priceYearly: true,
      maxVehicles: true,
      maxDrivers: true,
      maxStaff: true,
      modules: { select: { moduleKey: true } },
    },
  },
} as const satisfies Prisma.TenantSubscriptionSelect;

export type SubscriptionRow = Prisma.TenantSubscriptionGetPayload<{
  select: typeof subscriptionSelect;
}>;

export const paymentSelect = {
  id: true,
  amount: true,
  method: true,
  paidOn: true,
  reference: true,
  note: true,
  coversUntil: true,
  createdAt: true,
} as const satisfies Prisma.SubscriptionPaymentSelect;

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

export function toSubscriptionView(row: SubscriptionRow): SubscriptionView {
  return {
    id: row.id,
    plan: { id: row.plan.id, name: row.plan.name },
    billingCycle: row.billingCycle,
    status: row.status,
    trialEndsOn: fromDbDateOrNull(row.trialEndsOn),
    periodStart: fromDbDateOrNull(row.periodStart),
    periodEnd: fromDbDateOrNull(row.periodEnd),
    graceEndsOn: fromDbDateOrNull(row.graceEndsOn),
    graceDays: row.graceDays,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    price: (row.billingCycle === 'YEARLY' ? row.plan.priceYearly : row.plan.priceMonthly).toFixed(
      2,
    ),
  };
}

export function toPaymentView(
  row: Prisma.SubscriptionPaymentGetPayload<{ select: typeof paymentSelect }>,
): PaymentView {
  return {
    id: row.id,
    amount: row.amount.toFixed(2),
    method: row.method,
    paidOn: fromDbDate(row.paidOn),
    reference: row.reference,
    note: row.note,
    coversUntil: fromDbDateOrNull(row.coversUntil),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The CURRENT tenant's plan, modules and limits (ADR-0014 §5), read through TenantDb: RLS shows a company
 * only its own subscription and only the plan it is on.
 */
@Injectable()
export class PlanAccessService {
  constructor(
    private readonly db: TenantDb,
    private readonly features: FeatureFlagsService,
  ) {}

  /** Modules that are on for the current tenant (used by AccessGuard on every permission-protected route). */
  async enabledModules(): Promise<Set<ModuleKey>> {
    const tenantId = this.db.tenantId();
    const access = await this.db.transaction((tx) => this.load(tx, tenantId));
    return enabledModuleSet(effectiveModules(access.planModules, access.moduleOverrides));
  }

  /**
   * The current tenant's limit for vehicles / drivers / staff (plan + override; null = no limit; no plan = 0).
   * Pass the caller's transaction to read it together with the count it is compared with.
   */
  async limitOf(key: PlanLimitKey, tx?: Db): Promise<number | null> {
    const tenantId = this.db.tenantId();
    const access = tx
      ? await this.load(tx, tenantId)
      : await this.db.transaction((inner) => this.load(inner, tenantId));
    return effectiveLimits(access.subscription?.plan ?? null, access.limitOverrides)[key].max;
  }

  /** What the company's own "My plan" page shows (GET /tenant/subscription). */
  async view(): Promise<{
    subscription: SubscriptionView | null;
    plan: { name: string; description: string | null } | null;
    access: Omit<EffectiveAccess, 'features'> & { features: EffectiveAccess['features'] };
    payments: PaymentView[];
  }> {
    const tenantId = this.db.tenantId();
    const [access, payments, features] = await Promise.all([
      this.db.transaction((tx) => this.load(tx, tenantId)),
      this.db.transaction((tx) =>
        tx.subscriptionPayment.findMany({
          where: { tenantId },
          select: paymentSelect,
          orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }],
          take: 24,
        }),
      ),
      this.features.detailedForCurrentTenant(),
    ]);
    const plan = access.subscription?.plan ?? null;
    return {
      subscription: access.subscription ? toSubscriptionView(access.subscription) : null,
      plan: plan ? { name: plan.name, description: plan.description } : null,
      access: {
        modules: effectiveModules(access.planModules, access.moduleOverrides),
        limits: effectiveLimits(plan, access.limitOverrides),
        features,
      },
      payments: payments.map(toPaymentView),
    };
  }

  private async load(tx: Db, tenantId: string) {
    const [subscription, moduleOverrides, limitOverrides] = await Promise.all([
      tx.tenantSubscription.findUnique({ where: { tenantId }, select: subscriptionSelect }),
      tx.tenantModuleOverride.findMany({
        where: { tenantId },
        select: { moduleKey: true, enabled: true },
      }),
      tx.tenantLimitOverride.findMany({
        where: { tenantId },
        select: { limitKey: true, maxValue: true },
      }),
    ]);
    return {
      subscription,
      planModules: subscription ? subscription.plan.modules.map((m) => m.moduleKey) : null,
      moduleOverrides,
      limitOverrides,
    };
  }
}
