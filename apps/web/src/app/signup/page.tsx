import { loginMessage } from '../../lib/auth-flow';

// A plain HTML form posting to /auth/signup (works without JavaScript).

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  // Only known codes become messages, so the address can't inject text here.
  const message = loginMessage(params.error);
  return (
    <main className="login">
      <div className="card">
        <h1>Create an account</h1>
        <p className="muted">
          One account for every project you work on. Afterwards you start a project of your own, or join one with the code
          its research lead gives you.
        </p>
        {message && (
          <p className="notice error" role="alert">
            {message}
          </p>
        )}
        <form method="post" action="/auth/signup">
          <label htmlFor="name">Your name</label>
          <input id="name" name="name" type="text" autoComplete="name" maxLength={100} required autoFocus />
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="username" maxLength={254} required />
          <label htmlFor="password">Choose a password (at least 8 characters)</label>
          <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
          <button className="button" type="submit">
            Create account
          </button>
        </form>
        <p className="muted">
          Already have an account? <a href="/login">Sign in</a>
        </p>
      </div>
    </main>
  );
}
