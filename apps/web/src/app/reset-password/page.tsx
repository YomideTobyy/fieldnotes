import { ResetForm } from './reset-form';

// Choosing a new password with a one-time link (Phase 9). No sign-in: the
// link is the credential. It works once; using it signs the person out
// everywhere.

export const metadata = { title: 'Choose a new password · FieldNotes', referrer: 'no-referrer' };

export default function ResetPasswordPage() {
  return (
    <main className="login">
      <div className="card">
        <h1>Choose a new password</h1>
        <ResetForm />
        <p className="muted">
          <a href="/login">Back to sign in</a>
        </p>
      </div>
    </main>
  );
}
