'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { Button, Card, Field, TextInput } from '@/components/ui';
import { post } from '@/lib/api-client';
import { publicConfig } from '@/lib/config';
import { useAction } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.admin.login;

type Step =
  | { kind: 'credentials' }
  | { kind: 'setup'; challengeId: string; secret: string; qr: string }
  | { kind: 'verify'; challengeId: string; recovery: boolean }
  | { kind: 'codes'; codes: string[] };

/** Super Admin login: password, then the mandatory 2-step code (first time: set it up). */
export default function AdminLoginPage() {
  const router = useRouter();
  const action = useAction();
  const [step, setStep] = useState<Step>({ kind: 'credentials' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');

  async function submitCredentials(event: FormEvent) {
    event.preventDefault();
    await action.run(async () => {
      const login = await post<{ challengeId: string; next: 'TOTP_SETUP' | 'TOTP_VERIFY' }>(
        '/platform/auth/login',
        { email, password },
      );
      setPassword('');
      if (login.next === 'TOTP_VERIFY') {
        setStep({ kind: 'verify', challengeId: login.challengeId, recovery: false });
        return;
      }
      const setup = await post<{ secret: string; qrCodeDataUrl: string }>(
        '/platform/auth/totp/setup',
        { challengeId: login.challengeId },
      );
      setStep({
        kind: 'setup',
        challengeId: login.challengeId,
        secret: setup.secret,
        qr: setup.qrCodeDataUrl,
      });
    });
  }

  async function confirmSetup(event: FormEvent, challengeId: string) {
    event.preventDefault();
    const result = await action.run(() =>
      post<{ recoveryCodes: string[] }>('/platform/auth/totp/confirm', { challengeId, code }),
    );
    if (result) setStep({ kind: 'codes', codes: result.recoveryCodes });
  }

  async function verify(event: FormEvent, challengeId: string, recovery: boolean) {
    event.preventDefault();
    const body = recovery ? { challengeId, recoveryCode: code } : { challengeId, code };
    const result = await action.run(() => post('/platform/auth/totp/verify', body));
    if (result !== undefined) router.replace('/');
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-5 py-12">
      <div>
        <p className="text-sm font-semibold tracking-wide text-brand uppercase">
          {publicConfig.appName}
        </p>
        <h1 className="text-2xl font-bold">
          {step.kind === 'credentials'
            ? t.title
            : step.kind === 'setup'
              ? t.setupTitle
              : step.kind === 'verify'
                ? t.verifyTitle
                : t.codesTitle}
        </h1>
      </div>

      <Card>
        <div className="space-y-4">
          <ErrorNote error={action.error} />

          {step.kind === 'credentials' && (
            <form className="space-y-4" onSubmit={(e) => void submitCredentials(e)}>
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
            </form>
          )}

          {step.kind === 'setup' && (
            <form className="space-y-4" onSubmit={(e) => void confirmSetup(e, step.challengeId)}>
              <p className="text-sm text-ink-muted">{t.setupIntro}</p>
              {/* A data: URL made by the API; next/image adds nothing here. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={step.qr} alt="" width={200} height={200} className="mx-auto rounded-lg" />
              <p className="text-xs text-ink-muted">
                {t.setupManual}{' '}
                <code className="rounded bg-surface-sunken px-1 py-0.5 font-mono break-all">
                  {step.secret}
                </code>
              </p>
              <CodeField value={code} onChange={setCode} />
              <Button type="submit" disabled={action.busy} className="w-full">
                {t.confirm}
              </Button>
            </form>
          )}

          {step.kind === 'verify' && (
            <form
              className="space-y-4"
              onSubmit={(e) => void verify(e, step.challengeId, step.recovery)}
            >
              <p className="text-sm text-ink-muted">{t.verifyIntro}</p>
              {step.recovery ? (
                <Field label={t.recoveryCode} htmlFor="recovery">
                  <TextInput
                    id="recovery"
                    autoComplete="off"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </Field>
              ) : (
                <CodeField value={code} onChange={setCode} />
              )}
              <Button type="submit" disabled={action.busy} className="w-full">
                {t.verify}
              </Button>
              <Button
                variant="ghost"
                className="w-full"
                onClick={() => {
                  setCode('');
                  setStep({ ...step, recovery: !step.recovery });
                }}
              >
                {step.recovery ? t.useCode : t.useRecovery}
              </Button>
            </form>
          )}

          {step.kind === 'codes' && (
            <div className="space-y-4">
              <p className="text-sm text-ink-muted">{t.codesIntro}</p>
              <ul className="grid grid-cols-2 gap-2 font-mono text-sm">
                {step.codes.map((recoveryCode) => (
                  <li
                    key={recoveryCode}
                    className="rounded bg-surface-sunken px-2 py-1 text-center"
                  >
                    {recoveryCode}
                  </li>
                ))}
              </ul>
              <Button className="w-full" onClick={() => router.replace('/')}>
                {t.codesDone}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </main>
  );
}

function CodeField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label={t.code} htmlFor="code">
      <TextInput
        id="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]{6,7}"
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}
