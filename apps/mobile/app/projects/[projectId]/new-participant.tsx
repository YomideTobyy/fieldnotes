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
      setProblem('Tick the consent box first: nothing can be collected without consent.');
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
        <Pressable accessibilityRole="link" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <Text style={styles.link}>{'‹ Participants'}</Text>
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          New participant
        </Text>
        {!project?.participantPrefix ? (
          <Text style={styles.text} testID="no-prefix">
            {project ? missingPrefixHelp(project.name, project.role) : 'This project is not on the phone any more.'}
          </Text>
        ) : (
          <>
            <Text style={styles.muted}>{project.name}</Text>
            <View style={styles.card}>
              <Text style={styles.muted}>Their code (no names are stored)</Text>
              <Text style={styles.title} testID="new-code">
                {code ?? '...'}
              </Text>
            </View>

            <Text style={styles.sectionTitle}>Consent</Text>
            <Check label="The participant has given informed consent" checked={consented} onChange={setConsented} />
            <Field
              label="Date consent was given (YYYY-MM-DD)"
              value={consentDate}
              onChangeText={setConsentDate}
              autoCapitalize="none"
              autoCorrect={false}
              inputMode="numeric"
            />
            <Check label="They agreed to be audio-recorded" checked={recordingConsent} onChange={setRecordingConsent} />
            <Field
              label="How consent was given (optional)"
              value={note}
              onChangeText={setNote}
              placeholder="For example: signed form, verbal on tape"
            />
            {problem && <ProblemBox problem={{ title: "Can't add this participant yet", detail: problem }} testID="participant-problem" />}
            <Pressable
              style={styles.button}
              onPress={() => void save()}
              disabled={saving || !code}
              accessibilityRole="button"
              accessibilityLabel="Save participant"
              accessibilityState={{ busy: saving, disabled: saving || !code }}
            >
              {saving ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>Save participant</Text>}
            </Pressable>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
