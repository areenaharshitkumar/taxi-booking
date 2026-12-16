'use client';

import {
  CUSTOMER_CONTACTS_FOR_DRIVER,
  type CustomerContactForDriver,
  DRIVER_CONTACT_MODES,
  DRIVER_CONTACT_VISIBILITIES,
  type DriverContactMode,
  type DriverContactVisibility,
  ROUNDING_MODES,
  type RoundingModeKey,
} from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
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
  TextInput,
} from '@/components/ui';
import { patch, post } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.booking;

interface BookingSettings {
  advancePercent: string;
  payLaterEnabled: boolean;
  quoteValidityHours: number;
  minLeadTimeMinutes: number;
  assignmentBufferMinutes: number;
  roundingMode: RoundingModeKey;
  driverContactVisibility: DriverContactVisibility;
  driverContactMode: DriverContactMode;
  customerContactForDriver: CustomerContactForDriver;
  confirmedAt: string | null;
}

interface SettingsView {
  booking: BookingSettings;
  updatedAt: string;
}

function BookingForm({
  initial,
  onSaved,
}: {
  initial: BookingSettings;
  onSaved: (value: SettingsView) => void;
}) {
  const { can } = useManage();
  const action = useAction();
  const confirm = useAction();
  const [saved, setSaved] = useState(false);
  const { form, bind } = useFields({
    advancePercent: initial.advancePercent,
    quoteValidityHours: String(initial.quoteValidityHours),
    minLeadTimeMinutes: String(initial.minLeadTimeMinutes),
    assignmentBufferMinutes: String(initial.assignmentBufferMinutes),
  });
  const [payLater, setPayLater] = useState(initial.payLaterEnabled);
  const [rounding, setRounding] = useState(initial.roundingMode);
  const [visibility, setVisibility] = useState(initial.driverContactVisibility);
  const [mode, setMode] = useState(initial.driverContactMode);
  const [customerContact, setCustomerContact] = useState(initial.customerContactForDriver);
  const errors = fieldErrorsOf(action.error);
  const editable = can('settings.update');

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      patch<SettingsView>('/tenant/settings', {
        advancePercent: form.advancePercent,
        payLaterEnabled: payLater,
        quoteValidityHours: Number(form.quoteValidityHours),
        minLeadTimeMinutes: Number(form.minLeadTimeMinutes),
        assignmentBufferMinutes: Number(form.assignmentBufferMinutes),
        roundingMode: rounding,
        driverContactVisibility: visibility,
        driverContactMode: mode,
        customerContactForDriver: customerContact,
      }),
    );
    if (result) {
      setSaved(true);
      onSaved(result);
    }
  }

  async function confirmAsIs() {
    const result = await confirm.run(() => post<SettingsView>('/tenant/settings/confirm'));
    if (result) onSaved(result);
  }

  return (
    <div className="space-y-6">
      <Card
        actions={
          editable && (
            <Button variant="secondary" disabled={confirm.busy} onClick={() => void confirmAsIs()}>
              {t.confirm}
            </Button>
          )
        }
        title={initial.confirmedAt ? t.confirmed(formatDateTime(initial.confirmedAt)) : t.title}
      >
        <ErrorNote error={confirm.error} />
        <SaveForm
          onSubmit={() => void submit()}
          error={action.error}
          busy={action.busy}
          saved={saved}
          disabled={!editable}
          className="grid gap-4 sm:grid-cols-2"
        >
          <Field label={t.advance} htmlFor="advancePercent" error={errors.advancePercent}>
            <TextInput inputMode="decimal" {...bind('advancePercent')} />
          </Field>
          <Field
            label={t.quoteValidity}
            htmlFor="quoteValidityHours"
            error={errors.quoteValidityHours}
          >
            <TextInput type="number" min={1} max={720} {...bind('quoteValidityHours')} />
          </Field>
          <Field label={t.leadTime} htmlFor="minLeadTimeMinutes" error={errors.minLeadTimeMinutes}>
            <TextInput type="number" min={0} max={10080} {...bind('minLeadTimeMinutes')} />
          </Field>
          <Field
            label={t.buffer}
            htmlFor="assignmentBufferMinutes"
            error={errors.assignmentBufferMinutes}
          >
            <TextInput type="number" min={0} max={1440} {...bind('assignmentBufferMinutes')} />
          </Field>
          <Field label={t.rounding} htmlFor="roundingMode">
            <Select
              id="roundingMode"
              value={rounding}
              onChange={(e) => setRounding(e.target.value as RoundingModeKey)}
            >
              {ROUNDING_MODES.map((value) => (
                <option key={value} value={value}>
                  {t.roundingModes[value]}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={payLater}
              onChange={(e) => setPayLater(e.target.checked)}
            />
            {t.payLater}
          </label>
          <div className="space-y-3 sm:col-span-2">
            <h3 className="text-sm font-semibold">{t.driverContact}</h3>
            <Field label={t.visibility} htmlFor="driverContactVisibility">
              <Select
                id="driverContactVisibility"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as DriverContactVisibility)}
              >
                {DRIVER_CONTACT_VISIBILITIES.map((value) => (
                  <option key={value} value={value}>
                    {t.visibilities[value]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t.mode} htmlFor="driverContactMode">
              <Select
                id="driverContactMode"
                value={mode}
                disabled={visibility === 'NEVER'}
                onChange={(e) => setMode(e.target.value as DriverContactMode)}
              >
                {DRIVER_CONTACT_MODES.map((value) => (
                  <option key={value} value={value}>
                    {t.modes[value]}
                  </option>
                ))}
              </Select>
            </Field>
            <Alert tone="neutral">{t.modeHint}</Alert>
          </div>
          <div className="space-y-3 sm:col-span-2">
            <h3 className="text-sm font-semibold">{t.customerContact}</h3>
            <Field
              label={t.visibility}
              htmlFor="customerContactForDriver"
              hint={t.customerContactHint}
            >
              <Select
                id="customerContactForDriver"
                value={customerContact}
                onChange={(e) => setCustomerContact(e.target.value as CustomerContactForDriver)}
              >
                {CUSTOMER_CONTACTS_FOR_DRIVER.map((value) => (
                  <option key={value} value={value}>
                    {t.customerContacts[value]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </SaveForm>
      </Card>
    </div>
  );
}

/**
 * FR-OWN-06: booking settings, including when and how customers can reach the driver (Q-P6-5) and when the
 * driver may see the customer's phone (Q-P7-5).
 */
export default function BookingSettingsPage() {
  const settings = useApi<SettingsView>('/tenant/settings');
  return (
    <Needs permission="settings.read">
      <PageHeader title={t.title} />
      <ErrorNote error={settings.error} />
      {!settings.data ? (
        <Loading label={en.common.loading} />
      ) : (
        <div className="max-w-3xl">
          <BookingForm
            key={settings.data.updatedAt}
            initial={settings.data.booking}
            onSaved={settings.setData}
          />
        </div>
      )}
    </Needs>
  );
}
