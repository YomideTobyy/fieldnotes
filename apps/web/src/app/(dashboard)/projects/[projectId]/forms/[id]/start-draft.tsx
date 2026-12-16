'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { startDraftAction } from '../actions';
import { useT } from '../../../../../../i18n/client';

/** Starts a new draft, a copy of the latest version, to change the form. */
export function StartDraftButton({ projectId, formId }: { projectId: string; formId: string }) {
  const t = useT();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="toolbar">
      <button
        className="button"
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await startDraftAction(projectId, formId);
            if (result.ok) router.refresh();
            else if ('message' in result) setError(result.message);
          })
        }
      >
        {pending ? t('forms.starting') : t('forms.changeThisFormNewDraft')}
      </button>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
