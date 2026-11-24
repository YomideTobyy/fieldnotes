import { Link, Redirect } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession, useSessionState } from '../src/auth/session-context';
import { useForms, type FormsStatus } from '../src/forms/forms-context';
import { usePalette, useStyles } from '../src/ui/theme';

/** "24 Nov, 10:32" in the phone's own time zone. */
function shortTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function statusText(status: FormsStatus, syncedAt: string | null): string {
  const since = syncedAt ? `Forms downloaded ${shortTime(syncedAt)}.` : 'No forms downloaded yet.';
  switch (status.kind) {
    case 'updating':
      return 'Checking for new forms...';
    case 'updated':
      return status.added === 0
        ? `Up to date (checked ${syncedAt ? shortTime(syncedAt) : 'now'}).`
        : `${status.added} new ${status.added === 1 ? 'form version' : 'form versions'} downloaded.`;
    case 'offline':
      return `Offline: can't reach the server. ${since} They work without a connection.`;
    case 'error':
      return `Couldn't check for new forms (${status.message}). ${since}`;
    default:
      return since;
  }
}

/** Home: the forms on this phone, and who is signed in. */
export default function Home() {
  const session = useSession();
  const state = useSessionState();
  const { forms, syncedAt, status, update } = useForms();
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

  const updating = status.kind === 'updating';

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          {`Hello, ${state.user.name}`}
        </Text>

        <Text style={styles.label} accessibilityRole="header">
          Forms
        </Text>
        <Text style={status.kind === 'offline' || status.kind === 'error' ? styles.warning : styles.muted} testID="forms-status">
          {statusText(status, syncedAt)}
        </Text>

        {forms.length === 0 && status.kind !== 'updating' && (
          <Text style={styles.muted}>No forms on this phone yet. Connect, then tap "Update forms".</Text>
        )}
        {forms.map((form) => (
          <Link key={form.formId} href={{ pathname: '/forms/[versionId]', params: { versionId: form.versionId } }} asChild>
            <Pressable style={styles.card} accessibilityRole="button" accessibilityLabel={form.title} testID="form-card">
              <Text style={styles.cardTitle}>{form.title}</Text>
              <Text style={styles.muted}>
                {`Version ${form.version} · ${form.questionCount} ${form.questionCount === 1 ? 'question' : 'questions'}`}
              </Text>
            </Pressable>
          </Link>
        ))}

        <Pressable
          style={styles.secondaryButton}
          onPress={() => void update()}
          disabled={updating}
          accessibilityRole="button"
          accessibilityLabel="Update forms"
          accessibilityState={{ busy: updating, disabled: updating }}
        >
          {updating ? <ActivityIndicator color={palette.accent} /> : <Text style={styles.secondaryButtonText}>Update forms</Text>}
        </Pressable>

        <View style={[styles.card, { marginTop: 24 }]}>
          <Text style={styles.text} testID="signed-in-as">{`Signed in as ${state.user.email}`}</Text>
          <Text style={styles.muted}>{`Server: ${state.serverUrl}`}</Text>
        </View>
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
