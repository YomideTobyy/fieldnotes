import { PROJECT_ROLE_LABELS } from '@fieldnotes/shared';
import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession, useSessionState } from '../src/auth/session-context';
import { useForms } from '../src/forms/forms-context';
import { Field, ProblemBox, type Problem } from '../src/ui/field';
import { usePalette, useStyles } from '../src/ui/theme';

/**
 * Join a project with the code its research lead gives out (on the Team page
 * of the dashboard). You join as a field worker; the project's forms are then
 * downloaded. One account can belong to several projects.
 */
export default function JoinProject() {
  const session = useSession();
  const state = useSessionState();
  const { update } = useForms();
  const styles = useStyles();
  const palette = usePalette();
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [joined, setJoined] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  async function submit() {
    setBusy(true);
    setProblem(null);
    const result = await session.joinProject(code);
    if (result.ok) {
      setJoined(`${result.project.name} (as ${PROJECT_ROLE_LABELS[result.project.role].toLowerCase()})`);
      await update(); // its forms, now
    } else {
      setProblem({ title: result.title, detail: result.detail });
    }
    setBusy(false);
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Pressable accessibilityRole="link" accessibilityLabel="Back to home" onPress={back}>
            <Text style={styles.link}>{'‹ Home'}</Text>
          </Pressable>
          <Text style={styles.title} accessibilityRole="header">
            Join a project
          </Text>
          <Text style={styles.muted}>
            Type the join code your research lead gave you. You join as a field worker, and the project's forms come to
            this phone. Needs a connection, once.
          </Text>

          {problem && <ProblemBox problem={problem} testID="join-error" />}
          {joined && (
            <View style={styles.note} testID="join-done">
              <Text style={styles.noteText}>{`You joined ${joined}. Its forms are on the home screen.`}</Text>
            </View>
          )}

          <Field
            id="code"
            label="Join code"
            value={code}
            onChangeText={setCode}
            placeholder="e.g. K7MP-Q2XR"
            autoCapitalize="characters"
            autoCorrect={false}
            onSubmitEditing={submit}
          />
          <Pressable
            style={styles.button}
            onPress={submit}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Join"
            accessibilityState={{ busy, disabled: busy }}
          >
            {busy ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>Join</Text>}
          </Pressable>
          {joined && (
            <Pressable style={styles.secondaryButton} onPress={back} accessibilityRole="button" accessibilityLabel="Done">
              <Text style={styles.secondaryButtonText}>Done</Text>
            </Pressable>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
