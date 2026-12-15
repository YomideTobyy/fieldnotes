'use client';

import { useActionState } from 'react';
import {
  changePasswordAction,
  leaveProjectAction,
  renameAction,
  signOutOthersAction,
  type AccountFormState,
} from './actions';

function Outcome({ state, testId }: { state: AccountFormState; testId?: string }) {
  if (!state) return null;
  return (
    <p className={`notice ${state.ok ? 'info' : 'error'}`} role={state.ok ? 'status' : 'alert'} data-testid={testId}>
      {state.message}
    </p>
  );
}

const issueOf = (state: AccountFormState, path: string) =>
  state && !state.ok ? state.issues.find((i) => i.path === path)?.message : undefined;

function FieldError({ state, path }: { state: AccountFormState; path: string }) {
  const message = issueOf(state, path);
  return message ? <p className="field-error">{message}</p> : null;
}

export function NameForm({ name }: { name: string }) {
  const [state, action, pending] = useActionState<AccountFormState, FormData>(renameAction, null);
  return (
    <form action={action} className="card narrow" aria-labelledby="name-heading">
      <h3 id="name-heading">Your name</h3>
      <Outcome state={state} />
      <label htmlFor="account-name">Name</label>
      <input id="account-name" name="name" type="text" maxLength={100} required defaultValue={name} autoComplete="name" />
      <FieldError state={state} path="name" />
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'Saving...' : 'Save name'}
      </button>
    </form>
  );
}

export function PasswordForm() {
  const [state, action, pending] = useActionState<AccountFormState, FormData>(changePasswordAction, null);
  return (
    <form action={action} className="card narrow" aria-labelledby="password-heading">
      <h3 id="password-heading">Change your password</h3>
      <p className="muted">At least 8 characters. Your other sign-ins (phones, other computers) end; this one stays.</p>
      <Outcome state={state} testId="password-outcome" />
      <label htmlFor="current-password">Current password</label>
      <input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required maxLength={128} />
      <FieldError state={state} path="currentPassword" />
      <label htmlFor="new-password">New password</label>
      <input id="new-password" name="newPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      <FieldError state={state} path="newPassword" />
      <label htmlFor="repeat-password">New password again</label>
      <input id="repeat-password" name="repeatPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      <FieldError state={state} path="repeatPassword" />
      <button className="button" type="submit" disabled={pending}>
        {pending ? 'Changing...' : 'Change password'}
      </button>
    </form>
  );
}

export function SignOutOthersForm() {
  const [state, action, pending] = useActionState<AccountFormState>(signOutOthersAction, null);
  return (
    <form action={action} className="card narrow" aria-labelledby="devices-heading">
      <h3 id="devices-heading">Other devices</h3>
      <p className="muted">
        Lost a phone, or signed in on a shared computer? This ends every sign-in of yours except this one. The app on
        those phones asks for your password again; work not yet sent stays on the phone.
      </p>
      <Outcome state={state} testId="sign-out-others-outcome" />
      <button className="button secondary" type="submit" disabled={pending}>
        {pending ? 'Signing out...' : 'Sign out of all other devices'}
      </button>
    </form>
  );
}

export function LeaveProjectButton({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [state, action, pending] = useActionState<AccountFormState>(leaveProjectAction.bind(null, projectId), null);
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm(`Leave "${projectName}"? You will no longer see it. What you collected stays in the project.`)) {
          event.preventDefault();
        }
      }}
    >
      <Outcome state={state} />
      <button className="button secondary" type="submit" disabled={pending} aria-label={`Leave ${projectName}`}>
        {pending ? 'Leaving...' : 'Leave'}
      </button>
    </form>
  );
}
