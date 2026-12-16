import * as Crypto from 'expo-crypto';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useSessionState } from '../../../src/auth/session-context';
import { useDb, useForms } from '../../../src/forms/forms-context';
import { todayIso } from '../../../src/interviews/answer-text';
import { useInterviews } from '../../../src/interviews/interviews-context';
import { addParticipant, nextParticipantCode } from '../../../src/participants/participant-store';
import { missingPrefixHelp } from '../../../src/participants/prefix-help';
import { Check, Field, ProblemBox } from '../../../src/ui/field';
import { Button, Empty, goBack, Screen } from '../../../src/ui/kit';
import { useStyles } from '../../../src/ui/theme';
import { t } from '../../../src/i18n';

/**
 * Adding a participant. Consent comes first: there is no way to add one (and
 * so to collect anything about them) without saying they agreed, and when.
 */
export default function NewParticipant() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const db = useDb();
  const state = useSessionState();
  const { projects } = useForms();
  const interviews = useInterviews();
  const styles = useStyles();
  const project = projects.find((p) => p.id === projectId);

  const [code, setCode] = useState<string | null>(null);
  const [consented, setConsented] = useState(false);
  const [consentDate, setConsentDate] = useState(todayIso());
  const [recordingConsent, setRecordingConsent] = useState(false);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const serverUrl = state.status === 'signed_in' ? state.serverUrl : null;
  useEffect(() => {
    if (!serverUrl || !project?.participantPrefix) return;
    void nextParticipantCode(db, {
      serverUrl,
      projectId: project.id,
      prefix: project.participantPrefix,
      serverLast: project.lastParticipantNumber,
    }).then(setCode);
  }, [db, serverUrl, project]);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;
  if (state.status !== 'signed_in') return null;

  async function save() {
    if (state.status !== 'signed_in' || !project?.participantPrefix) return;
    if (!consented) {
      setProblem(t('newParticipant.tickConsentBoxFirstNothing'));
      return;
    }
    setSaving(true);
    setProblem(null);
    try {
      const added = await addParticipant(db, {
        serverUrl: state.serverUrl,
        userId: state.user.id,
        projectId: project.id,
        prefix: project.participantPrefix,
        serverLast: project.lastParticipantNumber,
        consentDate: consentDate.trim(),
        recordingConsent,
        consentNote: note,
        newId: Crypto.randomUUID,
      });
      await interviews.reload();
      void interviews.sendNow();
      router.replace({ pathname: '/participants/[id]', params: { id: added.id } });
    } catch (error) {
      setProblem((error as Error).message);
      setSaving(false);
    }
  }

  const back = () => goBack('/participants');
  if (!project?.participantPrefix) {
    return (
      <Screen title={t('newParticipant.newParticipant')} back={back}>
        <Empty
          icon="people"
          title={project ? t('participants.noPrefix') : t('newParticipant.thisProjectNotPhoneAny')}
          text={project ? missingPrefixHelp(project.name, project.role) : undefined}
          testID="no-prefix"
        />
      </Screen>
    );
  }

  return (
    <Screen
      title={t('newParticipant.newParticipant')}
      subtitle={project.name}
      back={back}
      footer={<Button label={t('newParticipant.saveParticipant')} onPress={() => void save()} busy={saving} disabled={!code} />}
    >
      <View style={[styles.card, { alignItems: 'center' }]}>
        <Text style={styles.code} testID="new-code">
          {code ?? '...'}
        </Text>
        <Text style={styles.muted}>{t('newParticipant.codeHelp')}</Text>
      </View>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('newParticipant.consent')}
      </Text>
      <Check label={t('newParticipant.participantHasGivenInformedConsent')} checked={consented} onChange={setConsented} />
      <Check label={t('newParticipant.theyAgreedBeAudioRecorded')} checked={recordingConsent} onChange={setRecordingConsent} />
      <Field
        label={t('newParticipant.dateConsentWasGivenYyyy')}
        value={consentDate}
        onChangeText={setConsentDate}
        autoCapitalize="none"
        autoCorrect={false}
        inputMode="numeric"
      />
      <Field
        label={t('newParticipant.howConsentWasGivenOptional')}
        value={note}
        onChangeText={setNote}
        placeholder={t('newParticipant.exampleSignedFormVerbalTape')}
      />
      {problem && <ProblemBox problem={{ title: t('newParticipant.canTAddThisParticipant'), detail: problem }} testID="participant-problem" />}
    </Screen>
  );
}
