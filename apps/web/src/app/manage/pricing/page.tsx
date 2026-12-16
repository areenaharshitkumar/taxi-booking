'use client';

import {
  clockToMinutes,
  EMPTY_RETURN_MODES,
  type EmptyReturnMode,
  minutesToClock,
  type PricingOverview,
  type PricingRuleDetailView,
  type PricingRuleView,
  type PricingSettingsOverview,
  type RateField,
  TRIP_TYPE_FIELDS,
  TRIP_TYPES,
  type TripType,
} from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { fieldErrorsOf, SaveForm } from '@/components/manage/form';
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
import { patch, post } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.pricing;

// ---------------------------------------------------------------- company pricing rules (ADR-0017 §3)

function SettingsForm({
  overview,
  canEdit,
  onSaved,
}: {
  overview: PricingSettingsOverview;
  canEdit: boolean;
  onSaved: (value: PricingSettingsOverview) => void;
}) {
  const current = overview.current;
  const action = useAction();
  const [mode, setMode] = useState<EmptyReturnMode>(current.emptyReturnMode);
  const [value, setValue] = useState(current.emptyReturnValue ?? '');
  const [night, setNight] = useState(current.emptyReturnNightCharge);
  const [toll, setToll] = useState(current.emptyReturnToll);
  const [start, setStart] = useState(minutesToClock(current.nightStartMinute));
  const [end, setEnd] = useState(minutesToClock(current.nightEndMinute));
  const [block, setBlock] = useState(current.extraTimeBlockMinutes);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const errors = fieldErrorsOf(action.error);
  const needsValue = mode === 'FIXED_KM' || mode === 'PERCENT';

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      post<PricingSettingsOverview>('/pricing-settings/versions', {
        basedOnVersionNo: current.versionNo,
        emptyReturnMode: mode,
        emptyReturnValue: needsValue ? orNull(value) : null,
        emptyReturnNightCharge: night,
        emptyReturnToll: toll,
        nightStartMinute: clockToMinutes(start) ?? -1,
        nightEndMinute: clockToMinutes(end) ?? -1,
        extraTimeBlockMinutes: block,
        note: orNull(note),
      }),
    );
    if (result) {
      setSaved(true);
      setNote('');
      onSaved(result);
    }
  }

  return (
    <SaveForm
      onSubmit={() => void submit()}
      error={action.error}
      busy={action.busy}
      saved={saved}
      disabled={!canEdit}
      submitLabel={t.saveVersion}
      className="grid gap-4 sm:grid-cols-2"
    >
      <Field label={t.emptyReturn} htmlFor="emptyReturnMode" hint={t.routeOverrideHint}>
        <Select
          id="emptyReturnMode"
          value={mode}
          onChange={(e) => setMode(e.target.value as EmptyReturnMode)}
        >
          {EMPTY_RETURN_MODES.map((m) => (
            <option key={m} value={m}>
              {t.emptyReturnModes[m]}
            </option>
          ))}
        </Select>
      </Field>
      {needsValue ? (
        <Field
          label={mode === 'FIXED_KM' ? t.emptyReturnKm : t.emptyReturnPercent}
          htmlFor="emptyReturnValue"
          error={errors.emptyReturnValue}
        >
          <TextInput
            id="emptyReturnValue"
            inputMode="decimal"
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
      ) : (
        <div />
      )}
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={night} onChange={(e) => setNight(e.target.checked)} />
        {t.emptyReturnNight}
      </label>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={toll} onChange={(e) => setToll(e.target.checked)} />
        {t.emptyReturnToll}
      </label>
      <Field
        label={`${t.nightWindow}: ${t.nightStart}`}
        htmlFor="nightStart"
        hint={t.nightHint}
        error={errors.nightStartMinute}
      >
        <TextInput
          id="nightStart"
          type="time"
          required
          value={start}
          onChange={(e) => setStart(e.target.value)}
        />
      </Field>
      <Field label={t.nightEnd} htmlFor="nightEnd" error={errors.nightEndMinute}>
        <TextInput
          id="nightEnd"
          type="time"
          required
          value={end}
          onChange={(e) => setEnd(e.target.value)}
        />
      </Field>
      <Field label={t.extraTimeBlock} htmlFor="block">
        <Select id="block" value={block} onChange={(e) => setBlock(Number(e.target.value))}>
          {[1, 15, 30, 60].map((minutes) => (
            <option key={minutes} value={minutes}>
              {t.blocks[minutes]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t.note} htmlFor="settingsNote" error={errors.note}>
        <TextInput
          id="settingsNote"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
    </SaveForm>
  );
}

function SettingsCard() {
  const { can } = useManage();
  const settings = useApi<PricingSettingsOverview>('/pricing-settings');
  const data = settings.data;
  return (
    <Card
      title={t.settingsTitle}
      actions={data && <Badge>{t.settingsVersion(data.current.versionNo)}</Badge>}
    >
      <p className="mb-4 text-sm text-ink-muted">{t.settingsIntro}</p>
      <ErrorNote error={settings.error} />
      {!data ? (
        !settings.error && <Loading label={en.common.loading} />
      ) : (
        <SettingsForm
          key={data.current.versionNo}
          overview={data}
          canEdit={can('pricing.manage')}
          onSaved={settings.setData}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- one rule: form, copy from, history (§4)

type PackageRow = { name: string; includedHours: string; includedKm: string; price: string };
type RateForm = Record<RateField, string>;

const EMPTY_RATES: RateForm = {
  perKmRate: '',
  minKmPerDay: '0',
  driverAllowancePerDay: '',
  nightCharge: '',
  extraKmRate: '',
  extraHourRate: '',
  transferCharge: '',
};

function ratesOf(rule: PricingRuleView): RateForm {
  const c = rule.current;
  return {
    perKmRate: c.perKmRate,
    minKmPerDay: String(c.minKmPerDay),
    driverAllowancePerDay: c.driverAllowancePerDay,
    nightCharge: c.nightCharge,
    extraKmRate: c.extraKmRate,
    extraHourRate: c.extraHourRate,
    transferCharge: c.transferCharge,
  };
}

const packagesOf = (rule: PricingRuleView): PackageRow[] =>
  rule.current.packages.map((p) => ({
    name: p.name,
    includedHours: String(p.includedHours),
    includedKm: String(p.includedKm),
    price: p.price,
  }));

const NEW_PACKAGE: PackageRow = { name: '', includedHours: '8', includedKm: '80', price: '' };

function RuleEditor({
  category,
  tripType,
  detail,
  others,
  onSaved,
  onClose,
}: {
  category: { id: string; name: string };
  tripType: TripType;
  detail: PricingRuleDetailView | null;
  others: PricingRuleView[];
  onSaved: () => void;
  onClose: () => void;
}) {
  const { can } = useManage();
  const canEdit = can('pricing.manage');
  const action = useAction();
  const toggle = useAction();
  const fields = TRIP_TYPE_FIELDS[tripType];
  const local = tripType === 'LOCAL';
  const [rates, setRates] = useState<RateForm>(detail ? ratesOf(detail) : EMPTY_RATES);
  const [packages, setPackages] = useState<PackageRow[]>(
    detail ? packagesOf(detail) : local ? [{ ...NEW_PACKAGE }] : [],
  );
  const [note, setNote] = useState('');
  const errors = fieldErrorsOf(action.error);

  function copyFrom(ruleId: string) {
    const source = others.find((rule) => rule.id === ruleId);
    if (!source) return;
    const copied = ratesOf(source);
    // Only the fields this trip type uses; the rest stays as it is.
    setRates((current) => {
      const next = { ...current };
      for (const field of fields) next[field] = copied[field];
      return next;
    });
    if (local && source.tripType === 'LOCAL') setPackages(packagesOf(source));
  }

  async function submit() {
    const body = {
      rates: Object.fromEntries(
        fields.map((field) => [
          field,
          field === 'minKmPerDay' ? Number(rates.minKmPerDay || '0') : rates[field].trim(),
        ]),
      ),
      ...(local
        ? {
            packages: packages.map((p) => ({
              name: p.name.trim(),
              includedHours: Number(p.includedHours),
              includedKm: Number(p.includedKm),
              price: p.price.trim(),
            })),
          }
        : {}),
      note: orNull(note),
    };
    const result = await action.run(() =>
      detail
        ? post<PricingRuleDetailView>(`/pricing-rules/${detail.id}/versions`, {
            basedOnVersionNo: detail.current.versionNo,
            ...body,
          })
        : post<PricingRuleDetailView>('/pricing-rules', {
            vehicleCategoryId: category.id,
            tripType,
            ...body,
          }),
    );
    if (result) onSaved();
  }

  async function setActive(isActive: boolean) {
    if (!detail) return;
    if (await toggle.run(() => patch(`/pricing-rules/${detail.id}`, { isActive }))) onSaved();
  }

  const setPackage = (index: number, key: keyof PackageRow, value: string) =>
    setPackages((list) => list.map((p, i) => (i === index ? { ...p, [key]: value } : p)));

  return (
    <Card
      title={`${category.name} · ${t.tripTypes[tripType]}`}
      actions={
        <span className="flex items-center gap-2">
          {detail && <Badge>{t.version(detail.current.versionNo)}</Badge>}
          {detail && !detail.isActive && <Badge tone="warn">{t.off}</Badge>}
          <Button variant="ghost" onClick={onClose}>
            {en.common.close}
          </Button>
        </span>
      }
    >
      <div className="space-y-4">
        {action.error?.code === 'STALE_UPDATE' && <Alert>{t.stale}</Alert>}
        {detail && !detail.isActive && <Alert tone="warn">{t.offHint}</Alert>}
        {canEdit && others.length > 0 && (
          <Field label={t.copyFrom} htmlFor="copyFrom" hint={t.copyHint}>
            <Select id="copyFrom" value="" onChange={(e) => copyFrom(e.target.value)}>
              <option value="">{t.copyFromNone}</option>
              {others.map((rule) => (
                <option key={rule.id} value={rule.id}>
                  {rule.vehicleCategory.name} · {t.tripTypes[rule.tripType]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <SaveForm
          onSubmit={() => void submit()}
          error={action.error}
          busy={action.busy}
          disabled={!canEdit}
          submitLabel={detail ? t.saveVersion : t.saveFirst}
          className="space-y-4"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {fields.map((field) => (
              <Field
                key={field}
                label={t.fields[field]}
                htmlFor={field}
                error={errors[`rates.${field}`]}
              >
                <TextInput
                  id={field}
                  required
                  inputMode={field === 'minKmPerDay' ? 'numeric' : 'decimal'}
                  value={rates[field]}
                  onChange={(e) => setRates((r) => ({ ...r, [field]: e.target.value }))}
                />
              </Field>
            ))}
          </div>
          {local && (
            <fieldset className="space-y-3">
              <legend className="text-sm font-semibold">{t.packages}</legend>
              {errors.packages && (
                <p className="text-xs font-medium text-danger" role="alert">
                  {errors.packages}
                </p>
              )}
              {packages.map((pkg, index) => (
                <div
                  key={index}
                  className="grid items-end gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]"
                >
                  <Field
                    label={t.packageName}
                    htmlFor={`pkg-name-${index}`}
                    error={errors[`packages.${index}.name`]}
                  >
                    <TextInput
                      id={`pkg-name-${index}`}
                      required
                      maxLength={40}
                      value={pkg.name}
                      onChange={(e) => setPackage(index, 'name', e.target.value)}
                    />
                  </Field>
                  <Field label={t.packageHours} htmlFor={`pkg-hours-${index}`}>
                    <TextInput
                      id={`pkg-hours-${index}`}
                      type="number"
                      min={1}
                      max={24}
                      required
                      value={pkg.includedHours}
                      onChange={(e) => setPackage(index, 'includedHours', e.target.value)}
                    />
                  </Field>
                  <Field label={t.packageKm} htmlFor={`pkg-km-${index}`}>
                    <TextInput
                      id={`pkg-km-${index}`}
                      type="number"
                      min={1}
                      max={1000}
                      required
                      value={pkg.includedKm}
                      onChange={(e) => setPackage(index, 'includedKm', e.target.value)}
                    />
                  </Field>
                  <Field
                    label={t.packagePrice}
                    htmlFor={`pkg-price-${index}`}
                    error={errors[`packages.${index}.price`]}
                  >
                    <TextInput
                      id={`pkg-price-${index}`}
                      inputMode="decimal"
                      required
                      value={pkg.price}
                      onChange={(e) => setPackage(index, 'price', e.target.value)}
                    />
                  </Field>
                  <Button
                    variant="ghost"
                    disabled={packages.length === 1}
                    onClick={() => setPackages((list) => list.filter((_, i) => i !== index))}
                  >
                    {en.common.remove}
                  </Button>
                </div>
              ))}
              <Button
                variant="secondary"
                disabled={packages.length >= 10}
                onClick={() => setPackages((list) => [...list, { ...NEW_PACKAGE, name: '' }])}
              >
                {t.addPackage}
              </Button>
            </fieldset>
          )}
          <Field label={t.note} htmlFor="ruleNote" hint={t.noteHint} error={errors.note}>
            <TextInput
              id="ruleNote"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <Alert tone="neutral">{t.newQuotesOnly}</Alert>
        </SaveForm>
        {canEdit && detail && (
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <ErrorNote error={toggle.error} />
            <Button
              variant="secondary"
              disabled={toggle.busy}
              onClick={() => void setActive(!detail.isActive)}
            >
              {detail.isActive ? t.switchOff : t.switchOn}
            </Button>
          </div>
        )}
        {detail && detail.history.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">{t.history}</h3>
            <Table head={[t.versionCol, t.rates, t.note, t.savedAt]}>
              {detail.history.map((version) => (
                <tr key={version.id}>
                  <Td>{version.versionNo}</Td>
                  <Td className="text-xs">
                    {fields
                      .map((field) =>
                        field === 'minKmPerDay'
                          ? `${t.fields[field]}: ${version.minKmPerDay}`
                          : `${t.fields[field]}: ${formatMoney(String(version[field]))}`,
                      )
                      .join(' · ')}
                    {version.packages.length > 0 && (
                      <p>
                        {version.packages
                          .map((p) => `${p.name} ${formatMoney(p.price)}`)
                          .join(' · ')}
                      </p>
                    )}
                  </Td>
                  <Td>{version.note ?? en.common.none}</Td>
                  <Td className="text-xs">
                    {formatDateTime(version.createdAt)}
                    {version.createdBy ? ` · ${version.createdBy}` : ''}
                  </Td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Loads the full rule (with history) before showing the editor; a new rule starts empty. */
function RuleEditorLoader(props: {
  category: { id: string; name: string };
  tripType: TripType;
  ruleId: string | null;
  others: PricingRuleView[];
  onSaved: () => void;
  onClose: () => void;
}) {
  const detail = useApi<PricingRuleDetailView>(
    props.ruleId ? `/pricing-rules/${props.ruleId}` : null,
  );
  if (props.ruleId && !detail.data) {
    return detail.error ? (
      <ErrorNote error={detail.error} />
    ) : (
      <Loading label={en.common.loading} />
    );
  }
  return (
    <RuleEditor
      key={detail.data ? `${detail.data.id}-${detail.data.current.versionNo}` : 'new'}
      category={props.category}
      tripType={props.tripType}
      detail={detail.data ?? null}
      others={props.others}
      onSaved={() => {
        detail.reload();
        props.onSaved();
      }}
      onClose={props.onClose}
    />
  );
}

// ---------------------------------------------------------------- the rate grid

function summary(rule: PricingRuleView): string {
  return rule.tripType === 'LOCAL'
    ? t.packagesCount(rule.current.packages.length)
    : t.perKm(formatMoney(rule.current.perKmRate));
}

/** FR-PRC-01…03, ADR-0017 §3–4: company pricing rules and the prices per category and trip type. */
export default function PricingPage() {
  const { can } = useManage();
  const overview = useApi<PricingOverview>('/pricing-rules');
  const [selected, setSelected] = useState<{ categoryId: string; tripType: TripType }>();
  const data = overview.data;
  const ruleOf = (categoryId: string, tripType: TripType) =>
    data?.rules.find((r) => r.vehicleCategory.id === categoryId && r.tripType === tripType);
  const selectedCategory = data?.categories.find((c) => c.id === selected?.categoryId);
  const selectedRule = selected ? ruleOf(selected.categoryId, selected.tripType) : undefined;

  return (
    <Needs permission="pricing.read" module="pricing">
      <PageHeader title={t.title} intro={t.intro} />
      <div className="grid gap-6">
        <div className="max-w-3xl">
          <SettingsCard />
        </div>
        <ErrorNote error={overview.error} />
        {!data ? (
          !overview.error && <Loading label={en.common.loading} />
        ) : data.categories.length === 0 ? (
          <Card>
            <p className="text-sm text-ink-muted">{t.noCategories}</p>
          </Card>
        ) : (
          <Card title={t.gridTitle}>
            <Table head={[t.category, ...TRIP_TYPES.map((type) => t.tripTypes[type])]}>
              {data.categories.map((category) => (
                <tr key={category.id}>
                  <Td>
                    <p className="font-medium">{category.name}</p>
                    {!category.isActive && (
                      <p className="text-xs text-ink-muted">{t.categoryHidden}</p>
                    )}
                  </Td>
                  {TRIP_TYPES.map((tripType) => {
                    const rule = ruleOf(category.id, tripType);
                    const active =
                      selected?.categoryId === category.id && selected.tripType === tripType;
                    return (
                      <Td key={tripType}>
                        <div className="space-y-1">
                          {rule ? (
                            <>
                              <p className="text-sm">{summary(rule)}</p>
                              <p className="text-xs text-ink-muted">
                                {t.version(rule.current.versionNo)}
                              </p>
                              {!rule.isActive && <Badge tone="warn">{t.off}</Badge>}
                            </>
                          ) : (
                            <p className="text-xs text-ink-muted">{t.notSet}</p>
                          )}
                          {(rule || can('pricing.manage')) && (
                            <Button
                              variant={active ? 'primary' : 'secondary'}
                              className="px-2 py-1 text-xs"
                              onClick={() => setSelected({ categoryId: category.id, tripType })}
                            >
                              {rule ? en.common.edit : t.setPrices}
                            </Button>
                          )}
                        </div>
                      </Td>
                    );
                  })}
                </tr>
              ))}
            </Table>
          </Card>
        )}
        {data && selected && selectedCategory && (
          <div className="max-w-4xl">
            <RuleEditorLoader
              key={`${selected.categoryId}-${selected.tripType}-${selectedRule?.id ?? 'new'}`}
              category={selectedCategory}
              tripType={selected.tripType}
              ruleId={selectedRule?.id ?? null}
              others={data.rules.filter((rule) => rule.id !== selectedRule?.id)}
              onSaved={overview.reload}
              onClose={() => setSelected(undefined)}
            />
          </div>
        )}
      </div>
    </Needs>
  );
}
