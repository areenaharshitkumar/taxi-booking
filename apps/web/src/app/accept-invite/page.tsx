'use client';

import Link from 'next/link';
import { type FormEvent, useState, useSyncExternalStore } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { Alert, Button, Card, Field, TextInput } from '@/components/ui';
import { post } from '@/lib/api-client';
import { useAction } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.acceptInvite;

/** The token is in the "#token=..." part of the link: never sent to any server log. */
const readToken = () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};

/**
 * A company's invited user (e.g. the new Owner created by the Super Admin) chooses a password.
 * Runs on the company's own address (sharma.localhost:3000/accept-invite), so the API knows the company.
 */
export default function AcceptInvitePage() {
  const token = useSyncExternalStore(subscribe, readToken, () => '');
  const action = useAction();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMismatch(password !== repeat);
    if (password !== repeat) return;
    if ((await action.run(() => post('/auth/accept-invite', { token, password }))) !== undefined) {
      setDone(true);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-5 py-12">
      <h1 className="text-2xl font-bold">{t.title}</h1>
      <Card>
        {done ? (
          <div className="space-y-2">
            <Alert tone="ok">{t.done}</Alert>
            <p className="text-sm text-ink-muted">{t.doneNext}</p>
            <Link href="/login" className="text-sm text-brand underline underline-offset-4">
              {t.toLogin}
            </Link>
          </div>
        ) : !token ? (
          <Alert tone="warn">{t.missingToken}</Alert>
        ) : (
          <form className="space-y-4" onSubmit={(e) => void submit(e)}>
            <p className="text-sm text-ink-muted">{t.intro}</p>
            <ErrorNote error={action.error} />
            <Field label={t.password} htmlFor="password" hint={t.passwordHint}>
              <TextInput
                id="password"
                type="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Field label={t.confirm} htmlFor="repeat" error={mismatch ? t.mismatch : undefined}>
              <TextInput
                id="repeat"
                type="password"
                autoComplete="new-password"
                required
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={action.busy} className="w-full">
              {action.busy ? en.common.saving : t.submit}
            </Button>
          </form>
        )}
      </Card>
    </main>
  );
}
