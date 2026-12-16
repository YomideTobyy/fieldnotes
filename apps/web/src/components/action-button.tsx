'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

type Result = { ok: true } | { ok: false; message: string } | { ok: false; sessionEnded: true };

/**
 * A button that runs a server action, then reloads the page's data, showing
 * the server's message if it refuses. (Actions that redirect, e.g. to the new
 * analysis, simply navigate away.)
 */
export function ActionButton({
  label,
  busyLabel,
  run,
  confirmText,
  secondary,
  disabled,
}: {
  label: string;
  busyLabel: string;
  run: () => Promise<Result>;
  confirmText?: string;
  secondary?: boolean;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <span className="action">
      <button
        type="button"
        className={secondary ? 'button secondary' : 'button'}
        disabled={pending || disabled}
        onClick={() => {
          if (confirmText && !window.confirm(confirmText)) return;
          setError(null);
          startTransition(async () => {
            const result = await run();
            if (result.ok) router.refresh();
            else if ('message' in result) setError(result.message);
          });
        }}
      >
        {pending ? busyLabel : label}
      </button>
      {error && (
        <span className="notice error inline-notice" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
