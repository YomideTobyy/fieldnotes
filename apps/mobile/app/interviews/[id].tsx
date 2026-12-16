import { formatAnswer, type AnswerError, type Answers, type FormDefinition, validateAnswers } from '@fieldnotes/shared';
import * as Crypto from 'expo-crypto';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSessionState } from '../../src/auth/session-context';
import { getVersion, type LocalFormVersion } from '../../src/forms/form-store';
import { useDb } from '../../src/forms/forms-context';
import {
  answeredOnly,
  deleteInterview,
  finishInterview,
  getInterview,
  isEditable,
  saveAnswers,
  type Interview,
} from '../../src/interviews/interview-store';
import { useInterviews } from '../../src/interviews/interviews-context';
import { QuestionInput } from '../../src/interviews/question-input';
import { usePalette, useStyles } from '../../src/ui/theme';
import { t } from '../../src/i18n';

/** How long after the last change the draft is saved (and always on leaving). */
const SAVE_DELAY_MS = 300;

/**
 * Filling in one interview. Everything is saved on the phone as you go, so
 * you can leave and continue later, with or without a signal. "Finish"
 * checks the answers with the server's own rules, then queues it for sending.
 */
export default function InterviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const state = useSessionState();
  const interviews = useInterviews();
  // The home screen's lists, refreshed after each save (a ref, so saving
  // never re-runs the loading effect below and resets what is being typed).
  const reloadLists = useRef(interviews.reload);
  reloadLists.current = interviews.reload;
  const styles = useStyles();
  const palette = usePalette();
  const scroll = useRef<ScrollViewInstance>(null);
  // Back to the home screen underneath (never a second copy of it on top).
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const [interview, setInterview] = useState<Interview | null | undefined>(undefined);
  const [form, setForm] = useState<LocalFormVersion | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  /** Shown after "Finish" was tried; from then on they update as answers change. */
  const [errors, setErrors] = useState<AnswerError[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  // Saving: the latest answers wait here until saved.
  const pending = useRef<Answers | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const toSave = pending.current;
    pending.current = null;
    if (!toSave) return;
    await saveAnswers(db, String(id), toSave);
    await reloadLists.current();
  }, [db, id]);

  useEffect(() => {
    void (async () => {
      const found = await getInterview(db, String(id));
      setInterview(found);
      if (!found) return;
      setAnswers(found.answers);
      setForm(await getVersion(db, found.formVersionId));
    })();
    // Leaving the screen saves what was typed last.
    return () => void flush();
  }, [db, id, flush]);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;
  if (interview === undefined) {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  const definition = form?.definition as FormDefinition | undefined;
  const editable = interview !== null && isEditable(interview);

  function change(questionId: string, value: Answers[string] | undefined) {
    const next = { ...answers, [questionId]: value ?? null };
    setAnswers(next);
    if (errors && definition) setErrors(validateAnswers(definition, answeredOnly(next)));
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  async function finish() {
    if (!definition || !interview) return;
    setBusy(true);
    await flush();
    const result = await finishInterview(db, interview.id, definition, { newId: Crypto.randomUUID });
    setBusy(false);
    if (!result.ok) {
      setErrors(result.errors);
      scroll.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    interviews.setLastFinished(result.interview.formTitle);
    await interviews.reload();
    void interviews.sendNow();
    back();
  }

  async function remove() {
    if (!interview) return;
    if (timer.current) clearTimeout(timer.current);
    pending.current = null;
    await deleteInterview(db, interview.id);
    await interviews.reload();
    back();
  }
  const errorFor = (questionId: string) => errors?.find((e) => e.questionId === questionId);

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t('survey.backHome')}
          onPress={async () => {
            await flush(); // saved (and listed) before leaving
            back();
          }}
        >
          <Text style={styles.link}>{t('survey.home')}</Text>
        </Pressable>

        {!interview || !definition ? (
          <Text style={styles.text}>
            {interview
              ? t('survey.formThisInterviewNotPhone')
              : t('survey.thisInterviewNotPhoneAny')}
          </Text>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {interview.formTitle}
            </Text>
            <Text style={styles.muted}>
              {editable
                ? t('survey.savedThisPhoneAsYou')
                : interview.status === 'queued'
                  ? t('survey.finishedWillBeSentWhen')
                  : interview.sentAt
                    ? t('survey.sentAt', { when: t.when(interview.sentAt) })
                    : t('survey.sent')}
            </Text>

            {interview.status === 'rejected' && interview.problems.length > 0 && (
              <View style={styles.errorBox} accessibilityRole="alert" testID="server-problems">
                <Text style={styles.errorTitle}>{t('survey.serverDidNotAcceptThis')}</Text>
                {interview.problems.map((p, index) => (
                  <Text key={index} style={styles.errorText}>{`• ${p.message}`}</Text>
                ))}
                <Text style={styles.errorText}>{t('survey.fixBelowFinishAgain')}</Text>
              </View>
            )}

            {errors && errors.length > 0 && (
              <View style={styles.errorBox} accessibilityRole="alert" testID="finish-problems">
                <Text style={styles.errorTitle}>
                  {t('survey.answersNeedAttention', { count: errors.length })}
                </Text>
                {errors
                  .filter((e) => e.questionId === null)
                  .map((e, index) => (
                    <Text key={index} style={styles.errorText}>
                      {e.message}
                    </Text>
                  ))}
              </View>
            )}

            {definition.questions.map((question, index) => {
              const problem = errorFor(question.id);
              return (
                <View
                  key={question.id}
                  style={[styles.questionCard, problem && styles.questionCardError]}
                  testID="question"
                >
                  <Text style={styles.cardTitle}>
                    {`${index + 1}. ${question.label}`}
                    {question.required ? <Text style={styles.warning}> *</Text> : null}
                  </Text>
                  {editable ? (
                    <QuestionInput
                      question={question}
                      value={answers[question.id]}
                      onChange={(value) => change(question.id, value)}
                    />
                  ) : (
                    <Text style={styles.text}>{String(formatAnswer(question, answers[question.id])) || '—'}</Text>
                  )}
                  {problem && (
                    <Text style={styles.warning} testID="question-problem">
                      {problem.message}
                    </Text>
                  )}
                </View>
              );
            })}

            {editable && (
              <>
                <Text style={styles.muted}>{t('survey.required')}</Text>
                <Pressable
                  style={styles.button}
                  onPress={finish}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={t('survey.finishInterview')}
                  accessibilityState={{ busy, disabled: busy }}
                >
                  {busy ? (
                    <ActivityIndicator color={palette.accentText} />
                  ) : (
                    <Text style={styles.buttonText}>{t('survey.finishInterview')}</Text>
                  )}
                </Pressable>

                {confirmDelete ? (
                  <View style={styles.errorBox} testID="confirm-delete">
                    <Text style={styles.errorTitle}>{t('survey.deleteThisInterview')}</Text>
                    <Text style={styles.errorText}>{t('survey.itsAnswersRemovedFromThis')}</Text>
                    <View style={styles.row}>
                      <Pressable
                        style={[styles.button, { flexGrow: 1, backgroundColor: palette.danger }]}
                        onPress={remove}
                        accessibilityRole="button"
                        accessibilityLabel={t('survey.yesDelete')}
                      >
                        <Text style={[styles.buttonText, { color: palette.dangerBg }]}>{t('survey.yesDelete')}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.secondaryButton, { flexGrow: 1 }]}
                        onPress={() => setConfirmDelete(false)}
                        accessibilityRole="button"
                        accessibilityLabel={t('survey.keep')}
                      >
                        <Text style={styles.secondaryButtonText}>{t('survey.keep')}</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <Pressable
                    onPress={() => setConfirmDelete(true)}
                    accessibilityRole="button"
                    accessibilityLabel={t('survey.deleteInterview')}
                  >
                    <Text style={[styles.link, { color: palette.danger, textAlign: 'center' }]}>{t('survey.deleteInterview')}</Text>
                  </Pressable>
                )}
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
