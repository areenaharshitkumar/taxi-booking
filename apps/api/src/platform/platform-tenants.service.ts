import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { BillingCycle, SubscriptionStatus, TenantListItem } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import type { AdminPrincipal } from '../auth/principal';
import { ensureSystemRoles } from '../auth/roles.service';
import { AppError } from '../common/app-error';
import { addDays, fromDbDateOrNull, todayIn, toDbDate } from '../common/dates';
import type { ClientInfo } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/env';
import { Prisma } from '../generated/prisma/client';
import { PlatformDb } from '../prisma/platform-db.service';
import { isValidTenantSlug } from '../tenancy/host-rules';
import { runAsTenant, type ResolvedTenant } from '../tenancy/tenant-context';
import { TenantDb } from '../tenancy/tenant-db.service';
import { TenantResolverService } from '../tenancy/tenant-resolver.service';

export interface CreateTenantInput {
  displayName: string;
  slug: string;
  legalName: string | null;
  ownerName: string;
  ownerEmail: string;
  planId: string;
  billingCycle: BillingCycle;
  /** Default: the plan's trial days. */
  trialDays: number | null;
}

export interface OwnerInput {
  ownerName: string;
  ownerEmail: string;
}

const listSelect = {
  id: true,
  slug: true,
  displayName: true,
  status: true,
  setupCompletedAt: true,
  createdAt: true,
  domains: { where: { isPrimary: true }, select: { host: true }, take: 1 },
  subscription: {
    select: {
      status: true,
      trialEndsOn: true,
      periodEnd: true,
      graceEndsOn: true,
      plan: { select: { name: true } },
    },
  },
} as const satisfies Prisma.TenantSelect;

type ListRow = Prisma.TenantGetPayload<{ select: typeof listSelect }>;

/** The date that matters next for a subscription in this status. */
function nextDate(sub: NonNullable<ListRow['subscription']>): Date | null {
  switch (sub.status) {
    case 'TRIAL':
      return sub.trialEndsOn;
    case 'ACTIVE':
      return sub.periodEnd;
    case 'PAST_DUE':
    case 'EXPIRED':
      return sub.graceEndsOn;
    default:
      return null;
  }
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

const slugTaken = () =>
  new AppError(
    HttpStatus.CONFLICT,
    'ALREADY_EXISTS',
    'This web address is already taken. Choose another one.',
  );

/**
 * Companies (FR-SA-01, FR-SA-02). Platform data through the platform role; anything inside a company
 * (settings, roles, the Owner invitation, its user list) runs AS that company through TenantDb (ADR-0014 §3, §4).
 */
@Injectable()
export class PlatformTenantsService {
  private readonly logger = new Logger('PlatformTenants');

  constructor(
    private readonly platformDb: PlatformDb,
    private readonly tenantDb: TenantDb,
    private readonly resolver: TenantResolverService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  toListItem(row: ListRow): TenantListItem {
    const sub = row.subscription;
    return {
      id: row.id,
      slug: row.slug,
      displayName: row.displayName,
      status: row.status,
      setupComplete: row.setupCompletedAt !== null,
      primaryHost: row.domains[0]?.host ?? `${row.slug}.${this.config.TENANT_BASE_DOMAIN}`,
      subscription: sub
        ? {
            status: sub.status,
            planName: sub.plan.name,
            nextDate: fromDbDateOrNull(nextDate(sub)),
          }
        : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async list(filter: {
    q?: string;
    status?: 'ACTIVE' | 'SUSPENDED';
    subscriptionStatus?: SubscriptionStatus;
  }): Promise<TenantListItem[]> {
    const where: Prisma.TenantWhereInput = {};
    if (filter.status) where.status = filter.status;
    if (filter.subscriptionStatus) where.subscription = { status: filter.subscriptionStatus };
    if (filter.q) {
      where.OR = [
        { displayName: { contains: filter.q, mode: 'insensitive' } },
        { slug: { contains: filter.q.toLowerCase() } },
      ];
    }
    const rows = await this.platformDb.tenant.findMany({
      where,
      select: listSelect,
      orderBy: { displayName: 'asc' },
      take: 500,
    });
    return rows.map((row) => this.toListItem(row));
  }

  async detail(id: string) {
    const row = await this.platformDb.tenant.findUnique({
      where: { id },
      select: {
        ...listSelect,
        legalName: true,
        suspensionReason: true,
        domains: {
          select: { id: true, host: true, type: true, isPrimary: true, verifiedAt: true },
          orderBy: [{ isPrimary: 'desc' }, { host: 'asc' }],
        },
      },
    });
    if (!row) throw AppError.notFound();
    return {
      ...this.toListItem({ ...row, domains: row.domains.filter((d) => d.isPrimary) }),
      legalName: row.legalName,
      suspensionReason: row.suspensionReason,
      domains: row.domains.map((d) => ({
        ...d,
        verifiedAt: d.verifiedAt?.toISOString() ?? null,
      })),
    };
  }

  /** FR-SA-01: company + subdomain + trial, then (as the company) settings, roles and the Owner invitation. */
  async create(admin: AdminPrincipal, input: CreateTenantInput, client: ClientInfo) {
    if (!isValidTenantSlug(input.slug)) {
      throw invalid(
        'slug',
        'Use 3–30 lowercase letters, digits or dashes; some names are reserved',
      );
    }
    const host = `${input.slug}.${this.config.TENANT_BASE_DOMAIN}`;
    const tenantId = await this.platformDb
      .$transaction(async (tx) => {
        const plan = await tx.subscriptionPlan.findUnique({
          where: { id: input.planId },
          select: { isActive: true, trialDays: true },
        });
        if (!plan) throw invalid('planId', 'Unknown plan');
        if (!plan.isActive) throw invalid('planId', 'This plan is no longer offered');
        const taken = await tx.tenant.findUnique({
          where: { slug: input.slug },
          select: { id: true },
        });
        const hostTaken = await tx.tenantDomain.findUnique({
          where: { host },
          select: { id: true },
        });
        if (taken || hostTaken) throw slugTaken();

        const trialDays = input.trialDays ?? plan.trialDays;
        const tenant = await tx.tenant.create({
          data: { slug: input.slug, displayName: input.displayName, legalName: input.legalName },
          select: { id: true },
        });
        await tx.tenantDomain.create({
          data: {
            tenantId: tenant.id,
            host,
            type: 'SUBDOMAIN',
            isPrimary: true,
            verifiedAt: new Date(),
          },
        });
        const trialEndsOn = addDays(todayIn(), trialDays - 1);
        await tx.tenantSubscription.create({
          data: {
            tenantId: tenant.id,
            planId: input.planId,
            billingCycle: input.billingCycle,
            status: 'TRIAL',
            trialEndsOn: toDbDate(trialEndsOn),
          },
        });
        await this.audit.record(
          {
            action: 'platform.tenant.created',
            actorType: 'PLATFORM_ADMIN',
            actorId: admin.adminId,
            entityType: 'tenant',
            entityId: tenant.id,
            changes: {
              slug: input.slug,
              displayName: input.displayName,
              planId: input.planId,
              billingCycle: input.billingCycle,
              trialEndsOn,
              ownerEmail: input.ownerEmail,
            },
            client,
          },
          tx,
        );
        return tenant.id;
      })
      .catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw slugTaken();
        }
        throw error;
      });

    const setup = await this.finishSetup(admin, tenantId, input, client);
    return { ...(await this.detail(tenantId)), inviteEmailSent: setup.inviteEmailSent };
  }

  /**
   * Steps 2 and 3 of creation (ADR-0014 §3). Safe to repeat: settings and roles are upserts, and the
   * invitation is renewed while the Owner has not set a password yet.
   */
  async finishSetup(
    admin: AdminPrincipal,
    tenantId: string,
    owner: OwnerInput,
    client: ClientInfo,
  ): Promise<{ inviteEmailSent: boolean | null }> {
    const tenant = await this.requireTenant(tenantId);
    if (tenant.setupComplete) {
      throw new AppError(HttpStatus.CONFLICT, 'CONFLICT', 'This company is already set up.');
    }
    const inviteEmailSent = await runAsTenant(tenant, async () => {
      await this.tenantDb.transaction(async (tx) => {
        await tx.tenantSettings.upsert({ where: { tenantId }, create: { tenantId }, update: {} });
        await ensureSystemRoles(tx, tenantId);
      });
      const existing = await this.tenantDb.transaction((tx) =>
        tx.user.findFirst({
          where: { tenantId, email: owner.ownerEmail, deletedAt: null },
          select: { status: true },
        }),
      );
      if (existing && existing.status !== 'INVITED') return null; // already has a password
      const result = await this.auth.invite(
        tenant,
        { email: owner.ownerEmail, name: owner.ownerName, roleKey: 'owner' },
        { actorType: 'PLATFORM_ADMIN', actorId: admin.adminId },
        client,
      );
      return result.emailSent;
    });
    await this.platformDb.$transaction(async (tx) => {
      await tx.tenant.update({ where: { id: tenantId }, data: { setupCompletedAt: new Date() } });
      await this.audit.record(
        {
          action: 'platform.tenant.setup_completed',
          actorType: 'PLATFORM_ADMIN',
          actorId: admin.adminId,
          entityType: 'tenant',
          entityId: tenantId,
          changes: { inviteEmailSent },
          client,
        },
        tx,
      );
    });
    this.resolver.invalidate(tenantId);
    this.resolver.forgetAddresses(tenant.slug, [tenant.primaryHost]);
    if (inviteEmailSent === false) {
      this.logger.warn(`Owner invitation email for tenant ${tenantId} could not be sent`);
    }
    return { inviteEmailSent };
  }

  async update(
    admin: AdminPrincipal,
    tenantId: string,
    input: { displayName?: string; legalName?: string | null },
    client: ClientInfo,
  ) {
    await this.platformDb.$transaction(async (tx) => {
      const before = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { displayName: true, legalName: true },
      });
      if (!before) throw AppError.notFound();
      const after = await tx.tenant.update({
        where: { id: tenantId },
        data: input,
        select: { displayName: true, legalName: true },
      });
      const changes: Record<string, { from: string | null; to: string | null }> = {};
      for (const key of Object.keys(input) as (keyof typeof input)[]) {
        if (before[key] !== after[key]) changes[key] = { from: before[key], to: after[key] };
      }
      if (Object.keys(changes).length > 0) {
        await this.audit.record(
          {
            action: 'platform.tenant.updated',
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
    });
    this.resolver.invalidate(tenantId);
    return this.detail(tenantId);
  }

  /** FR-SA-02 / FR-TEN-05: website "temporarily unavailable", staff cannot log in. Takes effect at once. */
  async suspend(admin: AdminPrincipal, tenantId: string, reason: string, client: ClientInfo) {
    await this.setStatus(admin, tenantId, 'SUSPENDED', reason, client);
    return this.detail(tenantId);
  }

  async reactivate(admin: AdminPrincipal, tenantId: string, client: ClientInfo) {
    await this.setStatus(admin, tenantId, 'ACTIVE', null, client);
    return this.detail(tenantId);
  }

  /** Read-only list of the company's staff (customers are only counted), read AS the company (RLS). */
  async users(tenantId: string) {
    const tenant = await this.requireTenant(tenantId);
    return runAsTenant(tenant, () =>
      this.tenantDb.transaction(async (tx) => {
        const users = await tx.user.findMany({
          where: { tenantId, deletedAt: null },
          select: {
            id: true,
            name: true,
            email: true,
            status: true,
            lastLoginAt: true,
            roles: { select: { role: { select: { key: true, name: true } } } },
          },
          orderBy: { name: 'asc' },
          take: 500,
        });
        const isCustomerOnly = (u: (typeof users)[number]) =>
          u.roles.length > 0 && u.roles.every((r) => r.role.key === 'customer');
        return {
          staff: users
            .filter((u) => !isCustomerOnly(u))
            .map((u) => ({
              id: u.id,
              name: u.name,
              email: u.email,
              status: u.status,
              lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
              roles: u.roles.map((r) => r.role.name),
            })),
          customerCount: users.filter(isCustomerOnly).length,
        };
      }),
    );
  }

  /** Re-sends the Owner invitation (support action: the caller checks the support session). */
  async resendOwnerInvite(
    admin: AdminPrincipal,
    tenantId: string,
    supportSessionId: string,
    client: ClientInfo,
  ): Promise<{ email: string; emailSent: boolean }> {
    const tenant = await this.requireTenant(tenantId);
    return runAsTenant(tenant, async () => {
      const owner = await this.tenantDb.transaction((tx) =>
        tx.user.findFirst({
          where: {
            tenantId,
            deletedAt: null,
            status: 'INVITED',
            roles: { some: { role: { key: 'owner' } } },
          },
          select: { email: true, name: true },
          orderBy: { createdAt: 'asc' },
        }),
      );
      if (!owner) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'CONFLICT',
          'There is no pending Owner invitation: the Owner has already set a password.',
        );
      }
      const result = await this.auth.invite(
        tenant,
        { email: owner.email, name: owner.name, roleKey: 'owner' },
        { actorType: 'PLATFORM_ADMIN', actorId: admin.adminId, supportSessionId },
        client,
      );
      return { email: owner.email, emailSent: result.emailSent };
    });
  }

  /** A company for platform work, also while its setup is not complete. */
  async requireTenant(tenantId: string): Promise<ResolvedTenant & { setupComplete: boolean }> {
    const tenant = await this.resolver.forPlatform(tenantId);
    if (!tenant) throw AppError.notFound();
    return tenant;
  }

  private async setStatus(
    admin: AdminPrincipal,
    tenantId: string,
    status: 'ACTIVE' | 'SUSPENDED',
    reason: string | null,
    client: ClientInfo,
  ): Promise<void> {
    await this.platformDb.$transaction(async (tx) => {
      const before = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true },
      });
      if (!before) throw AppError.notFound();
      if (before.status === status) return;
      await tx.tenant.update({
        where: { id: tenantId },
        data: { status, suspensionReason: reason },
      });
      await this.audit.record(
        {
          action:
            status === 'SUSPENDED' ? 'platform.tenant.suspended' : 'platform.tenant.reactivated',
          actorType: 'PLATFORM_ADMIN',
          actorId: admin.adminId,
          entityType: 'tenant',
          entityId: tenantId,
          changes: { status: { from: before.status, to: status }, ...(reason ? { reason } : {}) },
          client,
        },
        tx,
      );
    });
    // The cached lookup must not keep serving the old status (ADR-0013).
    this.resolver.invalidate(tenantId);
  }
}
