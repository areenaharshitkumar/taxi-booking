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
    <html lang="en">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
