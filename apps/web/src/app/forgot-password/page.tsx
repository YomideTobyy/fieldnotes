import { NO_EMAIL_RECOVERY } from '@fieldnotes/shared';
import { services } from '../../lib/server';
import { ForgotForm } from './forgot-form';

// "Forgot password?" (Phase 9). With email set up on this server: a one-hour
// link by email. Without: who can help instead.

export const dynamic = 'force-dynamic';

export default async function ForgotPasswordPage() {
  const options = await services().api.recoveryOptions();
  return (
    <main className="login">
      <div className="card">
        <h1>Forgot your password?</h1>
        {options.email ? (
          <>
            <p className="muted">We email you a link to choose a new password. It works once, for 1 hour.</p>
            <ForgotForm />
          </>
        ) : (
          <p className="notice info" data-testid="no-email-recovery">
            {NO_EMAIL_RECOVERY}
          </p>
        )}
        <p className="muted">
          <a href="/login">Back to sign in</a>
        </p>
      </div>
    </main>
  );
}
