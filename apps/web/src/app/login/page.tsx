import { AuthBrand } from '../../components/brand-mark';
import { loginMessage, safeNextPath } from '../../lib/auth-flow';
import { getT } from '../../i18n/server';

// A plain HTML form posting to /auth/login: it works without JavaScript, and
// the password never passes through any script on this page.

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getT();
  const params = await searchParams;
  // Only known codes become messages, so the address can't inject text here.
  const message = loginMessage(params.error, t);
  const next = safeNextPath(params.next);
  const isInfo = params.error === 'signed_out';

  return (
    <main className="login">
      <div className="card">
        <AuthBrand />
        <h1>{t('login.fieldnotes')}</h1>
        <p className="muted">{t('login.signYourResearchProjects')}</p>
        {message && (
          <p className={`notice ${isInfo ? 'info' : 'error'}`} role={isInfo ? 'status' : 'alert'}>
            {message}
          </p>
        )}
        <form method="post" action="/auth/login">
          <input type="hidden" name="next" value={next} />
          <label htmlFor="email">{t('login.email')}</label>
          <input id="email" name="email" type="email" autoComplete="username" required autoFocus />
          <label htmlFor="password">{t('login.password')}</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
          <button className="button" type="submit">
            {t('login.sign')}
          </button>
        </form>
        <p className="muted">
          <a href="/forgot-password">{t('login.forgotPassword')}</a>
        </p>
        <p className="muted">
          {t.rich('login.newHereCreateAccount', {}, { link: (text) => <a href="/signup">{text}</a> })}
        </p>
      </div>
    </main>
  );
}
