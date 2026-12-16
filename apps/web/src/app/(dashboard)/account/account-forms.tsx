'use client';

import { useActionState } from 'react';
import {
  changePasswordAction,
  leaveProjectAction,
  renameAction,
  signOutOthersAction,
  type AccountFormState,
} from './actions';
import { useT } from '../../../i18n/client';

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
  const t = useT();
  const [state, action, pending] = useActionState<AccountFormState, FormData>(renameAction, null);
  return (
    <form action={action} className="card narrow" aria-labelledby="name-heading">
      <h3 id="name-heading">{t('account.yourName')}</h3>
      <Outcome state={state} />
      <label htmlFor="account-name">{t('account.name')}</label>
      <input id="account-name" name="name" type="text" maxLength={100} required defaultValue={name} autoComplete="name" />
      <FieldError state={state} path="name" />
      <button className="button" type="submit" disabled={pending}>
        {pending ? t('account.saving') : t('account.saveName')}
      </button>
    </form>
  );
}

export function PasswordForm() {
  const t = useT();
  const [state, action, pending] = useActionState<AccountFormState, FormData>(changePasswordAction, null);
  return (
    <form action={action} className="card narrow" aria-labelledby="password-heading">
      <h3 id="password-heading">{t('account.changeYourPassword')}</h3>
      <p className="muted">{t('account.atLeast8CharactersYour')}</p>
      <Outcome state={state} testId="password-outcome" />
      <label htmlFor="current-password">{t('account.currentPassword')}</label>
      <input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required maxLength={128} />
      <FieldError state={state} path="currentPassword" />
      <label htmlFor="new-password">{t('account.newPassword')}</label>
      <input id="new-password" name="newPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      <FieldError state={state} path="newPassword" />
      <label htmlFor="repeat-password">{t('account.newPasswordAgain')}</label>
      <input id="repeat-password" name="repeatPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      <FieldError state={state} path="repeatPassword" />
      <button className="button" type="submit" disabled={pending}>
        {pending ? t('account.changing') : t('account.changePassword')}
      </button>
    </form>
  );
}

export function SignOutOthersForm() {
  const t = useT();
  const [state, action, pending] = useActionState<AccountFormState>(signOutOthersAction, null);
  return (
    <form action={action} className="card narrow" aria-labelledby="devices-heading">
      <h3 id="devices-heading">{t('account.otherDevices')}</h3>
      <p className="muted">
        {t('account.lostPhoneSignedSharedComputer')}
      </p>
      <Outcome state={state} testId="sign-out-others-outcome" />
      <button className="button secondary" type="submit" disabled={pending}>
        {pending ? t('account.signingOut') : t('account.signOutAllOtherDevices')}
      </button>
    </form>
  );
}

export function LeaveProjectButton({ projectId, projectName }: { projectId: string; projectName: string }) {
  const t = useT();
  const [state, action, pending] = useActionState<AccountFormState>(leaveProjectAction.bind(null, projectId), null);
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm(t('account.leaveProjectnameYouWillNo', { projectName }))) {
          event.preventDefault();
        }
      }}
    >
      <Outcome state={state} />
      <button className="button secondary" type="submit" disabled={pending} aria-label={t('account.leaveProjectname', { projectName })}>
        {pending ? t('account.leaving') : t('account.leave')}
      </button>
    </form>
  );
}
