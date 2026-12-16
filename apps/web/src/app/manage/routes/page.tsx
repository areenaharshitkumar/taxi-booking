'use client';

import { EMPTY_RETURN_MODES, type EmptyReturnMode, type RouteView } from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Loading,
  PageHeader,
  Select,
  Table,
  Td,
  TextInput,
} from '@/components/ui';
import { del, patch, post } from '@/lib/api-client';
import { formatKm, formatMoney } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.routes;
const tp = en.manage.pricing;

type RouteForm = {
  fromCity: string;
  toCity: string;
  distanceKm: string;
  hours: string;
  minutes: string;
  tollEstimate: string;
  parkingEstimate: string;
  emptyReturnValue: string;
  notes: string;
};

const EMPTY: RouteForm = {
  fromCity: '',
  toCity: '',
  distanceKm: '',
  hours: '',
  minutes: '0',
  tollEstimate: '',
  parkingEstimate: '',
  emptyReturnValue: '',
  notes: '',
};

function formOf(route: RouteView): RouteForm {
  return {
    fromCity: route.fromCity,
    toCity: route.toCity,
    distanceKm: route.distanceKm,
    hours: String(Math.floor(route.durationMinutes / 60)),
    minutes: String(route.durationMinutes % 60),
    tollEstimate: route.tollEstimate ?? '',
    parkingEstimate: route.parkingEstimate ?? '',
    emptyReturnValue: route.emptyReturnValue ?? '',
    notes: route.notes ?? '',
  };
}

/** The body for POST /routes and PATCH /routes/{id}. `mode` "" = the company rule applies. */
function bodyOf(form: RouteForm, bidirectional: boolean, mode: EmptyReturnMode | '') {
  return {
    fromCity: form.fromCity,
    toCity: form.toCity,
    distanceKm: form.distanceKm.trim(),
    durationMinutes: Number(form.hours || '0') * 60 + Number(form.minutes || '0'),
    bidirectional,
    tollEstimate: orNull(form.tollEstimate),
    parkingEstimate: orNull(form.parkingEstimate),
    emptyReturnMode: mode === '' ? null : mode,
    emptyReturnValue:
      mode === 'FIXED_KM' || mode === 'PERCENT' ? orNull(form.emptyReturnValue) : null,
    notes: orNull(form.notes),
  };
}

function RouteFields({
  bind,
  errors,
  bidirectional,
  setBidirectional,
  mode,
  setMode,
}: {
  bind: (key: keyof RouteForm & string) => object;
  errors: Record<string, string>;
  bidirectional: boolean;
  setBidirectional: (value: boolean) => void;
  mode: EmptyReturnMode | '';
  setMode: (value: EmptyReturnMode | '') => void;
}) {
  return (
    <>
      <Field label={t.from} htmlFor="fromCity" error={errors.fromCity}>
        <TextInput required maxLength={60} {...bind('fromCity')} />
      </Field>
      <Field label={t.to} htmlFor="toCity" error={errors.toCity}>
        <TextInput required maxLength={60} {...bind('toCity')} />
      </Field>
      <Field label={t.km} htmlFor="distanceKm" error={errors.distanceKm}>
        <TextInput required inputMode="decimal" {...bind('distanceKm')} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={`${t.time}: ${t.hours}`} htmlFor="hours" error={errors.durationMinutes}>
          <TextInput type="number" required min={0} max={100} {...bind('hours')} />
        </Field>
        <Field label={t.minutes} htmlFor="minutes">
          <TextInput type="number" min={0} max={59} {...bind('minutes')} />
        </Field>
      </div>
      <Field label={t.toll} htmlFor="tollEstimate" error={errors.tollEstimate}>
        <TextInput inputMode="decimal" {...bind('tollEstimate')} />
      </Field>
      <Field label={t.parking} htmlFor="parkingEstimate" error={errors.parkingEstimate}>
        <TextInput inputMode="decimal" {...bind('parkingEstimate')} />
      </Field>
      <Field label={t.emptyReturn} htmlFor="emptyReturnMode" error={errors.emptyReturnMode}>
        <Select
          id="emptyReturnMode"
          value={mode}
          onChange={(e) => setMode(e.target.value as EmptyReturnMode | '')}
        >
          <option value="">{t.emptyReturnCompany}</option>
          {EMPTY_RETURN_MODES.map((m) => (
            <option key={m} value={m}>
              {tp.emptyReturnModes[m]}
            </option>
          ))}
        </Select>
      </Field>
      {(mode === 'FIXED_KM' || mode === 'PERCENT') && (
        <Field
          label={mode === 'FIXED_KM' ? tp.emptyReturnKm : tp.emptyReturnPercent}
          htmlFor="emptyReturnValue"
          error={errors.emptyReturnValue}
        >
          <TextInput required inputMode="decimal" {...bind('emptyReturnValue')} />
        </Field>
      )}
      <Field label={t.notes} htmlFor="notes" error={errors.notes}>
        <TextInput maxLength={200} {...bind('notes')} />
      </Field>
      <label className="flex items-center gap-2 self-end text-sm font-medium">
        <input
          type="checkbox"
          checked={bidirectional}
          onChange={(e) => setBidirectional(e.target.checked)}
        />
        {t.bothWays}
      </label>
    </>
  );
}

function AddRoute({ onAdded }: { onAdded: () => void }) {
  const action = useAction();
  const { form, setForm, bind } = useFields(EMPTY);
  const [bidirectional, setBidirectional] = useState(true);
  const [mode, setMode] = useState<EmptyReturnMode | ''>('');

  async function submit() {
    if (await action.run(() => post<RouteView>('/routes', bodyOf(form, bidirectional, mode)))) {
      setForm(EMPTY);
      setMode('');
      onAdded();
    }
  }

  return (
    <Card title={t.add}>
      <SaveForm
        onSubmit={() => void submit()}
        error={action.error}
        busy={action.busy}
        submitLabel={t.add}
        className="grid gap-4 sm:grid-cols-2"
      >
        <RouteFields
          bind={bind}
          errors={fieldErrorsOf(action.error)}
          bidirectional={bidirectional}
          setBidirectional={setBidirectional}
          mode={mode}
          setMode={setMode}
        />
      </SaveForm>
    </Card>
  );
}

function EditRoute({ route, onDone }: { route: RouteView; onDone: () => void }) {
  const action = useAction();
  const { form, bind } = useFields(formOf(route));
  const [bidirectional, setBidirectional] = useState(route.bidirectional);
  const [mode, setMode] = useState<EmptyReturnMode | ''>(route.emptyReturnMode ?? '');

  async function submit() {
    const result = await action.run(() =>
      patch<RouteView>(`/routes/${route.id}`, {
        ...bodyOf(form, bidirectional, mode),
        version: route.updatedAt,
      }),
    );
    if (result) onDone();
  }

  return (
    <Card
      title={`${route.fromCity} → ${route.toCity}`}
      actions={
        <Button variant="ghost" onClick={onDone}>
          {en.common.cancel}
        </Button>
      }
    >
      {action.error?.code === 'STALE_UPDATE' && <Alert>{t.stale}</Alert>}
      <SaveForm
        onSubmit={() => void submit()}
        error={action.error}
        busy={action.busy}
        className="grid gap-4 sm:grid-cols-2"
      >
        <RouteFields
          bind={bind}
          errors={fieldErrorsOf(action.error)}
          bidirectional={bidirectional}
          setBidirectional={setBidirectional}
          mode={mode}
          setMode={setMode}
        />
      </SaveForm>
    </Card>
  );
}

/** FR-QTE-02, ADR-0017 §5: the company's route table. */
export default function RoutesPage() {
  const { can } = useManage();
  const [q, setQ] = useState('');
  const list = useApi<RouteView[]>(
    q.trim() ? `/routes?q=${encodeURIComponent(q.trim())}` : '/routes',
  );
  const remove = useAction();
  const [editing, setEditing] = useState<string>();
  const manage = can('route.manage');
  const editingRoute = list.data?.find((r) => r.id === editing);

  async function deleteRoute(route: RouteView) {
    if (!window.confirm(t.removeConfirm(route.fromCity, route.toCity))) return;
    await remove.run(() => del(`/routes/${route.id}`));
    list.reload();
  }

  return (
    <Needs permission="route.read" module="pricing">
      <PageHeader title={t.title} intro={t.intro} />
      <div className="grid gap-6">
        <div className="max-w-sm">
          <Field label={t.search} htmlFor="q">
            <TextInput id="q" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} />
          </Field>
        </div>
        <ErrorNote error={list.error ?? remove.error} />
        {!list.data ? (
          !list.error && <Loading label={en.common.loading} />
        ) : list.data.length === 0 ? (
          <Card>
            <p className="text-sm text-ink-muted">{t.empty}</p>
          </Card>
        ) : (
          <Table head={[`${t.from} → ${t.to}`, t.km, t.time, t.estimates, t.emptyReturn, '']}>
            {list.data.map((route) => (
              <tr key={route.id}>
                <Td>
                  <p className="font-medium">
                    {route.fromCity} {route.bidirectional ? '↔' : '→'} {route.toCity}
                  </p>
                  <p className="text-xs text-ink-muted">
                    {route.bidirectional ? t.bothWays : t.oneWayOnly}
                    {route.notes ? ` · ${route.notes}` : ''}
                  </p>
                </Td>
                <Td>{formatKm(route.distanceKm)}</Td>
                <Td>{t.duration(route.durationMinutes)}</Td>
                <Td className="text-xs">
                  {route.tollEstimate && <p>{t.tollShort(formatMoney(route.tollEstimate))}</p>}
                  {route.parkingEstimate && (
                    <p>{t.parkingShort(formatMoney(route.parkingEstimate))}</p>
                  )}
                  {!route.tollEstimate && !route.parkingEstimate && en.common.none}
                </Td>
                <Td>
                  {route.emptyReturnMode ? (
                    <Badge tone="brand">
                      {tp.emptyReturnModes[route.emptyReturnMode]}
                      {route.emptyReturnValue
                        ? ` (${route.emptyReturnValue}${route.emptyReturnMode === 'PERCENT' ? '%' : ' km'})`
                        : ''}
                    </Badge>
                  ) : (
                    <span className="text-xs text-ink-muted">{t.emptyReturnCompany}</span>
                  )}
                </Td>
                <Td className="whitespace-nowrap">
                  {manage && (
                    <span className="flex gap-2">
                      <Button variant="secondary" onClick={() => setEditing(route.id)}>
                        {en.common.edit}
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={remove.busy}
                        onClick={() => void deleteRoute(route)}
                      >
                        {t.remove}
                      </Button>
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {manage && editingRoute && (
          <div className="max-w-3xl">
            <EditRoute
              key={editingRoute.updatedAt}
              route={editingRoute}
              onDone={() => {
                setEditing(undefined);
                list.reload();
              }}
            />
          </div>
        )}
        {manage && (
          <div className="max-w-3xl">
            <AddRoute onAdded={list.reload} />
          </div>
        )}
      </div>
    </Needs>
  );
}
