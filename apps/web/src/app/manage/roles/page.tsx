'use client';

import type { ModuleKey, PermissionKey, RoleView } from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { SaveForm } from '@/components/manage/form';
import { Needs, useManage } from '@/components/manage/manage-shell';
import { Alert, Badge, Card, Loading, PageHeader } from '@/components/ui';
import { put } from '@/lib/api-client';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.roles;

function RoleCard({ role, onSaved }: { role: RoleView; onSaved: (role: RoleView) => void }) {
  const { can } = useManage();
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const [granted, setGranted] = useState(
    () => new Set(role.permissions.filter((p) => p.granted).map((p) => p.key)),
  );
  const editable = role.editable && can('roles.manage');
  const byModule = new Map<string, RoleView['permissions']>();
  for (const permission of role.permissions) {
    byModule.set(permission.module, [...(byModule.get(permission.module) ?? []), permission]);
  }

  function toggle(key: PermissionKey, on: boolean) {
    setGranted((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function submit() {
    setSaved(false);
    const result = await action.run(() =>
      put<RoleView>(`/roles/${role.id}/permissions`, { permissions: [...granted] }),
    );
    if (result) {
      setSaved(true);
      onSaved(result);
    }
  }

  return (
    <Card title={`${role.name} · ${t.members(role.members)}`}>
      {!role.editable ? (
        <p className="text-sm text-ink-muted">{t.ownerRole}</p>
      ) : (
        <SaveForm
          onSubmit={() => void submit()}
          error={action.error}
          busy={action.busy}
          saved={saved}
          disabled={!editable}
          submitLabel={t.save}
        >
          <div className="grid gap-4 md:grid-cols-2">
            {[...byModule.entries()].map(([module, permissions]) => (
              <fieldset key={module} className="space-y-1 rounded-lg border border-line p-3">
                <legend className="px-1 text-sm font-semibold">
                  {en.manage.modules[module as ModuleKey]}
                </legend>
                {permissions.map((p) => (
                  <label key={p.key} className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={granted.has(p.key)}
                      disabled={!p.canGrant && !granted.has(p.key)}
                      onChange={(e) => toggle(p.key, e.target.checked)}
                    />
                    <span>
                      {p.description}{' '}
                      {!p.inPlan && <Badge tone="warn">{en.manage.notInPlan}</Badge>}
                      {p.inPlan && !p.canGrant && <Badge>{t.ownerOnly}</Badge>}
                    </span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </SaveForm>
      )}
    </Card>
  );
}

/** FR-AUTH-11 / Q-P6-2: the Owner switches permissions of the three staff roles, never beyond the plan. */
export default function RolesPage() {
  const roles = useApi<RoleView[]>('/roles');

  function replace(updated: RoleView) {
    if (roles.data) roles.setData(roles.data.map((r) => (r.id === updated.id ? updated : r)));
  }

  return (
    <Needs permission="staff.read">
      <PageHeader title={t.title} intro={t.intro} />
      <ErrorNote error={roles.error} />
      {!roles.data ? (
        <Loading label={en.common.loading} />
      ) : (
        <div className="grid max-w-5xl gap-6">
          {roles.data.length === 0 && <Alert tone="warn">{en.common.notFound}</Alert>}
          {roles.data.map((role) => (
            <RoleCard
              key={`${role.id}:${role.permissions.filter((p) => p.granted).length}`}
              role={role}
              onSaved={replace}
            />
          ))}
        </div>
      )}
    </Needs>
  );
}
