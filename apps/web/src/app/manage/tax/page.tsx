'use client';

import {
  GST_SPLIT_MODES,
  type GstSplitMode,
  TAXABLE_LINE_TYPES,
  type TaxableLineType,
  type TaxConfigOverview,
} from '@taxi/shared';
import Link from 'next/link';
import { useState } from 'react';
import { ErrorNote, orNull } from '@/components/admin/bits';
import { fieldErrorsOf, SaveForm } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import {
  Alert,
  Badge,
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
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.tax;

function TaxForm({
  overview,
  canEdit,
  onSaved,
}: {
  overview: TaxConfigOverview;
  canEdit: boolean;
  onSaved: (value: TaxConfigOverview) => void;
}) {
  const current = overview.current;
  const action = useAction();
  const [enabled, setEnabled] = useState(current.gstEnabled);
  const [rate, setRate] = useState(current.gstRatePercent ?? '');
  const [split, setSplit] = useState<GstSplitMode>(current.splitMode);
  const [sac, setSac] = useState(current.sacCode ?? '');
  const [taxed, setTaxed] = useState<TaxableLineType[]>(current.taxableLineTypes);
  const [caConfirmed, setCaConfirmed] = useState(current.caConfirmed);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const errors = fieldErrorsOf(action.error);

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      post<TaxConfigOverview>('/tax-config/versions', {
        basedOnVersionNo: current.versionNo,
        gstEnabled: enabled,
        gstRatePercent: orNull(rate),
        splitMode: split,
        sacCode: orNull(sac),
        taxableLineTypes: taxed,
        caConfirmed,
        note: orNull(note),
      }),
    );
    if (result) {
      setSaved(true);
      setNote('');
      onSaved(result);
    }
  }

  const toggle = (type: TaxableLineType, on: boolean) =>
    setTaxed((list) => (on ? [...list, type] : list.filter((item) => item !== type)));

  return (
    <SaveForm
      onSubmit={() => void submit()}
      error={action.error}
      busy={action.busy}
      saved={saved}
      disabled={!canEdit}
      className="space-y-4"
    >
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        {t.enabled}
      </label>
      {enabled && !overview.companyGstin && <Alert tone="danger">{t.noGstin}</Alert>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t.rate} htmlFor="rate" hint={t.rateHint} error={errors.gstRatePercent}>
          <TextInput
            id="rate"
            inputMode="decimal"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          />
        </Field>
        <Field label={t.split} htmlFor="split">
          <Select
            id="split"
            value={split}
            onChange={(e) => setSplit(e.target.value as GstSplitMode)}
          >
            {GST_SPLIT_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {t.splits[mode]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t.sac} htmlFor="sac" error={errors.sacCode}>
          <TextInput
            id="sac"
            inputMode="numeric"
            maxLength={8}
            value={sac}
            onChange={(e) => setSac(e.target.value)}
          />
        </Field>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t.taxed}</legend>
        <p className="text-xs text-ink-muted">{t.taxedHint}</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {TAXABLE_LINE_TYPES.map((type) => (
            <label key={type} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={taxed.includes(type)}
                onChange={(e) => toggle(type, e.target.checked)}
              />
              {t.lineTypes[type]}
            </label>
          ))}
        </div>
        {errors.taxableLineTypes && (
          <p className="text-xs font-medium text-danger" role="alert">
            {errors.taxableLineTypes}
          </p>
        )}
      </fieldset>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          checked={caConfirmed}
          onChange={(e) => setCaConfirmed(e.target.checked)}
        />
        {t.caConfirmed}
      </label>
      <Field label={en.manage.pricing.note} htmlFor="note" error={errors.note}>
        <TextInput
          id="note"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
    </SaveForm>
  );
}

/** ADR-0017 §6 (Q-P8-5): GST settings. Only the Owner changes them; a CA must verify them. */
export default function TaxPage() {
  const { can } = useManage();
  const overview = useApi<TaxConfigOverview>('/tax-config');
  const canEdit = can('tax.manage');
  const data = overview.data;

  return (
    <Needs permission="pricing.read" module="pricing">
      <PageHeader title={t.title} intro={t.intro} />
      <div className="grid max-w-3xl gap-6">
        <ErrorNote error={overview.error} />
        {!data ? (
          !overview.error && <Loading label={en.common.loading} />
        ) : (
          <>
            <Alert tone={data.current.caConfirmed ? 'warn' : 'danger'}>{t.caWarning}</Alert>
            <Card
              title={data.current.gstEnabled ? t.on(data.current.gstRatePercent ?? '') : t.off}
              actions={<Badge>{en.manage.pricing.settingsVersion(data.current.versionNo)}</Badge>}
            >
              <div className="mb-4">
                <Details
                  items={[
                    [
                      t.gstin,
                      data.companyGstin ?? (
                        <Link href="/manage/profile" className="text-brand underline">
                          {en.common.none}
                        </Link>
                      ),
                    ],
                  ]}
                />
              </div>
              {!canEdit && (
                <div className="mb-4">
                  <Alert tone="neutral">{t.ownerOnly}</Alert>
                </div>
              )}
              <TaxForm
                key={data.current.versionNo}
                overview={data}
                canEdit={canEdit}
                onSaved={overview.setData}
              />
            </Card>
            {data.history.length > 0 && (
              <Card title={t.history}>
                <Table
                  head={[
                    en.manage.pricing.versionCol,
                    t.title,
                    en.manage.pricing.note,
                    en.manage.pricing.savedAt,
                  ]}
                >
                  {data.history.map((version) => (
                    <tr key={version.versionNo}>
                      <Td>{version.versionNo}</Td>
                      <Td>
                        {version.gstEnabled ? t.on(version.gstRatePercent ?? '') : t.off}
                        {version.caConfirmed && (
                          <span className="ml-2">
                            <Badge tone="ok">{t.caConfirmed}</Badge>
                          </span>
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
              </Card>
            )}
          </>
        )}
      </div>
    </Needs>
  );
}
