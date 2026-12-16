'use client';

import type { ModuleKey, PermissionKey } from '@taxi/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useContext, useEffect } from 'react';
import { Alert, Badge, Button, Loading } from '@/components/ui';
import { post, resetCsrf } from '@/lib/api-client';
import { publicConfig } from '@/lib/config';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage;

/** GET /auth/me */
export interface MeProfile {
  user: { id: string; name: string; email: string; mobile: string | null; emailVerified: boolean };
  tenant: { id: string; slug: string; name: string };
  roles: { key: string; name: string }[];
  permissions: PermissionKey[];
  modules: ModuleKey[];
}

interface ManageContextValue {
  me: MeProfile;
  can: (permission: PermissionKey) => boolean;
  hasModule: (module: ModuleKey) => boolean;
}

const ManageContext = createContext<ManageContextValue | null>(null);

/** The logged-in company user (inside /manage only). */
export function useManage(): ManageContextValue {
  const value = useContext(ManageContext);
  if (!value) throw new Error('useManage() outside the company dashboard');
  return value;
}

type NavItem = { href: string; label: string; permission?: PermissionKey; module?: ModuleKey };

const NAV: NavItem[] = [
  { href: '/manage', label: t.nav.dashboard, permission: 'dashboard.read' },
  { href: '/manage/profile', label: t.nav.profile, permission: 'company.read' },
  { href: '/manage/branding', label: t.nav.branding, permission: 'branding.update' },
  { href: '/manage/website', label: t.nav.website, permission: 'company.read' },
  { href: '/manage/pages', label: t.nav.pages, permission: 'pages.manage' },
  { href: '/manage/booking', label: t.nav.booking, permission: 'settings.read' },
  { href: '/manage/staff', label: t.nav.staff, permission: 'staff.read' },
  { href: '/manage/roles', label: t.nav.roles, permission: 'staff.read' },
  {
    href: '/manage/customers',
    label: t.nav.customers,
    permission: 'customer.read',
    module: 'customers',
  },
  { href: '/manage/vehicles', label: t.nav.vehicles, permission: 'fleet.read', module: 'fleet' },
  {
    href: '/manage/categories',
    label: t.nav.categories,
    permission: 'fleet.read',
    module: 'fleet',
  },
  { href: '/manage/expiring', label: t.nav.expiring, permission: 'fleet.read', module: 'fleet' },
  { href: '/manage/drivers', label: t.nav.drivers, permission: 'driver.read', module: 'fleet' },
  { href: '/manage/pricing', label: t.nav.pricing, permission: 'pricing.read', module: 'pricing' },
  { href: '/manage/routes', label: t.nav.routes, permission: 'route.read', module: 'pricing' },
  { href: '/manage/tax', label: t.nav.tax, permission: 'pricing.read', module: 'pricing' },
  {
    href: '/manage/fare-calculator',
    label: t.nav.calculator,
    permission: 'quote.create',
    module: 'bookings',
  },
  { href: '/manage/plan', label: t.nav.plan, permission: 'subscription.read' },
  { href: '/manage/audit', label: t.nav.audit, permission: 'audit.read', module: 'audit' },
  { href: '/manage/account', label: t.nav.account },
];

/**
 * Company dashboard frame on the company's own address (bareilly.localhost:3000/manage, ADR-0015 §12).
 * Not logged in → /login. Navigation follows the user's permissions and the plan; the API still checks
 * every request (this is only what the screen shows).
 */
export function ManageShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const me = useApi<MeProfile>('/auth/me');
  const unauthenticated = me.error?.status === 401;
  // A driver has no back office: their place is the driver area (ADR-0016 §7).
  const isDriverOnly =
    !!me.data &&
    !me.data.permissions.includes('dashboard.read') &&
    me.data.permissions.includes('driver_portal.access');

  useEffect(() => {
    if (unauthenticated) router.replace('/login');
    else if (isDriverOnly) router.replace('/driver');
  }, [unauthenticated, isDriverOnly, router]);

  if (!me.data) {
    if (me.error && !unauthenticated) {
      return (
        <main className="mx-auto max-w-lg p-8">
          <Alert tone="danger">{me.error.message}</Alert>
          <Button className="mt-4" onClick={me.reload}>
            {en.common.retry}
          </Button>
        </main>
      );
    }
    return <Loading label={en.common.loading} />;
  }

  const profile = me.data;
  const permissions = new Set(profile.permissions);
  const modules = new Set(profile.modules);
  const value: ManageContextValue = {
    me: profile,
    can: (permission) => permissions.has(permission),
    hasModule: (module) => modules.has(module),
  };

  async function logout() {
    await post('/auth/logout').catch(() => undefined);
    resetCsrf();
    router.replace('/login');
  }

  const backOffice = permissions.has('dashboard.read');
  const items = NAV.filter((item) => !item.permission || permissions.has(item.permission));

  return (
    <ManageContext.Provider value={value}>
      <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
        <aside className="flex flex-col gap-6 bg-ink px-4 py-6 text-white md:min-h-dvh">
          <div>
            <p className="text-lg font-bold">{profile.tenant.name}</p>
            <p className="text-xs tracking-wide text-white/60 uppercase">{t.brand}</p>
          </div>
          <nav aria-label={t.brand} className="flex flex-wrap gap-1 md:flex-col">
            {items.map((item) => {
              const active =
                item.href === '/manage' ? path === '/manage' : path.startsWith(item.href);
              const off = item.module !== undefined && !modules.has(item.module);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-white ${
                    active ? 'bg-white/15 text-white' : 'text-white/75 hover:bg-white/10'
                  }`}
                >
                  <span>{item.label}</span>
                  {off && (
                    <span className="text-[10px] text-white/60 uppercase">{t.notInPlan}</span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="mt-auto space-y-2 border-t border-white/15 pt-4 text-sm">
            <p className="font-medium">{profile.user.name}</p>
            <p className="truncate text-xs text-white/60">{profile.user.email}</p>
            <button
              type="button"
              onClick={() => void logout()}
              className="text-sm font-semibold text-white underline underline-offset-4"
            >
              {t.nav.logout}
            </button>
            <p className="pt-2 text-[11px] text-white/40">{publicConfig.appName}</p>
          </div>
        </aside>
        <main className="min-w-0 px-4 py-6 sm:px-8">
          {backOffice ? children : <Alert tone="warn">{en.auth.login.noDashboard}</Alert>}
        </main>
      </div>
    </ManageContext.Provider>
  );
}

/** Shows the page only if the user has the permission and the plan has the module. */
export function Needs({
  permission,
  module,
  children,
}: {
  permission?: PermissionKey;
  module?: ModuleKey;
  children: ReactNode;
}) {
  const { can, hasModule } = useManage();
  if (permission && !can(permission)) return <Alert tone="warn">{t.noPermission}</Alert>;
  if (module && !hasModule(module)) {
    return (
      <Alert tone="warn">
        <Badge tone="warn">{t.notInPlan}</Badge> {t.notInPlanHint}
      </Alert>
    );
  }
  return children;
}
