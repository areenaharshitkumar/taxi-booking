import { HttpStatus, Injectable } from '@nestjs/common';
import { type EffectiveAccess, FEATURE_FLAGS, MODULES, type PlanLimitKey } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { effectiveLimits, effectiveModules, isCoreModule } from '../plans/access-rules';
import { PlatformDb } from '../prisma/platform-db.service';
import { featureDetails } from '../tenancy/feature-flags.service';

export interface OverrideRows {
  modules: { moduleKey: string; enabled: boolean; reason: string; updatedAt: string }[];
  limits: { limitKey: PlanLimitKey; maxValue: number | null; reason: string; updatedAt: string }[];
  features: { key: string; enabled: boolean | null; reason: string; updatedAt: string }[];
}

const invalid = (message: string) =>
  new AppError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', message);

/**
 * Per-company exceptions to the plan (FR-SA-04) and to the feature switches (FR-SA-07), and the resulting
 * effective access as the Super Admin sees it. Platform data: platform role only.
 */
@Injectable()
export class PlatformAccessService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly audit: AuditService,
  ) {}

  async view(tenantId: string): Promise<{ effective: EffectiveAccess; overrides: OverrideRows }> {
    const [subscription, modules, limits, features, flags] = await Promise.all([
      this.platformDb.tenantSubscription.findUnique({
        where: { tenantId },
        select: {
          plan: {
            select: {
              maxVehicles: true,
              maxDrivers: true,
              maxStaff: true,
              modules: { select: { moduleKey: true } },
            },
          },
        },
      }),
      this.platformDb.tenantModuleOverride.findMany({
        where: { tenantId },
        orderBy: { moduleKey: 'asc' },
      }),
      this.platformDb.tenantLimitOverride.findMany({
        where: { tenantId },
        orderBy: { limitKey: 'asc' },
      }),
      this.platformDb.tenantFeatureOverride.findMany({
        where: { tenantId },
        orderBy: { key: 'asc' },
      }),
      this.platformDb.platformFeatureFlag.findMany({ select: { key: true, enabled: true } }),
    ]);
    const plan = subscription?.plan ?? null;
    return {
      effective: {
        modules: effectiveModules(plan ? plan.modules.map((m) => m.moduleKey) : null, modules),
        limits: effectiveLimits(plan, limits),
        features: featureDetails(flags, features),
      },
      overrides: {
        modules: modules.map((o) => ({
          moduleKey: o.moduleKey,
          enabled: o.enabled,
          reason: o.reason,
          updatedAt: o.updatedAt.toISOString(),
        })),
        limits: limits.map((o) => ({
          limitKey: o.limitKey,
          maxValue: o.maxValue,
          reason: o.reason,
          updatedAt: o.updatedAt.toISOString(),
        })),
        features: features.map((o) => ({
          key: o.key,
          enabled: o.enabled,
          reason: o.reason,
          updatedAt: o.updatedAt.toISOString(),
        })),
      },
    };
  }

  async setModule(
    admin: AdminPrincipal,
    tenantId: string,
    moduleKey: string,
    input: { enabled: boolean; reason: string },
    client: ClientInfo,
  ) {
    if (!(moduleKey in MODULES)) throw AppError.notFound();
    if (isCoreModule(moduleKey) && !input.enabled) {
      throw invalid('Core modules (company, staff, dashboard) can never be switched off.');
    }
    await this.platformDb.$transaction(async (tx) => {
      await tx.tenantModuleOverride.upsert({
        where: { tenantId_moduleKey: { tenantId, moduleKey } },
        create: { tenantId, moduleKey, ...input, updatedByAdminId: admin.adminId },
        update: { ...input, updatedByAdminId: admin.adminId },
      });
      await this.log(
        tx,
        admin,
        tenantId,
        'platform.override.module_set',
        { moduleKey, ...input },
        client,
      );
    });
    return this.view(tenantId);
  }

  async removeModule(
    admin: AdminPrincipal,
    tenantId: string,
    moduleKey: string,
    client: ClientInfo,
  ) {
    await this.platformDb.$transaction(async (tx) => {
      const { count } = await tx.tenantModuleOverride.deleteMany({
        where: { tenantId, moduleKey },
      });
      if (count > 0) {
        await this.log(
          tx,
          admin,
          tenantId,
          'platform.override.module_removed',
          { moduleKey },
          client,
        );
      }
    });
    return this.view(tenantId);
  }

  async setLimit(
    admin: AdminPrincipal,
    tenantId: string,
    limitKey: PlanLimitKey,
    input: { maxValue: number | null; reason: string },
    client: ClientInfo,
  ) {
    await this.platformDb.$transaction(async (tx) => {
      await tx.tenantLimitOverride.upsert({
        where: { tenantId_limitKey: { tenantId, limitKey } },
        create: { tenantId, limitKey, ...input, updatedByAdminId: admin.adminId },
        update: { ...input, updatedByAdminId: admin.adminId },
      });
      await this.log(
        tx,
        admin,
        tenantId,
        'platform.override.limit_set',
        { limitKey, ...input },
        client,
      );
    });
    return this.view(tenantId);
  }

  async removeLimit(
    admin: AdminPrincipal,
    tenantId: string,
    limitKey: PlanLimitKey,
    client: ClientInfo,
  ) {
    await this.platformDb.$transaction(async (tx) => {
      const { count } = await tx.tenantLimitOverride.deleteMany({ where: { tenantId, limitKey } });
      if (count > 0) {
        await this.log(
          tx,
          admin,
          tenantId,
          'platform.override.limit_removed',
          { limitKey },
          client,
        );
      }
    });
    return this.view(tenantId);
  }

  /**
   * Per-company feature switch. It can turn a service OFF for one company, or confirm it ON; it never
   * turns on what the platform switch has not enabled (ADR-0013).
   */
  async setFeature(
    admin: AdminPrincipal,
    tenantId: string,
    key: string,
    input: { enabled: boolean; reason: string },
    client: ClientInfo,
  ) {
    if (!(key in FEATURE_FLAGS)) throw AppError.notFound();
    await this.platformDb.$transaction(async (tx) => {
      await tx.tenantFeatureOverride.upsert({
        where: { tenantId_key: { tenantId, key } },
        create: { tenantId, key, ...input },
        update: input,
      });
      await this.log(
        tx,
        admin,
        tenantId,
        'platform.override.feature_set',
        { key, ...input },
        client,
      );
    });
    return this.view(tenantId);
  }

  async removeFeature(admin: AdminPrincipal, tenantId: string, key: string, client: ClientInfo) {
    await this.platformDb.$transaction(async (tx) => {
      const { count } = await tx.tenantFeatureOverride.deleteMany({ where: { tenantId, key } });
      if (count > 0) {
        await this.log(tx, admin, tenantId, 'platform.override.feature_removed', { key }, client);
      }
    });
    return this.view(tenantId);
  }

  private log(
    tx: Parameters<Parameters<PlatformDb['$transaction']>[0]>[0],
    admin: AdminPrincipal,
    tenantId: string,
    action:
      | 'platform.override.module_set'
      | 'platform.override.module_removed'
      | 'platform.override.limit_set'
      | 'platform.override.limit_removed'
      | 'platform.override.feature_set'
      | 'platform.override.feature_removed',
    changes: Record<string, string | number | boolean | null>,
    client: ClientInfo,
  ): Promise<void> {
    return this.audit.record(
      {
        action,
        actorType: 'PLATFORM_ADMIN',
        actorId: admin.adminId,
        entityType: 'tenant',
        entityId: tenantId,
        changes,
        client,
      },
      tx,
    );
  }
}
