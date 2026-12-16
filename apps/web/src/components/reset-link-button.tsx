'use client';

import { useState, useTransition } from 'react';
import { useT } from '../i18n/client';

export type ResetLinkResult = { ok: true; url: string; expiresAt: string } | { ok: false; message: string };

/**
 * "Make a reset link" (Phase 9). The link is shown once, here: copy it and
 * send it to the person yourself (for example by WhatsApp). It works once,
 * for 24 hours; making a new one stops the old one.
 */
export function ResetLinkButton({ who, run }: { who: string; run: () => Promise<ResetLinkResult> }) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ResetLinkResult | null>(null);
  const [copied, setCopied] = useState(false);

  const make = () => {
    if (!window.confirm(t('team.makeOneTimeLinkWho', { who }))) {
      return;
    }
    setCopied(false);
    startTransition(async () => setResult(await run()));
  };

  return (
    <div className="reset-link">
      <button className="button secondary" type="button" onClick={make} disabled={pending}>
        {pending ? t('team.makingLink') : t('team.resetLink')}
      </button>
      {result && !result.ok && (
        <p className="notice error inline-notice" role="alert">
          {result.message}
        </p>
      )}
      {result?.ok && (
        <div className="notice info" role="status" data-testid="reset-link">
          <label htmlFor={`link-${who}`}>{t('team.passwordResetLinkWho', { who })}</label>
          <div className="with-button">
            <input id={`link-${who}`} className="mono" readOnly value={result.url} onFocus={(e) => e.currentTarget.select()} />
            <button
              className="button secondary"
              type="button"
              onClick={() => void navigator.clipboard?.writeText(result.url).then(() => setCopied(true))}
            >
              {copied ? t('team.copied') : t('team.copy')}
            </button>
          </div>
          <p className="muted">
            {t('team.shownOnlyNowSendWho', { who, value: t.when(result.expiresAt) })}
          </p>
        </div>
      )}
    </div>
  );
}
