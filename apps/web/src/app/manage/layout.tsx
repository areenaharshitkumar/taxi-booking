import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ManageShell } from '@/components/manage/manage-shell';
import { publicConfig } from '@/lib/config';
import { en } from '@/messages/en';

export const metadata: Metadata = {
  title: `${en.manage.brand} · ${publicConfig.appName}`,
  robots: { index: false, follow: false },
};

/** The company dashboard (<company>.<domain>/manage, ADR-0015 §12). */
export default function ManageLayout({ children }: { children: ReactNode }) {
  return <ManageShell>{children}</ManageShell>;
}
