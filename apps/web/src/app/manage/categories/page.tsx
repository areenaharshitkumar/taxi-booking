'use client';

import type { VehicleCategoryView } from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import {
  Badge,
  Button,
  Card,
  Field,
  Loading,
  PageHeader,
  Table,
  Td,
  TextInput,
} from '@/components/ui';
import { del, patch, post } from '@/lib/api-client';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.fleet;

type CategoryForm = {
  name: string;
  seats: string;
  description: string;
  sortOrder: string;
};

function CategoryFields({
  bind,
  errors,
  isAc,
  setIsAc,
  isActive,
  setIsActive,
}: {
  bind: (key: keyof CategoryForm & string) => object;
  errors: Record<string, string>;
  isAc: boolean;
  setIsAc: (value: boolean) => void;
  isActive: boolean;
  setIsActive: (value: boolean) => void;
}) {
  return (
    <>
      <Field label={t.name} htmlFor="name" error={errors.name}>
        <TextInput required maxLength={40} {...bind('name')} />
      </Field>
      <Field label={t.categorySeats} htmlFor="seats" error={errors.seats}>
        <TextInput type="number" required min={1} max={60} {...bind('seats')} />
      </Field>
      <Field label={t.description} htmlFor="description" error={errors.description}>
        <TextInput maxLength={300} {...bind('description')} />
      </Field>
      <Field label={t.sortOrder} htmlFor="sortOrder" error={errors.sortOrder}>
        <TextInput type="number" min={0} max={999} {...bind('sortOrder')} />
      </Field>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={isAc} onChange={(e) => setIsAc(e.target.checked)} />
        {t.ac}
      </label>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        {t.active}
      </label>
    </>
  );
}

function AddCategory({ onAdded }: { onAdded: () => void }) {
  const action = useAction();
  const empty: CategoryForm = { name: '', seats: '4', description: '', sortOrder: '0' };
  const { form, setForm, bind } = useFields(empty);
  const [isAc, setIsAc] = useState(true);
  const [isActive, setIsActive] = useState(true);

  async function submit() {
    const result = await action.run(() =>
      post<VehicleCategoryView>('/vehicle-categories', {
        name: form.name,
        seats: Number(form.seats),
        description: orNull(form.description),
        sortOrder: Number(form.sortOrder || '0'),
        isAc,
        isActive,
      }),
    );
    if (result) {
      setForm(empty);
      onAdded();
    }
  }

  return (
    <Card title={t.addCategory}>
      <SaveForm
        onSubmit={() => void submit()}
        error={action.error}
        busy={action.busy}
        submitLabel={t.addCategory}
        className="grid gap-4 sm:grid-cols-2"
      >
        <CategoryFields
          bind={bind}
          errors={fieldErrorsOf(action.error)}
          isAc={isAc}
          setIsAc={setIsAc}
          isActive={isActive}
          setIsActive={setIsActive}
        />
      </SaveForm>
    </Card>
  );
}

function EditCategory({ category, onDone }: { category: VehicleCategoryView; onDone: () => void }) {
  const action = useAction();
  const { form, bind } = useFields<CategoryForm>({
    name: category.name,
    seats: String(category.seats),
    description: category.description ?? '',
    sortOrder: String(category.sortOrder),
  });
  const [isAc, setIsAc] = useState(category.isAc);
  const [isActive, setIsActive] = useState(category.isActive);

  async function submit() {
    const result = await action.run(() =>
      patch<VehicleCategoryView>(`/vehicle-categories/${category.id}`, {
        name: form.name,
        seats: Number(form.seats),
        description: orNull(form.description),
        sortOrder: Number(form.sortOrder || '0'),
        isAc,
        isActive,
      }),
    );
    if (result) onDone();
  }

  return (
    <Card
      title={category.name}
      actions={
        <Button variant="ghost" onClick={onDone}>
          {en.common.cancel}
        </Button>
      }
    >
      <SaveForm
        onSubmit={() => void submit()}
        error={action.error}
        busy={action.busy}
        className="grid gap-4 sm:grid-cols-2"
      >
        <CategoryFields
          bind={bind}
          errors={fieldErrorsOf(action.error)}
          isAc={isAc}
          setIsAc={setIsAc}
          isActive={isActive}
          setIsActive={setIsActive}
        />
      </SaveForm>
    </Card>
  );
}

/** FR-FLT-01: vehicle categories, with four editable examples for a new company (Q-P7-3). */
export default function CategoriesPage() {
  const { can } = useManage();
  const list = useApi<VehicleCategoryView[]>('/vehicle-categories');
  const examples = useAction();
  const remove = useAction();
  const [editing, setEditing] = useState<string>();
  const manage = can('fleet.manage');

  async function addExamples() {
    if (await examples.run(() => post<VehicleCategoryView[]>('/vehicle-categories/examples'))) {
      list.reload();
    }
  }

  async function deleteCategory(category: VehicleCategoryView) {
    if (!window.confirm(t.deleteCategoryConfirm(category.name))) return;
    await remove.run(() => del(`/vehicle-categories/${category.id}`));
    list.reload();
  }

  const editingCategory = list.data?.find((c) => c.id === editing);

  return (
    <Needs permission="fleet.read" module="fleet">
      <PageHeader title={t.categoriesTitle} intro={t.categoriesIntro} />
      <div className="grid gap-6">
        <ErrorNote error={list.error ?? remove.error} />
        {!list.data ? (
          !list.error && <Loading label={en.common.loading} />
        ) : list.data.length === 0 ? (
          <Card>
            <div className="space-y-3">
              <p className="text-sm text-ink-muted">{t.noCategoriesYet}</p>
              {manage && (
                <>
                  <ErrorNote error={examples.error} />
                  <Button disabled={examples.busy} onClick={() => void addExamples()}>
                    {t.examples}
                  </Button>
                  <p className="text-xs text-ink-muted">{t.examplesHint}</p>
                </>
              )}
            </div>
          </Card>
        ) : (
          <Table head={[t.name, t.categorySeats, t.ac, t.active, t.vehiclesTitle, '']}>
            {list.data.map((category) => (
              <tr key={category.id}>
                <Td>
                  <p className="font-medium">{category.name}</p>
                  {category.description && (
                    <p className="text-xs text-ink-muted">{category.description}</p>
                  )}
                </Td>
                <Td>{category.seats}</Td>
                <Td>{category.isAc ? t.yes : t.no}</Td>
                <Td>
                  <Badge tone={category.isActive ? 'ok' : 'neutral'}>
                    {category.isActive ? t.yes : t.no}
                  </Badge>
                </Td>
                <Td>{t.vehicleCount(category.vehicleCount)}</Td>
                <Td className="whitespace-nowrap">
                  {manage && (
                    <span className="flex gap-2">
                      <Button variant="secondary" onClick={() => setEditing(category.id)}>
                        {en.common.edit}
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={remove.busy || category.vehicleCount > 0}
                        onClick={() => void deleteCategory(category)}
                      >
                        {t.deleteCategory}
                      </Button>
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {manage && editingCategory && (
          <div className="max-w-3xl">
            <EditCategory
              key={editingCategory.updatedAt}
              category={editingCategory}
              onDone={() => {
                setEditing(undefined);
                list.reload();
              }}
            />
          </div>
        )}
        {manage && (
          <div className="max-w-3xl">
            <AddCategory onAdded={list.reload} />
          </div>
        )}
      </div>
    </Needs>
  );
}
