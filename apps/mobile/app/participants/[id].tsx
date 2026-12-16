import * as Crypto from 'expo-crypto';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useSessionState } from '../../src/auth/session-context';
import { getVersion, type LocalForm } from '../../src/forms/form-store';
import { useDb, useForms } from '../../src/forms/forms-context';
import { startInterview, surveysOf, type Interview } from '../../src/interviews/interview-store';
import { useInterviews } from '../../src/interviews/interviews-context';
import { getParticipant, type Participant } from '../../src/participants/participant-store';
import { listRecordedInterviews, startRecordedInterview, type RecordedInterview } from '../../src/participants/recorded-interview-store';
import { ProblemBox } from '../../src/ui/field';
import { Badge, Button, Empty, goBack, Icon, List, ListRow, LoadingScreen, Screen, type Tone } from '../../src/ui/kit';
import { usePalette, useStyles } from '../../src/ui/theme';
import { space } from '../../src/ui/tokens';
import { t } from '../../src/i18n';
import { PARTICIPANT_STATUS, RECORDED_STATUS, SURVEY_STATUS } from '../../src/i18n/labels';

/** One participant: their consent, and the surveys and recorded interviews done with them. */
export default function ParticipantScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const state = useSessionState();
  const { forms } = useForms();
  const interviews = useInterviews();
  const styles = useStyles();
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
  const back = () => goBack('/participants');
  if (participant === undefined || state.status !== 'signed_in') return <LoadingScreen title={t('participant.title')} back={back} />;
  if (!participant) {
    return (
      <Screen title={t('participant.title')} back={back}>
        <Empty icon="person" title={t('participant.gone')} text={t('participant.goneText')} />
      </Screen>
    );
  }

  const own = forms.filter((f) => f.projectId === participant.projectId);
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

  const open = recorded.find((r) => r.status === 'recording');
  const started = [
    ...recorded.map((r) => ({ key: r.id, kind: 'interview' as const, title: r.guideTitle, startedAt: r.startedAt, label: t(RECORDED_STATUS[r.status]), tone: TONE[r.status] })),
    ...surveys.map((s) => ({ key: s.id, kind: 'survey' as const, title: s.formTitle, startedAt: s.startedAt, label: t(SURVEY_STATUS[s.status]), tone: TONE[s.status] })),
  ].sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  return (
    <Screen title={participant.code} titleTestID="participant-code" back={back}>
      <View style={styles.card}>
        <Fact icon="check-circle" text={t('participant.consentGivenConsentdate', { consentDate: t.day(participant.consentDate) })} />
        <Fact icon={participant.recordingConsent ? 'mic' : 'mic-off'} text={participant.recordingConsent ? t('participant.agreedBeAudioRecorded') : t('participant.didNotAgreeBeRecorded')} />
        {participant.consentNote ? <Text style={styles.muted}>{participant.consentNote}</Text> : null}
        {participant.status === 'queued' && (
          <View style={{ flexDirection: 'row' }}>
            <Badge tone="info" text={t(PARTICIPANT_STATUS.queued)} />
          </View>
        )}
      </View>
      {participant.status === 'rejected' && (
        <ProblemBox
          problem={{
            title: t('participant.serverDidNotAcceptThis'),
            detail: participant.problems.map((p) => p.message).join(' ') || t('participant.askYourResearchLead'),
          }}
          testID="participant-rejected"
        />
      )}

      {open && <Button icon="mic" label={t('participant.continue')} onPress={() => router.push({ pathname: '/recorded/[id]', params: { id: open.id } })} />}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('participant.startNew')}
      </Text>
      {own.length === 0 ? (
        <Text style={styles.muted}>{t('participant.nothingPublished')}</Text>
      ) : (
        <List>
          {guides.map((form, index) => (
            <ListRow
              key={form.versionId}
              first={index === 0}
              icon="mic"
              title={form.title}
              detail={t('participant.interviewDetail', { questions: t('labels.questions', { count: form.questionCount }) })}
              spoken={t('participant.startInterview', { title: form.title })}
              onPress={() => void startRecorded(form)}
              busy={starting !== null}
            />
          ))}
          {surveyForms.map((form, index) => (
            <ListRow
              key={form.versionId}
              first={index === 0 && guides.length === 0}
              icon="assignment"
              title={form.title}
              detail={t('participant.surveyDetail', { questions: t('labels.questions', { count: form.questionCount }) })}
              spoken={t('participant.startSurvey', { title: form.title })}
              onPress={() => void startSurvey(form)}
              busy={starting !== null}
            />
          ))}
        </List>
      )}

      {started.length > 0 && (
        <>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('participant.soFar')}
          </Text>
          <List>
            {started.map((item, index) => (
              <ListRow
                key={item.key}
                link
                first={index === 0}
                icon={item.kind === 'interview' ? 'mic' : 'assignment'}
                title={item.title}
                detail={t.when(item.startedAt)}
                badge={<Badge tone={item.tone} text={item.label} />}
                onPress={() => router.push({ pathname: item.kind === 'interview' ? '/recorded/[id]' : '/interviews/[id]', params: { id: item.key } })}
                testID={item.kind === 'interview' ? 'recorded-card' : 'survey-card'}
              />
            ))}
          </List>
        </>
      )}
    </Screen>
  );
}

const TONE: Record<Interview['status'] | RecordedInterview['status'], Tone> = {
  draft: 'warn',
  recording: 'warn',
  queued: 'info',
  sent: 'ok',
  rejected: 'danger',
};

function Fact({ icon, text }: { icon: 'check-circle' | 'mic' | 'mic-off'; text: string }) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <View style={{ flexDirection: 'row', gap: space.s, alignItems: 'center' }}>
      <Icon name={icon} size={20} color={icon === 'mic-off' ? palette.muted : palette.accent} />
      <Text style={[styles.text, { flex: 1 }]}>{text}</Text>
    </View>
  );
}
