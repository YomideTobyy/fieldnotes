import * as Crypto from 'expo-crypto';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSessionState } from '../../../src/auth/session-context';
import { useDb, useForms } from '../../../src/forms/forms-context';
import { todayIso } from '../../../src/interviews/answer-text';
import { useInterviews } from '../../../src/interviews/interviews-context';
import { addParticipant, nextParticipantCode } from '../../../src/participants/participant-store';
import { missingPrefixHelp } from '../../../src/participants/prefix-help';
import { Check, Field, ProblemBox } from '../../../src/ui/field';
import { usePalette, useStyles } from '../../../src/ui/theme';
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
  const palette = usePalette();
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

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="link" accessibilityLabel={t('newParticipant.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <Text style={styles.link}>{t('newParticipant.participants')}</Text>
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          {t('newParticipant.newParticipant')}
        </Text>
        {!project?.participantPrefix ? (
          <Text style={styles.text} testID="no-prefix">
            {project ? missingPrefixHelp(project.name, project.role) : t('newParticipant.thisProjectNotPhoneAny')}
          </Text>
        ) : (
          <>
            <Text style={styles.muted}>{project.name}</Text>
            <View style={styles.card}>
              <Text style={styles.muted}>{t('newParticipant.theirCodeNoNamesStored')}</Text>
              <Text style={styles.title} testID="new-code">
                {code ?? '...'}
              </Text>
            </View>

            <Text style={styles.sectionTitle}>{t('newParticipant.consent')}</Text>
            <Check label={t('newParticipant.participantHasGivenInformedConsent')} checked={consented} onChange={setConsented} />
            <Field
              label={t('newParticipant.dateConsentWasGivenYyyy')}
              value={consentDate}
              onChangeText={setConsentDate}
              autoCapitalize="none"
              autoCorrect={false}
              inputMode="numeric"
            />
            <Check label={t('newParticipant.theyAgreedBeAudioRecorded')} checked={recordingConsent} onChange={setRecordingConsent} />
            <Field
              label={t('newParticipant.howConsentWasGivenOptional')}
              value={note}
              onChangeText={setNote}
              placeholder={t('newParticipant.exampleSignedFormVerbalTape')}
            />
            {problem && <ProblemBox problem={{ title: t('newParticipant.canTAddThisParticipant'), detail: problem }} testID="participant-problem" />}
            <Pressable
              style={styles.button}
              onPress={() => void save()}
              disabled={saving || !code}
              accessibilityRole="button"
              accessibilityLabel={t('newParticipant.saveParticipant')}
              accessibilityState={{ busy: saving, disabled: saving || !code }}
            >
              {saving ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>{t('newParticipant.saveParticipant')}</Text>}
            </Pressable>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
