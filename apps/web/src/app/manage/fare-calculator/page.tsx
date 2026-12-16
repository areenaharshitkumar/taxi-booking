'use client';

import {
  type CalculateQuoteView,
  DISTANCE_SOURCES,
  type DistanceSource,
  type PricingOverview,
  type QuoteLine,
  type RouteView,
  TRIP_TYPES,
  type TripType,
} from '@taxi/shared';
import { type FormEvent, useMemo, useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { fieldErrorsOf } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import {
  Alert,
  Badge,
  Button,
  Card,
  Details,
  Field,
  Loading,
  PageHeader,
  Select,
  Table,
  Td,
  TextInput,
} from '@/components/ui';
import { post } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.calculator;
const tp = en.manage.pricing;

/** "2027-01-15T08:00" from a datetime-local box → ISO with India's offset (the calculator works in IST). */
const istIso = (local: string) => (local ? `${local}:00+05:30` : '');

/** An optional amount box: empty = use the route's estimate (left out of the request). */
const optionalAmount = (value: string) => (value.trim() === '' ? undefined : value.trim());

function Result({ view }: { view: CalculateQuoteView }) {
  if (view.outcome === 'QUOTE_ON_REQUEST') {
    return (
      <Card title={t.onRequest}>
        <Alert tone="warn">{t.reasons[view.reason]}</Alert>
      </Card>
    );
  }
  const { quote, snapshot } = view;
  const balance = (() => {
    // Strings only: the API did the arithmetic; this subtracts two paise amounts exactly.
    const paise = (amount: string) => BigInt(amount.replace('.', ''));
    const diff = paise(quote.total) - paise(quote.advanceAmount);
    const text = diff.toString().padStart(3, '0');
    return `${text.slice(0, -2)}.${text.slice(-2)}`;
  })();
  const row = (line: QuoteLine, index: number) => (
    <tr key={index} className={line.included ? '' : 'text-ink-muted'}>
      <Td>
        {line.label}
        {!line.included && (
          <span className="ml-2">
            <Badge>{t.excluded}</Badge>
          </span>
        )}
      </Td>
      <Td className="text-right whitespace-nowrap">
        {line.included ? formatMoney(line.amount) : en.common.none}
      </Td>
    </tr>
  );
  return (
    <Card
      title={t.result}
      actions={
        <span className="flex gap-2">
          <Badge>{t.days(quote.computed.tripDays)}</Badge>
          <Badge>{t.nightsCount(quote.computed.nights)}</Badge>
        </span>
      }
    >
      <div className="space-y-4">
        <Table head={[t.line, t.amount]}>{quote.lines.map(row)}</Table>
        <Details
          items={[
            [t.total, <strong key="total">{formatMoney(quote.total)}</strong>],
            [t.advance, formatMoney(quote.advanceAmount)],
            [t.balance, formatMoney(balance)],
            [t.validUntil, formatDateTime(quote.validUntil)],
          ]}
        />
        <p className="text-xs text-ink-muted">
          {t.snapshotNote(snapshot.source.pricingRule.versionNo)}
        </p>
      </div>
    </Card>
  );
}

/** ADR-0017 §9: the staff fare calculator. A preview: nothing is saved. */
export default function FareCalculatorPage() {
  const { can } = useManage();
  const overview = useApi<PricingOverview>(can('pricing.read') ? '/pricing-rules' : null);
  const routes = useApi<RouteView[]>(can('route.read') ? '/routes' : null);
  const action = useAction();
  const [view, setView] = useState<CalculateQuoteView>();
  const [categoryId, setCategoryId] = useState('');
  const [tripType, setTripType] = useState<TripType>('ONE_WAY');
  const [packageId, setPackageId] = useState('');
  const [source, setSource] = useState<DistanceSource>('ROUTE_TABLE');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [km, setKm] = useState('');
  const [hours, setHours] = useState('');
  const [minutes, setMinutes] = useState('0');
  const [pickup, setPickup] = useState('');
  const [returnAt, setReturnAt] = useState('');
  const [toll, setToll] = useState('');
  const [parking, setParking] = useState('');
  const [stateTax, setStateTax] = useState('');
  const [other, setOther] = useState('');
  const [nights, setNights] = useState('');
  const errors = fieldErrorsOf(action.error);

  const local = tripType === 'LOCAL';
  const packages = useMemo(
    () =>
      overview.data?.rules.find(
        (rule) => rule.vehicleCategory.id === categoryId && rule.tripType === 'LOCAL',
      )?.current.packages ?? [],
    [overview.data, categoryId],
  );
  const cities = useMemo(
    () =>
      [...new Set((routes.data ?? []).flatMap((r) => [r.fromCity, r.toCity]))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [routes.data],
  );

  async function calculate(event: FormEvent) {
    event.preventDefault();
    setView(undefined);
    const distance = local
      ? undefined
      : source === 'MANUAL'
        ? {
            source,
            km: km.trim(),
            durationMinutes: Number(hours || '0') * 60 + Number(minutes || '0'),
          }
        : { source, from, to };
    const result = await action.run(() =>
      post<CalculateQuoteView>('/quotes/calculate', {
        tripType,
        vehicleCategoryId: categoryId,
        ...(local ? { packageId } : {}),
        ...(distance ? { distance } : {}),
        pickupAt: istIso(pickup),
        ...(tripType === 'ROUND_TRIP' ? { returnAt: istIso(returnAt) } : {}),
        estimates: {
          toll: optionalAmount(toll),
          parking: optionalAmount(parking),
          stateTax: optionalAmount(stateTax),
          other: optionalAmount(other),
        },
        ...(nights.trim() !== '' ? { nights: Number(nights) } : {}),
      }),
    );
    if (result) setView(result);
  }

  return (
    <Needs permission="quote.create" module="bookings">
      <PageHeader title={t.title} intro={t.intro} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <ErrorNote error={overview.error ?? routes.error} />
          {!overview.data && !overview.error ? (
            <Loading label={en.common.loading} />
          ) : (
            <form className="space-y-4" onSubmit={(e) => void calculate(e)}>
              <ErrorNote error={action.error} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t.category} htmlFor="categoryId" error={errors.vehicleCategoryId}>
                  <Select
                    id="categoryId"
                    required
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                  >
                    <option value="">{t.choose}</option>
                    {overview.data?.categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t.tripType} htmlFor="tripType">
                  <Select
                    id="tripType"
                    value={tripType}
                    onChange={(e) => setTripType(e.target.value as TripType)}
                  >
                    {TRIP_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {tp.tripTypes[type]}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              {local ? (
                <Field label={t.package} htmlFor="packageId" error={errors.packageId}>
                  <Select
                    id="packageId"
                    required
                    value={packageId}
                    onChange={(e) => setPackageId(e.target.value)}
                  >
                    <option value="">{t.choose}</option>
                    {packages.map((pkg) => (
                      <option key={pkg.id} value={pkg.id}>
                        {pkg.name} · {formatMoney(pkg.price)}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <>
                  <Field label={t.distanceSource} htmlFor="source">
                    <Select
                      id="source"
                      value={source}
                      onChange={(e) => setSource(e.target.value as DistanceSource)}
                    >
                      {DISTANCE_SOURCES.map((s) => (
                        <option key={s} value={s} disabled={s === 'GOOGLE_MAPS'}>
                          {t.sources[s]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {source === 'MANUAL' ? (
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field label={t.km} htmlFor="km" error={errors['distance.km']}>
                        <TextInput
                          id="km"
                          required
                          inputMode="decimal"
                          value={km}
                          onChange={(e) => setKm(e.target.value)}
                        />
                      </Field>
                      <Field
                        label={t.hours}
                        htmlFor="hours"
                        error={errors['distance.durationMinutes']}
                      >
                        <TextInput
                          id="hours"
                          type="number"
                          required
                          min={0}
                          max={100}
                          value={hours}
                          onChange={(e) => setHours(e.target.value)}
                        />
                      </Field>
                      <Field label={t.minutes} htmlFor="minutes">
                        <TextInput
                          id="minutes"
                          type="number"
                          min={0}
                          max={59}
                          value={minutes}
                          onChange={(e) => setMinutes(e.target.value)}
                        />
                      </Field>
                    </div>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <datalist id="cities">
                        {cities.map((city) => (
                          <option key={city} value={city} />
                        ))}
                      </datalist>
                      <Field label={t.from} htmlFor="from" error={errors['distance.from']}>
                        <TextInput
                          id="from"
                          list="cities"
                          required
                          value={from}
                          onChange={(e) => setFrom(e.target.value)}
                        />
                      </Field>
                      <Field label={t.to} htmlFor="to" error={errors['distance.to']}>
                        <TextInput
                          id="to"
                          list="cities"
                          required
                          value={to}
                          onChange={(e) => setTo(e.target.value)}
                        />
                      </Field>
                    </div>
                  )}
                </>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t.pickup} htmlFor="pickup" error={errors.pickupAt}>
                  <TextInput
                    id="pickup"
                    type="datetime-local"
                    required
                    value={pickup}
                    onChange={(e) => setPickup(e.target.value)}
                  />
                </Field>
                {tripType === 'ROUND_TRIP' && (
                  <Field label={t.returnAt} htmlFor="returnAt" error={errors.returnAt}>
                    <TextInput
                      id="returnAt"
                      type="datetime-local"
                      required
                      value={returnAt}
                      onChange={(e) => setReturnAt(e.target.value)}
                    />
                  </Field>
                )}
              </div>
              <details className="rounded-lg border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold">
                  {t.estimatesTitle}
                </summary>
                <p className="mt-2 text-xs text-ink-muted">{t.estimatesHint}</p>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  {(
                    [
                      ['toll', t.toll, toll, setToll],
                      ['parking', t.parking, parking, setParking],
                      ['stateTax', t.stateTax, stateTax, setStateTax],
                      ['other', t.other, other, setOther],
                    ] as const
                  ).map(([key, label, value, set]) => (
                    <Field key={key} label={label} htmlFor={key} error={errors[`estimates.${key}`]}>
                      <TextInput
                        id={key}
                        inputMode="decimal"
                        value={value}
                        onChange={(e) => set(e.target.value)}
                      />
                    </Field>
                  ))}
                  <Field label={t.nights} htmlFor="nights" error={errors.nights}>
                    <TextInput
                      id="nights"
                      type="number"
                      min={0}
                      max={60}
                      value={nights}
                      onChange={(e) => setNights(e.target.value)}
                    />
                  </Field>
                </div>
              </details>
              <Button type="submit" disabled={action.busy || !categoryId}>
                {action.busy ? t.calculating : t.calculate}
              </Button>
            </form>
          )}
        </Card>
        <div>{view && <Result view={view} />}</div>
      </div>
    </Needs>
  );
}
