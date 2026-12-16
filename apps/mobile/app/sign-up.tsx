import { PASSWORD_MIN_LENGTH } from '@fieldnotes/shared';
import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { signInMessage } from '../src/auth/session';
import { useSession, useSessionState } from '../src/auth/session-context';
import { ServerField } from '../src/config/server-field';
import { useServerAddress } from '../src/config/use-server-address';
import { t } from '../src/i18n';
import { Field, ProblemBox, type Problem } from '../src/ui/field';
import { Button, goBack, Screen } from '../src/ui/kit';
import { useStyles } from '../src/ui/theme';

/**
 * Create an account on the server (anyone can). Signed in straight away; the
 * next step is joining a project with the code its research lead shares.
 */
export default function SignUp() {
  const session = useSession();
  const state = useSessionState();
  const styles = useStyles();
  const [server, setServer] = useServerAddress();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'signed_in') return <Redirect href="/" />;

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await session.signUp(server, { name, email, password });
    setBusy(false);
    if (!result.ok) setError(signInMessage(result));
  }

  return (
    <Screen title={t('signUp.createAccount')} back={() => goBack('/sign-in')}>
      <Text style={styles.muted}>{t('signUp.intro')}</Text>
      <Field id="name" label={t('signUp.yourName')} value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
      <Field
        id="email"
        label={t('signUp.email')}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        keyboardType="email-address"
        textContentType="username"
      />
      <Field
        id="password"
        label={t('signUp.choosePassword')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        placeholder={t('signUp.atLeastPasswordMinLength', { PASSWORD_MIN_LENGTH })}
        onSubmitEditing={() => void submit()}
      />
      <ServerField value={server} onChange={setServer} />
      {error && <ProblemBox problem={error} testID="sign-up-error" />}
      <Button label={t('signUp.createAccount2')} onPress={() => void submit()} busy={busy} />
    </Screen>
  );
}
