import {
  EMPTY_RETURN_TRIP_TYPES,
  type LineBasis,
  type LineType,
  type LineUnit,
  MAX_TRIP_DAYS,
  type PricingActuals,
  type PricingComputed,
  type PricingEngineInput,
  type PricingResult,
  type QuoteLine,
  type TripType,
} from '@taxi/shared';
import {
  Dec,
  dec,
  km,
  kmText,
  max,
  min,
  money,
  paise,
  roundingUnit,
  roundTotal,
  rupees,
  ZERO,
} from './decimal';
import { calendarDays, countNights, isTimeZone, type Segment } from './time';

/**
 * The pricing engine (FR-PRC-01…09, ADR-0017 §7): a PURE module. No database, no network, no clock: the same input
 * always gives the same output. Every snapshot stores ENGINE_VERSION; change it whenever a result could change.
 */
export const ENGINE_VERSION = '1.0.0';

const MINUTE = 60_000;

export type PricingInputErrorCode =
  | 'INVALID_INPUT'
  | 'RETURN_BEFORE_ARRIVAL'
  | 'TRIP_TOO_LONG'
  | 'PACKAGE_REQUIRED'
  | 'DISTANCE_REQUIRED';

/** The input cannot be priced (the API validates first, so this names the field to fix). */
export class PricingInputError extends Error {
  constructor(
    readonly code: PricingInputErrorCode,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'PricingInputError';
  }
}

/** The engine refused its own result (FR-PRC-05c): never shown to a customer, always a bug to fix. */
export class PricingInvariantError extends Error {
  constructor(message: string) {
    super(`PRICING_INVARIANT: ${message}`);
    this.name = 'PricingInvariantError';
  }
}

interface Draft {
  type: LineType;
  label: string;
  quantity: string | null;
  unit: LineUnit | null;
  unitRate: Dec | null;
  amount: Dec;
  included: boolean;
}

/** Everything the estimate works out before it writes lines; the final fare reuses it. */
interface Plan {
  tripType: TripType;
  rate: Rates;
  distanceKm: Dec;
  customerKm: Dec;
  emptyReturnKm: Dec;
  distanceLineKm: Dec;
  minimumApplied: boolean;
  tripDays: number;
  nights: number;
  endsAt: number;
}

interface Rates {
  perKm: Dec;
  minKmPerDay: number;
  allowance: Dec;
  night: Dec;
  extraKm: Dec;
  extraHour: Dec;
  transfer: Dec;
}

const isDistanceTrip = (type: TripType): boolean => type !== 'LOCAL';
const hasEmptyReturn = (type: TripType): boolean =>
  (EMPTY_RETURN_TRIP_TYPES as readonly TripType[]).includes(type);
const hasAllowance = (type: TripType): boolean => type === 'ONE_WAY' || type === 'ROUND_TRIP';
const isOutstation = hasAllowance;

function instant(value: string, field: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms))
    throw new PricingInputError('INVALID_INPUT', `${field} is not a date`, field);
  return ms;
}

function rates(input: PricingEngineInput): Rates {
  const r = input.rule;
  if (!Number.isInteger(r.minKmPerDay) || r.minKmPerDay < 0) {
    throw new PricingInputError(
      'INVALID_INPUT',
      'minKmPerDay must be a whole number ≥ 0',
      'minKmPerDay',
    );
  }
  return {
    perKm: dec(r.perKmRate, 'perKmRate'),
    minKmPerDay: r.minKmPerDay,
    allowance: dec(r.driverAllowancePerDay, 'driverAllowancePerDay'),
    night: dec(r.nightCharge, 'nightCharge'),
    extraKm: dec(r.extraKmRate, 'extraKmRate'),
    extraHour: dec(r.extraHourRate, 'extraHourRate'),
    transfer: dec(r.transferCharge, 'transferCharge'),
  };
}

/** Km of the empty drive back (Q-P8-2): none, a fixed km (never more than the distance), a %, or the full distance. */
function emptyReturnKm(input: PricingEngineInput, distance: Dec): Dec {
  if (!hasEmptyReturn(input.tripType)) return ZERO;
  const { mode, value } = input.emptyReturn;
  switch (mode) {
    case 'NONE':
      return ZERO;
    case 'FULL':
      return distance;
    case 'FIXED_KM':
      return min(km(dec(value ?? '', 'emptyReturn.value')), distance);
    case 'PERCENT':
      return km(distance.times(dec(value ?? '', 'emptyReturn.value')).dividedBy(100));
  }
}

/** Works out km, days and nights of an estimate (SRS §H steps 1, 3 and 4). */
function plan(input: PricingEngineInput): Plan {
  if (!isTimeZone(input.timeZone)) {
    throw new PricingInputError('INVALID_INPUT', 'unknown time zone', 'timeZone');
  }
  const rate = rates(input);
  const tripType = input.tripType;
  const pickup = instant(input.trip.pickupAt, 'pickupAt');
  const { settings } = input;
  const segments: Segment[] = [];
  let distance = ZERO;
  let endsAt: number;
  let duration = 0;

  if (tripType === 'LOCAL') {
    if (!input.package)
      throw new PricingInputError('PACKAGE_REQUIRED', 'choose a package', 'packageId');
    endsAt = pickup + input.package.includedHours * 60 * MINUTE;
    segments.push([pickup, endsAt]);
  } else {
    if (input.trip.distanceKm === null || input.trip.durationMinutes === null) {
      throw new PricingInputError(
        'DISTANCE_REQUIRED',
        'a distance and a driving time are needed',
        'distance',
      );
    }
    distance = km(dec(input.trip.distanceKm, 'distanceKm'));
    duration = input.trip.durationMinutes;
    if (distance.lessThanOrEqualTo(0) || !Number.isInteger(duration) || duration < 1) {
      throw new PricingInputError(
        'INVALID_INPUT',
        'distance and driving time must be above 0',
        'distance',
      );
    }
    const arrival = pickup + duration * MINUTE;
    segments.push([pickup, arrival]);
    endsAt = arrival;
    if (tripType === 'ROUND_TRIP') {
      if (input.trip.returnAt === null) {
        throw new PricingInputError(
          'INVALID_INPUT',
          'a round trip needs the return time',
          'returnAt',
        );
      }
      const returnStart = instant(input.trip.returnAt, 'returnAt');
      if (returnStart < arrival) {
        throw new PricingInputError(
          'RETURN_BEFORE_ARRIVAL',
          'the return cannot start before the outbound drive arrives',
          'returnAt',
        );
      }
      endsAt = returnStart + duration * MINUTE;
      segments.push([returnStart, endsAt]);
    }
  }

  const customerKm = tripType === 'ROUND_TRIP' ? distance.times(2) : distance;
  const emptyKm = emptyReturnKm(input, distance);
  // Q-P8-7: the empty drive back counts for the night charge only when the company switched that on.
  if (settings.emptyReturnNightCharge && emptyKm.greaterThan(0)) {
    const outboundEnd = pickup + duration * MINUTE;
    const emptyMinutes = Math.round(emptyKm.dividedBy(distance).times(duration).toNumber());
    segments.push([outboundEnd, outboundEnd + emptyMinutes * MINUTE]);
  }

  const tripDays = calendarDays(pickup, endsAt, input.timeZone);
  if (tripDays > MAX_TRIP_DAYS) {
    throw new PricingInputError(
      'TRIP_TOO_LONG',
      `a trip can last at most ${MAX_TRIP_DAYS} days`,
      'returnAt',
    );
  }
  const nights =
    input.nightsOverride ??
    countNights(segments, settings.nightStartMinute, settings.nightEndMinute, input.timeZone);
  if (!Number.isInteger(nights) || nights < 0 || nights > MAX_TRIP_DAYS) {
    throw new PricingInputError('INVALID_INPUT', 'nights must be a whole number', 'nights');
  }

  // Minimum km per day (owner decision B 7; off when 0): only outstation trips.
  const minimumTotal =
    isOutstation(tripType) && rate.minKmPerDay > 0 ? new Dec(rate.minKmPerDay * tripDays) : ZERO;
  const distanceLineKm = max(customerKm, minimumTotal.minus(emptyKm));
  return {
    tripType,
    rate,
    distanceKm: distance,
    customerKm,
    emptyReturnKm: emptyKm,
    distanceLineKm,
    minimumApplied: distanceLineKm.greaterThan(customerKm),
    tripDays,
    nights,
    endsAt,
  };
}

function line(
  type: LineType,
  label: string,
  quantity: string | null,
  unit: LineUnit | null,
  unitRate: Dec | null,
  amount: Dec,
): Draft {
  return { type, label, quantity, unit, unitRate, amount: paise(amount), included: true };
}

/** Shown for information only (not in the total), e.g. "Extra km: ₹12.00 per km, on actuals". */
function info(type: LineType, label: string, unit: LineUnit | null, unitRate: Dec | null): Draft {
  return { type, label, quantity: null, unit, unitRate, amount: ZERO, included: false };
}

/** Lines of the fare itself: distance or package, allowance, nights and the transfer charge (SRS §H steps 2–5). */
function fareLines(input: PricingEngineInput, p: Plan, basis: LineBasis): Draft[] {
  const { rate, tripType } = p;
  const lines: Draft[] = [];
  if (tripType === 'LOCAL') {
    const pkg = input.package!;
    const price = dec(pkg.price, 'package.price');
    lines.push(line('PACKAGE', `Local package ${pkg.name}`, '1', 'TRIP', price, price));
  } else {
    const minimum = p.minimumApplied
      ? ` (minimum ${rate.minKmPerDay} km/day × ${p.tripDays} day${p.tripDays === 1 ? '' : 's'})`
      : '';
    lines.push(
      line(
        'BASE_KM',
        `Distance fare${minimum}: ${kmText(p.distanceLineKm)} × ${rupees(rate.perKm)}`,
        p.distanceLineKm.toFixed(1),
        'KM',
        rate.perKm,
        p.distanceLineKm.times(rate.perKm),
      ),
    );
    if (p.emptyReturnKm.greaterThan(0)) {
      const mode = input.emptyReturn.mode === 'FULL' ? 'full return' : 'part of the way back';
      lines.push(
        line(
          'EMPTY_RETURN',
          `Empty return (${mode}): ${kmText(p.emptyReturnKm)} × ${rupees(rate.perKm)}`,
          p.emptyReturnKm.toFixed(1),
          'KM',
          rate.perKm,
          p.emptyReturnKm.times(rate.perKm),
        ),
      );
    }
  }
  if (hasAllowance(tripType) && rate.allowance.greaterThan(0)) {
    lines.push(
      line(
        'DRIVER_ALLOWANCE',
        `Driver allowance: ${p.tripDays} day${p.tripDays === 1 ? '' : 's'} × ${rupees(rate.allowance)}`,
        String(p.tripDays),
        'DAY',
        rate.allowance,
        rate.allowance.times(p.tripDays),
      ),
    );
  }
  if (rate.night.greaterThan(0) && p.nights > 0) {
    lines.push(
      line(
        'NIGHT_CHARGE',
        `Night charge: ${p.nights} night${p.nights === 1 ? '' : 's'} × ${rupees(rate.night)}`,
        String(p.nights),
        'NIGHT',
        rate.night,
        rate.night.times(p.nights),
      ),
    );
  }
  if (
    (tripType === 'AIRPORT_TRANSFER' || tripType === 'RAILWAY_TRANSFER') &&
    rate.transfer.greaterThan(0)
  ) {
    const airport = tripType === 'AIRPORT_TRANSFER';
    lines.push(
      line(
        airport ? 'AIRPORT' : 'RAILWAY',
        airport ? 'Airport charge' : 'Railway station charge',
        '1',
        'TRIP',
        rate.transfer,
        rate.transfer,
      ),
    );
  }
  if (basis === 'ESTIMATED') {
    if (tripType === 'LOCAL') {
      const pkg = input.package!;
      if (rate.extraKm.greaterThan(0)) {
        lines.push(
          info(
            'EXTRA_KM',
            `Extra km beyond ${pkg.includedKm} km: ${rupees(rate.extraKm)} per km, on actuals`,
            'KM',
            rate.extraKm,
          ),
        );
      }
      if (rate.extraHour.greaterThan(0)) {
        const block = input.settings.extraTimeBlockMinutes;
        const blocks = block === 1 ? 'by the minute' : `in blocks of ${block} minutes`;
        lines.push(
          info(
            'EXTRA_HOUR',
            `Extra time beyond ${pkg.includedHours} h: ${rupees(rate.extraHour)} per hour, ${blocks}, on actuals`,
            'HOUR',
            rate.extraHour,
          ),
        );
      }
    } else if (rate.extraKm.greaterThan(0)) {
      lines.push(
        info(
          'EXTRA_KM',
          `Extra km beyond ${kmText(p.distanceLineKm)}: ${rupees(rate.extraKm)} per km, on actuals`,
          'KM',
          rate.extraKm,
        ),
      );
    }
  }
  return lines;
}

/** Toll, parking, state tax and other: estimates from the route or staff (SRS §H step 6). */
function estimateLines(input: PricingEngineInput, p: Plan): Draft[] {
  const lines: Draft[] = [];
  const { toll, parking, stateTax, other } = input.estimates;
  if (toll && 'perDirection' in toll) {
    const perDirection = dec(toll.perDirection, 'estimates.toll');
    let directions = p.tripType === 'ROUND_TRIP' ? 2 : 1;
    // Q-P8-8: the toll of the empty drive back only when the company switched that on.
    if (input.settings.emptyReturnToll && p.emptyReturnKm.greaterThan(0)) directions += 1;
    lines.push(
      line(
        'TOLL',
        `Toll (estimate, final amount on actual receipts): ${directions} direction${directions === 1 ? '' : 's'} × ${rupees(perDirection)}`,
        String(directions),
        'DIRECTION',
        perDirection,
        perDirection.times(directions),
      ),
    );
  } else if (toll && 'total' in toll) {
    const total = dec(toll.total, 'estimates.toll');
    lines.push(
      line('TOLL', 'Toll (estimate, final amount on actual receipts)', '1', 'TRIP', total, total),
    );
  } else if (isDistanceTrip(p.tripType)) {
    lines.push(info('TOLL', 'Toll: paid on actual receipts', null, null));
  }
  if (parking !== null) {
    const amount = dec(parking, 'estimates.parking');
    lines.push(
      line(
        'PARKING',
        'Parking (estimate, final amount on actual receipts)',
        '1',
        'TRIP',
        amount,
        amount,
      ),
    );
  } else {
    lines.push(info('PARKING', 'Parking: paid on actual receipts', null, null));
  }
  if (stateTax !== null) {
    const amount = dec(stateTax, 'estimates.stateTax');
    lines.push(
      line(
        'STATE_TAX',
        'State tax / permit (estimate, final amount on actual receipts)',
        '1',
        'TRIP',
        amount,
        amount,
      ),
    );
  } else if (isOutstation(p.tripType)) {
    lines.push(
      info('STATE_TAX', 'State tax / permit (if any): paid on actual receipts', null, null),
    );
  }
  if (other !== null) {
    const amount = dec(other, 'estimates.other');
    lines.push(line('OTHER', 'Other charges (estimate)', '1', 'TRIP', amount, amount));
  }
  return lines;
}

/** Receipts of the trip (final fare). */
function receiptLines(actuals: PricingActuals): Draft[] {
  const lines: Draft[] = [];
  const add = (type: LineType, label: string, value: string | null, field: string) => {
    if (value === null) return;
    const amount = dec(value, field);
    if (amount.greaterThan(0)) lines.push(line(type, label, '1', 'TRIP', amount, amount));
  };
  add('TOLL', 'Toll (receipts)', actuals.receipts.toll, 'receipts.toll');
  add('PARKING', 'Parking (receipts)', actuals.receipts.parking, 'receipts.parking');
  add('STATE_TAX', 'State tax / permit (receipts)', actuals.receipts.stateTax, 'receipts.stateTax');
  add('OTHER', 'Other charges (receipts)', actuals.receipts.other, 'receipts.other');
  return lines;
}

/** GST, round-off, advance and the "lines = total" invariant (SRS §H steps 7–9, FR-PRC-05c). */
function finish(
  input: PricingEngineInput,
  drafts: Draft[],
  basis: LineBasis,
  computed: PricingComputed,
): PricingResult {
  const tax = input.tax;
  const taxed = new Set<string>(tax.gstEnabled ? tax.taxableLineTypes : []);
  const isTaxable = (draft: Draft) => draft.included && taxed.has(draft.type);
  const lines: QuoteLine[] = drafts.map((draft) => ({
    type: draft.type,
    label: draft.label,
    quantity: draft.quantity,
    unit: draft.unit,
    unitRate: draft.unitRate === null ? null : money(draft.unitRate),
    amount: money(draft.amount),
    basis,
    included: draft.included,
    taxable: isTaxable(draft),
  }));
  const included = drafts.filter((draft) => draft.included);
  const subtotal = included.reduce((sum, draft) => sum.plus(draft.amount), ZERO);

  let taxTotal = ZERO;
  if (tax.gstEnabled) {
    const rate = dec(tax.gstRatePercent ?? '', 'tax.gstRatePercent');
    if (rate.lessThanOrEqualTo(0) || rate.greaterThanOrEqualTo(100)) {
      throw new PricingInputError(
        'INVALID_INPUT',
        'GST rate must be between 0 and 100',
        'gstRatePercent',
      );
    }
    const base = paise(
      included.filter(isTaxable).reduce((sum, draft) => sum.plus(draft.amount), ZERO),
    );
    if (base.greaterThan(0)) {
      const parts: [LineType, string, Dec][] =
        tax.splitMode === 'IGST'
          ? [['TAX_IGST', 'IGST', rate]]
          : [
              ['TAX_CGST', 'CGST', rate.dividedBy(2)],
              ['TAX_SGST', 'SGST', rate.dividedBy(2)],
            ];
      for (const [type, name, percent] of parts) {
        const amount = paise(base.times(percent).dividedBy(100));
        taxTotal = taxTotal.plus(amount);
        lines.push({
          type,
          label: `${name} ${percent.toFixed(2)}% on ${rupees(base)}`,
          quantity: percent.toFixed(2),
          unit: 'PERCENT',
          unitRate: money(base),
          amount: money(amount),
          basis,
          included: true,
          taxable: false,
        });
      }
    }
  }

  const raw = subtotal.plus(taxTotal);
  const total = roundTotal(raw, input.rounding);
  const roundOff = total.minus(raw);
  if (!roundOff.isZero()) {
    lines.push({
      type: 'ROUND_OFF',
      label: `Round-off (${money(raw)} → ${money(total)})`,
      quantity: null,
      unit: null,
      unitRate: null,
      amount: money(roundOff),
      basis,
      included: true,
      taxable: false,
    });
  }

  let advance = ZERO;
  if (basis === 'ESTIMATED') {
    const percent = dec(input.advancePercent, 'advancePercent');
    if (percent.greaterThan(100)) {
      throw new PricingInputError(
        'INVALID_INPUT',
        'advance must be at most 100%',
        'advancePercent',
      );
    }
    advance = min(roundTotal(total.times(percent).dividedBy(100), input.rounding), total);
  }

  // FR-PRC-05c: the included lines add up EXACTLY to the total, every amount is in paise, nothing is negative
  // except the round-off, and the round-off is less than one rounding unit.
  const sum = lines.filter((l) => l.included).reduce((acc, l) => acc.plus(new Dec(l.amount)), ZERO);
  if (!sum.equals(total))
    throw new PricingInvariantError(`lines add up to ${money(sum)}, total is ${money(total)}`);
  for (const l of lines) {
    const amount = new Dec(l.amount);
    if (!amount.equals(paise(amount))) throw new PricingInvariantError(`${l.type} is not in paise`);
    if (l.type !== 'ROUND_OFF' && amount.isNegative())
      throw new PricingInvariantError(`${l.type} is negative`);
    if (!l.included && !amount.isZero())
      throw new PricingInvariantError(`excluded ${l.type} has an amount`);
  }
  if (roundOff.abs().greaterThan(roundingUnit(input.rounding).dividedBy(2))) {
    throw new PricingInvariantError('round-off is larger than half a rounding unit');
  }
  if (total.isNegative()) throw new PricingInvariantError('negative total');

  return {
    engineVersion: ENGINE_VERSION,
    basis,
    lines,
    subtotal: money(paise(subtotal)),
    taxTotal: money(taxTotal),
    roundOff: money(roundOff),
    total: money(total),
    advanceAmount: money(advance),
    computed,
  };
}

function computedOf(p: Plan, customerKm: Dec = p.customerKm): PricingComputed {
  return {
    tripDays: p.tripDays,
    nights: p.nights,
    customerKm: customerKm.toFixed(1),
    emptyReturnKm: p.emptyReturnKm.toFixed(1),
    distanceLineKm: p.distanceLineKm.toFixed(1),
    endsAt: new Date(p.endsAt).toISOString(),
  };
}

/** The estimated fare of a quote: every line ESTIMATED, with the advance. */
export function calculateEstimate(input: PricingEngineInput): PricingResult {
  const p = plan(input);
  const drafts = [...fareLines(input, p, 'ESTIMATED'), ...estimateLines(input, p)];
  return finish(input, drafts, 'ESTIMATED', computedOf(p));
}

/**
 * The final fare after the trip (ADR-0017 §7; used from Phase 9), from the quote's FROZEN input (the snapshot, never
 * current prices) and what actually happened. Every line is ACTUAL; there is no advance.
 * - Km beyond the quoted distance line → extra km at the extra-km rate.
 * - LOCAL: extra time beyond the package, rounded up to the company's block (Q-P8-9), at the extra-hour rate;
 *   nights from the actual times.
 * - Outstation (proposal, confirmed with worked examples in Phase 9): allowance for the actual calendar days, never
 *   fewer than quoted; the quoted nights unless staff correct them.
 * - Toll, parking, state tax and other from the receipts.
 */
export function calculateFinal(input: PricingEngineInput, actuals: PricingActuals): PricingResult {
  const quoted = plan(input);
  const started = instant(actuals.startedAt, 'startedAt');
  const ended = instant(actuals.endedAt, 'endedAt');
  if (ended <= started)
    throw new PricingInputError('INVALID_INPUT', 'the trip must end after it starts', 'endedAt');
  const actualKm = km(dec(actuals.actualKm, 'actualKm'));
  const { rate } = quoted;
  const timeZone = input.timeZone;

  let p: Plan;
  const extras: Draft[] = [];
  if (quoted.tripType === 'LOCAL') {
    const pkg = input.package!;
    const nights =
      actuals.nightsOverride ??
      countNights(
        [[started, ended]],
        input.settings.nightStartMinute,
        input.settings.nightEndMinute,
        timeZone,
      );
    p = { ...quoted, nights, tripDays: calendarDays(started, ended, timeZone), endsAt: ended };
    const extraKm = actualKm.minus(pkg.includedKm);
    if (extraKm.greaterThan(0) && rate.extraKm.greaterThan(0)) {
      extras.push(
        line(
          'EXTRA_KM',
          `Extra km: ${kmText(extraKm)} beyond ${pkg.includedKm} km × ${rupees(rate.extraKm)}`,
          extraKm.toFixed(1),
          'KM',
          rate.extraKm,
          extraKm.times(rate.extraKm),
        ),
      );
    }
    const minutes = Math.floor((ended - started) / MINUTE);
    const extraMinutes = minutes - pkg.includedHours * 60;
    if (extraMinutes > 0 && rate.extraHour.greaterThan(0)) {
      const block = input.settings.extraTimeBlockMinutes;
      const charged = Math.ceil(extraMinutes / block) * block;
      const hours = new Dec(charged).dividedBy(60);
      extras.push(
        line(
          'EXTRA_HOUR',
          `Extra time: ${duration(extraMinutes)}${charged === extraMinutes ? '' : `, charged as ${duration(charged)}`} × ${rupees(rate.extraHour)} per hour`,
          hours.toDecimalPlaces(2).toFixed(2),
          'HOUR',
          rate.extraHour,
          rate.extraHour.times(charged).dividedBy(60),
        ),
      );
    }
  } else {
    const days = Math.max(quoted.tripDays, calendarDays(started, ended, timeZone));
    if (days > MAX_TRIP_DAYS) {
      throw new PricingInputError(
        'TRIP_TOO_LONG',
        `a trip can last at most ${MAX_TRIP_DAYS} days`,
        'endedAt',
      );
    }
    p = {
      ...quoted,
      tripDays: days,
      nights: actuals.nightsOverride ?? quoted.nights,
      endsAt: ended,
    };
    const extraKm = actualKm.minus(quoted.distanceLineKm);
    if (extraKm.greaterThan(0) && rate.extraKm.greaterThan(0)) {
      extras.push(
        line(
          'EXTRA_KM',
          `Extra km: ${kmText(extraKm)} beyond the quoted ${kmText(quoted.distanceLineKm)} × ${rupees(rate.extraKm)}`,
          extraKm.toFixed(1),
          'KM',
          rate.extraKm,
          extraKm.times(rate.extraKm),
        ),
      );
    }
  }
  if (!Number.isInteger(p.nights) || p.nights < 0 || p.nights > MAX_TRIP_DAYS) {
    throw new PricingInputError('INVALID_INPUT', 'nights must be a whole number', 'nights');
  }
  const drafts = [...fareLines(input, p, 'ACTUAL'), ...extras, ...receiptLines(actuals)];
  return finish(input, drafts, 'ACTUAL', computedOf(p, actualKm));
}

/** 80 → "1 h 20 min", 90 → "1 h 30 min", 45 → "45 min". */
function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
