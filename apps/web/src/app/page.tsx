import { ApiStatus } from '@/components/api-status';
import { publicConfig } from '@/lib/config';
import { en } from '@/messages/en';

const t = en.home;
const apiDocsUrl = `${new URL(publicConfig.apiUrl).origin}/api/docs`;
const showDevLinks = process.env.NODE_ENV !== 'production';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 px-5 py-12">
      <p className="w-fit rounded-full bg-brand px-3 py-1 text-xs font-semibold tracking-wide text-brand-ink uppercase">
        {t.badge}
      </p>
      <div className="space-y-3">
        <h1 className="text-3xl font-bold sm:text-4xl">{publicConfig.appName}</h1>
        <p className="text-lg font-medium">{t.title}</p>
        <p className="text-ink-muted">{t.subtitle}</p>
      </div>

      <ApiStatus apiUrl={publicConfig.apiUrl} />

      {showDevLinks && (
        <a
          href={apiDocsUrl}
          className="w-fit font-medium text-brand underline underline-offset-4 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand"
        >
          {t.apiDocsLink}
        </a>
      )}
    </main>
  );
}
