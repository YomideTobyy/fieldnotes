import { AuthBrand } from '../../components/brand-mark';
import { loginMessage } from '../../lib/auth-flow';
import { getT } from '../../i18n/server';

// A plain HTML form posting to /auth/signup (works without JavaScript).

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getT();
  const params = await searchParams;
  // Only known codes become messages, so the address can't inject text here.
  const message = loginMessage(params.error, t);
  return (
    <main className="login">
      <div className="card">
        <AuthBrand name={t('common.appName')} />
        <h1>{t('signup.createAccount')}</h1>
        <p className="muted">
          {t('signup.oneAccountEveryProjectYou')}
        </p>
        {message && (
          <p className="notice error" role="alert">
            {message}
          </p>
        )}
        <form method="post" action="/auth/signup">
          <label htmlFor="name">{t('signup.yourName')}</label>
          <input id="name" name="name" type="text" autoComplete="name" maxLength={100} required autoFocus />
          <label htmlFor="email">{t('signup.email')}</label>
          <input id="email" name="email" type="email" autoComplete="username" maxLength={254} required />
          <label htmlFor="password">{t('signup.choosePasswordAtLeast8')}</label>
          <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />
          <button className="button" type="submit">
            {t('signup.createAccount2')}
          </button>
        </form>
        <p className="muted">
          {t.rich('signup.alreadyHaveAccountSign', {}, { link: (text) => <a href="/login">{text}</a> })}
        </p>
      </div>
    </main>
  );
}
