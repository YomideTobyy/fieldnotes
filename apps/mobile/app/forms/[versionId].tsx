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
import { t } from '../../src/i18n';
import { QUESTION_TYPE } from '../../src/i18n/labels';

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
          accessibilityLabel={t('form.backForms')}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        >
          <Text style={styles.link}>{t('form.forms')}</Text>
        </Pressable>
        {form === null ? (
          <Text style={styles.text}>{t('form.thisFormNotPhoneAny')}</Text>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {form.title}
            </Text>
            {form.projectName ? (
              <Text style={styles.muted} testID="form-project">{t('form.projectProjectname', { projectName: form.projectName })}</Text>
            ) : null}
            <Text style={styles.muted}>{t('form.versionVersionSavedThisPhone', { version: form.version })}</Text>
            {form.kind === 'INTERVIEW_GUIDE' ? (
              <View style={styles.note}>
                <Text style={styles.noteText}>{t('form.thisInterviewGuideStartRecorded')}</Text>
              </View>
            ) : (
            <Pressable
              style={styles.button}
              onPress={start}
              disabled={starting}
              accessibilityRole="button"
              accessibilityLabel={t('form.startInterview')}
              accessibilityState={{ busy: starting, disabled: starting }}
            >
              {starting ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>{t('form.startInterview')}</Text>}
            </Pressable>
            )}
            <Text style={styles.sectionTitle}>{t('form.questions')}</Text>
            {(form.definition.questions as Question[]).map((q, index) => (
              <View key={q.id} style={styles.card} testID="question-preview">
                <Text style={styles.cardTitle}>{`${index + 1}. ${q.label}`}</Text>
                <Text style={styles.muted}>{`${t(QUESTION_TYPE[q.type])}${q.required ? ` ${t('form.required')}` : ''}`}</Text>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
