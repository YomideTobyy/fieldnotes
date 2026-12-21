'use client';

import { MAX_VOID_REASON } from '@fieldnotes/shared';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, useTransition } from 'react';
import { eraseAction, voidAction, type RemovalState } from '../app/(dashboard)/projects/[projectId]/removal-actions';
import { useT } from '../i18n/client';
import { safeNextPath } from '../lib/safe-path';

/**
 * Phase 11b: the small "More" menu on a survey or interview, for research
 * leads: "Void…" and "Erase permanently…", each asking first in a dialog.
 * Built on <details> and <dialog>, so it works with the keyboard (Tab, Enter,
 * Escape closes) and screen readers without extra code.
 */
export function ItemActions({
  projectId,
  kind,
  id,
  name,
  code,
  leaveTo,
}: {
  projectId: string;
  kind: 'SURVEY' | 'INTERVIEW';
  id: string;
  /** What it is, in words ("Interview 2: Livelihoods guide"), for labels. */
  name: string;
  /** What to type to erase it: the participant's code, or the survey's reference. */
  code: { value: string; isParticipant: boolean };
  /** Where to go after voiding or erasing (this page no longer shows it). Absent: stay and refresh. */
  leaveTo?: string;
}) {
  const t = useT();
  const menu = useRef<HTMLDetailsElement>(null);
  const voidDialog = useRef<HTMLDialogElement>(null);
  const eraseDialog = useRef<HTMLDialogElement>(null);
  const open = (dialog: HTMLDialogElement | null) => {
    if (menu.current) menu.current.open = false;
    dialog?.showModal();
  };
  const survey = kind === 'SURVEY';

  return (
    <>
      <details className="item-menu" ref={menu} data-testid="item-menu">
        <summary className="button secondary small" aria-label={t('removal.moreActionsFor', { name })}>
          {t('removal.more')}
        </summary>
        <div className="item-menu-list">
          <button type="button" className="button secondary small" onClick={() => open(voidDialog.current)}>
            {t('removal.voidEllipsis')}
          </button>
          <button type="button" className="button danger small" onClick={() => open(eraseDialog.current)}>
            {t('removal.eraseEllipsis')}
          </button>
        </div>
      </details>
      <VoidDialog dialog={voidDialog} projectId={projectId} kind={kind} id={id} survey={survey} leaveTo={leaveTo} />
      <EraseDialog dialog={eraseDialog} projectId={projectId} kind={kind} id={id} survey={survey} code={code} leaveTo={leaveTo} />
    </>
  );
}

/** After a change: go elsewhere (the page would no longer show it), or show the page again. */
function useDone(leaveTo: string | undefined) {
  const router = useRouter();
  return () => {
    // Only a path on this site (it comes from our own page, but be strict).
    if (leaveTo) router.push(safeNextPath(leaveTo));
    else router.refresh();
  };
}

function VoidDialog({
  dialog,
  projectId,
  kind,
  id,
  survey,
  leaveTo,
}: {
  dialog: React.RefObject<HTMLDialogElement | null>;
  projectId: string;
  kind: 'SURVEY' | 'INTERVIEW';
  id: string;
  survey: boolean;
  leaveTo?: string;
}) {
  const t = useT();
  const done = useDone(leaveTo);
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const [state, setState] = useState<RemovalState | null>(null);
  const [pending, startTransition] = useTransition();
  const close = () => {
    setState(null);
    dialog.current?.close();
  };

  return (
    <dialog ref={dialog} className="confirm-dialog" aria-labelledby={`${reasonId}-title`} data-testid="void-dialog" onClose={() => setState(null)}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            const result = await voidAction(projectId, kind, id, reason);
            setState(result);
            if (result.ok) {
              dialog.current?.close();
              setReason('');
              done();
            }
          });
        }}
      >
        <h2 id={`${reasonId}-title`}>{survey ? t('removal.voidSurveyTitle') : t('removal.voidInterviewTitle')}</h2>
        <p>{t('removal.voidExplain')}</p>
        <label htmlFor={reasonId}>{t('removal.reasonLabel')}</label>
        <input
          id={reasonId}
          name="reason"
          value={reason}
          maxLength={MAX_VOID_REASON}
          required
          autoComplete="off"
          onChange={(event) => setReason(event.target.value)}
          aria-invalid={state && !state.ok && state.field === 'reason' ? true : undefined}
        />
        <p className="hint">{t('removal.reasonHint', { count: MAX_VOID_REASON })}</p>
        {state && !state.ok && (
          <p className="notice error" role="alert">
            {state.message}
          </p>
        )}
        <div className="dialog-buttons">
          <button type="button" className="button secondary" onClick={close} disabled={pending}>
            {t('removal.cancel')}
          </button>
          <button type="submit" className="button" disabled={pending}>
            {pending ? t('removal.voiding') : t('removal.void')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function EraseDialog({
  dialog,
  projectId,
  kind,
  id,
  survey,
  code,
  leaveTo,
}: {
  dialog: React.RefObject<HTMLDialogElement | null>;
  projectId: string;
  kind: 'SURVEY' | 'INTERVIEW';
  id: string;
  survey: boolean;
  code: { value: string; isParticipant: boolean };
  leaveTo?: string;
}) {
  const t = useT();
  const done = useDone(leaveTo);
  const base = useId();
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [state, setState] = useState<RemovalState | null>(null);
  const [pending, startTransition] = useTransition();
  const reset = () => {
    setState(null);
    setPassword('');
  };
  const problem = (field: 'confirmCode' | 'password') => (state && !state.ok && state.field === field ? true : undefined);

  return (
    <dialog ref={dialog} className="confirm-dialog" aria-labelledby={`${base}-title`} data-testid="erase-dialog" onClose={reset}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            const result = await eraseAction(projectId, kind, id, typed, password);
            setState(result);
            setPassword('');
            if (result.ok) {
              dialog.current?.close();
              setTyped('');
              done();
            }
          });
        }}
      >
        <h2 id={`${base}-title`}>{survey ? t('removal.eraseSurveyTitle') : t('removal.eraseInterviewTitle')}</h2>
        <ul className="erase-facts">
          <li>{survey ? t('removal.eraseWhatSurvey') : t('removal.eraseWhatInterview')}</li>
          <li>
            <strong>{t('removal.cannotBeUndone')}</strong>
          </li>
          <li>{t('removal.backupsKeepIt')}</li>
          <li>{t('removal.exportsNotChanged')}</li>
          <li>{t('removal.themesOutOfDate')}</li>
        </ul>
        <label htmlFor={`${base}-code`}>
          {code.isParticipant ? t('removal.typeParticipantCode', { code: code.value }) : t('removal.typeSurveyReference', { code: code.value })}
        </label>
        <input
          id={`${base}-code`}
          name="confirmCode"
          value={typed}
          required
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setTyped(event.target.value)}
          aria-invalid={problem('confirmCode')}
        />
        <label htmlFor={`${base}-password`}>{t('removal.yourPassword')}</label>
        <input
          id={`${base}-password`}
          name="password"
          type="password"
          value={password}
          required
          autoComplete="current-password"
          onChange={(event) => setPassword(event.target.value)}
          aria-invalid={problem('password')}
        />
        {state && !state.ok && (
          <p className="notice error" role="alert">
            {state.message}
          </p>
        )}
        <div className="dialog-buttons">
          <button type="button" className="button secondary" onClick={() => dialog.current?.close()} disabled={pending}>
            {t('removal.cancel')}
          </button>
          <button type="submit" className="button danger" disabled={pending}>
            {pending ? t('removal.erasing') : t('removal.erasePermanently')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
