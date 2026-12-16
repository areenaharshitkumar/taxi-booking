import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  LocalPackageView,
  PricingOverview,
  PricingRuleDetailView,
  PricingRuleVersionView,
  PricingRuleView,
  RateValues,
  TripType,
} from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { isUniqueViolation } from '../fleet/fleet-rules';
import type {
  LocalPackage,
  Prisma,
  PricingRule,
  PricingRuleVersion,
  VehicleCategory,
} from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import { TenantDb } from '../tenancy/tenant-db.service';
import {
  assertLatest,
  changedFields,
  invalid,
  lock,
  requireOwnTenant,
  userNames,
  versionMeta,
} from './pricing-common';
import { type CreateRuleInput, ruleVersionIssues, type RuleVersionInput } from './pricing.schemas';

type VersionRow = PricingRuleVersion & { packages: LocalPackage[] };
type RuleRow = PricingRule & { category: VehicleCategory; versions: VersionRow[] };

const withVersions = (take?: number) =>
  ({
    category: true,
    versions: {
      orderBy: { versionNo: 'desc' },
      ...(take ? { take } : {}),
      include: { packages: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
    },
  }) satisfies Prisma.PricingRuleInclude;

const ruleExists = (ruleId: string): AppError =>
  new AppError(
    HttpStatus.CONFLICT,
    'ALREADY_EXISTS',
    'Prices for this category and trip type already exist. Open them to save new rates.',
    { ruleId },
  );

/**
 * Pricing rules (FR-PRC-01…03, ADR-0017 §4): one per vehicle category and trip type. The rates live in immutable
 * versions: every save adds the next version, old versions are kept for ever, and quotes made before keep theirs.
 */
@Injectable()
export class PricingRulesService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  /** Every category (not deleted) and every rule with its current version, for the rate grid. */
  async overview(): Promise<PricingOverview> {
    const tenantId = this.db.tenantId();
    return this.db.transaction(async (tx) => {
      const [categories, rules] = await Promise.all([
        tx.vehicleCategory.findMany({
          where: { tenantId, deletedAt: null },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
          take: 1000,
        }),
        tx.pricingRule.findMany({
          where: { tenantId, category: { deletedAt: null } },
          include: withVersions(1),
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
      ]);
      const names = await userNames(
        tx,
        rules.flatMap((rule) => rule.versions.map((version) => version.createdByUserId)),
      );
      return {
        categories: categories.map((c) => ({
          id: c.id,
          name: c.name,
          seats: c.seats,
          isActive: c.isActive,
        })),
        rules: rules
          .filter((rule) => rule.versions.length > 0)
          .map((rule) => toRuleView(rule, names)),
      };
    });
  }

  async detail(id: string): Promise<PricingRuleDetailView> {
    const tenantId = this.db.tenantId();
    return this.db.transaction(async (tx) => {
      const rule = await this.find(tx, tenantId, id);
      const names = await userNames(
        tx,
        rule.versions.map((version) => version.createdByUserId),
      );
      return {
        ...toRuleView(rule, names),
        history: rule.versions.map((version) => toVersionView(version, names)),
      };
    });
  }

  async create(
    user: UserPrincipal,
    input: CreateRuleInput,
    client: ClientInfo,
  ): Promise<PricingRuleDetailView> {
    const tenantId = requireOwnTenant(this.db, user);
    const ruleId = await this.db
      .transaction(async (tx) => {
        await lock(tx, `pricing-rule:${tenantId}:${input.vehicleCategoryId}:${input.tripType}`);
        // T4: a category of another company is invisible here (RLS) and refused by the composite foreign key.
        const category = await tx.vehicleCategory.findFirst({
          where: { id: input.vehicleCategoryId, tenantId, deletedAt: null },
          select: { id: true, name: true },
        });
        if (!category) {
          throw invalid([
            { path: ['vehicleCategoryId'], message: 'is not a vehicle category of your company' },
          ]);
        }
        const existing = await tx.pricingRule.findFirst({
          where: { tenantId, vehicleCategoryId: category.id, tripType: input.tripType },
          select: { id: true },
        });
        if (existing) throw ruleExists(existing.id);
        const rule = await tx.pricingRule.create({
          data: { tenantId, vehicleCategoryId: category.id, tripType: input.tripType },
        });
        const version = await this.insertVersion(
          tx,
          tenantId,
          rule.id,
          1,
          input.tripType,
          input,
          user,
        );
        await this.audit.record(
          {
            action: 'pricing_rule.created',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'pricing_rule',
            entityId: rule.id,
            changes: {
              category: category.name,
              tripType: input.tripType,
              versionNo: 1,
              rates: { ...rateValues(version) } as Record<string, string | number>,
              packages: version.packages.map(packageText),
            },
            client,
          },
          tx,
        );
        return rule.id;
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw ruleExists('');
        throw error;
      });
    return this.detail(ruleId);
  }

  /** Saves new rates as the next version (409 STALE_UPDATE when the screen showed an older one). */
  async addVersion(
    user: UserPrincipal,
    id: string,
    input: RuleVersionInput,
    client: ClientInfo,
  ): Promise<PricingRuleDetailView> {
    const tenantId = requireOwnTenant(this.db, user);
    await this.db.transaction(async (tx) => {
      await lock(tx, `pricing-rule-version:${tenantId}:${id}`);
      const rule = await this.find(tx, tenantId, id, 1);
      const latest = rule.versions[0]!;
      const issues = ruleVersionIssues(rule.tripType, input);
      if (issues.length > 0) throw invalid(issues);
      assertLatest(input.basedOnVersionNo, latest.versionNo, 'prices');
      const version = await this.insertVersion(
        tx,
        tenantId,
        rule.id,
        latest.versionNo + 1,
        rule.tripType,
        input,
        user,
      );
      await this.audit.record(
        {
          action: 'pricing_rule.version_added',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'pricing_rule',
          entityId: rule.id,
          changes: {
            category: rule.category.name,
            tripType: rule.tripType,
            versionNo: version.versionNo,
            ...changedFields(
              { ...rateValues(latest), packages: latest.packages.map(packageText) },
              { ...rateValues(version), packages: version.packages.map(packageText) },
            ),
          },
          client,
        },
        tx,
      );
    });
    return this.detail(id);
  }

  /** Switched off: no quotes for this category and trip type. The versions stay. */
  async setActive(
    user: UserPrincipal,
    id: string,
    isActive: boolean,
    client: ClientInfo,
  ): Promise<PricingRuleDetailView> {
    const tenantId = requireOwnTenant(this.db, user);
    await this.db.transaction(async (tx) => {
      const rule = await this.find(tx, tenantId, id, 1);
      if (rule.isActive === isActive) return;
      await tx.pricingRule.update({ where: { id }, data: { isActive } });
      await this.audit.record(
        {
          action: 'pricing_rule.updated',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'pricing_rule',
          entityId: id,
          changes: {
            category: rule.category.name,
            tripType: rule.tripType,
            isActive: { from: rule.isActive, to: isActive },
          },
          client,
        },
        tx,
      );
    });
    return this.detail(id);
  }

  // ------------------------------------------------------------------ helpers

  private async find(tx: Db, tenantId: string, id: string, take?: number): Promise<RuleRow> {
    const rule = await tx.pricingRule.findFirst({
      where: { id, tenantId, category: { deletedAt: null } },
      include: withVersions(take),
    });
    if (!rule || rule.versions.length === 0) throw AppError.notFound();
    return rule;
  }

  /** Rates of the trip type; the fields it does not use are stored as 0 (ADR-0017 §2). */
  private async insertVersion(
    tx: Db,
    tenantId: string,
    ruleId: string,
    versionNo: number,
    tripType: TripType,
    input: Pick<CreateRuleInput, 'rates' | 'packages' | 'note'>,
    user: UserPrincipal,
  ): Promise<VersionRow> {
    const r = input.rates;
    const version = await tx.pricingRuleVersion.create({
      data: {
        tenantId,
        pricingRuleId: ruleId,
        versionNo,
        perKmRate: r.perKmRate ?? '0.00',
        minKmPerDay: r.minKmPerDay ?? 0,
        driverAllowancePerDay: r.driverAllowancePerDay ?? '0.00',
        nightCharge: r.nightCharge ?? '0.00',
        extraKmRate: r.extraKmRate ?? '0.00',
        extraHourRate: r.extraHourRate ?? '0.00',
        transferCharge: r.transferCharge ?? '0.00',
        note: input.note ?? null,
        createdByUserId: user.userId,
      },
    });
    const packages =
      tripType === 'LOCAL'
        ? await Promise.all(
            (input.packages ?? []).map((pkg, index) =>
              tx.localPackage.create({
                data: {
                  tenantId,
                  pricingRuleVersionId: version.id,
                  name: pkg.name,
                  includedHours: pkg.includedHours,
                  includedKm: pkg.includedKm,
                  price: pkg.price,
                  sortOrder: (index + 1) * 10,
                },
              }),
            ),
          )
        : [];
    return { ...version, packages: packages.sort((a, b) => a.sortOrder - b.sortOrder) };
  }
}

export function rateValues(version: PricingRuleVersion): RateValues {
  return {
    perKmRate: version.perKmRate.toFixed(2),
    minKmPerDay: version.minKmPerDay,
    driverAllowancePerDay: version.driverAllowancePerDay.toFixed(2),
    nightCharge: version.nightCharge.toFixed(2),
    extraKmRate: version.extraKmRate.toFixed(2),
    extraHourRate: version.extraHourRate.toFixed(2),
    transferCharge: version.transferCharge.toFixed(2),
  };
}

const packageText = (pkg: LocalPackage) =>
  `${pkg.name}: ${pkg.includedHours} h / ${pkg.includedKm} km, ${pkg.price.toFixed(2)}`;

function toPackageView(pkg: LocalPackage): LocalPackageView {
  return {
    id: pkg.id,
    name: pkg.name,
    includedHours: pkg.includedHours,
    includedKm: pkg.includedKm,
    price: pkg.price.toFixed(2),
    sortOrder: pkg.sortOrder,
  };
}

function toVersionView(version: VersionRow, names: Map<string, string>): PricingRuleVersionView {
  const meta = versionMeta(version, names);
  return {
    ...rateValues(version),
    id: version.id,
    versionNo: version.versionNo,
    note: version.note,
    packages: version.packages.map(toPackageView),
    createdAt: meta.createdAt!,
    createdBy: meta.createdBy,
  };
}

function toRuleView(rule: RuleRow, names: Map<string, string>): PricingRuleView {
  return {
    id: rule.id,
    vehicleCategory: {
      id: rule.category.id,
      name: rule.category.name,
      isActive: rule.category.isActive,
    },
    tripType: rule.tripType,
    isActive: rule.isActive,
    current: toVersionView(rule.versions[0]!, names),
    updatedAt: rule.updatedAt.toISOString(),
  };
}

/** Setup checklist (ADR-0017 §12): an active rule with prices for an active category. */
export async function pricingChecklistFacts(
  tx: Db,
  tenantId: string,
): Promise<{ pricing: boolean }> {
  const rules = await tx.pricingRule.count({
    where: {
      tenantId,
      isActive: true,
      category: { deletedAt: null, isActive: true },
      versions: { some: {} },
    },
  });
  return { pricing: rules > 0 };
}
