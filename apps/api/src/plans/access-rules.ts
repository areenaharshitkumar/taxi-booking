import {
  CORE_MODULES,
  type EffectiveAccess,
  MODULES,
  type ModuleKey,
  PERMISSIONS,
  type PermissionKey,
  PLAN_LIMIT_KEYS,
  type PlanLimitKey,
} from '@taxi/shared';

/**
 * Pure rules for "what does this company's plan include?" (ADR-0014 §5). Used by AccessGuard (tenant
 * requests) and by the Super Admin screens, so both always agree. Unit-tested in access-rules.spec.ts.
 */

const CORE = new Set<string>(CORE_MODULES);
const ALL_MODULES = Object.keys(MODULES) as ModuleKey[];

export function isCoreModule(key: string): boolean {
  return CORE.has(key);
}

export interface ModuleOverrideRow {
  moduleKey: string;
  enabled: boolean;
}

/**
 * Core modules are always on. Otherwise a company override wins over the plan.
 * `planModules` null = the company has no subscription at all → only the core modules (fail closed).
 */
export function effectiveModules(
  planModules: readonly string[] | null,
  overrides: readonly ModuleOverrideRow[],
): EffectiveAccess['modules'] {
  const inPlan = new Set(planModules ?? []);
  const override = new Map(overrides.map((o) => [o.moduleKey, o.enabled]));
  const result = {} as EffectiveAccess['modules'];
  for (const key of ALL_MODULES) {
    if (CORE.has(key)) result[key] = { enabled: true, source: 'core' };
    else if (override.has(key)) result[key] = { enabled: override.get(key)!, source: 'override' };
    else if (inPlan.has(key)) result[key] = { enabled: true, source: 'plan' };
    else result[key] = { enabled: false, source: 'none' };
  }
  return result;
}

export function enabledModuleSet(modules: EffectiveAccess['modules']): Set<ModuleKey> {
  return new Set(ALL_MODULES.filter((key) => modules[key].enabled));
}

/** The non-core modules a route needs, from the permissions on its access rule. */
export function modulesNeededBy(permissions: readonly PermissionKey[]): ModuleKey[] {
  const needed = new Set<ModuleKey>(permissions.map((p) => PERMISSIONS[p].module));
  return [...needed].filter((key) => !CORE.has(key));
}

export interface PlanLimitColumns {
  maxVehicles: number | null;
  maxDrivers: number | null;
  maxStaff: number | null;
}

export interface LimitOverrideRow {
  limitKey: PlanLimitKey;
  maxValue: number | null;
}

const COLUMN: Record<PlanLimitKey, keyof PlanLimitColumns> = {
  VEHICLES: 'maxVehicles',
  DRIVERS: 'maxDrivers',
  STAFF: 'maxStaff',
};

/** Plan limits with the company's overrides applied. null = no limit. No plan → 0 (fail closed). */
export function effectiveLimits(
  plan: PlanLimitColumns | null,
  overrides: readonly LimitOverrideRow[],
): EffectiveAccess['limits'] {
  const override = new Map(overrides.map((o) => [o.limitKey, o.maxValue]));
  const result = {} as EffectiveAccess['limits'];
  for (const key of PLAN_LIMIT_KEYS) {
    if (override.has(key)) result[key] = { max: override.get(key)!, source: 'override' };
    else result[key] = { max: plan ? plan[COLUMN[key]] : 0, source: 'plan' };
  }
  return result;
}

export function planLimits(plan: PlanLimitColumns): Record<PlanLimitKey, number | null> {
  return { VEHICLES: plan.maxVehicles, DRIVERS: plan.maxDrivers, STAFF: plan.maxStaff };
}
