'use client';

import { CORE_MODULES, MODULES, type ModuleKey, type PlanView } from '@taxi/shared';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ErrorNote, numberOrNull, orNull } from '@/components/admin/bits';
import { Button, Card, Field, TextInput } from '@/components/ui';
import { patch, post } from '@/lib/api-client';
import { useAction } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.plans;
const CORE = new Set<string>(CORE_MODULES);
const asText = (value: number | null) => (value === null ? '' : String(value));

/** Create or edit a plan (FR-SA-03). Prices travel as decimal strings. */
export function PlanForm({ plan }: { plan?: PlanView }) {
  const router = useRouter();
  const action = useAction();
  const [form, setForm] = useState({
    name: plan?.name ?? '',
    description: plan?.description ?? '',
    priceMonthly: plan?.priceMonthly ?? '',
    priceYearly: plan?.priceYearly ?? '',
    trialDays: String(plan?.trialDays ?? 30),
    maxVehicles: asText(plan?.limits.VEHICLES ?? null),
    maxDrivers: asText(plan?.limits.DRIVERS ?? null),
    maxStaff: asText(plan?.limits.STAFF ?? null),
    isActive: plan?.isActive ?? true,
  });
  const [modules, setModules] = useState<Set<ModuleKey>>(
    new Set(plan?.modules ?? (Object.keys(MODULES) as ModuleKey[])),
  );
  const fieldErrors = action.error?.fieldErrors() ?? {};
  const text = (key: Exclude<keyof typeof form, 'isActive'>) => ({
    id: key,
    value: form[key],
    onChange: (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = {
      name: form.name,
      description: orNull(form.description),
      priceMonthly: form.priceMonthly,
      priceYearly: form.priceYearly,
      trialDays: Number(form.trialDays),
      maxVehicles: numberOrNull(form.maxVehicles),
      maxDrivers: numberOrNull(form.maxDrivers),
      maxStaff: numberOrNull(form.maxStaff),
      modules: [...modules].filter((m) => !CORE.has(m)),
      isActive: form.isActive,
    };
    const saved = await action.run(() =>
      plan
        ? patch<PlanView>(`/platform/plans/${plan.id}`, body)
        : post<PlanView>('/platform/plans', body),
    );
    if (saved) router.push('/plans');
  }

  return (
    <Card className="max-w-3xl">
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => void submit(e)}>
        <div className="sm:col-span-2">
          <ErrorNote error={action.error} />
        </div>
        <Field label={t.name} htmlFor="name" error={fieldErrors.name}>
          <TextInput required {...text('name')} />
        </Field>
        <Field label={t.trialDays} htmlFor="trialDays" error={fieldErrors.trialDays}>
          <TextInput type="number" min={1} max={90} required {...text('trialDays')} />
        </Field>
        <div className="sm:col-span-2">
          <Field label={t.description} htmlFor="description" error={fieldErrors.description}>
            <TextInput maxLength={300} {...text('description')} />
          </Field>
        </div>
        <Field label={t.monthly} htmlFor="priceMonthly" error={fieldErrors.priceMonthly}>
          <TextInput inputMode="decimal" required {...text('priceMonthly')} />
        </Field>
        <Field label={t.yearly} htmlFor="priceYearly" error={fieldErrors.priceYearly}>
          <TextInput inputMode="decimal" required {...text('priceYearly')} />
        </Field>
        {(
          [
            ['maxVehicles', en.admin.limit.VEHICLES],
            ['maxDrivers', en.admin.limit.DRIVERS],
            ['maxStaff', en.admin.limit.STAFF],
          ] as const
        ).map(([key, label]) => (
          <Field key={key} label={label} htmlFor={key} hint={t.limitHint} error={fieldErrors[key]}>
            <TextInput type="number" min={0} placeholder={en.common.unlimited} {...text(key)} />
          </Field>
        ))}
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            type="checkbox"
            checked={form.isActive}
            onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
          />
          {t.active}
        </label>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-sm font-medium">{t.modules}</legend>
          <p className="mb-2 text-xs text-ink-muted">{t.coreHint}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {(Object.keys(MODULES) as ModuleKey[]).map((key) => (
              <label key={key} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  disabled={CORE.has(key)}
                  checked={CORE.has(key) || modules.has(key)}
                  onChange={(e) =>
                    setModules((current) => {
                      const next = new Set(current);
                      if (e.target.checked) next.add(key);
                      else next.delete(key);
                      return next;
                    })
                  }
                />
                <span>
                  <span className="font-semibold">{key}</span>
                  <span className="block text-xs text-ink-muted">{MODULES[key]}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex justify-end gap-3 sm:col-span-2">
          <Button variant="secondary" onClick={() => router.push('/plans')}>
            {en.common.cancel}
          </Button>
          <Button type="submit" disabled={action.busy}>
            {action.busy ? en.common.saving : plan ? en.common.save : t.create}
          </Button>
        </div>
      </form>
    </Card>
  );
}
