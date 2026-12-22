import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { signInMessage } from '../src/auth/session';
import { useSession, useSessionState } from '../src/auth/session-context';
import { ServerField } from '../src/config/server-field';
import { useServerAddress } from '../src/config/use-server-address';
import { t } from '../src/i18n';
import { Field, ProblemBox, type Problem } from '../src/ui/field';
import { Button, Screen } from '../src/ui/kit';
import { useStyles } from '../src/ui/theme';
import { space } from '../src/ui/tokens';

export default function SignIn() {
  const session = useSession();
  const state = useSessionState();
  const styles = useStyles();
  const [server, setServer] = useServerAddress();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<Problem | null>(
    state.status === 'signed_out' && state.reason === 'ended'
      ? { title: t('signIn.signedOut'), detail: t('signIn.yourSessionHasEndedPlease') }
      : null,
  );
  const [busy, setBusy] = useState(false);

  if (state.status === 'signed_in') return <Redirect href="/" />;

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await session.signIn(server, email, password);
    setBusy(false);
    if (!result.ok) setError(signInMessage(result));
  }

  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: space.s, paddingVertical: space.xl }}>
        {/* The FieldNotes mark (branding/), decorative: the name is the heading below. */}
        <Image
          source={require('../assets/brand/mark-tile.png')}
          style={{ width: 64, height: 64 }}
          accessible={false}
          accessibilityIgnoresInvertColors
        />
        <Text style={styles.title} accessibilityRole="header">
          {t('signIn.fieldnotes')}
        </Text>
        <Text style={[styles.muted, { textAlign: 'center' }]}>{t('signIn.signOnceConnectionAfterThat')}</Text>
      </View>

      <Field
        id="email"
        label={t('signIn.email')}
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
        label={t('signIn.password')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="password"
        textContentType="password"
        onSubmitEditing={() => void submit()}
      />
      <ServerField value={server} onChange={setServer} />
      {error && <ProblemBox problem={error} testID="sign-in-error" />}
      <Button label={t('signIn.sign')} onPress={() => void submit()} busy={busy} />
      <Button kind="quiet" link label={t('signIn.forgotPassword')} onPress={() => router.push('/forgot-password')} />

      <View style={{ marginTop: space.l, gap: space.s }}>
        <Text style={[styles.muted, { textAlign: 'center' }]}>{t('signIn.newHere')}</Text>
        <Button kind="secondary" link label={t('signIn.createAccount')} onPress={() => router.push('/sign-up')} />
      </View>
    </Screen>
  );
}
