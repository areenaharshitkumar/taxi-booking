'use client';

import {
  FUEL_TYPES,
  type FuelType,
  VEHICLE_DOC_TYPES,
  VEHICLE_STATUSES,
  type VehicleCategoryView,
  type VehicleDocType,
  type VehicleDocumentView,
  type VehicleStatus,
  type VehicleView,
} from '@taxi/shared';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { ExpiryBadge, VehicleStatusBadge } from '@/components/manage/fleet-badges';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import {
  Alert,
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
import { formatDate } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.fleet;

function EditVehicle({
  vehicle,
  categories,
  onSaved,
  onStale,
}: {
  vehicle: VehicleView;
  categories: VehicleCategoryView[];
  onSaved: (value: VehicleView) => void;
  onStale: () => void;
}) {
  const { can } = useManage();
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const { form, bind } = useFields({
    registrationNo: vehicle.registrationNo,
    makeModel: vehicle.makeModel,
    seatingCapacity: String(vehicle.seatingCapacity),
    colour: vehicle.colour ?? '',
  });
  const [categoryId, setCategoryId] = useState(vehicle.category.id);
  const [isAc, setIsAc] = useState(vehicle.isAc);
  const [fuelType, setFuelType] = useState<FuelType | ''>(vehicle.fuelType ?? '');
  const [status, setStatus] = useState<VehicleStatus>(vehicle.status);
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      patch<VehicleView>(`/vehicles/${vehicle.id}`, {
        categoryId,
        registrationNo: form.registrationNo,
        makeModel: form.makeModel,
        seatingCapacity: Number(form.seatingCapacity),
        isAc,
        fuelType: fuelType || null,
        colour: orNull(form.colour),
        status,
        // Someone else saved in between → 409 STALE_UPDATE instead of overwriting their change.
        version: vehicle.updatedAt,
      }),
    );
    if (result) {
      setSaved(true);
      onSaved(result);
    }
  }

  return (
    <>
      {action.error?.code === 'STALE_UPDATE' && (
        <Alert tone="warn">
          {t.stale}{' '}
          <Button variant="ghost" onClick={onStale}>
            {en.common.retry}
          </Button>
        </Alert>
      )}
      <SaveForm
        onSubmit={() => void submit()}
        error={action.error?.code === 'STALE_UPDATE' ? undefined : action.error}
        busy={action.busy}
        saved={saved}
        disabled={!can('fleet.manage')}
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
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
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
    </>
  );
}

function DocumentRow({
  document,
  canManage,
  onChanged,
}: {
  document: VehicleDocumentView;
  canManage: boolean;
  onChanged: () => void;
}) {
  const action = useAction();
  const [expiryDate, setExpiryDate] = useState(document.expiryDate);
  const [docNumber, setDocNumber] = useState(document.docNumber ?? '');

  async function save() {
    const result = await action.run(() =>
      patch<VehicleDocumentView>(`/vehicle-documents/${document.id}`, {
        expiryDate,
        docNumber: orNull(docNumber),
      }),
    );
    if (result) onChanged();
  }

  async function remove() {
    if ((await action.run(() => del(`/vehicle-documents/${document.id}`))) !== undefined) {
      onChanged();
    }
  }

  return (
    <tr>
      <Td>
        <p className="font-medium">{t.docTypes[document.docType]}</p>
        {action.error && <p className="text-xs text-danger">{action.error.message}</p>}
      </Td>
      <Td>
        {canManage ? (
          <TextInput
            aria-label={t.docNumber}
            maxLength={50}
            value={docNumber}
            onChange={(e) => setDocNumber(e.target.value)}
          />
        ) : (
          (document.docNumber ?? en.common.none)
        )}
      </Td>
      <Td>
        {canManage ? (
          <TextInput
            type="date"
            aria-label={t.expiryDate}
            value={expiryDate}
            onChange={(e) => setExpiryDate(e.target.value)}
          />
        ) : (
          formatDate(document.expiryDate)
        )}
      </Td>
      <Td>
        <ExpiryBadge state={document.state} daysLeft={document.daysLeft} />
      </Td>
      <Td className="whitespace-nowrap">
        {canManage && (
          <span className="flex gap-2">
            <Button variant="secondary" disabled={action.busy} onClick={() => void save()}>
              {t.renew}
            </Button>
            <Button variant="ghost" disabled={action.busy} onClick={() => void remove()}>
              {t.removeDocument}
            </Button>
          </span>
        )}
      </Td>
    </tr>
  );
}

function AddDocument({
  vehicleId,
  missing,
  onAdded,
}: {
  vehicleId: string;
  missing: VehicleDocType[];
  onAdded: () => void;
}) {
  const action = useAction();
  const [docType, setDocType] = useState<VehicleDocType>(missing[0]!);
  const { form, setForm, bind } = useFields({ docNumber: '', expiryDate: '', notes: '' });
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    const result = await action.run(() =>
      post<VehicleDocumentView>(`/vehicles/${vehicleId}/documents`, {
        docType,
        docNumber: orNull(form.docNumber),
        expiryDate: form.expiryDate,
        notes: orNull(form.notes),
      }),
    );
    if (result) {
      setForm({ docNumber: '', expiryDate: '', notes: '' });
      onAdded();
    }
  }

  return (
    <SaveForm
      onSubmit={() => void submit()}
      error={action.error}
      busy={action.busy}
      submitLabel={t.addDocument}
      className="grid gap-4 sm:grid-cols-2"
    >
      <Field label={t.docType} htmlFor="docType" error={errors.docType}>
        <Select
          id="docType"
          value={docType}
          onChange={(e) => setDocType(e.target.value as VehicleDocType)}
        >
          {missing.map((value) => (
            <option key={value} value={value}>
              {t.docTypes[value]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t.expiryDate} htmlFor="expiryDate" error={errors.expiryDate}>
        <TextInput type="date" required {...bind('expiryDate')} />
      </Field>
      <Field label={t.docNumber} htmlFor="docNumber" error={errors.docNumber}>
        <TextInput maxLength={50} {...bind('docNumber')} />
      </Field>
      <Field label={t.notes} htmlFor="notes" error={errors.notes}>
        <TextInput maxLength={500} {...bind('notes')} />
      </Field>
    </SaveForm>
  );
}

function Documents({ vehicleId }: { vehicleId: string }) {
  const { can } = useManage();
  const documents = useApi<VehicleDocumentView[]>(`/vehicles/${vehicleId}/documents`);
  const canManage = can('fleet.manage');
  const missing = VEHICLE_DOC_TYPES.filter(
    (type) => !documents.data?.some((document) => document.docType === type),
  );
  return (
    <Card title={t.docsTitle}>
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">{t.docsIntro}</p>
        <ErrorNote error={documents.error} />
        {!documents.data
          ? !documents.error && <Loading label={en.common.loading} />
          : documents.data.length > 0 && (
              <Table head={[t.docType, t.docNumber, t.expiryDate, '', '']}>
                {documents.data.map((document) => (
                  <DocumentRow
                    key={`${document.id}-${document.updatedAt}`}
                    document={document}
                    canManage={canManage}
                    onChanged={documents.reload}
                  />
                ))}
              </Table>
            )}
        {canManage &&
          documents.data &&
          (missing.length > 0 ? (
            <AddDocument
              key={missing.join(',')}
              vehicleId={vehicleId}
              missing={missing}
              onAdded={documents.reload}
            />
          ) : (
            <p className="text-sm text-ink-muted">{t.allDocumentsAdded}</p>
          ))}
        <p className="text-xs text-ink-muted">{t.scansLater}</p>
      </div>
    </Card>
  );
}

/** One vehicle: details, status, documents with expiry dates (FR-FLT-02…04). */
export default function VehiclePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useManage();
  const vehicle = useApi<VehicleView>(`/vehicles/${id}`);
  const categories = useApi<VehicleCategoryView[]>('/vehicle-categories');
  const remove = useAction();

  async function deleteVehicle(plate: string) {
    if (!window.confirm(t.removeConfirm(plate))) return;
    if ((await remove.run(() => del(`/vehicles/${id}`))) !== undefined) {
      router.replace('/manage/vehicles');
    }
  }

  return (
    <Needs permission="fleet.read" module="fleet">
      <p className="mb-2 text-sm">
        <Link href="/manage/vehicles" className="text-brand underline underline-offset-4">
          ← {t.vehiclesTitle}
        </Link>
      </p>
      <ErrorNote error={vehicle.error ?? remove.error} />
      {!vehicle.data || !categories.data ? (
        !vehicle.error && <Loading label={en.common.loading} />
      ) : (
        <div className="grid max-w-4xl gap-6">
          <PageHeader
            title={<span className="font-mono">{vehicle.data.registrationNo}</span>}
            intro={`${vehicle.data.category.name} · ${vehicle.data.makeModel}`}
            actions={<VehicleStatusBadge status={vehicle.data.status} />}
          />
          <Card title={t.details}>
            <EditVehicle
              key={vehicle.data.updatedAt}
              vehicle={vehicle.data}
              categories={categories.data}
              onSaved={vehicle.setData}
              onStale={vehicle.reload}
            />
          </Card>
          <Documents vehicleId={vehicle.data.id} />
          {can('fleet.manage') && (
            <div>
              <Button
                variant="danger"
                disabled={remove.busy}
                onClick={() => void deleteVehicle(vehicle.data!.registrationNo)}
              >
                {t.remove}
              </Button>
            </div>
          )}
        </div>
      )}
    </Needs>
  );
}
