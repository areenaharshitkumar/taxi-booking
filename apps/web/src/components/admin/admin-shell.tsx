'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useContext, useEffect } from 'react';
import { Alert, Button, Loading } from '@/components/ui';
import { post, resetCsrf } from '@/lib/api-client';
import { publicConfig } from '@/lib/config';
import { useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin;

export interface AdminProfile {
  id: string;
  name: string;
  email: string;
  twoStepEnabled: boolean;
  recoveryCodesLeft: number;
}

const AdminContext = createContext<AdminProfile | null>(null);

/** The logged-in Super Admin (inside the panel layout only). */
export function useAdmin(): AdminProfile {
  const admin = useContext(AdminContext);
  if (!admin) throw new Error('useAdmin() outside the admin panel');
  return admin;
}

const NAV = [
  ['/', t.nav.dashboard],
  ['/companies', t.nav.companies],
  ['/plans', t.nav.plans],
  ['/subscriptions', t.nav.subscriptions],
  ['/features', t.nav.features],
  ['/audit', t.nav.audit],
  ['/settings', t.nav.settings],
] as const;

/** Page path as the browser shows it (the panel lives under /admin inside Next.js). */
const browserPath = (pathname: string) => pathname.replace(/^\/admin(?=\/|$)/, '') || '/';

/** Checks the session, then shows the navigation around the page. Not logged in → /login. */
export function AdminShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = browserPath(usePathname());
  const me = useApi<AdminProfile>('/platform/auth/me');
  const unauthenticated = me.error?.status === 401;

  useEffect(() => {
    if (unauthenticated) router.replace('/login');
  }, [unauthenticated, router]);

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

  async function logout() {
    await post('/platform/auth/logout').catch(() => undefined);
    resetCsrf();
    router.replace('/login');
  }

  return (
    <AdminContext.Provider value={me.data}>
      <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
        <aside className="flex flex-col gap-6 bg-ink px-4 py-6 text-white md:min-h-dvh">
          <div>
            <p className="text-lg font-bold">{publicConfig.appName}</p>
            <p className="text-xs tracking-wide text-white/60 uppercase">{t.brand}</p>
          </div>
          <nav aria-label={t.brand} className="flex flex-wrap gap-1 md:flex-col">
            {NAV.map(([href, label]) => {
              const active = href === '/' ? path === '/' : path.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-white ${
                    active ? 'bg-white/15 text-white' : 'text-white/75 hover:bg-white/10'
                  }`}
                >
                  {label}
                </Link>
              );
            })}
          </nav>
          <div className="mt-auto space-y-2 border-t border-white/15 pt-4 text-sm">
            <p className="font-medium">{me.data.name}</p>
            <p className="truncate text-xs text-white/60">{me.data.email}</p>
            <button
              type="button"
              onClick={() => void logout()}
              className="text-sm font-semibold text-white underline underline-offset-4"
            >
              {t.nav.logout}
            </button>
          </div>
        </aside>
        <main className="min-w-0 px-4 py-6 sm:px-8">{children}</main>
      </div>
    </AdminContext.Provider>
  );
}
