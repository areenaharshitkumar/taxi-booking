import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { publicConfig } from '@/lib/config';
import { en } from '@/messages/en';

export const metadata: Metadata = {
  title: `${en.driverArea.brand} · ${publicConfig.appName}`,
  robots: { index: false, follow: false },
};

/** The driver area on the company's own address (<company>.<domain>/driver, ADR-0016 §7). */
export default function DriverLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-surface-sunken">{children}</div>;
}
