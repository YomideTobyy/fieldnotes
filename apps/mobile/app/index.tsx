import { Link, Redirect } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession, useSessionState } from '../src/auth/session-context';
import { useForms, type FormsStatus } from '../src/forms/forms-context';
import { KEEP_SENT_DAYS, type Interview } from '../src/interviews/interview-store';
import { useInterviews, type FieldworkSummary, type SendStatus } from '../src/interviews/interviews-context';
import { usePalette, useStyles } from '../src/ui/theme';
import { t } from '../src/i18n';
import { ROLE } from '../src/i18n/labels';

function formsText(status: FormsStatus, syncedAt: string | null): string {
  const since = syncedAt ? t('home.formsDownloadedSyncedat', { syncedAt: t.when(syncedAt) }) : t('home.noFormsDownloadedYet');
  switch (status.kind) {
    case 'updating':
      return t('home.checkingNewForms');
    case 'updated':
      return status.added === 0
        ? syncedAt
          ? t('home.upToDateSince', { when: t.when(syncedAt) })
          : t('home.upToDateNow')
        : t('home.newFormsDownloaded', { count: status.added });
    case 'offline':
      return t('home.offlineCanTReachServer', { since });
    case 'error':
      return t('home.couldnTCheckNewForms', { message: status.message, since });
    default:
      return since;
  }
}

function sendText(queued: number, status: SendStatus): string {
  const waiting = t('labels.finishedInterviews', { count: queued });
  if (status.kind === 'sending') return queued > 0 ? t('home.sendingWaiting', { waiting }) : t('home.sending');
  if (queued === 0) {
    return status.kind === 'done' && status.sent > 0
      ? t('home.allSentSentJustNow', { sent: t('labels.interviews', { count: status.sent }) })
      : t('home.nothingWaitingSend');
  }
  switch (status.kind) {
    case 'offline':
      return t('home.waitingWaitingSendOfflineThey', { waiting });
    case 'error':
      return t('home.waitingWaitingSendCouldnT', { waiting, message: status.message });
    default:
      return t('home.waitingWaitingSend', { waiting });
  }
}

/** Participants, recorded interviews and audio waiting to send (Phase 6), or null when none. */
function fieldworkText(f: FieldworkSummary): string | null {
  const parts = [
    f.participantsWaiting > 0 ? t('labels.participants', { count: f.participantsWaiting }) : null,
    f.waiting > 0 ? t('labels.recordedInterviews', { count: f.waiting }) : null,
    f.audioWaiting > 0 ? t('labels.audioRecordings', { count: f.audioWaiting }) : null,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return t('home.alsoWaitingSendValue', { value: parts.join(', ') });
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
          {t('home.helloUsername', { userName: state.user.name })}
        </Text>

        {interviews.lastFinished && (
          <View style={styles.note} testID="finished-note">
            <Text style={styles.noteText}>
              {t('home.interviewFinishedLastfinishedSavedThis', { lastFinished: interviews.lastFinished })}
            </Text>
          </View>
        )}

        {/* Sending */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t('home.sending2')}</Text>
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
            <Text style={styles.muted}>{t('home.recordedNotFinished', { count: fieldwork.inProgress })}</Text>
          )}
          {fieldwork.rejected > 0 && (
            <Text style={styles.warning}>{t('home.recordedRejected', { count: fieldwork.rejected })}</Text>
          )}
          {interviews.sent > 0 && (
            <Text style={styles.muted} testID="sent-count">
              {t('home.sentFromThisPhoneLast', { KEEP_SENT_DAYS, sent: interviews.sent })}
            </Text>
          )}
          {(interviews.queued > 0 || fieldworkWaiting) && (
            <Pressable
              style={styles.secondaryButton}
              onPress={() => void interviews.sendNow()}
              disabled={sending}
              accessibilityRole="button"
              accessibilityLabel={t('home.sendNow')}
              accessibilityState={{ busy: sending, disabled: sending }}
            >
              {sending ? <ActivityIndicator color={palette.accent} /> : <Text style={styles.secondaryButtonText}>{t('home.sendNow')}</Text>}
            </Pressable>
          )}
        </View>

        {interviews.otherAccounts > 0 && (
          <Text style={styles.muted}>
            {t('home.otheraccountsFromAnotherAccountThis', { count: interviews.otherAccounts })}
          </Text>
        )}

        <InterviewList
          title={t('home.needsFixing')}
          hint={t('home.serverDidNotAcceptThese')}
          items={interviews.rejected}
          testID="rejected-interview"
        />
        <InterviewList title={t('home.notFinished')} hint={t('home.tapOneContinue')} items={interviews.drafts} testID="draft-interview" />

        {/* Forms */}
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {t('home.startInterview')}
        </Text>
        <Text style={problemStatus(formsStatus.kind) ? styles.warning : styles.muted} testID="forms-status">
          {formsText(formsStatus, syncedAt)}
        </Text>
        {projects.length === 0 && !updating && (
          <View style={styles.note} testID="no-projects">
            <Text style={styles.noteText}>
              {t('home.youNotAnyProjectYet')}
            </Text>
          </View>
        )}
        {projects.length > 0 && forms.length === 0 && !updating && (
          <Text style={styles.muted}>{t('home.noPublishedFormsYourProjects')}</Text>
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
                {`${project.name} · ${t(ROLE[project.role])}`}
              </Text>
              <Link href={{ pathname: '/projects/[projectId]', params: { projectId: project.id } }} asChild>
                <Pressable
                  style={withParticipants ? styles.button : styles.secondaryButton}
                  accessibilityRole="link"
                  accessibilityLabel={t('home.participantsName', { name: project.name })}
                  testID="participants-link"
                >
                  <Text style={withParticipants ? styles.buttonText : styles.secondaryButtonText}>
                    {withParticipants ? t('home.participantsSurveysInterviews') : t('home.participants')}
                  </Text>
                </Pressable>
              </Link>
              {withParticipants ? (
                <Text style={styles.muted}>{t('home.addParticipantTheirConsentThen', { participantPrefix: project.participantPrefix })}</Text>
              ) : (
                <>
                  {surveys.length === 0 && <Text style={styles.muted}>{t('home.noPublishedSurveysYet')}</Text>}
                  {surveys.map((form) => (
                <Link key={form.formId} href={{ pathname: '/forms/[versionId]', params: { versionId: form.versionId } }} asChild>
                  <Pressable style={styles.card} accessibilityRole="button" accessibilityLabel={form.title} testID="form-card">
                    <Text style={styles.cardTitle}>{form.title}</Text>
                    <Text style={styles.muted}>
                      {t('home.versionVersionQuestioncount', { version: form.version, questionCount: t('labels.questions', { count: form.questionCount }) })}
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
          <Pressable style={styles.secondaryButton} accessibilityRole="link" accessibilityLabel={t('home.joinProject')}>
            <Text style={styles.secondaryButtonText}>{t('home.joinProject')}</Text>
          </Pressable>
        </Link>
        <Link href="/account" asChild>
          <Pressable style={styles.secondaryButton} accessibilityRole="link" accessibilityLabel={t('home.yourAccount')} testID="account-link">
            <Text style={styles.secondaryButtonText}>{t('home.yourAccountNamePasswordDevices')}</Text>
          </Pressable>
        </Link>
        <Pressable
          style={styles.secondaryButton}
          onPress={() => void update()}
          disabled={updating}
          accessibilityRole="button"
          accessibilityLabel={t('home.updateForms')}
          accessibilityState={{ busy: updating, disabled: updating }}
        >
          {updating ? <ActivityIndicator color={palette.accent} /> : <Text style={styles.secondaryButtonText}>{t('home.updateForms')}</Text>}
        </Pressable>

        {/* Account */}
        <View style={[styles.card, { marginTop: 24 }]}>
          <Text style={styles.text} testID="signed-in-as">{t('home.signedAsEmail', { email: state.user.email })}</Text>
          <Text style={styles.muted}>{t('home.serverServerurl', { serverUrl: state.serverUrl })}</Text>
        </View>
        {confirmSignOut ? (
          <View style={styles.errorBox} testID="confirm-sign-out">
            <Text style={styles.errorTitle}>{t('home.notSentYet', { count: unsent })}</Text>
            <Text style={styles.errorText}>
              {t('home.theyStayThisPhoneSent', { email: state.user.email })}
            </Text>
            <View style={styles.row}>
              <Pressable
                style={[styles.secondaryButton, { flexGrow: 1 }]}
                onPress={() => void session.signOut()}
                accessibilityRole="button"
                accessibilityLabel={t('home.signOutAnyway')}
              >
                <Text style={styles.secondaryButtonText}>{t('home.signOutAnyway')}</Text>
              </Pressable>
              <Pressable
                style={[styles.button, { flexGrow: 1 }]}
                onPress={() => setConfirmSignOut(false)}
                accessibilityRole="button"
                accessibilityLabel={t('home.staySigned')}
              >
                <Text style={styles.buttonText}>{t('home.staySigned')}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable
            style={styles.secondaryButton}
            onPress={() => (unsent > 0 ? setConfirmSignOut(true) : void session.signOut())}
            accessibilityRole="button"
            accessibilityLabel={t('home.signOut')}
          >
            <Text style={styles.secondaryButtonText}>{t('home.signOut')}</Text>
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
              {t('home.lengthLastChangedUpdatedat', { answers: t('labels.answers', { count: Object.values(item.answers).filter((v) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)).length }), updatedAt: t.when(item.updatedAt) })}
            </Text>
          </Pressable>
        </Link>
      ))}
    </>
  );
}
