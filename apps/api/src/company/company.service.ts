import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type ChecklistStep,
  type CompanyProfileView,
  type DashboardView,
  LOGO_MAX_PIXELS,
  maskAccountNumber,
  PAGE_SLUGS,
  type PaymentDetailsView,
  type PaymentDisplayMode,
  type SetupChecklistView,
} from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../auth/principal';
import { RolesService } from '../auth/roles.service';
import { AppError } from '../common/app-error';
import { daysBetween, fromDbDateOrNull, todayIn } from '../common/dates';
import type { ClientInfo } from '../common/request-context';
import { pricingChecklistFacts } from '../pricing/pricing-rules.service';
import { routeCount } from '../pricing/routes.service';
import { fleetChecklistFacts, fleetDashboardFacts } from '../fleet/fleet-rules';
import type { TenantPaymentDetails } from '../generated/prisma/client';
import { MailService } from '../mail/mail.service';
import { PlanAccessService } from '../plans/plan-access.service';
import type { Db } from '../prisma/prisma.service';
import { countStaff } from '../staff/staff-count';
import { currentTenant, type ResolvedTenant } from '../tenancy/tenant-context';
import { TenantDb } from '../tenancy/tenant-db.service';
import { TenantResolverService } from '../tenancy/tenant-resolver.service';
import { ensureSettings, logoUrl } from '../tenancy/tenant-settings.service';
import { companyEmails } from './company-emails';
import { FILE_STORAGE, type FileStorage } from './file-storage';
import { readImageInfo } from './image-info';

/** Random logo file names only (never a name chosen by the uploader). */
export const LOGO_FILE = /^logo-[0-9a-f]{32}\.(png|jpg|webp)$/;
const CONTENT_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const;

const logoKey = (tenantId: string, file: string) => `tenants/${tenantId}/branding/${file}`;

export interface ProfileInput {
  displayName?: string;
  legalName?: string | null;
  gstin?: string | null;
}

export interface PaymentDetailsInput {
  upiId: string;
  bank: { accountHolderName: string; accountNumber: string; ifsc: string; bankName: string } | null;
  displayMode: PaymentDisplayMode;
}

type Plain = string | number | boolean | null;
type Changes = Record<string, { from: Plain; to: Plain }>;

function requireTenant(): ResolvedTenant {
  const tenant = currentTenant();
  if (!tenant) throw AppError.notFound();
  return tenant;
}

/** Payment fields as written to the audit log: the account number masked (07 §14). */
function auditablePayment(row: TenantPaymentDetails | null): Record<string, Plain> {
  return {
    upiId: row?.upiId ?? null,
    accountHolderName: row?.accountHolderName ?? null,
    accountNumber: row?.accountNumber ? maskAccountNumber(row.accountNumber) : null,
    ifsc: row?.ifsc ?? null,
    bankName: row?.bankName ?? null,
    displayMode: row?.displayMode ?? null,
  };
}

function diff(before: Record<string, Plain>, after: Record<string, Plain>): Changes {
  const changes: Changes = {};
  for (const key of Object.keys(after)) {
    if (before[key] !== after[key])
      changes[key] = { from: before[key] ?? null, to: after[key] ?? null };
  }
  return changes;
}

/**
 * The company's own profile, logo, payment details, setup checklist and dashboard (ADR-0015).
 * Everything runs through TenantDb: always the company of the request (RLS), never a tenant id from the client.
 */
@Injectable()
export class CompanyService {
  private readonly logger = new Logger('CompanyService');

  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly resolver: TenantResolverService,
    private readonly mail: MailService,
    private readonly plans: PlanAccessService,
    private readonly roles: RolesService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  // ------------------------------------------------------------------ profile (FR-OWN-01)

  async profile(): Promise<CompanyProfileView> {
    const tenant = requireTenant();
    const { row, settings } = await this.db.transaction(async (tx) => ({
      row: await tx.tenant.findUniqueOrThrow({
        where: { id: tenant.id },
        select: { slug: true, displayName: true, legalName: true },
      }),
      settings: await ensureSettings(tx, tenant.id),
    }));
    return {
      slug: row.slug,
      displayName: row.displayName,
      legalName: row.legalName,
      gstin: settings.gstin,
      primaryHost: tenant.primaryHost,
    };
  }

  async updateProfile(
    user: UserPrincipal,
    input: ProfileInput,
    client: ClientInfo,
  ): Promise<CompanyProfileView> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    await this.db.transaction(async (tx) => {
      const before = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { displayName: true, legalName: true },
      });
      const settings = await ensureSettings(tx, tenantId);
      const after = {
        displayName: input.displayName ?? before.displayName,
        legalName: input.legalName === undefined ? before.legalName : input.legalName,
      };
      const changes = diff(before, after);
      if (Object.keys(changes).length > 0) {
        await tx.tenant.update({ where: { id: tenantId }, data: after, select: { id: true } });
      }
      if (input.gstin !== undefined && input.gstin !== settings.gstin) {
        await tx.tenantSettings.update({ where: { tenantId }, data: { gstin: input.gstin } });
        changes.gstin = { from: settings.gstin, to: input.gstin };
      }
      if (Object.keys(changes).length > 0) {
        await this.audit.record(
          {
            action: 'tenant.profile.updated',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'tenant',
            entityId: tenantId,
            changes,
            client,
          },
          tx,
        );
      }
    });
    // Emails and the website use the cached company name: forget it so the new name is used at once.
    this.resolver.invalidate(tenantId);
    return this.profile();
  }

  // ------------------------------------------------------------------ logo (07 §8, T16)

  async setLogo(
    user: UserPrincipal,
    upload: Buffer,
    client: ClientInfo,
  ): Promise<{ logoUrl: string }> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    const info = readImageInfo(upload);
    if (!info) {
      throw new AppError(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'FILE_TYPE_NOT_ALLOWED',
        'Please upload a PNG, JPG or WebP image. Other file types (including SVG) are not allowed.',
      );
    }
    if (info.width > LOGO_MAX_PIXELS || info.height > LOGO_MAX_PIXELS) {
      throw new AppError(
        HttpStatus.PAYLOAD_TOO_LARGE,
        'FILE_TOO_LARGE',
        `The image is ${info.width} × ${info.height} pixels. The most allowed is ${LOGO_MAX_PIXELS} × ${LOGO_MAX_PIXELS}.`,
      );
    }
    const file = `logo-${randomBytes(16).toString('hex')}.${info.kind}`;
    const key = logoKey(tenantId, file);
    await this.storage.write(key, upload);
    let previous: string | null;
    try {
      previous = await this.db.transaction(async (tx) => {
        const before = await this.lockSettings(tx, tenantId);
        await tx.tenantSettings.update({ where: { tenantId }, data: { logoFile: file } });
        await this.audit.record(
          {
            action: 'tenant.logo.updated',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'tenant_settings',
            entityId: tenantId,
            changes: {
              logoFile: { from: before.logoFile, to: file },
              contentType: info.contentType,
              width: info.width,
              height: info.height,
              bytes: upload.length,
            },
            client,
          },
          tx,
        );
        return before.logoFile;
      });
    } catch (error) {
      await this.removeFile(tenantId, file);
      throw error;
    }
    if (previous) await this.removeFile(tenantId, previous);
    return { logoUrl: logoUrl(file)! };
  }

  async removeLogo(user: UserPrincipal, client: ClientInfo): Promise<void> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    const previous = await this.db.transaction(async (tx) => {
      const before = await this.lockSettings(tx, tenantId);
      if (!before.logoFile) return null;
      await tx.tenantSettings.update({ where: { tenantId }, data: { logoFile: null } });
      await this.audit.record(
        {
          action: 'tenant.logo.removed',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'tenant_settings',
          entityId: tenantId,
          changes: { logoFile: { from: before.logoFile, to: null } },
          client,
        },
        tx,
      );
      return before.logoFile;
    });
    if (previous) await this.removeFile(tenantId, previous);
  }

  /**
   * The CURRENT logo of the company of the host, for the public website. Another company's file name, an
   * old logo or anything else → 404 (T16): the file name alone never gives access.
   */
  async openLogo(file: string) {
    const tenantId = this.db.tenantId();
    if (!LOGO_FILE.test(file)) throw AppError.notFound();
    const settings = await this.db.transaction((tx) =>
      tx.tenantSettings.findUnique({ where: { tenantId }, select: { logoFile: true } }),
    );
    if (settings?.logoFile !== file) throw AppError.notFound();
    const opened = await this.storage.open(logoKey(tenantId, file));
    if (!opened) {
      this.logger.error(`Logo file missing in storage for tenant ${tenantId}`);
      throw AppError.notFound();
    }
    const kind = file.slice(file.lastIndexOf('.') + 1) as keyof typeof CONTENT_TYPES;
    return { ...opened, contentType: CONTENT_TYPES[kind], extension: kind };
  }

  // ------------------------------------------------------------------ payment details (Q-P6-4)

  async paymentDetails(): Promise<PaymentDetailsView | null> {
    const tenantId = this.db.tenantId();
    const row = await this.db.transaction((tx) =>
      tx.tenantPaymentDetails.findUnique({ where: { tenantId } }),
    );
    return row ? this.paymentView(row) : null;
  }

  /** Only the Owner reaches this (payment_details.manage cannot be given to other roles, ADR-0015 §3). */
  async updatePaymentDetails(
    user: UserPrincipal,
    input: PaymentDetailsInput,
    client: ClientInfo,
  ): Promise<PaymentDetailsView> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    const data = {
      upiId: input.upiId,
      accountHolderName: input.bank?.accountHolderName ?? null,
      accountNumber: input.bank?.accountNumber ?? null,
      ifsc: input.bank?.ifsc ?? null,
      bankName: input.bank?.bankName ?? null,
      displayMode: input.displayMode,
      updatedByUserId: user.userId,
    };
    const { row, changed } = await this.db.transaction(async (tx) => {
      const before = await tx.tenantPaymentDetails.findUnique({ where: { tenantId } });
      const row = await tx.tenantPaymentDetails.upsert({
        where: { tenantId },
        create: { tenantId, ...data },
        update: data,
      });
      const changes = diff(auditablePayment(before), auditablePayment(row));
      const changed = Object.keys(changes).length > 0;
      if (changed) {
        await this.audit.record(
          {
            action: 'tenant.payment_details.updated',
            tenantId,
            actorType: 'USER',
            actorId: user.userId,
            entityType: 'tenant_payment_details',
            entityId: tenantId,
            changes,
            client,
          },
          tx,
        );
      }
      return { row, changed };
    });
    if (changed) await this.notifyOwners(user, row.upiId, client);
    return this.paymentView(row);
  }

  async removePaymentDetails(user: UserPrincipal, client: ClientInfo): Promise<void> {
    const tenantId = this.db.tenantId();
    if (user.tenantId !== tenantId) throw AppError.notFound();
    const removed = await this.db.transaction(async (tx) => {
      const before = await tx.tenantPaymentDetails.findUnique({ where: { tenantId } });
      if (!before) return false;
      await tx.tenantPaymentDetails.delete({ where: { tenantId } });
      await this.audit.record(
        {
          action: 'tenant.payment_details.removed',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'tenant_payment_details',
          entityId: tenantId,
          changes: diff(auditablePayment(before), auditablePayment(null)),
          client,
        },
        tx,
      );
      return true;
    });
    if (removed) await this.notifyOwners(user, null, client);
  }

  // ------------------------------------------------------------------ setup checklist & dashboard

  async checklist(): Promise<SetupChecklistView> {
    const tenantId = this.db.tenantId();
    const modules = await this.plans.enabledModules();
    const hasFleet = modules.has('fleet');
    const hasPricing = modules.has('pricing');
    const facts = await this.db.transaction(async (tx) => {
      const settings = await ensureSettings(tx, tenantId);
      return {
        settings,
        payment: (await tx.tenantPaymentDetails.count({ where: { tenantId } })) > 0,
        pages: await tx.tenantPage.count({ where: { tenantId } }),
        staff: await countStaff(tx, tenantId),
        fleet: hasFleet ? await fleetChecklistFacts(tx, tenantId) : null,
        pricing: hasPricing
          ? {
              ...(await pricingChecklistFacts(tx, tenantId)),
              routes: (await routeCount(tx, tenantId)) > 0,
            }
          : null,
      };
    });
    const step = (
      key: ChecklistStep['key'],
      done: boolean,
      optional = false,
      availableInPhase: number | null = null,
    ): ChecklistStep => ({ key, done, optional, availableInPhase });
    const steps = [
      step('profile', Boolean(facts.settings.contactPhone && facts.settings.contactAddress)),
      step('logo', facts.settings.logoFile !== null),
      step('payment', facts.payment),
      step('pages', facts.pages >= PAGE_SLUGS.length),
      step('booking', facts.settings.bookingSettingsConfirmedAt !== null),
      step('staff', facts.staff > 0, true),
      // Phase 7: required when the plan includes the fleet module, not shown otherwise (ADR-0016 §11).
      ...(facts.fleet
        ? [
            step('categories', facts.fleet.categories),
            step('vehicles', facts.fleet.vehicles),
            step('drivers', facts.fleet.drivers),
          ]
        : []),
      // Phase 8: required when the plan includes the pricing module, not shown otherwise (ADR-0017 §12).
      ...(facts.pricing
        ? [step('pricing', facts.pricing.pricing), step('routes', facts.pricing.routes)]
        : []),
    ];
    const required = steps.filter((s) => !s.optional && s.availableInPhase === null);
    const doneCount = required.filter((s) => s.done).length;
    return {
      steps,
      doneCount,
      totalCount: required.length,
      complete: doneCount === required.length,
    };
  }

  /** Dashboard tiles: each one only for users who may see that information (and whose plan has it). */
  async dashboard(user: UserPrincipal): Promise<DashboardView> {
    const tenant = requireTenant();
    const [permissions, modules] = await Promise.all([
      this.roles.permissionsOf(tenant.id, user.userId),
      this.plans.enabledModules(),
    ]);
    const hasFleet = modules.has('fleet');
    const seesVehicles = hasFleet && permissions.has('fleet.read');
    const seesDrivers = hasFleet && permissions.has('driver.read');
    const facts = await this.db.transaction(async (tx) => {
      const monthStart = `${todayIn().slice(0, 7)}-01`;
      return {
        fleet:
          seesVehicles || seesDrivers
            ? await fleetDashboardFacts(tx, tenant.id, seesDrivers)
            : null,
        vehicleLimit: seesVehicles ? await this.plans.limitOf('VEHICLES', tx) : null,
        driverLimit: seesDrivers ? await this.plans.limitOf('DRIVERS', tx) : null,
        row: await tx.tenant.findUniqueOrThrow({
          where: { id: tenant.id },
          select: { displayName: true },
        }),
        settings: await ensureSettings(tx, tenant.id),
        subscription: await tx.tenantSubscription.findUnique({
          where: { tenantId: tenant.id },
          select: {
            status: true,
            trialEndsOn: true,
            periodEnd: true,
            graceEndsOn: true,
            plan: { select: { name: true } },
          },
        }),
        staff: await countStaff(tx, tenant.id),
        customers: await tx.customer.count({ where: { tenantId: tenant.id, anonymisedAt: null } }),
        newCustomers: await tx.customer.count({
          where: {
            tenantId: tenant.id,
            anonymisedAt: null,
            // Start of this month in India time (UTC+05:30, no daylight saving).
            createdAt: { gte: new Date(`${monthStart}T00:00:00+05:30`) },
          },
        }),
        support: await tx.supportSession.findFirst({
          where: { tenantId: tenant.id, endedAt: null, expiresAt: { gt: new Date() } },
          select: { adminName: true, reason: true, expiresAt: true },
          orderBy: { startedAt: 'desc' },
        }),
      };
    });
    const sub = facts.subscription;
    const nextDate = !sub
      ? null
      : sub.status === 'TRIAL'
        ? sub.trialEndsOn
        : sub.status === 'ACTIVE'
          ? sub.periodEnd
          : sub.status === 'PAST_DUE' || sub.status === 'EXPIRED'
            ? sub.graceEndsOn
            : null;
    const trialEnd = sub?.status === 'TRIAL' ? fromDbDateOrNull(sub.trialEndsOn) : null;
    const canSeeCompany = permissions.has('company.read');
    let checklist: DashboardView['checklist'] = null;
    if (canSeeCompany) {
      const { doneCount, totalCount, complete } = await this.checklist();
      checklist = { doneCount, totalCount, complete };
    }
    return {
      company: { name: facts.row.displayName, logoUrl: logoUrl(facts.settings.logoFile) },
      plan: permissions.has('subscription.read')
        ? {
            name: sub?.plan.name ?? null,
            status: sub?.status ?? null,
            trialDaysLeft: trialEnd ? Math.max(0, daysBetween(todayIn(), trialEnd) + 1) : null,
            nextDate: fromDbDateOrNull(nextDate ?? null),
          }
        : null,
      staff: permissions.has('staff.read')
        ? { max: await this.plans.limitOf('STAFF'), used: facts.staff }
        : null,
      customers:
        permissions.has('customer.read') && modules.has('customers')
          ? { total: facts.customers, newThisMonth: facts.newCustomers }
          : null,
      vehicles:
        seesVehicles && facts.fleet
          ? {
              used: facts.fleet.vehiclesUsed,
              max: facts.vehicleLimit,
              maintenance: facts.fleet.maintenance,
            }
          : null,
      drivers:
        seesDrivers && facts.fleet
          ? {
              used: facts.fleet.driversUsed,
              max: facts.driverLimit,
              onLeaveToday: facts.fleet.onLeaveToday,
            }
          : null,
      documents:
        seesVehicles && facts.fleet
          ? { expired: facts.fleet.expired, expiringSoon: facts.fleet.expiringSoon }
          : null,
      supportSession:
        canSeeCompany && facts.support
          ? {
              adminName: facts.support.adminName,
              reason: facts.support.reason,
              expiresAt: facts.support.expiresAt.toISOString(),
            }
          : null,
      checklist,
    };
  }

  // ------------------------------------------------------------------ helpers

  /** Settings row locked for this transaction, so two logo uploads cannot interleave. */
  private async lockSettings(tx: Db, tenantId: string) {
    await ensureSettings(tx, tenantId);
    await tx.$queryRaw`SELECT 1 FROM "tenant_settings" WHERE "tenant_id" = ${tenantId}::uuid FOR UPDATE`;
    return tx.tenantSettings.findUniqueOrThrow({ where: { tenantId } });
  }

  private async removeFile(tenantId: string, file: string): Promise<void> {
    try {
      await this.storage.remove(logoKey(tenantId, file));
    } catch (error) {
      // The database is already right; an orphan file only wastes space. Logged, not hidden.
      this.logger.warn(
        `Could not delete old logo file of tenant ${tenantId}: ${(error as Error).message}`,
      );
    }
  }

  private paymentView(row: TenantPaymentDetails): PaymentDetailsView {
    return {
      upiId: row.upiId,
      bank:
        row.accountNumber && row.accountHolderName && row.ifsc && row.bankName
          ? {
              accountHolderName: row.accountHolderName,
              accountNumber: row.accountNumber,
              ifsc: row.ifsc,
              bankName: row.bankName,
            }
          : null,
      displayMode: row.displayMode,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** Every active Owner gets an email when the payment details change (Q-P6-4). */
  private async notifyOwners(
    user: UserPrincipal,
    upiId: string | null,
    client: ClientInfo,
  ): Promise<void> {
    const tenant = requireTenant();
    const { owners, actor } = await this.db.transaction(async (tx) => ({
      owners: await tx.user.findMany({
        where: {
          tenantId: tenant.id,
          deletedAt: null,
          status: 'ACTIVE',
          roles: { some: { role: { key: 'owner' } } },
        },
        select: { name: true, email: true },
      }),
      actor: await tx.user.findUnique({ where: { id: user.userId }, select: { name: true } }),
    }));
    const when = new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(new Date());
    for (const owner of owners) {
      void this.mail.sendAndLogFailure(
        companyEmails.paymentDetailsChanged({
          to: owner.email,
          name: owner.name,
          company: tenant.displayName,
          changedBy: actor?.name ?? 'a user',
          upiId,
          when: `${when} (India time)`,
        }),
        client.requestId,
      );
    }
  }
}
