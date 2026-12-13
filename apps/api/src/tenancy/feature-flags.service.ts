import { Injectable } from '@nestjs/common';
import { FEATURE_FLAG_KEYS, type FeatureFlagKey } from '@taxi/shared';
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

/** Feature switches for the current tenant ("Coming soon" until the owner enables a service). */
@Injectable()
export class FeatureFlagsService {
  constructor(private readonly db: TenantDb) {}

  async forCurrentTenant(): Promise<Record<FeatureFlagKey, boolean>> {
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
    const platform = new Map(flags.map((f) => [f.key, f.enabled]));
    const tenant = new Map(overrides.map((o) => [o.key, o.enabled]));
    return Object.fromEntries(
      FEATURE_FLAG_KEYS.map((key) => [key, effectiveFeature(platform.get(key), tenant.get(key))]),
    ) as Record<FeatureFlagKey, boolean>;
  }

  async isEnabled(key: FeatureFlagKey): Promise<boolean> {
    return (await this.forCurrentTenant())[key];
  }
}
