import { Injectable } from '@nestjs/common';
import type {
  CustomerContactForDriver,
  DriverContactMode,
  DriverContactVisibility,
  FeatureFlagKey,
  RoundingModeKey,
  TenantPublicProfile,
} from '@taxi/shared';
import { type AuditAction, AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { Prisma, type TenantSettings } from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import { FeatureFlagsService } from './feature-flags.service';
import type { ResolvedTenant } from './tenant-context';
import { TenantDb } from './tenant-db.service';

export interface BookingSettingsInput {
  /** Decimal as a string, e.g. "20.00" (money-related values are never JS floats). */
  advancePercent?: string;
  payLaterEnabled?: boolean;
  quoteValidityHours?: number;
  minLeadTimeMinutes?: number;
  assignmentBufferMinutes?: number;
  roundingMode?: RoundingModeKey;
  driverContactVisibility?: DriverContactVisibility;
  driverContactMode?: DriverContactMode;
  customerContactForDriver?: CustomerContactForDriver;
}

export interface BrandingInput {
  primaryColor?: string | null;
  accentColor?: string | null;
  tagline?: string | null;
}

export interface WebsiteInput {
  contactPhone?: string | null;
  contactEmail?: string | null;
  contactAddress?: string | null;
  heroHeading?: string | null;
  heroSubtext?: string | null;
}

export interface TenantSettingsView {
  booking: {
    advancePercent: string;
    payLaterEnabled: boolean;
    quoteValidityHours: number;
    minLeadTimeMinutes: number;
    assignmentBufferMinutes: number;
    roundingMode: RoundingModeKey;
    driverContactVisibility: DriverContactVisibility;
    driverContactMode: DriverContactMode;
    /** Q-P7-5: when the assigned driver may see the customer's phone (applied to trips from Phase 9). */
    customerContactForDriver: CustomerContactForDriver;
    /** When the booking settings were last confirmed or changed by a company user (setup checklist). */
    confirmedAt: string | null;
  };
  branding: TenantPublicProfile['branding'];
  website: TenantPublicProfile['website'];
  contact: TenantPublicProfile['contact'];
  locale: string;
  timezone: string;
  features: Record<FeatureFlagKey, boolean>;
  updatedAt: string;
}

type SettingsData = Prisma.TenantSettingsUncheckedUpdateInput;

/**
 * Who changes the settings: a user of the company, or a Super Admin inside a support session
 * (ADR-0014 §4; the support session id is written to the company's audit log).
 */
export type SettingsActor =
  | { kind: 'user'; userId: string; tenantId: string }
  | { kind: 'support'; adminId: string; supportSessionId: string };

/** Comparable, JSON-safe form of a stored value (Decimal → "20.00", Date → ISO). */
function plain(value: unknown): unknown {
  if (Prisma.Decimal.isDecimal(value)) return value.toFixed(2);
  return value instanceof Date ? value.toISOString() : value;
}

/** The tenant's settings row, created with the defaults if it does not exist yet. */
export function ensureSettings(tx: Db, tenantId: string): Promise<TenantSettings> {
  return tx.tenantSettings.upsert({ where: { tenantId }, create: { tenantId }, update: {} });
}

/** Same-origin path of a logo file (served by PublicController, only for the company of the host). */
export function logoUrl(file: string | null): string | null {
  return file ? `/api/v1/public/logo/${file}` : null;
}

/**
 * Settings, branding and website contact details of the CURRENT tenant (05 §3.1, ADR-0013).
 * There is no tenant id parameter anywhere: everything goes through TenantDb, i.e. the tenant of the request.
 */
@Injectable()
export class TenantSettingsService {
  constructor(
    private readonly db: TenantDb,
    private readonly features: FeatureFlagsService,
    private readonly audit: AuditService,
  ) {}

  async publicProfile(tenant: ResolvedTenant): Promise<TenantPublicProfile> {
    const [settings, features] = await Promise.all([this.load(), this.features.forCurrentTenant()]);
    return {
      slug: tenant.slug,
      name: tenant.displayName,
      branding: this.branding(settings),
      website: this.website(settings),
      contact: this.contact(settings),
      locale: settings.locale,
      timezone: settings.timezone,
      features,
    };
  }

  async view(): Promise<TenantSettingsView> {
    const [settings, features] = await Promise.all([this.load(), this.features.forCurrentTenant()]);
    return this.toView(settings, features);
  }

  updateBooking(actor: SettingsActor, input: BookingSettingsInput, client: ClientInfo) {
    const data: SettingsData = {};
    if (input.advancePercent !== undefined)
      data.advancePercent = new Prisma.Decimal(input.advancePercent);
    if (input.payLaterEnabled !== undefined) data.payLaterEnabled = input.payLaterEnabled;
    if (input.quoteValidityHours !== undefined) data.quoteValidityHours = input.quoteValidityHours;
    if (input.minLeadTimeMinutes !== undefined) data.minLeadTimeMinutes = input.minLeadTimeMinutes;
    if (input.assignmentBufferMinutes !== undefined)
      data.assignmentBufferMinutes = input.assignmentBufferMinutes;
    if (input.roundingMode !== undefined) data.roundingMode = input.roundingMode;
    if (input.driverContactVisibility !== undefined)
      data.driverContactVisibility = input.driverContactVisibility;
    if (input.driverContactMode !== undefined) data.driverContactMode = input.driverContactMode;
    if (input.customerContactForDriver !== undefined)
      data.customerContactForDriver = input.customerContactForDriver;
    // A company user who saves the booking settings has checked them (setup checklist, ADR-0015 §11).
    if (actor.kind === 'user') data.bookingSettingsConfirmedAt = new Date();
    return this.update(actor, data, 'tenant.settings.updated', client);
  }

  /** "These settings look right": marks the setup checklist step done without changing anything. */
  confirmBooking(actor: SettingsActor & { kind: 'user' }, client: ClientInfo) {
    return this.update(
      actor,
      { bookingSettingsConfirmedAt: new Date() },
      'tenant.settings.confirmed',
      client,
    );
  }

  updateBranding(actor: SettingsActor, input: BrandingInput, client: ClientInfo) {
    const data: SettingsData = {};
    if (input.primaryColor !== undefined) data.brandPrimaryColor = input.primaryColor;
    if (input.accentColor !== undefined) data.brandAccentColor = input.accentColor;
    if (input.tagline !== undefined) data.tagline = input.tagline;
    return this.update(actor, data, 'tenant.branding.updated', client);
  }

  updateWebsite(actor: SettingsActor, input: WebsiteInput, client: ClientInfo) {
    const data: SettingsData = {};
    if (input.contactPhone !== undefined) data.contactPhone = input.contactPhone;
    if (input.contactEmail !== undefined) data.contactEmail = input.contactEmail;
    if (input.contactAddress !== undefined) data.contactAddress = input.contactAddress;
    if (input.heroHeading !== undefined) data.heroHeading = input.heroHeading;
    if (input.heroSubtext !== undefined) data.heroSubtext = input.heroSubtext;
    return this.update(actor, data, 'tenant.website.updated', client);
  }

  // ------------------------------------------------------------------ domains

  listDomains() {
    const tenantId = this.db.tenantId();
    return this.db.transaction((tx) =>
      tx.tenantDomain.findMany({
        where: { tenantId },
        select: domainFields,
        orderBy: [{ isPrimary: 'desc' }, { host: 'asc' }],
      }),
    );
  }

  /** One domain of the current tenant. Another tenant's domain id → 404 (never reveals it exists). */
  async getDomain(id: string) {
    const tenantId = this.db.tenantId();
    const domain = await this.db.transaction((tx) =>
      tx.tenantDomain.findFirst({ where: { id, tenantId }, select: domainFields }),
    );
    if (!domain) throw AppError.notFound();
    return domain;
  }

  // ------------------------------------------------------------------ helpers

  private async update(
    actor: SettingsActor,
    data: SettingsData,
    action: AuditAction,
    client: ClientInfo,
  ): Promise<TenantSettingsView> {
    const tenantId = this.db.tenantId();
    // AccessGuard already ensured the token's tenant is the request's tenant; this is a second check.
    if (actor.kind === 'user' && actor.tenantId !== tenantId) throw AppError.notFound();
    const updated = await this.db.transaction(async (tx) => {
      const before = await this.ensure(tx, tenantId);
      const after = await tx.tenantSettings.update({ where: { tenantId }, data });
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const field of Object.keys(data) as (keyof TenantSettings)[]) {
        if (field === 'bookingSettingsConfirmedAt' && action !== 'tenant.settings.confirmed')
          continue;
        const from = plain(before[field]);
        const to = plain(after[field]);
        if (from !== to) changes[field] = { from, to };
      }
      if (Object.keys(changes).length > 0) {
        const support =
          actor.kind === 'support' ? { supportSessionId: actor.supportSessionId } : {};
        await this.audit.record(
          {
            action,
            tenantId,
            actorType: actor.kind === 'user' ? 'USER' : 'PLATFORM_ADMIN',
            actorId: actor.kind === 'user' ? actor.userId : actor.adminId,
            entityType: 'tenant_settings',
            entityId: tenantId,
            changes: { ...changes, ...support },
            client,
          },
          tx,
        );
      }
      return after;
    });
    return this.toView(updated, await this.features.forCurrentTenant());
  }

  private load(): Promise<TenantSettings> {
    const tenantId = this.db.tenantId();
    return this.db.transaction((tx) => this.ensure(tx, tenantId));
  }

  private ensure(tx: Db, tenantId: string): Promise<TenantSettings> {
    return ensureSettings(tx, tenantId);
  }

  private branding(s: TenantSettings): TenantPublicProfile['branding'] {
    return {
      primaryColor: s.brandPrimaryColor,
      accentColor: s.brandAccentColor,
      tagline: s.tagline,
      logoUrl: logoUrl(s.logoFile),
    };
  }

  private website(s: TenantSettings): TenantPublicProfile['website'] {
    return { heroHeading: s.heroHeading, heroSubtext: s.heroSubtext };
  }

  private contact(s: TenantSettings): TenantPublicProfile['contact'] {
    return { phone: s.contactPhone, email: s.contactEmail, address: s.contactAddress };
  }

  private toView(s: TenantSettings, features: Record<FeatureFlagKey, boolean>): TenantSettingsView {
    return {
      booking: {
        advancePercent: s.advancePercent.toFixed(2),
        payLaterEnabled: s.payLaterEnabled,
        quoteValidityHours: s.quoteValidityHours,
        minLeadTimeMinutes: s.minLeadTimeMinutes,
        assignmentBufferMinutes: s.assignmentBufferMinutes,
        roundingMode: s.roundingMode,
        driverContactVisibility: s.driverContactVisibility,
        driverContactMode: s.driverContactMode,
        customerContactForDriver: s.customerContactForDriver,
        confirmedAt: s.bookingSettingsConfirmedAt?.toISOString() ?? null,
      },
      branding: this.branding(s),
      website: this.website(s),
      contact: this.contact(s),
      locale: s.locale,
      timezone: s.timezone,
      features,
      updatedAt: s.updatedAt.toISOString(),
    };
  }
}

const domainFields = {
  id: true,
  host: true,
  type: true,
  isPrimary: true,
  verifiedAt: true,
} as const;
