import { Link, Redirect } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession, useSessionState } from '../src/auth/session-context';
import { signInMessage } from '../src/auth/session';
import { useServerAddress } from '../src/config/use-server-address';
import { Field, ProblemBox, type Problem } from '../src/ui/field';
import { usePalette, useStyles } from '../src/ui/theme';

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
      ? { title: 'Signed out', detail: 'Your session has ended. Please sign in again.' }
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
            FieldNotes
          </Text>
          <Text style={styles.muted}>Sign in once with a connection. After that, the app works offline.</Text>

          {error && <ProblemBox problem={error} testID="sign-in-error" />}

          <Field
            id="server"
            label="Server address"
            value={server}
            onChangeText={setServer}
            placeholder="e.g. 192.168.1.20:3000"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
          <Field
            id="email"
            label="Email"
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
            label="Password"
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
            accessibilityLabel="Sign in"
            accessibilityState={{ busy, disabled: busy }}
          >
            {busy ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>Sign in</Text>}
          </Pressable>

          <Link href="/forgot-password" asChild>
            <Pressable accessibilityRole="link" accessibilityLabel="Forgot password?">
              <Text style={styles.link}>Forgot password?</Text>
            </Pressable>
          </Link>

          <Text style={[styles.muted, { marginTop: 16 }]}>New here? Create an account, then join your project with the code from your research lead.</Text>
          <Link href="/sign-up" asChild>
            <Pressable style={styles.secondaryButton} accessibilityRole="link" accessibilityLabel="Create an account">
              <Text style={styles.secondaryButtonText}>Create an account</Text>
            </Pressable>
          </Link>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
