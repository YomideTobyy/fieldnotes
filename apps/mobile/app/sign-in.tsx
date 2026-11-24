import Constants from 'expo-constants';
import { Redirect } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession, useSessionState } from '../src/auth/session-context';
import { SIGN_IN_MESSAGES } from '../src/auth/session';
import { defaultServerAddress } from '../src/config/server-address';
import { usePalette, useStyles } from '../src/ui/theme';

/**
 * Pre-filled: a built-in address (EXPO_PUBLIC_API_URL), or while developing,
 * the computer running Expo with the API's port. The enumerator can change it.
 */
const DEFAULT_SERVER = defaultServerAddress({
  explicitUrl: process.env.EXPO_PUBLIC_API_URL,
  hostUri: Constants.expoConfig?.hostUri,
  apiPort: Constants.expoConfig?.extra?.apiPort,
});

export default function SignIn() {
  const session = useSession();
  const state = useSessionState();
  const styles = useStyles();
  const palette = usePalette();
  const [server, setServer] = useState(DEFAULT_SERVER);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(
    state.status === 'signed_out' && state.reason === 'ended' ? 'Your session has ended. Please sign in again.' : null,
  );
  const [busy, setBusy] = useState(false);

  if (state.status === 'signed_in') return <Redirect href="/" />;

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await session.signIn(server, email, password);
    setBusy(false);
    if (!result.ok) setError(result.message ?? SIGN_IN_MESSAGES[result.error]);
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.title} accessibilityRole="header">
            FieldNotes
          </Text>
          <Text style={styles.muted}>Sign in once with a connection. After that, the app works offline.</Text>

          {error && (
            <Text style={styles.error} accessibilityRole="alert" testID="sign-in-error">
              {error}
            </Text>
          )}

          <Text style={styles.label} nativeID="server-label">
            Server address
          </Text>
          <TextInput
            style={styles.input}
            value={server}
            onChangeText={setServer}
            placeholder="e.g. 192.168.1.20:3000"
            placeholderTextColor={palette.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            accessibilityLabel="Server address"
            aria-labelledby="server-label"
          />

          <Text style={styles.label} nativeID="email-label">
            Email
          </Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            textContentType="username"
            accessibilityLabel="Email"
            aria-labelledby="email-label"
          />

          <Text style={styles.label} nativeID="password-label">
            Password
          </Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="password"
            textContentType="password"
            accessibilityLabel="Password"
            aria-labelledby="password-label"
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
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
