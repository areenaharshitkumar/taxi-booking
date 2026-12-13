'use client';

import {
  type EffectiveAccess,
  FEATURE_FLAGS,
  type FeatureFlagKey,
  MODULES,
  type ModuleKey,
  PLAN_LIMIT_KEYS,
  type PlanLimitKey,
} from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote, numberOrNull } from '@/components/admin/bits';
import { Badge, Button, Card, Field, Loading, Table, Td, TextInput } from '@/components/ui';
import { del, put } from '@/lib/api-client';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.access;

interface AccessView {
  effective: EffectiveAccess;
  overrides: {
    limits: { limitKey: PlanLimitKey; maxValue: number | null }[];
  };
}

const SOURCE: Record<string, [string, 'brand' | 'ok' | 'warn' | 'neutral']> = {
  core: [t.core, 'brand'],
  plan: [t.fromPlan, 'ok'],
  override: [t.override, 'warn'],
  none: [t.off, 'neutral'],
};

/** FR-SA-04 / FR-SA-07: this company's modules, limits and service switches, with overrides. */
export function AccessTab({ tenantId }: { tenantId: string }) {
  const base = `/platform/tenants/${tenantId}`;
  const access = useApi<AccessView>(`${base}/access`);
  const action = useAction();
  const [reason, setReason] = useState('');
  const [limits, setLimits] = useState<Partial<Record<PlanLimitKey, string>>>({});

  const apply = (fn: () => Promise<AccessView>) => async () => {
    const updated = await action.run(fn);
    if (updated) access.setData(updated);
  };

  if (access.error) return <ErrorNote error={access.error} />;
  if (!access.data) return <Loading label={en.common.loading} />;
  const { effective, overrides } = access.data;

  return (
    <div className="space-y-6">
      <Card>
        <Field label={t.reasonPrompt} htmlFor="overrideReason" hint={en.common.reasonHint}>
          <TextInput
            id="overrideReason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Pilot customer, agreed by phone"
          />
        </Field>
        <div className="mt-3">
          <ErrorNote error={action.error} />
        </div>
      </Card>

      <Card title={t.modules}>
        <Table head={[t.modules, en.admin.companies.status, '']}>
          {(Object.keys(MODULES) as ModuleKey[]).map((key) => {
            const state = effective.modules[key];
            const [label, tone] = SOURCE[state.source]!;
            return (
              <tr key={key}>
                <Td>
                  <p className="font-semibold">{key}</p>
                  <p className="text-xs text-ink-muted">{MODULES[key]}</p>
                </Td>
                <Td>
                  <Badge tone={state.enabled ? tone : 'neutral'}>
                    {state.enabled ? '✓ ' : '✗ '}
                    {label}
                  </Badge>
                </Td>
                <Td className="text-right">
                  {state.source === 'core' ? null : state.source === 'override' ? (
                    <Button
                      variant="ghost"
                      disabled={action.busy}
                      onClick={() => void apply(() => del(`${base}/modules/${key}`))()}
                    >
                      {t.reset}
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      disabled={action.busy}
                      onClick={() =>
                        void apply(() =>
                          put(`${base}/modules/${key}`, { enabled: !state.enabled, reason }),
                        )()
                      }
                    >
                      {state.enabled ? t.removeModule : t.add}
                    </Button>
                  )}
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>

      <Card title={t.limits}>
        <p className="mb-3 text-sm text-ink-muted">{t.limitsLater}</p>
        <Table head={[t.limits, t.setLimit, '']}>
          {PLAN_LIMIT_KEYS.map((key) => {
            const limit = effective.limits[key];
            const hasOverride = overrides.limits.some((o) => o.limitKey === key);
            return (
              <tr key={key}>
                <Td>
                  <p className="font-semibold">{en.admin.limit[key]}</p>
                  <p className="text-xs text-ink-muted">
                    {limit.max === null ? en.common.unlimited : limit.max} ·{' '}
                    {limit.source === 'override' ? t.override : t.fromPlan}
                  </p>
                </Td>
                <Td>
                  <div className="w-32">
                    <TextInput
                      aria-label={`${t.setLimit}: ${en.admin.limit[key]}`}
                      type="number"
                      min={0}
                      placeholder={en.common.unlimited}
                      value={limits[key] ?? ''}
                      onChange={(e) => setLimits((l) => ({ ...l, [key]: e.target.value }))}
                    />
                  </div>
                </Td>
                <Td className="space-x-2 text-right whitespace-nowrap">
                  <Button
                    variant="secondary"
                    disabled={action.busy}
                    onClick={() =>
                      void apply(() =>
                        put(`${base}/limits/${key}`, {
                          maxValue: numberOrNull(limits[key] ?? ''),
                          reason,
                        }),
                      )()
                    }
                  >
                    {t.setLimit}
                  </Button>
                  {hasOverride && (
                    <Button
                      variant="ghost"
                      disabled={action.busy}
                      onClick={() => void apply(() => del(`${base}/limits/${key}`))()}
                    >
                      {t.reset}
                    </Button>
                  )}
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>

      <Card title={t.features}>
        <Table head={[t.features, en.admin.companies.status, '']}>
          {(Object.keys(FEATURE_FLAGS) as FeatureFlagKey[]).map((key) => {
            const feature = effective.features[key];
            return (
              <tr key={key}>
                <Td>{FEATURE_FLAGS[key]}</Td>
                <Td>
                  {feature.override === false ? (
                    <Badge tone="warn">{t.switchOff}</Badge>
                  ) : feature.enabled ? (
                    <Badge tone="ok">{en.admin.features.enabled}</Badge>
                  ) : (
                    <Badge>{t.platformOff}</Badge>
                  )}
                </Td>
                <Td className="text-right">
                  {feature.override === null ? (
                    <Button
                      variant="secondary"
                      disabled={action.busy}
                      onClick={() =>
                        void apply(() =>
                          put(`${base}/features/${key}`, { enabled: false, reason }),
                        )()
                      }
                    >
                      {t.switchOff}
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      disabled={action.busy}
                      onClick={() => void apply(() => del(`${base}/features/${key}`))()}
                    >
                      {t.followPlatform}
                    </Button>
                  )}
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </div>
  );
}
