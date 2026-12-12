import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { publicConfig } from '@/lib/config';
import './globals.css';

export const metadata: Metadata = {
  title: publicConfig.appName,
  description: `${publicConfig.appName} - development preview`,
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // Browser extensions (e.g. Scribe) add attributes to <html> before React hydrates.
    // This only silences attribute mismatches on <html> itself (one level), not on its children.
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
