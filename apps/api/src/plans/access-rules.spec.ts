import { CORE_MODULES, MODULES, type ModuleKey } from '@taxi/shared';
import {
  effectiveLimits,
  effectiveModules,
  enabledModuleSet,
  modulesNeededBy,
} from './access-rules';

const ALL = Object.keys(MODULES) as ModuleKey[];

describe('plan access rules (ADR-0014 §5)', () => {
  it('core modules are always on, even with no plan or an override that tries to remove them', () => {
    const modules = effectiveModules(
      null,
      CORE_MODULES.map((moduleKey) => ({ moduleKey, enabled: false })),
    );
    for (const core of CORE_MODULES)
      expect(modules[core]).toEqual({ enabled: true, source: 'core' });
  });

  it('no subscription at all → only the core modules (fail closed)', () => {
    expect([...enabledModuleSet(effectiveModules(null, []))].sort()).toEqual(
      [...CORE_MODULES].sort(),
    );
  });

  it('plan modules are on; a company override can add or remove a module', () => {
    const modules = effectiveModules(
      ['company', 'bookings', 'audit'],
      [
        { moduleKey: 'audit', enabled: false },
        { moduleKey: 'fleet', enabled: true },
      ],
    );
    expect(modules.bookings).toEqual({ enabled: true, source: 'plan' });
    expect(modules.audit).toEqual({ enabled: false, source: 'override' });
    expect(modules.fleet).toEqual({ enabled: true, source: 'override' });
    expect(modules.payments).toEqual({ enabled: false, source: 'none' });
    expect(Object.keys(modules).sort()).toEqual([...ALL].sort());
  });

  it('a route needs the modules of its permissions, except core ones', () => {
    expect(modulesNeededBy(['settings.read', 'company.read'])).toEqual([]);
    expect(modulesNeededBy(['audit.read'])).toEqual(['audit']);
    expect(modulesNeededBy(['booking.read', 'payment.read', 'booking.create']).sort()).toEqual([
      'bookings',
      'payments',
    ]);
  });

  it('limits come from the plan, an override wins (null = no limit), no plan = 0', () => {
    const plan = { maxVehicles: 5, maxDrivers: 8, maxStaff: null };
    expect(effectiveLimits(plan, [{ limitKey: 'VEHICLES', maxValue: null }])).toEqual({
      VEHICLES: { max: null, source: 'override' },
      DRIVERS: { max: 8, source: 'plan' },
      STAFF: { max: null, source: 'plan' },
    });
    expect(effectiveLimits(null, []).DRIVERS).toEqual({ max: 0, source: 'plan' });
  });
});
