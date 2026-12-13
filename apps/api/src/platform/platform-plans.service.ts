import { HttpStatus, Injectable } from '@nestjs/common';
import { CORE_MODULES, MODULES, type ModuleKey, type PlanView } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { planLimits } from '../plans/access-rules';
import { PlatformDb } from '../prisma/platform-db.service';

export interface PlanInput {
  name: string;
  description: string | null;
  priceMonthly: string;
  priceYearly: string;
  trialDays: number;
  maxVehicles: number | null;
  maxDrivers: number | null;
  maxStaff: number | null;
  modules: ModuleKey[];
  isActive: boolean;
}

const planSelect = {
  id: true,
  name: true,
  description: true,
  priceMonthly: true,
  priceYearly: true,
  trialDays: true,
  maxVehicles: true,
  maxDrivers: true,
  maxStaff: true,
  isActive: true,
  modules: { select: { moduleKey: true } },
  _count: { select: { subscriptions: true } },
} as const satisfies Prisma.SubscriptionPlanSelect;

type PlanRow = Prisma.SubscriptionPlanGetPayload<{ select: typeof planSelect }>;

const MODULE_ORDER = Object.keys(MODULES) as ModuleKey[];

function toPlanView(row: PlanRow): PlanView {
  const included = new Set(row.modules.map((m) => m.moduleKey));
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    priceMonthly: row.priceMonthly.toFixed(2),
    priceYearly: row.priceYearly.toFixed(2),
    trialDays: row.trialDays,
    limits: planLimits(row),
    modules: MODULE_ORDER.filter((key) => included.has(key)),
    isActive: row.isActive,
    tenantCount: row._count.subscriptions,
  };
}

/** Core modules are always part of a plan (they are on anyway; listing them keeps the screens honest). */
function withCore(modules: readonly ModuleKey[]): ModuleKey[] {
  const set = new Set<ModuleKey>([...CORE_MODULES, ...modules]);
  return MODULE_ORDER.filter((key) => set.has(key));
}

const nameTaken = () =>
  new AppError(HttpStatus.CONFLICT, 'ALREADY_EXISTS', 'A plan with this name already exists.');

/** Subscription plans (FR-SA-03). Plans are never deleted; deactivate them instead. */
@Injectable()
export class PlatformPlansService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<PlanView[]> {
    const rows = await this.platformDb.subscriptionPlan.findMany({
      select: planSelect,
      orderBy: [{ isActive: 'desc' }, { priceMonthly: 'asc' }, { name: 'asc' }],
    });
    return rows.map(toPlanView);
  }

  async get(id: string): Promise<PlanView> {
    const row = await this.platformDb.subscriptionPlan.findUnique({
      where: { id },
      select: planSelect,
    });
    if (!row) throw AppError.notFound();
    return toPlanView(row);
  }

  async create(admin: AdminPrincipal, input: PlanInput, client: ClientInfo): Promise<PlanView> {
    const { modules, ...fields } = input;
    const created = await this.platformDb.$transaction(async (tx) => {
      await this.assertNameFree(tx, input.name);
      const plan = await tx.subscriptionPlan
        .create({
          data: {
            ...fields,
            modules: { create: withCore(modules).map((moduleKey) => ({ moduleKey })) },
          },
          select: planSelect,
        })
        .catch(mapUnique);
      await this.audit.record(
        {
          action: 'platform.plan.created',
          actorType: 'PLATFORM_ADMIN',
          actorId: admin.adminId,
          entityType: 'subscription_plan',
          entityId: plan.id,
          changes: { ...input, modules: withCore(modules) },
          client,
        },
        tx,
      );
      return plan;
    });
    return toPlanView(created);
  }

  async update(
    admin: AdminPrincipal,
    id: string,
    input: Partial<PlanInput>,
    client: ClientInfo,
  ): Promise<PlanView> {
    const updated = await this.platformDb.$transaction(async (tx) => {
      const before = await tx.subscriptionPlan.findUnique({ where: { id }, select: planSelect });
      if (!before) throw AppError.notFound();
      const beforeView = toPlanView(before);
      if (input.name !== undefined && input.name.toLowerCase() !== before.name.toLowerCase()) {
        await this.assertNameFree(tx, input.name);
      }
      const { modules, ...fields } = input;
      await tx.subscriptionPlan.update({ where: { id }, data: fields }).catch(mapUnique);
      if (modules !== undefined) {
        const wanted = withCore(modules);
        await tx.planModule.deleteMany({ where: { planId: id, moduleKey: { notIn: wanted } } });
        await tx.planModule.createMany({
          data: wanted.map((moduleKey) => ({ planId: id, moduleKey })),
          skipDuplicates: true,
        });
      }
      const after = await tx.subscriptionPlan.findUniqueOrThrow({
        where: { id },
        select: planSelect,
      });
      const afterView = toPlanView(after);
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of Object.keys(input) as (keyof PlanInput)[]) {
        const from = key.startsWith('max') ? beforeView.limits : beforeView[key as keyof PlanView];
        const to = key.startsWith('max') ? afterView.limits : afterView[key as keyof PlanView];
        if (JSON.stringify(from) !== JSON.stringify(to)) changes[key] = { from, to };
      }
      if (Object.keys(changes).length > 0) {
        await this.audit.record(
          {
            action: 'platform.plan.updated',
            actorType: 'PLATFORM_ADMIN',
            actorId: admin.adminId,
            entityType: 'subscription_plan',
            entityId: id,
            changes: changes as Prisma.InputJsonValue,
            client,
          },
          tx,
        );
      }
      return after;
    });
    return toPlanView(updated);
  }

  /** Case-insensitive: "basic" and "Basic" would confuse everyone. */
  private async assertNameFree(tx: Prisma.TransactionClient, name: string): Promise<void> {
    const clash = await tx.subscriptionPlan.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (clash) throw nameTaken();
  }
}

function mapUnique(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw nameTaken();
  }
  throw error;
}
