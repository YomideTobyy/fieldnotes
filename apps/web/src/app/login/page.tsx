import { loginMessage, safeNextPath } from '../../lib/auth-flow';

// A plain HTML form posting to /auth/login: it works without JavaScript, and
// the password never passes through any script on this page.

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  // Only known codes become messages, so the address can't inject text here.
  const message = loginMessage(params.error);
  const next = safeNextPath(params.next);
  const isInfo = params.error === 'signed_out';

  return (
    <main className="login">
      <div className="card">
        <h1>FieldNotes</h1>
        <p className="muted">Sign in to your research projects.</p>
        {message && (
          <p className={`notice ${isInfo ? 'info' : 'error'}`} role={isInfo ? 'status' : 'alert'}>
            {message}
          </p>
        )}
        <form method="post" action="/auth/login">
          <input type="hidden" name="next" value={next} />
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="username" required autoFocus />
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
          <button className="button" type="submit">
            Sign in
          </button>
        </form>
        <p className="muted">
          <a href="/forgot-password">Forgot password?</a>
        </p>
        <p className="muted">
          New here? <a href="/signup">Create an account</a>
        </p>
      </div>
    </main>
  );
}
