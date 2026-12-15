import { ActionButton } from './action-button';

/**
 * Password recovery by email, for the platform owner (Phase 9): a warning
 * while it is off, and a test button while it is on.
 */
export function EmailOffWarning() {
  return (
    <p className="notice error" role="alert" data-testid="email-off-warning">
      <strong>Password recovery by email is off.</strong> Someone who forgets their password needs a research lead (Team
      page, field workers only) or you (Accounts page) to make them a reset link. To turn it on, set the SMTP_ settings
      and PUBLIC_WEB_URL on the server (see .env.production.example), then restart.
    </p>
  );
}

export function TestEmailButton({ email, run }: { email: string; run: () => Promise<{ ok: true } | { ok: false; message: string }> }) {
  return (
    <section className="card" aria-labelledby="email-heading">
      <h3 id="email-heading">Email</h3>
      <p className="muted">
        {`Password recovery by email is on. Send a test email to yourself (${email}) to check the settings. If it doesn't arrive within a few minutes, the worker's log says why (docker compose logs worker).`}
      </p>
      <ActionButton label="Send test email" busyLabel="Sending..." secondary run={run} />
    </section>
  );
}
