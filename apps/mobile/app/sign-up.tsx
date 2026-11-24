import { PASSWORD_MIN_LENGTH } from '@fieldnotes/shared';
import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession, useSessionState } from '../src/auth/session-context';
import { signInMessage } from '../src/auth/session';
import { useServerAddress } from '../src/config/use-server-address';
import { Field, ProblemBox, type Problem } from '../src/ui/field';
import { usePalette, useStyles } from '../src/ui/theme';

/**
 * Create an account on the server (anyone can). Signed in straight away; the
 * next step is joining a project with the code its research lead shares.
 */
export default function SignUp() {
  const session = useSession();
  const state = useSessionState();
  const styles = useStyles();
  const palette = usePalette();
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
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Back to sign in"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/sign-in'))}
          >
            <Text style={styles.link}>{'‹ Sign in'}</Text>
          </Pressable>
          <Text style={styles.title} accessibilityRole="header">
            Create an account
          </Text>
          <Text style={styles.muted}>
            One account for every project you work on. Next, you join your project with the code your research lead
            gives you. Needs a connection, once.
          </Text>

          {error && <ProblemBox problem={error} testID="sign-up-error" />}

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
          <Field id="name" label="Your name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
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
            label="Choose a password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
            textContentType="newPassword"
            placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
            onSubmitEditing={submit}
          />

          <Pressable
            style={styles.button}
            onPress={submit}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Create account"
            accessibilityState={{ busy, disabled: busy }}
          >
            {busy ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>Create account</Text>}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
