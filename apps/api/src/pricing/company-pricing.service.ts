import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  PricingSettingsOverview,
  PricingSettingsView,
  TaxConfigOverview,
  TaxConfigView,
} from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { TenantDb } from '../tenancy/tenant-db.service';
import { ensureSettings } from '../tenancy/tenant-settings.service';
import {
  assertLatest,
  changedFields,
  DEFAULT_META,
  lock,
  requireOwnTenant,
  settingsValues,
  taxValues,
  userNames,
  versionMeta,
} from './pricing-common';
import type { PricingSettingsInput, TaxConfigInput } from './pricing.schemas';

const HISTORY = 50;

/**
 * Company-wide pricing settings (ADR-0017 §3): the empty-return rule (Q-P8-2), the empty drive back's night charge
 * and toll (Q-P8-7, Q-P8-8), the night window and the extra-time block (Q-P8-9). Every save is a new immutable
 * version; quotes use the newest one and keep a copy in their snapshot.
 */
@Injectable()
export class PricingSettingsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async overview(): Promise<PricingSettingsOverview> {
    const tenantId = this.db.tenantId();
    return this.db.transaction(async (tx) => {
      const rows = await tx.pricingSettingsVersion.findMany({
        where: { tenantId },
        orderBy: { versionNo: 'desc' },
        take: HISTORY,
      });
      const names = await userNames(
        tx,
        rows.map((row) => row.createdByUserId),
      );
      const history: PricingSettingsView[] = rows.map((row) => ({
        ...settingsValues(row),
        ...versionMeta(row, names),
      }));
      return { current: history[0] ?? { ...settingsValues(null), ...DEFAULT_META }, history };
    });
  }

  async addVersion(
    user: UserPrincipal,
    input: PricingSettingsInput,
    client: ClientInfo,
  ): Promise<PricingSettingsOverview> {
    const tenantId = requireOwnTenant(this.db, user);
    await this.db.transaction(async (tx) => {
      await lock(tx, `pricing-settings:${tenantId}`);
      const latest = await tx.pricingSettingsVersion.findFirst({
        where: { tenantId },
        orderBy: { versionNo: 'desc' },
      });
      const latestNo = latest?.versionNo ?? 0;
      assertLatest(input.basedOnVersionNo, latestNo, 'pricing settings');
      const row = await tx.pricingSettingsVersion.create({
        data: {
          tenantId,
          versionNo: latestNo + 1,
          emptyReturnMode: input.emptyReturnMode,
          emptyReturnValue: input.emptyReturnValue,
          emptyReturnNightCharge: input.emptyReturnNightCharge,
          emptyReturnToll: input.emptyReturnToll,
          nightStartMinute: input.nightStartMinute,
          nightEndMinute: input.nightEndMinute,
          extraTimeBlockMinutes: input.extraTimeBlockMinutes,
          note: input.note ?? null,
          createdByUserId: user.userId,
        },
      });
      await this.audit.record(
        {
          action: 'pricing.settings.version_added',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'pricing_settings',
          entityId: row.id,
          changes: {
            versionNo: row.versionNo,
            ...changedFields(settingsValues(latest), settingsValues(row)),
          },
          client,
        },
        tx,
      );
    });
    return this.overview();
  }
}

/**
 * GST settings (ADR-0017 §6, Q-P8-5). Only the Owner changes them (tax.manage). No rate is built in: the company
 * types the rate its CA confirmed, and chooses the taxed lines. Every save is a new immutable version.
 */
@Injectable()
export class TaxConfigService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async overview(): Promise<TaxConfigOverview> {
    const tenantId = this.db.tenantId();
    return this.db.transaction(async (tx) => {
      const [rows, settings] = await Promise.all([
        tx.taxConfigVersion.findMany({
          where: { tenantId },
          orderBy: { versionNo: 'desc' },
          take: HISTORY,
        }),
        ensureSettings(tx, tenantId),
      ]);
      const names = await userNames(
        tx,
        rows.map((row) => row.createdByUserId),
      );
      const history: TaxConfigView[] = rows.map((row) => ({
        ...taxValues(row),
        ...versionMeta(row, names),
      }));
      return {
        current: history[0] ?? { ...taxValues(null), ...DEFAULT_META },
        history,
        companyGstin: settings.gstin,
      };
    });
  }

  async addVersion(
    user: UserPrincipal,
    input: TaxConfigInput,
    client: ClientInfo,
  ): Promise<TaxConfigOverview> {
    const tenantId = requireOwnTenant(this.db, user);
    await this.db.transaction(async (tx) => {
      await lock(tx, `tax-config:${tenantId}`);
      const latest = await tx.taxConfigVersion.findFirst({
        where: { tenantId },
        orderBy: { versionNo: 'desc' },
      });
      const latestNo = latest?.versionNo ?? 0;
      assertLatest(input.basedOnVersionNo, latestNo, 'GST settings');
      if (input.gstEnabled) {
        // A company without a GST registration must not charge GST (ADR-0017 §6).
        const settings = await ensureSettings(tx, tenantId);
        if (!settings.gstin) {
          throw new AppError(
            HttpStatus.CONFLICT,
            'CONFLICT',
            'Add your GSTIN in the company profile before switching GST on.',
            { fields: [{ field: 'gstEnabled', code: 'CONFLICT', message: 'needs a GSTIN' }] },
          );
        }
      }
      const row = await tx.taxConfigVersion.create({
        data: {
          tenantId,
          versionNo: latestNo + 1,
          gstEnabled: input.gstEnabled,
          gstRatePercent: input.gstRatePercent,
          splitMode: input.splitMode,
          sacCode: input.sacCode,
          taxableLineTypes: input.taxableLineTypes,
          caConfirmed: input.caConfirmed,
          note: input.note ?? null,
          createdByUserId: user.userId,
        },
      });
      await this.audit.record(
        {
          action: 'tax_config.version_added',
          tenantId,
          actorType: 'USER',
          actorId: user.userId,
          entityType: 'tax_config',
          entityId: row.id,
          changes: {
            versionNo: row.versionNo,
            ...changedFields(taxValues(latest), taxValues(row)),
          },
          client,
        },
        tx,
      );
    });
    return this.overview();
  }
}
