import * as Crypto from 'expo-crypto';
import { Link, Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSessionState } from '../../src/auth/session-context';
import { getVersion, type LocalForm } from '../../src/forms/form-store';
import { useDb, useForms } from '../../src/forms/forms-context';
import { startInterview, surveysOf, type Interview } from '../../src/interviews/interview-store';
import { useInterviews } from '../../src/interviews/interviews-context';
import { getParticipant, PARTICIPANT_STATUS_TEXT, type Participant } from '../../src/participants/participant-store';
import { listRecordedInterviews, startRecordedInterview, type RecordedInterview } from '../../src/participants/recorded-interview-store';
import { ProblemBox } from '../../src/ui/field';
import { usePalette, useStyles } from '../../src/ui/theme';

const SURVEY_STATUS: Record<Interview['status'], string> = {
  draft: 'not finished',
  queued: 'waiting to send',
  sent: 'sent',
  rejected: 'needs fixing',
};
const RECORDED_STATUS: Record<RecordedInterview['status'], string> = {
  recording: 'in progress',
  queued: 'waiting to send',
  sent: 'sent',
  rejected: 'not accepted by the server',
};

function shortTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** One participant: their consent, and the surveys and recorded interviews done with them. */
export default function ParticipantScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const state = useSessionState();
  const { forms } = useForms();
  const interviews = useInterviews();
  const styles = useStyles();
  const palette = usePalette();
  const [participant, setParticipant] = useState<Participant | null | undefined>(undefined);
  const [surveys, setSurveys] = useState<Interview[]>([]);
  const [recorded, setRecorded] = useState<RecordedInterview[]>([]);
  const [starting, setStarting] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        setParticipant(await getParticipant(db, String(id)));
        setSurveys(await surveysOf(db, String(id)));
        setRecorded(await listRecordedInterviews(db, String(id)));
      })();
    }, [db, id]),
  );

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;
  if (participant === undefined || state.status !== 'signed_in') {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  const own = participant ? forms.filter((f) => f.projectId === participant.projectId) : [];
  const surveyForms = own.filter((f) => f.kind === 'SURVEY');
  const guides = own.filter((f) => f.kind === 'INTERVIEW_GUIDE');

  async function startSurvey(form: LocalForm) {
    if (!participant || state.status !== 'signed_in') return;
    setStarting(form.versionId);
    const version = await getVersion(db, form.versionId);
    if (!version) return setStarting(null);
    const survey = await startInterview(db, { userId: state.user.id, version, participantId: participant.id, newId: Crypto.randomUUID });
    await interviews.reload();
    router.push({ pathname: '/interviews/[id]', params: { id: survey.id } });
    setStarting(null);
  }

  async function startRecorded(form: LocalForm) {
    if (!participant || state.status !== 'signed_in') return;
    setStarting(form.versionId);
    const guide = await getVersion(db, form.versionId);
    if (!guide) return setStarting(null);
    const interview = await startRecordedInterview(db, {
      userId: state.user.id,
      participantId: participant.id,
      guide,
      newId: Crypto.randomUUID,
    });
    router.push({ pathname: '/recorded/[id]', params: { id: interview.id } });
    // The saved interview is ready to open now; refreshing the home-screen
    // counts can finish in the background instead of holding this screen open.
    void interviews.reload();
    setStarting(null);
  }

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable accessibilityRole="link" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <Text style={styles.link}>{'‹ Back'}</Text>
        </Pressable>
        {!participant ? (
          <Text style={styles.text}>This participant is not on the phone.</Text>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header" testID="participant-code">
              {participant.code}
            </Text>
            <View style={styles.card}>
              <Text style={styles.text}>{`Consent given ${participant.consentDate}`}</Text>
              <Text style={styles.text}>
                {participant.recordingConsent ? 'Agreed to be audio-recorded' : 'Did not agree to be recorded: notes only'}
              </Text>
              {participant.consentNote ? <Text style={styles.muted}>{participant.consentNote}</Text> : null}
              <Text style={styles.muted}>{`On the server: ${PARTICIPANT_STATUS_TEXT[participant.status]}`}</Text>
            </View>
            {participant.status === 'rejected' && (
              <ProblemBox
                problem={{
                  title: 'The server did not accept this participant',
                  detail: participant.problems.map((p) => p.message).join(' ') || 'Ask your research lead.',
                }}
                testID="participant-rejected"
              />
            )}

            <Text style={styles.sectionTitle} accessibilityRole="header">
              Fill in a survey
            </Text>
            {surveyForms.length === 0 && <Text style={styles.muted}>No surveys published in this project.</Text>}
            {surveyForms.map((form) => (
              <Pressable
                key={form.versionId}
                style={styles.card}
                onPress={() => void startSurvey(form)}
                disabled={starting !== null}
                accessibilityRole="button"
                accessibilityLabel={`Survey: ${form.title}`}
              >
                <Text style={styles.cardTitle}>{form.title}</Text>
                <Text style={styles.muted}>{`Survey · version ${form.version} · ${form.questionCount} questions`}</Text>
              </Pressable>
            ))}

            <Text style={styles.sectionTitle} accessibilityRole="header">
              Start a recorded interview
            </Text>
            {guides.length === 0 && <Text style={styles.muted}>No interview guides published in this project.</Text>}
            {guides.map((form) => (
              <Pressable
                key={form.versionId}
                style={styles.card}
                onPress={() => void startRecorded(form)}
                disabled={starting !== null}
                accessibilityRole="button"
                accessibilityLabel={`Interview: ${form.title}`}
              >
                <Text style={styles.cardTitle}>{form.title}</Text>
                <Text style={styles.muted}>{`Interview guide · ${form.questionCount} questions`}</Text>
              </Pressable>
            ))}

            {(surveys.length > 0 || recorded.length > 0) && (
              <Text style={styles.sectionTitle} accessibilityRole="header">
                Done with this participant
              </Text>
            )}
            {recorded.map((r) => (
              <Link key={r.id} href={{ pathname: '/recorded/[id]', params: { id: r.id } }} asChild>
                <Pressable style={styles.card} accessibilityRole="button" accessibilityLabel={`Interview ${r.guideTitle}`} testID="recorded-card">
                  <Text style={styles.cardTitle}>{`Interview: ${r.guideTitle}`}</Text>
                  <Text style={styles.muted}>{`${shortTime(r.startedAt)} · ${RECORDED_STATUS[r.status]}`}</Text>
                </Pressable>
              </Link>
            ))}
            {surveys.map((s) => (
              <Link key={s.id} href={{ pathname: '/interviews/[id]', params: { id: s.id } }} asChild>
                <Pressable style={styles.card} accessibilityRole="button" accessibilityLabel={`Survey ${s.formTitle}`} testID="survey-card">
                  <Text style={styles.cardTitle}>{`Survey: ${s.formTitle}`}</Text>
                  <Text style={styles.muted}>{`${shortTime(s.startedAt)} · ${SURVEY_STATUS[s.status]}`}</Text>
                </Pressable>
              </Link>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
