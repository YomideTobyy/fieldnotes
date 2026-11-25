import type { Question } from '@fieldnotes/shared';
import * as Crypto from 'expo-crypto';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSessionState } from '../../src/auth/session-context';
import { getVersion, type LocalFormVersion } from '../../src/forms/form-store';
import { useDb } from '../../src/forms/forms-context';
import { startInterview } from '../../src/interviews/interview-store';
import { useInterviews } from '../../src/interviews/interviews-context';
import { usePalette, useStyles } from '../../src/ui/theme';

const TYPE_LABELS: Record<Question['type'], string> = {
  short_text: 'Short text',
  long_text: 'Long text',
  number: 'Number',
  single_choice: 'One choice',
  multiple_choice: 'Several choices',
  date: 'Date',
  yes_no: 'Yes / no',
};

/** One form, read from the phone (works offline): start an interview, or look through its questions. */
export default function FormScreen() {
  const { versionId } = useLocalSearchParams<{ versionId: string }>();
  const db = useDb();
  const state = useSessionState();
  const styles = useStyles();
  const palette = usePalette();
  const interviews = useInterviews();
  const [form, setForm] = useState<LocalFormVersion | null | undefined>(undefined);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    void getVersion(db, String(versionId)).then(setForm);
  }, [db, versionId]);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;

  async function start() {
    if (!form || state.status !== 'signed_in') return;
    setStarting(true);
    const interview = await startInterview(db, { userId: state.user.id, version: form, newId: Crypto.randomUUID });
    interviews.setLastFinished(null);
    await interviews.reload();
    // Replaces this screen: "back" from the interview goes home.
    router.replace({ pathname: '/interviews/[id]', params: { id: interview.id } });
  }
  if (form === undefined) {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* Back to the existing forms screen (not a new copy of it on top). */}
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Back to forms"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        >
          <Text style={styles.link}>{'‹ Forms'}</Text>
        </Pressable>
        {form === null ? (
          <Text style={styles.text}>This form is not on the phone any more. Go back and update the forms.</Text>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {form.title}
            </Text>
            {form.projectName ? (
              <Text style={styles.muted} testID="form-project">{`Project: ${form.projectName}`}</Text>
            ) : null}
            <Text style={styles.muted}>{`Version ${form.version} · saved on this phone, works offline`}</Text>
            {form.kind === 'INTERVIEW_GUIDE' ? (
              <View style={styles.note}>
                <Text style={styles.noteText}>This is an interview guide: start a recorded interview from a participant.</Text>
              </View>
            ) : (
            <Pressable
              style={styles.button}
              onPress={start}
              disabled={starting}
              accessibilityRole="button"
              accessibilityLabel="Start interview"
              accessibilityState={{ busy: starting, disabled: starting }}
            >
              {starting ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>Start interview</Text>}
            </Pressable>
            )}
            <Text style={styles.sectionTitle}>Questions</Text>
            {(form.definition.questions as Question[]).map((q, index) => (
              <View key={q.id} style={styles.card} testID="question-preview">
                <Text style={styles.cardTitle}>{`${index + 1}. ${q.label}`}</Text>
                <Text style={styles.muted}>{`${TYPE_LABELS[q.type]}${q.required ? ' · required' : ''}`}</Text>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
