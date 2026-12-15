'use client';

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { Alert, Button, Card, Field, TextInput } from '@/components/ui';
import { post } from '@/lib/api-client';
import { useAction } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.auth.forgot;

/** Asks for a password reset link. The answer is the same whether or not the account exists. */
export default function ForgotPasswordPage() {
  const action = useAction();
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() =>
      post<{ message: string }>('/auth/forgot-password', { email }),
    );
    if (result) setMessage(result.message);
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-5 py-12">
      <h1 className="text-2xl font-bold">{t.title}</h1>
      <Card>
        {message ? (
          <Alert tone="ok">{message}</Alert>
        ) : (
          <form className="space-y-4" onSubmit={(e) => void submit(e)}>
            <p className="text-sm text-ink-muted">{t.intro}</p>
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
            <Button type="submit" disabled={action.busy} className="w-full">
              {t.submit}
            </Button>
          </form>
        )}
        <p className="mt-4 text-center text-sm">
          <Link href="/login" className="text-brand underline underline-offset-4">
            {t.back}
          </Link>
        </p>
      </Card>
    </main>
  );
}
