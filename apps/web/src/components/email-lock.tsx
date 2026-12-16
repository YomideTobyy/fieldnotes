'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useT } from '../i18n/client';

/**
 * After an email change: until when the previous address can undo it, and from
 * when that can be switched off ("Lock this change now", passed as children).
 * The button appears by itself if the page is still open when the time comes.
 * Only a help: the API checks the time itself, with its own clock.
 */
export function EmailLock({
  undoUntil,
  lockFrom,
  open: openAtFirst,
  children,
}: {
  undoUntil: string;
  /** null: an API from before the waiting time; the button is always there. */
  lockFrom: string | null;
  open: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(openAtFirst);
  useEffect(() => {
    if (open || !lockFrom) return;
    const timer = setTimeout(() => setOpen(true), Math.max(0, Date.parse(lockFrom) - Date.now()));
    return () => clearTimeout(timer);
  }, [open, lockFrom]);

  return (
    <>
      <p>{t('emailChange.undoPossible', { until: t.when(undoUntil) })}</p>
      {open || !lockFrom ? (
        <>
          <p>{t('emailChange.lockHint')}</p>
          {children}
        </>
      ) : (
        <>
          <p>
            <strong>{t('emailChange.lockFrom', { from: t.when(lockFrom) })}</strong>
          </p>
          <p>{t('emailChange.lockLater')}</p>
        </>
      )}
    </>
  );
}
