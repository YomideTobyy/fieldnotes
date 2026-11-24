import { Redirect } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession, useSessionState } from '../src/auth/session-context';
import { usePalette, useStyles } from '../src/ui/theme';

/** Home. For now: who is signed in, to which server (forms arrive in Phase 4b). */
export default function Home() {
  const session = useSession();
  const state = useSessionState();
  const styles = useStyles();
  const palette = usePalette();

  if (state.status === 'loading') {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }
  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          {`Hello, ${state.user.name}`}
        </Text>
        <View style={styles.card}>
          <Text style={styles.text} testID="signed-in-as">{`Signed in as ${state.user.email}`}</Text>
          <Text style={styles.muted}>{`Server: ${state.serverUrl}`}</Text>
        </View>
        <Text style={styles.muted}>Forms to fill in will appear here (next step: downloading forms).</Text>
        <Pressable
          style={styles.secondaryButton}
          onPress={() => void session.signOut()}
          accessibilityRole="button"
          accessibilityLabel="Sign out"
        >
          <Text style={styles.secondaryButtonText}>Sign out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
