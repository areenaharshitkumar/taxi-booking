'use client';

import {
  FUEL_TYPES,
  type FuelType,
  VEHICLE_STATUSES,
  type VehicleCategoryView,
  type VehicleListView,
  type VehicleStatus,
  type VehicleView,
} from '@taxi/shared';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { VehicleStatusBadge } from '@/components/manage/fleet-badges';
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
import { post } from '@/lib/api-client';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.fleet;

function AddVehicle({
  categories,
  onAdded,
}: {
  categories: VehicleCategoryView[];
  onAdded: () => void;
}) {
  const action = useAction();
  const empty = { registrationNo: '', makeModel: '', seatingCapacity: '', colour: '' };
  const { form, setForm, bind } = useFields(empty);
  const [categoryId, setCategoryId] = useState('');
  const [isAc, setIsAc] = useState(true);
  const [fuelType, setFuelType] = useState<FuelType | ''>('');
  const [status, setStatus] = useState<VehicleStatus>('ACTIVE');
  const errors = fieldErrorsOf(action.error);

  function chooseCategory(id: string) {
    setCategoryId(id);
    // Seats and AC start from the category; the vehicle keeps its own values afterwards.
    const category = categories.find((c) => c.id === id);
    if (category) {
      setForm((current) => ({ ...current, seatingCapacity: String(category.seats) }));
      setIsAc(category.isAc);
    }
  }

  async function submit() {
    const result = await action.run(() =>
      post<VehicleView>('/vehicles', {
        categoryId,
        registrationNo: form.registrationNo,
        makeModel: form.makeModel,
        seatingCapacity: Number(form.seatingCapacity),
        isAc,
        fuelType: fuelType || null,
        colour: orNull(form.colour),
        status,
      }),
    );
    if (result) {
      setForm(empty);
      setCategoryId('');
      setFuelType('');
      setStatus('ACTIVE');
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
        <Field
          label={t.registrationNo}
          htmlFor="registrationNo"
          hint={t.registrationHint}
          error={errors.registrationNo}
        >
          <TextInput required maxLength={20} {...bind('registrationNo')} />
        </Field>
        <Field label={t.category} htmlFor="categoryId" error={errors.categoryId}>
          <Select
            id="categoryId"
            required
            value={categoryId}
            onChange={(e) => chooseCategory(e.target.value)}
          >
            <option value="">{t.chooseCategory}</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t.makeModel} htmlFor="makeModel" error={errors.makeModel}>
          <TextInput required maxLength={100} {...bind('makeModel')} />
        </Field>
        <Field label={t.seats} htmlFor="seatingCapacity" error={errors.seatingCapacity}>
          <TextInput type="number" required min={1} max={60} {...bind('seatingCapacity')} />
        </Field>
        <Field label={t.fuel} htmlFor="fuelType">
          <Select
            id="fuelType"
            value={fuelType}
            onChange={(e) => setFuelType(e.target.value as FuelType | '')}
          >
            <option value="">{t.fuelUnknown}</option>
            {FUEL_TYPES.map((value) => (
              <option key={value} value={value}>
                {t.fuels[value]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t.colour} htmlFor="colour" error={errors.colour}>
          <TextInput maxLength={30} {...bind('colour')} />
        </Field>
        <Field label={t.status} htmlFor="status">
          <Select
            id="status"
            value={status}
            onChange={(e) => setStatus(e.target.value as VehicleStatus)}
          >
            {VEHICLE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t.statuses[value]}
              </option>
            ))}
          </Select>
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium">
          <input type="checkbox" checked={isAc} onChange={(e) => setIsAc(e.target.checked)} />
          {t.ac}
        </label>
      </SaveForm>
    </Card>
  );
}

/** FR-FLT-02/06: the company's vehicles, with search, filters and the plan's vehicle limit. */
export default function VehiclesPage() {
  const { can } = useManage();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<VehicleStatus | ''>('');
  const [categoryId, setCategoryId] = useState('');
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (status) params.set('status', status);
  if (categoryId) params.set('categoryId', categoryId);
  const list = useApi<VehicleListView>(`/vehicles?${params.toString()}`);
  const categories = useApi<VehicleCategoryView[]>('/vehicle-categories');
  const limit = list.data?.limit;
  const full = limit && limit.max !== null && limit.used >= limit.max;

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setQuery(search.trim());
  }

  return (
    <Needs permission="fleet.read" module="fleet">
      <PageHeader
        title={t.vehiclesTitle}
        intro={t.vehiclesIntro}
        actions={
          limit && <Badge tone={full ? 'warn' : 'brand'}>{t.limit(limit.used, limit.max)}</Badge>
        }
      />
      <div className="grid gap-6">
        <form className="flex flex-wrap gap-3" onSubmit={submitSearch}>
          <div className="w-full max-w-xs">
            <TextInput
              aria-label={t.search}
              placeholder={t.search}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            aria-label={t.status}
            className="w-auto"
            value={status}
            onChange={(e) => setStatus(e.target.value as VehicleStatus | '')}
          >
            <option value="">{t.allStatuses}</option>
            {VEHICLE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t.statuses[value]}
              </option>
            ))}
          </Select>
          <Select
            aria-label={t.category}
            className="w-auto"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">{t.allCategories}</option>
            {categories.data?.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="secondary">
            {en.common.search}
          </Button>
        </form>
        <ErrorNote error={list.error} />
        {!list.data ? (
          !list.error && <Loading label={en.common.loading} />
        ) : list.data.vehicles.length === 0 ? (
          <p className="text-sm text-ink-muted">{t.empty}</p>
        ) : (
          <Table head={[t.registrationNo, t.category, t.makeModel, t.seats, t.status, t.documents]}>
            {list.data.vehicles.map((vehicle) => (
              <tr key={vehicle.id}>
                <Td>
                  <Link
                    href={`/manage/vehicles/${vehicle.id}`}
                    className="font-mono font-medium text-brand underline underline-offset-4"
                  >
                    {vehicle.registrationNo}
                  </Link>
                </Td>
                <Td>{vehicle.category.name}</Td>
                <Td>
                  {vehicle.makeModel}
                  {vehicle.isAc ? ` · ${t.acShort}` : ''}
                </Td>
                <Td>{vehicle.seatingCapacity}</Td>
                <Td>
                  <VehicleStatusBadge status={vehicle.status} />
                </Td>
                <Td>
                  {vehicle.documentAlerts.expired + vehicle.documentAlerts.expiringSoon > 0 ? (
                    <Badge tone={vehicle.documentAlerts.expired > 0 ? 'danger' : 'warn'}>
                      {t.alerts(
                        vehicle.documentAlerts.expired,
                        vehicle.documentAlerts.expiringSoon,
                      )}
                    </Badge>
                  ) : (
                    en.common.none
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {can('fleet.manage') && (
          <div className="max-w-3xl space-y-3">
            {full && <Alert tone="warn">{t.limitFull}</Alert>}
            {categories.data && categories.data.length === 0 ? (
              <Alert tone="neutral">
                {t.noCategories}{' '}
                <Link href="/manage/categories" className="font-semibold underline">
                  {en.manage.nav.categories}
                </Link>
              </Alert>
            ) : (
              categories.data && <AddVehicle categories={categories.data} onAdded={list.reload} />
            )}
          </div>
        )}
      </div>
    </Needs>
  );
}
