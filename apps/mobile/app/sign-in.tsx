import { Link, Redirect } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession, useSessionState } from '../src/auth/session-context';
import { signInMessage } from '../src/auth/session';
import { useServerAddress } from '../src/config/use-server-address';
import { Field, ProblemBox, type Problem } from '../src/ui/field';
import { usePalette, useStyles } from '../src/ui/theme';
import { t } from '../src/i18n';

export default function SignIn() {
  const session = useSession();
  const state = useSessionState();
  const styles = useStyles();
  const palette = usePalette();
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
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.title} accessibilityRole="header">
            {t('signIn.fieldnotes')}
          </Text>
          <Text style={styles.muted}>{t('signIn.signOnceConnectionAfterThat')}</Text>

          {error && <ProblemBox problem={error} testID="sign-in-error" />}

          <Field
            id="server"
            label={t('signIn.serverAddress')}
            value={server}
            onChangeText={setServer}
            placeholder={t('signIn.eG1921681')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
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
            onSubmitEditing={submit}
          />

          <Pressable
            style={styles.button}
            onPress={submit}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={t('signIn.sign')}
            accessibilityState={{ busy, disabled: busy }}
          >
            {busy ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>{t('signIn.sign')}</Text>}
          </Pressable>

          <Link href="/forgot-password" asChild>
            <Pressable accessibilityRole="link">
              <Text style={styles.link}>{t('signIn.forgotPassword')}</Text>
            </Pressable>
          </Link>

          <Text style={[styles.muted, { marginTop: 16 }]}>{t('signIn.newHereCreateAccountThen')}</Text>
          <Link href="/sign-up" asChild>
            <Pressable style={styles.secondaryButton} accessibilityRole="link" accessibilityLabel={t('signIn.createAccount')}>
              <Text style={styles.secondaryButtonText}>{t('signIn.createAccount')}</Text>
            </Pressable>
          </Link>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
