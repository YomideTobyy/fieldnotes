'use client';

import { tokenFromResetHash, type ResetTokenStatus } from '@fieldnotes/shared';
import { useActionState, useEffect, useState } from 'react';
import { checkResetAction, resetPasswordAction, type ResetFormState } from './actions';

type Check = { kind: 'checking' } | { kind: 'no_token' } | { kind: 'rate_limited' } | { kind: 'done'; status: ResetTokenStatus; token: string };

/**
 * Reads the token from the part of the link after "#" (browsers never send
 * that part to any server, so it stays out of logs), takes it out of the
 * address bar, checks it, then asks for the new password.
 */
export function ResetForm() {
  const [check, setCheck] = useState<Check>({ kind: 'checking' });

  useEffect(() => {
    const token = tokenFromResetHash(window.location.hash);
    // Don't leave the secret in the address bar or the browser history.
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) {
      setCheck({ kind: 'no_token' });
      return;
    }
    void checkResetAction(token).then((status) =>
      setCheck(status === 'rate_limited' ? { kind: 'rate_limited' } : { kind: 'done', status, token }),
    );
  }, []);

  if (check.kind === 'checking') return <p className="muted">Checking the link...</p>;
  if (check.kind === 'rate_limited') {
    return (
      <p className="notice error" role="alert">
        Too many attempts from here. Please wait a few minutes and open the link again.
      </p>
    );
  }
  if (check.kind === 'no_token' || !check.status.valid) {
    return (
      <p className="notice error" role="alert" data-testid="reset-link-invalid">
        This link doesn&apos;t work: it has expired, was already used, or was not copied completely. Ask for a new one
        (from your research lead, or with &quot;Forgot password?&quot; on the sign-in page if this server sends email).
      </p>
    );
  }
  return <NewPassword token={check.token} email={check.status.email} />;
}

function NewPassword({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState<ResetFormState, FormData>(resetPasswordAction.bind(null, token), null);
  const issue = (path: string) => (state && !state.ok ? state.issues.find((i) => i.path === path)?.message : undefined);

  if (state?.ok) {
    return (
      <div className="notice info" role="status" data-testid="reset-done">
        <p>Your password is changed. You were signed out everywhere: sign in again with the new password, on the dashboard and in the app.</p>
        <p>
          <a className="button" href="/login">
            Sign in
          </a>
        </p>
      </div>
    );
  }
  return (
    <form action={action}>
      <p>
        New password for <strong>{email}</strong>
      </p>
      {state && !state.ok && state.issues.length === 0 && (
        <p className="notice error" role="alert">
          {state.message}
        </p>
      )}
      {/* For password managers: the account this password belongs to. */}
      <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
      <label htmlFor="password">New password (at least 8 characters)</label>
      <input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} autoFocus />
      {issue('password') && <p className="field-error">{issue('password')}</p>}
      <label htmlFor="repeat-password">New password again</label>
      <input id="repeat-password" name="repeatPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      {issue('repeatPassword') && <p className="field-error">{issue('repeatPassword')}</p>}
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'Saving...' : 'Set new password'}
      </button>
    </form>
  );
}
