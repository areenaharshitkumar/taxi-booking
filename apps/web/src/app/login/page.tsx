'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { Alert, Button, Card, Field, Loading, TextInput } from '@/components/ui';
import { get, post, resetCsrf } from '@/lib/api-client';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.auth.login;

/** Staff, Owner and driver login on the company's own address (bareilly.localhost:3000/login). */
export default function LoginPage() {
  const router = useRouter();
  const site = useApi<{ name: string }>('/tenant/public-profile');
  const action = useAction();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() => post('/auth/login', { email, password }));
    setPassword('');
    if (result !== undefined) {
      resetCsrf();
      // Drivers go to the driver area, everybody else to the company dashboard (ADR-0016 §7).
      const me = await get<{ permissions: string[] }>('/auth/me').catch(() => null);
      const driverOnly =
        me !== null &&
        !me.permissions.includes('dashboard.read') &&
        me.permissions.includes('driver_portal.access');
      router.replace(driverOnly ? '/driver' : '/manage');
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-5 py-12">
      <div>
        <h1 className="text-2xl font-bold">{t.title}</h1>
        {site.data && <p className="text-sm text-ink-muted">{t.intro(site.data.name)}</p>}
      </div>
      <Card>
        {site.error ? (
          <Alert tone="warn">
            {site.error.status === 404 ? t.unknownCompany : site.error.message}
          </Alert>
        ) : !site.data ? (
          <Loading label={en.common.loading} />
        ) : (
          <form className="space-y-4" onSubmit={(e) => void submit(e)}>
            <ErrorNote error={action.error} />
            <Field label={t.email} htmlFor="email">
              <TextInput
                id="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label={t.password} htmlFor="password">
              <TextInput
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={action.busy} className="w-full">
              {action.busy ? en.common.loading : t.submit}
            </Button>
            <p className="text-center text-sm">
              <Link href="/forgot-password" className="text-brand underline underline-offset-4">
                {t.forgot}
              </Link>
            </p>
          </form>
        )}
      </Card>
    </main>
  );
}
