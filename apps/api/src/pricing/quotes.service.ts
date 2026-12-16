import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  CalculateQuoteView,
  FareSnapshot,
  LocalPackageValues,
  PricingEngineInput,
} from '@taxi/shared';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import { TenantDb } from '../tenancy/tenant-db.service';
import { ensureSettings } from '../tenancy/tenant-settings.service';
import { DISTANCE_PROVIDERS } from './distance';
import { calculateEstimate, PricingInputError } from './engine/engine';
import {
  invalid,
  latestSettings,
  latestTax,
  requireOwnTenant,
  settingsValues,
  taxValues,
} from './pricing-common';
import { rateValues } from './pricing-rules.service';
import type { CalculateInput } from './pricing.schemas';

const HOUR = 3_600_000;

/**
 * The staff fare calculator (ADR-0017 §9): a PREVIEW that saves nothing. It gathers the current prices, company
 * settings, GST and distance into one engine input, prices it, and returns the result with the snapshot that
 * Phase 9 stores with a quote (§8): running the engine again on `snapshot.input` gives exactly the same fare.
 */
@Injectable()
export class QuotesService {
  constructor(private readonly db: TenantDb) {}

  async calculate(
    user: UserPrincipal,
    input: CalculateInput,
    now = new Date(),
  ): Promise<CalculateQuoteView> {
    const tenantId = requireOwnTenant(this.db, user);
    return this.db.transaction(async (tx) => {
      // T4: another company's category is invisible here (RLS), so it reads as "not found".
      const category = await tx.vehicleCategory.findFirst({
        where: { id: input.vehicleCategoryId, tenantId, deletedAt: null },
        select: { id: true, name: true, isActive: true },
      });
      if (!category) {
        throw invalid([
          { path: ['vehicleCategoryId'], message: 'is not a vehicle category of your company' },
        ]);
      }
      if (!category.isActive) return { outcome: 'QUOTE_ON_REQUEST', reason: 'CATEGORY_INACTIVE' };

      const rule = await tx.pricingRule.findFirst({
        where: {
          tenantId,
          vehicleCategoryId: category.id,
          tripType: input.tripType,
          isActive: true,
        },
        include: {
          versions: {
            orderBy: { versionNo: 'desc' },
            take: 1,
            include: { packages: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
          },
        },
      });
      const version = rule?.versions[0];
      if (!rule || !version) return { outcome: 'QUOTE_ON_REQUEST', reason: 'PRICING_NOT_SET' };

      let pkg: { id: string; values: LocalPackageValues } | null = null;
      if (input.tripType === 'LOCAL') {
        const found = version.packages.find((p) => p.id === input.packageId);
        if (!found) {
          throw invalid([
            {
              path: ['packageId'],
              message: 'is not one of the current packages (reload the page)',
            },
          ]);
        }
        pkg = {
          id: found.id,
          values: {
            name: found.name,
            includedHours: found.includedHours,
            includedKm: found.includedKm,
            price: found.price.toFixed(2),
          },
        };
      }

      let distance: { km: string; durationMinutes: number } | null = null;
      let route: Awaited<ReturnType<typeof tx.routeDistance.findFirst>> = null;
      if (input.distance) {
        const answer = await DISTANCE_PROVIDERS[input.distance.source].lookup(
          tx,
          tenantId,
          input.distance,
        );
        if (answer.status === 'NOT_ENABLED') {
          throw new AppError(
            HttpStatus.NOT_IMPLEMENTED,
            'NOT_ENABLED',
            'Distance from Google Maps is coming soon. Choose a route from your route table or type the km.',
          );
        }
        if (answer.status === 'NOT_FOUND')
          return { outcome: 'QUOTE_ON_REQUEST', reason: 'ROUTE_NOT_FOUND' };
        distance = { km: answer.km, durationMinutes: answer.durationMinutes };
        route = answer.route;
      }

      const [settingsRow, taxRow, company] = await Promise.all([
        latestSettings(tx, tenantId),
        latestTax(tx, tenantId),
        ensureSettings(tx, tenantId),
      ]);
      const settings = settingsValues(settingsRow);
      const tax = taxValues(taxRow);
      const estimates = input.estimates;

      const engineInput: PricingEngineInput = {
        tripType: input.tripType,
        timeZone: company.timezone,
        rule: rateValues(version),
        package: pkg?.values ?? null,
        settings: {
          emptyReturnNightCharge: settings.emptyReturnNightCharge,
          emptyReturnToll: settings.emptyReturnToll,
          nightStartMinute: settings.nightStartMinute,
          nightEndMinute: settings.nightEndMinute,
          extraTimeBlockMinutes: settings.extraTimeBlockMinutes,
        },
        // Q-P8-2: the route's own rule wins over the company setting.
        emptyReturn: route?.emptyReturnMode
          ? { mode: route.emptyReturnMode, value: route.emptyReturnValue?.toFixed(2) ?? null }
          : { mode: settings.emptyReturnMode, value: settings.emptyReturnValue },
        tax: {
          gstEnabled: tax.gstEnabled,
          gstRatePercent: tax.gstRatePercent,
          splitMode: tax.splitMode,
          taxableLineTypes: tax.taxableLineTypes,
        },
        rounding: company.roundingMode,
        advancePercent: company.advancePercent.toFixed(2),
        trip: {
          distanceKm: distance?.km ?? null,
          durationMinutes: distance?.durationMinutes ?? null,
          pickupAt: new Date(input.pickupAt).toISOString(),
          returnAt: input.returnAt ? new Date(input.returnAt).toISOString() : null,
        },
        // Left out = the route's estimate; null = paid on receipts; an amount = typed by staff for this quote.
        estimates: {
          toll:
            estimates.toll !== undefined
              ? estimates.toll === null
                ? null
                : { total: estimates.toll }
              : route?.tollEstimate
                ? { perDirection: route.tollEstimate.toFixed(2) }
                : null,
          parking:
            estimates.parking !== undefined
              ? estimates.parking
              : (route?.parkingEstimate?.toFixed(2) ?? null),
          stateTax: estimates.stateTax ?? null,
          other: estimates.other ?? null,
        },
        nightsOverride: input.nights ?? null,
      };

      let result;
      try {
        result = calculateEstimate(engineInput);
      } catch (error) {
        if (error instanceof PricingInputError) {
          throw invalid([{ path: [error.field ?? '(body)'], message: error.message }]);
        }
        throw error;
      }

      const validUntil = new Date(now.getTime() + company.quoteValidityHours * HOUR).toISOString();
      const source = input.distance?.source;
      const snapshot: FareSnapshot = {
        engineVersion: result.engineVersion,
        input: engineInput,
        source: {
          vehicleCategory: { id: category.id, name: category.name },
          pricingRule: { id: rule.id, versionId: version.id, versionNo: version.versionNo },
          package: pkg ? { id: pkg.id, name: pkg.values.name } : null,
          pricingSettings: { id: settingsRow?.id ?? null, versionNo: settingsRow?.versionNo ?? 0 },
          taxConfig: { id: taxRow?.id ?? null, versionNo: taxRow?.versionNo ?? 0 },
          // The direction of THIS trip (a both-ways route may be stored the other way round).
          distance: {
            source: source === 'ROUTE_TABLE' || source === 'MANUAL' ? source : null,
            routeId: route?.id ?? null,
            from: input.distance?.source === 'ROUTE_TABLE' ? input.distance.from : null,
            to: input.distance?.source === 'ROUTE_TABLE' ? input.distance.to : null,
          },
        },
        calculatedAt: now.toISOString(),
        quoteValidityHours: company.quoteValidityHours,
        validUntil,
      };
      return { outcome: 'QUOTED', quote: { ...result, validUntil }, snapshot };
    });
  }
}
