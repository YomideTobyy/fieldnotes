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
  earliest = false,
  children,
}: {
  undoUntil: string;
  /** null: the email with the undo link has not been sent yet; the 24 hours start when it is. */
  lockFrom: string | null;
  open: boolean;
  /** lockFrom is the earliest possible time, not the exact one (right after the change). */
  earliest?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(openAtFirst);
  useEffect(() => {
    if (open || !lockFrom) return;
    const timer = setTimeout(() => setOpen(true), Math.max(0, Date.parse(lockFrom) - Date.now()));
    return () => clearTimeout(timer);
  }, [open, lockFrom]);

  if (!lockFrom) return <p>{t('emailChange.lockNotSent', { until: t.when(undoUntil) })}</p>;
  // So late that the undo ends by itself first: there is nothing to lock.
  if (lockFrom >= undoUntil) return <p>{t('emailChange.undoPossible', { until: t.when(undoUntil) })}</p>;
  return (
    <>
      <p>{t('emailChange.undoPossible', { until: t.when(undoUntil) })}</p>
      {open ? (
        <>
          <p>{t('emailChange.lockHint')}</p>
          {children}
        </>
      ) : (
        <>
          <p>
            <strong>{t('emailChange.lockFrom', { from: t.when(lockFrom) })}</strong>
            {earliest && ` ${t('emailChange.lockMayBeLater')}`}
          </p>
          <p>{t('emailChange.lockLater')}</p>
        </>
      )}
    </>
  );
}
