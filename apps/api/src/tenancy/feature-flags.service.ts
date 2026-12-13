import { Injectable } from '@nestjs/common';
import { type EffectiveAccess, FEATURE_FLAG_KEYS, type FeatureFlagKey } from '@taxi/shared';
import { TenantDb } from './tenant-db.service';

/**
 * Rule (ADR-0013): a capability works only if the platform switch is ON and the tenant has not been
 * switched off. A tenant override can turn a feature OFF, or confirm it ON; it can never turn on something
 * the platform has not enabled. Unknown → off.
 */
export function effectiveFeature(
  platformEnabled: boolean | undefined,
  tenantOverride: boolean | null | undefined,
): boolean {
  if (platformEnabled !== true) return false;
  return tenantOverride ?? true;
}

/** Platform switches + one company's overrides → per feature: effective value, platform value, override. */
export function featureDetails(
  flags: readonly { key: string; enabled: boolean }[],
  overrides: readonly { key: string; enabled: boolean | null }[],
): EffectiveAccess['features'] {
  const platform = new Map(flags.map((f) => [f.key, f.enabled]));
  const tenant = new Map(overrides.map((o) => [o.key, o.enabled]));
  return Object.fromEntries(
    FEATURE_FLAG_KEYS.map((key) => [
      key,
      {
        enabled: effectiveFeature(platform.get(key), tenant.get(key)),
        platform: platform.get(key) === true,
        override: tenant.get(key) ?? null,
      },
    ]),
  ) as EffectiveAccess['features'];
}

/** Feature switches for the current tenant ("Coming soon" until the owner enables a service). */
@Injectable()
export class FeatureFlagsService {
  constructor(private readonly db: TenantDb) {}

  async detailedForCurrentTenant(): Promise<EffectiveAccess['features']> {
    const tenantId = this.db.tenantId();
    const [flags, overrides] = await this.db.transaction((tx) =>
      Promise.all([
        tx.platformFeatureFlag.findMany({ select: { key: true, enabled: true } }),
        tx.tenantFeatureOverride.findMany({
          where: { tenantId },
          select: { key: true, enabled: true },
        }),
      ]),
    );
    return featureDetails(flags, overrides);
  }

  async forCurrentTenant(): Promise<Record<FeatureFlagKey, boolean>> {
    const details = await this.detailedForCurrentTenant();
    return Object.fromEntries(
      FEATURE_FLAG_KEYS.map((key) => [key, details[key].enabled]),
    ) as Record<FeatureFlagKey, boolean>;
  }

  async isEnabled(key: FeatureFlagKey): Promise<boolean> {
    return (await this.forCurrentTenant())[key];
  }
}
