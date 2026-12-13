import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { publicConfig } from '@/lib/config';
import { en } from '@/messages/en';

export const metadata: Metadata = {
  title: `${en.admin.brand} · ${publicConfig.appName}`,
  robots: { index: false, follow: false },
};

/** Super Admin panel (admin.<domain>, ADR-0014 §9). proxy.ts sends the admin host here. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return children;
}
