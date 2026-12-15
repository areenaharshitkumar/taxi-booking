'use client';

import { type FormEvent, type ReactNode, useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { Alert, Button } from '@/components/ui';
import type { ApiError } from '@/lib/api-client';
import { en } from '@/messages/en';

/** Text-box state for a form: `bind("name")` gives id, value and onChange for a TextInput. */
export function useFields<T extends Record<string, string>>(initial: T) {
  const [form, setForm] = useState(initial);
  const bind = (key: keyof T & string) => ({
    id: key,
    name: key,
    value: form[key],
    onChange: (e: { target: { value: string } }) =>
      setForm((current) => ({ ...current, [key]: e.target.value })),
  });
  return { form, setForm, bind };
}

/** A form with the API error above it, a submit button and a "Saved." note. */
export function SaveForm({
  onSubmit,
  error,
  busy,
  saved,
  disabled,
  submitLabel = en.common.save,
  children,
  className = 'space-y-4',
}: {
  onSubmit: () => void;
  error: ApiError | undefined;
  busy: boolean;
  saved?: boolean;
  disabled?: boolean;
  submitLabel?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <form
      className={className}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <ErrorNote error={error} />
      <fieldset disabled={disabled} className="contents">
        {children}
      </fieldset>
      {!disabled && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? en.common.saving : submitLabel}
          </Button>
          {saved && !busy && !error && <Alert tone="ok">{en.manage.saved}</Alert>}
        </div>
      )}
    </form>
  );
}

/** Field errors of a VALIDATION_FAILED answer, by field name. */
export const fieldErrorsOf = (error: ApiError | undefined): Record<string, string> =>
  error?.fieldErrors() ?? {};
