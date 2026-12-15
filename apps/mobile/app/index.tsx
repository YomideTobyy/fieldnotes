import { PROJECT_ROLE_LABELS } from '@fieldnotes/shared';
import { Link, Redirect } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession, useSessionState } from '../src/auth/session-context';
import { useForms, type FormsStatus } from '../src/forms/forms-context';
import { KEEP_SENT_DAYS, type Interview } from '../src/interviews/interview-store';
import { useInterviews, type FieldworkSummary, type SendStatus } from '../src/interviews/interviews-context';
import { usePalette, useStyles } from '../src/ui/theme';

/** "24 Nov, 10:32" in the phone's own time zone. */
function shortTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function formsText(status: FormsStatus, syncedAt: string | null): string {
  const since = syncedAt ? `Forms downloaded ${shortTime(syncedAt)}.` : 'No forms downloaded yet.';
  switch (status.kind) {
    case 'updating':
      return 'Checking for new forms...';
    case 'updated':
      return status.added === 0
        ? `Up to date (checked ${syncedAt ? shortTime(syncedAt) : 'now'}).`
        : `${plural(status.added, 'new form version', 'new form versions')} downloaded.`;
    case 'offline':
      return `Offline: can't reach the server. ${since} They work without a connection.`;
    case 'error':
      return `Couldn't check for new forms (${status.message}). ${since}`;
    default:
      return since;
  }
}

function sendText(queued: number, status: SendStatus): string {
  const waiting = plural(queued, 'finished interview', 'finished interviews');
  if (status.kind === 'sending') return queued > 0 ? `Sending ${waiting}...` : 'Sending...';
  if (queued === 0) {
    return status.kind === 'done' && status.sent > 0
      ? `All sent: ${plural(status.sent, 'interview', 'interviews')} just now.`
      : 'Nothing waiting to send.';
  }
  switch (status.kind) {
    case 'offline':
      return `${waiting} waiting to send. Offline: they are safe on this phone and will be sent when there's a connection.`;
    case 'error':
      return `${waiting} waiting to send. Couldn't send: ${status.message}`;
    default:
      return `${waiting} waiting to send.`;
  }
}

/** Participants, recorded interviews and audio waiting to send (Phase 6), or null when none. */
function fieldworkText(f: FieldworkSummary): string | null {
  const parts = [
    f.participantsWaiting > 0 ? plural(f.participantsWaiting, 'participant', 'participants') : null,
    f.waiting > 0 ? plural(f.waiting, 'recorded interview', 'recorded interviews') : null,
    f.audioWaiting > 0 ? plural(f.audioWaiting, 'audio recording', 'audio recordings') : null,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return `Also waiting to send: ${parts.join(', ')}.`;
}

/** Home: interviews in progress and waiting to send, the forms, and who is signed in. */
export default function Home() {
  const session = useSession();
  const state = useSessionState();
  const { forms, projects, syncedAt, status: formsStatus, update } = useForms();
  const interviews = useInterviews();
  const styles = useStyles();
  const palette = usePalette();
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  if (state.status === 'loading') {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }
  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;

  const updating = formsStatus.kind === 'updating';
  const sending = interviews.sendStatus.kind === 'sending';
  const fieldwork = interviews.fieldwork;
  const unsent =
    interviews.drafts.length +
    interviews.rejected.length +
    interviews.queued +
    fieldwork.participantsWaiting +
    fieldwork.inProgress +
    fieldwork.waiting +
    fieldwork.audioWaiting;
  const fieldworkWaiting = fieldworkText(fieldwork);
  const problemStatus = (kind: string) => kind === 'offline' || kind === 'error';

  const refresh = async () => {
    await Promise.all([update(), interviews.sendNow()]);
  };

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => void refresh()} />}
      >
        <Text style={styles.title} accessibilityRole="header">
          {`Hello, ${state.user.name}`}
        </Text>

        {interviews.lastFinished && (
          <View style={styles.note} testID="finished-note">
            <Text style={styles.noteText}>
              {`Interview finished: ${interviews.lastFinished}. It is saved on this phone and sent automatically.`}
            </Text>
          </View>
        )}

        {/* Sending */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Sending</Text>
          <Text
            style={problemStatus(interviews.sendStatus.kind) && interviews.queued > 0 ? styles.warning : styles.muted}
            testID="send-status"
          >
            {sendText(interviews.queued, interviews.sendStatus)}
          </Text>
          {fieldworkWaiting && (
            <Text style={styles.muted} testID="fieldwork-status">
              {fieldworkWaiting}
            </Text>
          )}
          {fieldwork.inProgress > 0 && (
            <Text style={styles.muted}>{`${plural(fieldwork.inProgress, 'recorded interview', 'recorded interviews')} not finished (open the participant to continue).`}</Text>
          )}
          {fieldwork.rejected > 0 && (
            <Text style={styles.warning}>{`${plural(fieldwork.rejected, 'recorded interview was', 'recorded interviews were')} not accepted by the server: ask your research lead.`}</Text>
          )}
          {interviews.sent > 0 && (
            <Text style={styles.muted} testID="sent-count">
              {`Sent from this phone (last ${KEEP_SENT_DAYS} days): ${interviews.sent}`}
            </Text>
          )}
          {(interviews.queued > 0 || fieldworkWaiting) && (
            <Pressable
              style={styles.secondaryButton}
              onPress={() => void interviews.sendNow()}
              disabled={sending}
              accessibilityRole="button"
              accessibilityLabel="Send now"
              accessibilityState={{ busy: sending, disabled: sending }}
            >
              {sending ? <ActivityIndicator color={palette.accent} /> : <Text style={styles.secondaryButtonText}>Send now</Text>}
            </Pressable>
          )}
        </View>

        {interviews.otherAccounts > 0 && (
          <Text style={styles.muted}>
            {`${plural(interviews.otherAccounts, 'interview', 'interviews')} from another account on this phone ${
              interviews.otherAccounts === 1 ? 'is' : 'are'
            } waiting: they are sent when that account signs in again.`}
          </Text>
        )}

        <InterviewList
          title="Needs fixing"
          hint="The server did not accept these. Open one to see why."
          items={interviews.rejected}
          testID="rejected-interview"
        />
        <InterviewList title="Not finished" hint="Tap one to continue." items={interviews.drafts} testID="draft-interview" />

        {/* Forms */}
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Start an interview
        </Text>
        <Text style={problemStatus(formsStatus.kind) ? styles.warning : styles.muted} testID="forms-status">
          {formsText(formsStatus, syncedAt)}
        </Text>
        {projects.length === 0 && !updating && (
          <View style={styles.note} testID="no-projects">
            <Text style={styles.noteText}>
              You are not in any project yet. Ask your research lead for the project's join code, then tap "Join a
              project".
            </Text>
          </View>
        )}
        {projects.length > 0 && forms.length === 0 && !updating && (
          <Text style={styles.muted}>No published forms in your projects yet. Connect, then tap "Update forms".</Text>
        )}
        {/* Each project, with its forms (one account can be in several). */}
        {/* With a participant prefix, surveys and interviews are done with a
            participant (consent first). Without one, surveys are filled in
            on their own, as before Phase 6. */}
        {projects.map((project) => {
          const own = forms.filter((f) => f.projectId === project.id);
          const surveys = own.filter((f) => f.kind === 'SURVEY');
          const withParticipants = project.participantPrefix !== null;
          return (
            <View key={project.id} style={{ gap: 8 }} testID="project-section">
              <Text style={styles.label} accessibilityRole="header" testID="project-heading">
                {`${project.name} · ${PROJECT_ROLE_LABELS[project.role]}`}
              </Text>
              <Link href={{ pathname: '/projects/[projectId]', params: { projectId: project.id } }} asChild>
                <Pressable
                  style={withParticipants ? styles.button : styles.secondaryButton}
                  accessibilityRole="link"
                  accessibilityLabel={`Participants in ${project.name}`}
                  testID="participants-link"
                >
                  <Text style={withParticipants ? styles.buttonText : styles.secondaryButtonText}>
                    {withParticipants ? 'Participants: surveys and interviews' : 'Participants'}
                  </Text>
                </Pressable>
              </Link>
              {withParticipants ? (
                <Text style={styles.muted}>{`Add a participant (with their consent), then fill in surveys and record interviews with them. Your codes: ${project.participantPrefix}-001, ${project.participantPrefix}-002...`}</Text>
              ) : (
                <>
                  {surveys.length === 0 && <Text style={styles.muted}>No published surveys yet.</Text>}
                  {surveys.map((form) => (
                <Link key={form.formId} href={{ pathname: '/forms/[versionId]', params: { versionId: form.versionId } }} asChild>
                  <Pressable style={styles.card} accessibilityRole="button" accessibilityLabel={form.title} testID="form-card">
                    <Text style={styles.cardTitle}>{form.title}</Text>
                    <Text style={styles.muted}>
                      {`Version ${form.version} · ${plural(form.questionCount, 'question', 'questions')}`}
                    </Text>
                  </Pressable>
                </Link>
                  ))}
                </>
              )}
            </View>
          );
        })}
        <Link href="/join" asChild>
          <Pressable style={styles.secondaryButton} accessibilityRole="link" accessibilityLabel="Join a project">
            <Text style={styles.secondaryButtonText}>Join a project</Text>
          </Pressable>
        </Link>
        <Link href="/account" asChild>
          <Pressable style={styles.secondaryButton} accessibilityRole="link" accessibilityLabel="Your account" testID="account-link">
            <Text style={styles.secondaryButtonText}>Your account (name, password, devices)</Text>
          </Pressable>
        </Link>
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

        {/* Account */}
        <View style={[styles.card, { marginTop: 24 }]}>
          <Text style={styles.text} testID="signed-in-as">{`Signed in as ${state.user.email}`}</Text>
          <Text style={styles.muted}>{`Server: ${state.serverUrl}`}</Text>
        </View>
        {confirmSignOut ? (
          <View style={styles.errorBox} testID="confirm-sign-out">
            <Text style={styles.errorTitle}>{`${plural(unsent, 'interview is', 'interviews are')} not sent yet`}</Text>
            <Text style={styles.errorText}>
              {`They stay on this phone and are sent when you sign in again as ${state.user.email}.`}
            </Text>
            <View style={styles.row}>
              <Pressable
                style={[styles.secondaryButton, { flexGrow: 1 }]}
                onPress={() => void session.signOut()}
                accessibilityRole="button"
                accessibilityLabel="Sign out anyway"
              >
                <Text style={styles.secondaryButtonText}>Sign out anyway</Text>
              </Pressable>
              <Pressable
                style={[styles.button, { flexGrow: 1 }]}
                onPress={() => setConfirmSignOut(false)}
                accessibilityRole="button"
                accessibilityLabel="Stay signed in"
              >
                <Text style={styles.buttonText}>Stay signed in</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable
            style={styles.secondaryButton}
            onPress={() => (unsent > 0 ? setConfirmSignOut(true) : void session.signOut())}
            accessibilityRole="button"
            accessibilityLabel="Sign out"
          >
            <Text style={styles.secondaryButtonText}>Sign out</Text>
          </Pressable>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function InterviewList({ title, hint, items, testID }: { title: string; hint: string; items: Interview[]; testID: string }) {
  const styles = useStyles();
  if (items.length === 0) return null;
  return (
    <>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {`${title} (${items.length})`}
      </Text>
      <Text style={styles.muted}>{hint}</Text>
      {items.map((item) => (
        <Link key={item.id} href={{ pathname: '/interviews/[id]', params: { id: item.id } }} asChild>
          <Pressable style={styles.card} accessibilityRole="button" accessibilityLabel={item.formTitle} testID={testID}>
            <Text style={styles.cardTitle}>{item.formTitle}</Text>
            {item.projectName ? <Text style={styles.muted}>{item.projectName}</Text> : null}
            <Text style={styles.muted}>
              {`${plural(Object.values(item.answers).filter((v) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)).length, 'answer', 'answers')} · last changed ${shortTime(item.updatedAt)}`}
            </Text>
          </Pressable>
        </Link>
      ))}
    </>
  );
}
