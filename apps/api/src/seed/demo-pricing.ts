import { type RateField, type RateValues, TRIP_TYPE_FIELDS, type TripType } from '@taxi/shared';
import type { Db } from '../prisma/prisma.service';
import type { DemoTenantSlug } from './demo-data';

/**
 * FAKE demo prices (Phase 8, ADR-0017 §13): the DEMO rate card and demo routes of docs/PRICING_EXAMPLES.md
 * (owner decision Q-P8-1: placeholders, NOT real prices; the real rate card comes from the Bareilly client).
 * Used by the demo seed and by the worked-example tests. Distances, tolls and parking are approximate demo values.
 */

export type DemoCategoryName = 'Sedan' | 'SUV' | 'Innova' | 'Tempo Traveller';

/** The extra-km rate is the same as the per-km rate (Q-P8-1). Minimum km per day is off (owner decision B 7). */
function rates(perKm: string, allowance: string, night: string, extraHour: string): RateValues {
  return {
    perKmRate: perKm,
    minKmPerDay: 0,
    driverAllowancePerDay: allowance,
    nightCharge: night,
    extraKmRate: perKm,
    extraHourRate: extraHour,
    transferCharge: '0.00',
  };
}

export const DEMO_RATE_CARD: Record<DemoCategoryName, { rates: RateValues; local8h80km: string }> =
  {
    Sedan: { rates: rates('12.00', '300.00', '250.00', '120.00'), local8h80km: '2200.00' },
    SUV: { rates: rates('16.00', '300.00', '250.00', '160.00'), local8h80km: '2800.00' },
    Innova: { rates: rates('18.00', '350.00', '300.00', '180.00'), local8h80km: '3200.00' },
    'Tempo Traveller': {
      rates: rates('24.00', '400.00', '350.00', '250.00'),
      local8h80km: '4800.00',
    },
  };

export interface DemoRoute {
  fromCity: string;
  toCity: string;
  distanceKm: string;
  durationMinutes: number;
  /** One direction. */
  tollEstimate: string;
  /** Whole trip. */
  parkingEstimate: string;
}

/** Approximate demo values, not road data: each company enters its own routes. */
export const DEMO_ROUTES: readonly DemoRoute[] = [
  {
    fromCity: 'Bareilly',
    toCity: 'Delhi',
    distanceKm: '250.0',
    durationMinutes: 360,
    tollEstimate: '450.00',
    parkingEstimate: '100.00',
  },
  {
    fromCity: 'Bareilly',
    toCity: 'Nainital',
    distanceKm: '145.0',
    durationMinutes: 240,
    tollEstimate: '100.00',
    parkingEstimate: '200.00',
  },
  {
    fromCity: 'Bareilly',
    toCity: 'Lucknow',
    distanceKm: '255.0',
    durationMinutes: 300,
    tollEstimate: '288.00',
    parkingEstimate: '150.00',
  },
];

/** Marks every demo rule version and route, so nobody mistakes them for real prices or road data. */
export const DEMO_PRICE_NOTE = 'Demo rates: placeholders, not real prices';
export const DEMO_ROUTE_NOTE = 'Demo distance: check before use';

/** What each demo company gets (ADR-0017 §13). GST stays off; the company pricing settings stay the defaults. */
export const DEMO_PRICING: Record<
  DemoTenantSlug,
  { categories: DemoCategoryName[]; tripTypes: TripType[]; routes: readonly DemoRoute[] }
> = {
  bareilly: {
    categories: ['Sedan', 'SUV', 'Innova', 'Tempo Traveller'],
    tripTypes: ['ONE_WAY', 'ROUND_TRIP', 'LOCAL'],
    routes: DEMO_ROUTES,
  },
  demo2: { categories: ['Sedan'], tripTypes: ['ONE_WAY'], routes: DEMO_ROUTES.slice(0, 1) },
};

/**
 * Creates the demo prices of one company, once: a company that already has prices or routes is left alone (changes
 * made in the dashboard are kept). Prices are attached to the demo categories by name; a missing category is skipped.
 */
export async function seedDemoPricing(
  db: Db,
  tenantId: string,
  slug: DemoTenantSlug,
  ownerUserId: string,
): Promise<void> {
  const [rules, routes] = await Promise.all([
    db.pricingRule.count({ where: { tenantId } }),
    db.routeDistance.count({ where: { tenantId } }),
  ]);
  if (rules > 0 || routes > 0) return;
  const plan = DEMO_PRICING[slug];
  for (const name of plan.categories) {
    const category = await db.vehicleCategory.findFirst({
      where: { tenantId, deletedAt: null, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!category) continue;
    const card = DEMO_RATE_CARD[name];
    for (const tripType of plan.tripTypes) {
      // Only the fields of the trip type; the others are 0 (ADR-0017 §2).
      const used: readonly RateField[] = TRIP_TYPE_FIELDS[tripType];
      const money = (field: Exclude<RateField, 'minKmPerDay'>) =>
        used.includes(field) ? card.rates[field] : '0.00';
      const rule = await db.pricingRule.create({
        data: { tenantId, vehicleCategoryId: category.id, tripType },
        select: { id: true },
      });
      const version = await db.pricingRuleVersion.create({
        data: {
          tenantId,
          pricingRuleId: rule.id,
          versionNo: 1,
          perKmRate: money('perKmRate'),
          minKmPerDay: used.includes('minKmPerDay') ? card.rates.minKmPerDay : 0,
          driverAllowancePerDay: money('driverAllowancePerDay'),
          nightCharge: money('nightCharge'),
          extraKmRate: money('extraKmRate'),
          extraHourRate: money('extraHourRate'),
          transferCharge: money('transferCharge'),
          note: DEMO_PRICE_NOTE,
          createdByUserId: ownerUserId,
        },
        select: { id: true },
      });
      if (tripType === 'LOCAL') {
        await db.localPackage.create({
          data: {
            tenantId,
            pricingRuleVersionId: version.id,
            name: '8 h / 80 km',
            includedHours: 8,
            includedKm: 80,
            price: card.local8h80km,
            sortOrder: 10,
          },
        });
      }
    }
  }
  for (const route of plan.routes) {
    await db.routeDistance.create({ data: { tenantId, ...route, notes: DEMO_ROUTE_NOTE } });
  }
}
