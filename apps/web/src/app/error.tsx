'use client';

import { useT } from '../i18n/client';

// Shown when a page fails to render, most often because the API or Redis is
// not running. (Error pages must run in the browser, hence 'use client'.)

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  const t = useT();
  return (
    <main className="login">
      <div className="card">
        <h1>{t('common.somethingWentWrong')}</h1>
        <p className="muted">
          {t('common.dashboardCouldNotLoadThis')}
        </p>
        <button className="button" type="button" onClick={() => reset()}>
          {t('common.tryAgain')}
        </button>
      </div>
    </main>
  );
}
