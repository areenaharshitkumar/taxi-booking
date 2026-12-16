import { HttpStatus } from '@nestjs/common';
import {
  DEFAULT_PRICING_SETTINGS,
  DEFAULT_TAX_CONFIG,
  type PricingSettingsValues,
  type TaxableLineType,
  type TaxConfigValues,
  type VersionMeta,
} from '@taxi/shared';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { PricingSettingsVersion, TaxConfigVersion } from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import type { TenantDb } from '../tenancy/tenant-db.service';
import type { FieldIssue } from './pricing.schemas';

/** Shared helpers of the pricing services (ADR-0017). Everything runs inside the caller's tenant transaction. */

/** The company of the request, which must be the user's own (another company's user → 404, never a hint). */
export function requireOwnTenant(db: TenantDb, user: UserPrincipal): string {
  const tenantId = db.tenantId();
  if (user.tenantId !== tenantId) throw AppError.notFound();
  return tenantId;
}

/**
 * A lock for the rest of the transaction, so two saves of the same thing at the same moment get version numbers
 * one after the other instead of a clash.
 */
export async function lock(tx: Db, key: string): Promise<void> {
  // pg_advisory_xact_lock returns "void", which the client cannot read: count the one row instead.
  await tx.$queryRaw`SELECT count(*) FROM (SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))) AS l`;
}

/** 409 STALE_UPDATE when someone saved a newer version after the screen loaded (06 §8). */
export function assertLatest(basedOn: number, latest: number, what: string): void {
  if (basedOn !== latest) {
    throw new AppError(
      HttpStatus.CONFLICT,
      'STALE_UPDATE',
      `Someone else saved new ${what} after you opened them. Reload the page and try again.`,
      { currentVersionNo: latest },
    );
  }
}

/** 400 VALIDATION_FAILED with one entry per field, like the request validation. */
export function invalid(issues: FieldIssue[]): AppError {
  return new AppError(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'Please check the highlighted fields.',
    {
      fields: issues.map((issue) => ({
        field: issue.path.join('.'),
        code: 'CUSTOM',
        message: issue.message,
      })),
    },
  );
}

/** Names of the users who saved versions (users of the same company; RLS). */
export async function userNames(tx: Db, ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map();
  const users = await tx.user.findMany({
    where: { id: { in: wanted } },
    select: { id: true, name: true },
  });
  return new Map(users.map((user) => [user.id, user.name]));
}

export function versionMeta(
  row: {
    id: string;
    versionNo: number;
    note: string | null;
    createdAt: Date;
    createdByUserId: string | null;
  },
  names: Map<string, string>,
): VersionMeta {
  return {
    id: row.id,
    versionNo: row.versionNo,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdByUserId ? (names.get(row.createdByUserId) ?? null) : null,
  };
}

export const DEFAULT_META: VersionMeta = {
  id: null,
  versionNo: 0,
  note: null,
  createdAt: null,
  createdBy: null,
};

export function settingsValues(row: PricingSettingsVersion | null): PricingSettingsValues {
  if (!row) return { ...DEFAULT_PRICING_SETTINGS };
  return {
    emptyReturnMode: row.emptyReturnMode,
    emptyReturnValue: row.emptyReturnValue?.toFixed(2) ?? null,
    emptyReturnNightCharge: row.emptyReturnNightCharge,
    emptyReturnToll: row.emptyReturnToll,
    nightStartMinute: row.nightStartMinute,
    nightEndMinute: row.nightEndMinute,
    extraTimeBlockMinutes: row.extraTimeBlockMinutes,
  };
}

export function taxValues(row: TaxConfigVersion | null): TaxConfigValues {
  if (!row)
    return { ...DEFAULT_TAX_CONFIG, taxableLineTypes: [...DEFAULT_TAX_CONFIG.taxableLineTypes] };
  return {
    gstEnabled: row.gstEnabled,
    gstRatePercent: row.gstRatePercent?.toFixed(2) ?? null,
    splitMode: row.splitMode,
    sacCode: row.sacCode,
    taxableLineTypes: row.taxableLineTypes as TaxableLineType[],
    caConfirmed: row.caConfirmed,
  };
}

/** The company's current pricing settings version (the highest number), or null = built-in defaults. */
export function latestSettings(tx: Db, tenantId: string): Promise<PricingSettingsVersion | null> {
  return tx.pricingSettingsVersion.findFirst({
    where: { tenantId },
    orderBy: { versionNo: 'desc' },
  });
}

/** The company's current GST version, or null = GST off. */
export function latestTax(tx: Db, tenantId: string): Promise<TaxConfigVersion | null> {
  return tx.taxConfigVersion.findFirst({ where: { tenantId }, orderBy: { versionNo: 'desc' } });
}

/** Old and new values of the fields that changed (audit log). */
export function changedFields<T extends object>(
  before: T,
  after: T,
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(after) as (keyof T)[]) {
    const from = before[key];
    const to = after[key];
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[key as string] = { from, to };
  }
  return changes;
}
