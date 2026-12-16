import type { DistanceSource } from '@taxi/shared';
import type { RouteDistance } from '../generated/prisma/client';
import type { Db } from '../prisma/prisma.service';
import { findRoute } from './routes.service';

/**
 * Where a trip's distance and driving time come from (ADR-0008, ADR-0017 §5). A disabled provider answers
 * NOT_ENABLED: it never pretends to know a distance.
 */
export type DistanceAnswer =
  | { status: 'FOUND'; km: string; durationMinutes: number; route: RouteDistance | null }
  | { status: 'NOT_FOUND' }
  | { status: 'NOT_ENABLED' };

export type DistanceQuery =
  | { source: 'ROUTE_TABLE'; from: string; to: string }
  | { source: 'MANUAL'; km: string; durationMinutes: number }
  | { source: 'GOOGLE_MAPS'; from: string; to: string };

export interface DistanceProvider {
  readonly source: DistanceSource;
  lookup(tx: Db, tenantId: string, query: DistanceQuery): Promise<DistanceAnswer>;
}

/** The company's route table: the exact direction, else the reverse of a both-ways route. */
export const routeTableDistance: DistanceProvider = {
  source: 'ROUTE_TABLE',
  async lookup(tx, tenantId, query) {
    if (query.source !== 'ROUTE_TABLE') return { status: 'NOT_FOUND' };
    const route = await findRoute(tx, tenantId, query.from, query.to);
    if (!route) return { status: 'NOT_FOUND' };
    return {
      status: 'FOUND',
      km: route.distanceKm.toFixed(1),
      durationMinutes: route.durationMinutes,
      route,
    };
  },
};

/** Km and driving time typed by staff (phone bookings, routes not in the table). */
export const manualDistance: DistanceProvider = {
  source: 'MANUAL',
  lookup(_tx, _tenantId, query) {
    if (query.source !== 'MANUAL') return Promise.resolve({ status: 'NOT_FOUND' });
    return Promise.resolve({
      status: 'FOUND',
      km: query.km,
      durationMinutes: query.durationMinutes,
      route: null,
    });
  },
};

/**
 * Google Maps: "Coming soon" (CLAUDE.md scope decisions). There is no network code and no API key here; it is
 * enabled only after the owner writes "ENABLE google_maps" and approves the billing account.
 */
export const googleMapsDistance: DistanceProvider = {
  source: 'GOOGLE_MAPS',
  lookup() {
    return Promise.resolve({ status: 'NOT_ENABLED' });
  },
};

export const DISTANCE_PROVIDERS: Record<DistanceSource, DistanceProvider> = {
  ROUTE_TABLE: routeTableDistance,
  MANUAL: manualDistance,
  GOOGLE_MAPS: googleMapsDistance,
};
