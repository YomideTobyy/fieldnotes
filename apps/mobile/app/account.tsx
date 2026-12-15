import { PROJECT_ROLE_LABELS } from '@fieldnotes/shared';
import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { changePassword, leaveProject, signedOutText, signOutOthers } from '../src/auth/account';
import { useSession, useSessionState } from '../src/auth/session-context';
import { useForms } from '../src/forms/forms-context';
import { useInterviews } from '../src/interviews/interviews-context';
import { Field, ProblemBox, type Problem } from '../src/ui/field';
import { useStyles } from '../src/ui/theme';

type Note = { kind: 'done'; text: string } | { kind: 'problem'; problem: Problem } | null;

/**
 * Your account (Phase 9): your name, your password, signing out other
 * devices, and leaving a project. Each needs a connection.
 */
export default function Account() {
  const session = useSession();
  const state = useSessionState();
  const { projects, update } = useForms();
  const interviews = useInterviews();
  const styles = useStyles();

  const [name, setName] = useState(state.status === 'signed_in' ? state.user.name : '');
  const [nameNote, setNameNote] = useState<Note>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [passwordNote, setPasswordNote] = useState<Note>(null);
  const [devicesNote, setDevicesNote] = useState<Note>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [leaveNote, setLeaveNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;

  const fieldwork = interviews.fieldwork;
  const unsent =
    interviews.drafts.length +
    interviews.rejected.length +
    interviews.queued +
    fieldwork.participantsWaiting +
    fieldwork.inProgress +
    fieldwork.waiting +
    fieldwork.audioWaiting;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  async function run<T>(work: () => Promise<T>) {
    setBusy(true);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  }

  const saveName = () =>
    run(async () => {
      const result = await session.rename(name);
      setNameNote(result.ok ? { kind: 'done', text: 'Saved.' } : { kind: 'problem', problem: result });
    });

  const savePassword = () =>
    run(async () => {
      const result = await changePassword(session, { currentPassword: current, newPassword: next, repeatPassword: repeat });
      if (result.ok) {
        setCurrent('');
        setNext('');
        setRepeat('');
        setPasswordNote({ kind: 'done', text: `Password changed. ${signedOutText(result.value.signedOut)} This phone stays signed in.` });
      } else {
        setPasswordNote({ kind: 'problem', problem: result });
      }
    });

  const endOthers = () =>
    run(async () => {
      const result = await signOutOthers(session);
      setDevicesNote(result.ok ? { kind: 'done', text: signedOutText(result.value.signedOut) } : { kind: 'problem', problem: result });
    });

  const leave = (projectId: string) =>
    run(async () => {
      const result = await leaveProject(session, projectId);
      setLeaving(null);
      if (result.ok) {
        setLeaveNote({ kind: 'done', text: 'You left the project.' });
        await update(); // the project and its forms go from this phone
      } else {
        setLeaveNote({ kind: 'problem', problem: result });
      }
    });

  function Outcome({ note, testID }: { note: Note; testID: string }) {
    if (!note) return null;
    if (note.kind === 'problem') return <ProblemBox problem={note.problem} testID={testID} />;
    return (
      <Text style={styles.muted} accessibilityRole="alert" testID={testID}>
        {note.text}
      </Text>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back">
            <Text style={styles.link}>‹ Back</Text>
          </Pressable>
          <Text style={styles.title} accessibilityRole="header">
            Your account
          </Text>
          <Text style={styles.muted}>{state.status === 'signed_in' ? state.user.email : ''}</Text>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Your name</Text>
            <Field label="Name" value={name} onChangeText={setName} autoComplete="name" maxLength={100} testID="account-name" />
            <Outcome note={nameNote} testID="name-outcome" />
            <Pressable style={styles.button} onPress={() => void saveName()} disabled={busy} accessibilityRole="button" accessibilityLabel="Save name">
              <Text style={styles.buttonText}>Save name</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Change your password</Text>
            <Text style={styles.muted}>At least 8 characters. Your other sign-ins end; this phone stays signed in.</Text>
            <Field label="Current password" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" testID="current-password" />
            <Field label="New password" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" testID="new-password" />
            <Field label="New password again" value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" testID="repeat-password" />
            <Outcome note={passwordNote} testID="password-outcome" />
            <Pressable style={styles.button} onPress={() => void savePassword()} disabled={busy} accessibilityRole="button" accessibilityLabel="Change password">
              <Text style={styles.buttonText}>Change password</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Other devices</Text>
            <Text style={styles.muted}>
              Ends every sign-in of yours except this phone (another phone, the dashboard on a computer).
            </Text>
            <Outcome note={devicesNote} testID="devices-outcome" />
            <Pressable style={styles.secondaryButton} onPress={() => void endOthers()} disabled={busy} accessibilityRole="button" accessibilityLabel="Sign out of all other devices">
              <Text style={styles.secondaryButtonText}>Sign out of all other devices</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Your projects</Text>
            <Outcome note={leaveNote} testID="leave-outcome" />
            {projects.length === 0 && <Text style={styles.muted}>You are not in any project.</Text>}
            {projects.map((project) => (
              <View key={project.id} style={{ gap: 6 }} testID="account-project">
                <Text style={styles.text}>{`${project.name} · ${PROJECT_ROLE_LABELS[project.role]}`}</Text>
                {leaving === project.id ? (
                  unsent > 0 ? (
                    <View style={styles.note}>
                      <Text style={styles.noteText}>
                        Send your work first: this phone still has work that is not sent. After leaving, work for this
                        project can no longer be sent. Go back to the home screen and tap "Send now".
                      </Text>
                      <Pressable style={styles.secondaryButton} onPress={() => setLeaving(null)} accessibilityRole="button" accessibilityLabel="Cancel">
                        <Text style={styles.secondaryButtonText}>Cancel</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Pressable style={[styles.button, { flexGrow: 1 }]} onPress={() => void leave(project.id)} disabled={busy} accessibilityRole="button" accessibilityLabel={`Yes, leave ${project.name}`}>
                        <Text style={styles.buttonText}>Yes, leave</Text>
                      </Pressable>
                      <Pressable style={[styles.secondaryButton, { flexGrow: 1 }]} onPress={() => setLeaving(null)} accessibilityRole="button" accessibilityLabel="Stay">
                        <Text style={styles.secondaryButtonText}>Stay</Text>
                      </Pressable>
                    </View>
                  )
                ) : (
                  <Pressable style={styles.secondaryButton} onPress={() => setLeaving(project.id)} accessibilityRole="button" accessibilityLabel={`Leave ${project.name}`}>
                    <Text style={styles.secondaryButtonText}>Leave this project</Text>
                  </Pressable>
                )}
              </View>
            ))}
            <Text style={styles.muted}>
              A project always keeps at least one research lead. What you already sent stays in the project.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
