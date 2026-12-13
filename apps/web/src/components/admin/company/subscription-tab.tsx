'use client';

import {
  BILLING_CYCLES,
  type BillingCycle,
  type PaymentView,
  type PlanView,
  RECORDABLE_PAYMENT_METHODS,
  type SubscriptionView,
} from '@taxi/shared';
import { type FormEvent, useState } from 'react';
import { ErrorNote, numberOrNull, orNull, SubscriptionBadge } from '@/components/admin/bits';
import {
  Button,
  Card,
  Details,
  Field,
  Loading,
  Select,
  Table,
  Td,
  TextInput,
} from '@/components/ui';
import { patch, post } from '@/lib/api-client';
import { formatDate, formatMoney, todayInIndia } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.subscription;

interface Detail {
  subscription: SubscriptionView;
  payments: PaymentView[];
  suggestion: { start: string; end: string };
}

/** FR-SA-05: subscription, plan/cycle changes, trial extension, cancel, and manual payments. */
export function SubscriptionTab({ tenantId }: { tenantId: string }) {
  const base = `/platform/tenants/${tenantId}/subscription`;
  const detail = useApi<Detail>(base);
  const plans = useApi<PlanView[]>('/platform/plans');

  if (detail.error) return <ErrorNote error={detail.error} />;
  if (!detail.data || !plans.data) return <Loading label={en.common.loading} />;
  return (
    <SubscriptionForms
      key={JSON.stringify(detail.data.subscription)}
      base={base}
      detail={detail.data}
      plans={plans.data}
      onChange={detail.setData}
    />
  );
}

function SubscriptionForms({
  base,
  detail,
  plans,
  onChange,
}: {
  base: string;
  detail: Detail;
  plans: PlanView[];
  onChange: (detail: Detail) => void;
}) {
  const { subscription: sub, payments, suggestion } = detail;
  const action = useAction();
  const [change, setChange] = useState({
    planId: sub.plan.id,
    billingCycle: sub.billingCycle as BillingCycle,
    graceDays: sub.graceDays === null ? '' : String(sub.graceDays),
  });
  const [trialEndsOn, setTrialEndsOn] = useState(sub.trialEndsOn ?? '');
  const [cancelReason, setCancelReason] = useState('');
  const [payment, setPayment] = useState({
    amount: sub.price,
    paidOn: todayInIndia(),
    method: 'UPI' as (typeof RECORDABLE_PAYMENT_METHODS)[number],
    reference: '',
    note: '',
    renew: true,
    newPeriodEnd: suggestion.end,
  });
  const canExtendTrial = sub.periodEnd === null && sub.status !== 'CANCELLED';
  const offered = plans.filter((plan) => plan.isActive || plan.id === sub.plan.id);

  const submit = (fn: () => Promise<Detail>) => async (event: FormEvent) => {
    event.preventDefault();
    const updated = await action.run(fn);
    if (updated) onChange(updated);
  };

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card title={en.admin.companies.subscription}>
        <Details
          items={[
            [en.admin.companies.status, <SubscriptionBadge key="s" status={sub.status} />],
            [t.plan, sub.plan.name],
            [t.cycle, en.admin.cycle[sub.billingCycle]],
            [t.price, formatMoney(sub.price)],
            [t.trialEnds, formatDate(sub.trialEndsOn)],
            [
              t.period,
              sub.periodStart
                ? `${formatDate(sub.periodStart)} – ${formatDate(sub.periodEnd)}`
                : en.common.none,
            ],
            [t.graceEnds, formatDate(sub.graceEndsOn)],
          ]}
        />
      </Card>

      <Card title={t.change}>
        <div className="space-y-4">
          <ErrorNote error={action.error} />
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) =>
              void submit(() =>
                patch(base, {
                  planId: change.planId,
                  billingCycle: change.billingCycle,
                  graceDays: numberOrNull(change.graceDays),
                }),
              )(e)
            }
          >
            <Field label={t.plan} htmlFor="planId">
              <Select
                id="planId"
                value={change.planId}
                onChange={(e) => setChange((c) => ({ ...c, planId: e.target.value }))}
              >
                {offered.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t.cycle} htmlFor="cycle">
              <Select
                id="cycle"
                value={change.billingCycle}
                onChange={(e) =>
                  setChange((c) => ({ ...c, billingCycle: e.target.value as BillingCycle }))
                }
              >
                {BILLING_CYCLES.map((cycle) => (
                  <option key={cycle} value={cycle}>
                    {en.admin.cycle[cycle]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t.graceDays} htmlFor="graceDays">
              <TextInput
                id="graceDays"
                type="number"
                min={0}
                max={60}
                value={change.graceDays}
                onChange={(e) => setChange((c) => ({ ...c, graceDays: e.target.value }))}
              />
            </Field>
            <div className="sm:col-span-3">
              <Button type="submit" variant="secondary" disabled={action.busy}>
                {en.common.save}
              </Button>
            </div>
          </form>

          {canExtendTrial && (
            <form
              className="flex items-end gap-3"
              onSubmit={(e) => void submit(() => patch(base, { trialEndsOn }))(e)}
            >
              <div className="flex-1">
                <Field label={t.extendTrial} htmlFor="trialEndsOn">
                  <TextInput
                    id="trialEndsOn"
                    type="date"
                    min={todayInIndia()}
                    required
                    value={trialEndsOn}
                    onChange={(e) => setTrialEndsOn(e.target.value)}
                  />
                </Field>
              </div>
              <Button type="submit" variant="secondary" disabled={action.busy}>
                {en.common.save}
              </Button>
            </form>
          )}

          {sub.status !== 'CANCELLED' && (
            <form
              className="space-y-3 rounded-lg border border-danger/30 p-4"
              onSubmit={(e) =>
                void submit(() => post(`${base}/cancel`, { reason: cancelReason }))(e)
              }
            >
              <p className="text-sm text-ink-muted">{t.cancelHint}</p>
              <Field label={en.common.reason} htmlFor="cancelReason" hint={en.common.reasonHint}>
                <TextInput
                  id="cancelReason"
                  required
                  minLength={3}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </Field>
              <Button type="submit" variant="danger" disabled={action.busy}>
                {t.cancel}
              </Button>
            </form>
          )}
        </div>
      </Card>

      <Card title={t.record}>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) =>
            void submit(() =>
              post(`${base}/payments`, {
                amount: payment.amount,
                paidOn: payment.paidOn,
                method: payment.method,
                reference: orNull(payment.reference),
                note: orNull(payment.note),
                newPeriodEnd: payment.renew ? payment.newPeriodEnd : null,
              }),
            )(e)
          }
        >
          <Field label={t.amount} htmlFor="amount">
            <TextInput
              id="amount"
              inputMode="decimal"
              required
              value={payment.amount}
              onChange={(e) => setPayment((p) => ({ ...p, amount: e.target.value }))}
            />
          </Field>
          <Field label={t.paidOn} htmlFor="paidOn">
            <TextInput
              id="paidOn"
              type="date"
              max={todayInIndia()}
              required
              value={payment.paidOn}
              onChange={(e) => setPayment((p) => ({ ...p, paidOn: e.target.value }))}
            />
          </Field>
          <Field label={t.method} htmlFor="method" hint={t.onlineSoon}>
            <Select
              id="method"
              value={payment.method}
              onChange={(e) =>
                setPayment((p) => ({
                  ...p,
                  method: e.target.value as (typeof RECORDABLE_PAYMENT_METHODS)[number],
                }))
              }
            >
              {RECORDABLE_PAYMENT_METHODS.map((method) => (
                <option key={method} value={method}>
                  {en.admin.method[method]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t.reference} htmlFor="reference">
            <TextInput
              id="reference"
              value={payment.reference}
              onChange={(e) => setPayment((p) => ({ ...p, reference: e.target.value }))}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label={t.note} htmlFor="note">
              <TextInput
                id="note"
                value={payment.note}
                onChange={(e) => setPayment((p) => ({ ...p, note: e.target.value }))}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              checked={payment.renew}
              onChange={(e) => setPayment((p) => ({ ...p, renew: e.target.checked }))}
            />
            {t.renew}
          </label>
          {payment.renew && (
            <div className="sm:col-span-2">
              <Field
                label={t.newPeriodEnd}
                htmlFor="newPeriodEnd"
                hint={t.suggestion(formatDate(suggestion.start), formatDate(suggestion.end))}
              >
                <TextInput
                  id="newPeriodEnd"
                  type="date"
                  required
                  value={payment.newPeriodEnd}
                  onChange={(e) => setPayment((p) => ({ ...p, newPeriodEnd: e.target.value }))}
                />
              </Field>
            </div>
          )}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={action.busy}>
              {action.busy ? en.common.saving : t.record}
            </Button>
          </div>
        </form>
      </Card>

      <Card title={t.payments}>
        {payments.length === 0 ? (
          <p className="text-sm text-ink-muted">{t.noPayments}</p>
        ) : (
          <Table head={[t.paidOn, t.amount, t.method, t.reference, t.coversUntil]}>
            {payments.map((p) => (
              <tr key={p.id}>
                <Td>{formatDate(p.paidOn)}</Td>
                <Td className="font-semibold">{formatMoney(p.amount)}</Td>
                <Td>{en.admin.method[p.method]}</Td>
                <Td className="text-xs">{p.reference ?? en.common.none}</Td>
                <Td>{formatDate(p.coversUntil)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
