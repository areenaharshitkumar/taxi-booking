'use client';

import { PAGE_BODY_MAX, type PageSlugKey, type PageView } from '@taxi/shared';
import { useState } from 'react';
import { ErrorNote } from '@/components/admin/bits';
import { fieldErrorsOf, SaveForm, useFields } from '@/components/manage/form';
import { Needs } from '@/components/manage/manage-shell';
import {
  Badge,
  Button,
  Card,
  Field,
  Loading,
  PageHeader,
  TextArea,
  TextInput,
} from '@/components/ui';
import { post, put } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';
import { useAction, useApi } from '@/lib/use-api';
import { en } from '@/messages/en';

const t = en.manage.pages;

function PageEditor({ page, onChanged }: { page: PageView; onChanged: (page: PageView) => void }) {
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const { form, bind } = useFields({ title: page.title, body: page.body });
  const errors = fieldErrorsOf(action.error);
  const path = `/tenant/pages/${page.slug.toLowerCase()}`;

  async function run(call: () => Promise<PageView>) {
    setSaved(false);
    const result = await action.run(call);
    if (result) {
      setSaved(true);
      onChanged(result);
    }
  }

  return (
    <Card
      title={t.slugs[page.slug]}
      actions={
        page.reviewedAt ? (
          <Badge tone="ok">{t.reviewedLabel(formatDateTime(page.reviewedAt))}</Badge>
        ) : (
          <Badge tone="warn">{t.templateLabel}</Badge>
        )
      }
    >
      {!page.saved && <p className="mb-3 text-sm text-ink-muted">{t.notSaved}</p>}
      <SaveForm
        onSubmit={() => void run(() => put<PageView>(path, form))}
        error={action.error}
        busy={action.busy}
        saved={saved}
      >
        <Field label={t.pageTitle} htmlFor="title" error={errors.title}>
          <TextInput required maxLength={100} {...bind('title')} />
        </Field>
        <Field label={t.body} htmlFor="body" hint={t.bodyHint} error={errors.body}>
          <TextArea
            rows={18}
            maxLength={PAGE_BODY_MAX}
            className="font-mono text-xs"
            {...bind('body')}
          />
        </Field>
      </SaveForm>
      <div className="mt-4 flex flex-wrap gap-3 border-t border-line pt-4">
        <Button
          variant="secondary"
          disabled={action.busy}
          onClick={() =>
            void run(() => post<PageView>(`${path}/reviewed`, { reviewed: !page.reviewedAt }))
          }
        >
          {page.reviewedAt ? t.unmarkReviewed : t.markReviewed}
        </Button>
        {page.saved && (
          <Button
            variant="ghost"
            disabled={action.busy}
            onClick={() => void run(() => post<PageView>(`${path}/reset`))}
          >
            {t.reset}
          </Button>
        )}
      </div>
    </Card>
  );
}

/** FR-OWN-03 / Q-P6-3: Terms, Privacy, Cancellation and About pages, from templates. */
export default function PagesPage() {
  const pages = useApi<PageView[]>('/tenant/pages');
  const [selected, setSelected] = useState<PageSlugKey>('TERMS');
  const page = pages.data?.find((p) => p.slug === selected);

  function replace(updated: PageView) {
    if (pages.data) pages.setData(pages.data.map((p) => (p.slug === updated.slug ? updated : p)));
  }

  return (
    <Needs permission="pages.manage">
      <PageHeader title={t.title} intro={t.intro} />
      <ErrorNote error={pages.error} />
      {!pages.data || !page ? (
        <Loading label={en.common.loading} />
      ) : (
        <div className="grid max-w-4xl gap-6">
          <div role="tablist" className="flex flex-wrap gap-2">
            {pages.data.map((p) => (
              <Button
                key={p.slug}
                role="tab"
                aria-selected={p.slug === selected}
                variant={p.slug === selected ? 'primary' : 'secondary'}
                onClick={() => setSelected(p.slug)}
              >
                {t.slugs[p.slug]} {p.reviewedAt ? '✓' : ''}
              </Button>
            ))}
          </div>
          <PageEditor
            key={`${page.slug}:${page.updatedAt ?? 'template'}:${page.body.length}`}
            page={page}
            onChanged={replace}
          />
        </div>
      )}
    </Needs>
  );
}
