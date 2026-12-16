import { formatAnswer, type AnswerError, type Answers, type FormDefinition, validateAnswers } from '@fieldnotes/shared';
import * as Crypto from 'expo-crypto';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Text, View, type ScrollViewInstance } from 'react-native';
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
import { Banner, Button, ConfirmSheet, Empty, goBack, LoadingScreen, Screen } from '../../src/ui/kit';
import { useStyles } from '../../src/ui/theme';
import { space } from '../../src/ui/tokens';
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
  const scroll = useRef<ScrollViewInstance>(null);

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

  // Saved (and listed) before leaving.
  const leave = useCallback(() => void flush().then(() => goBack()), [flush]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => subscription.remove();
  }, [leave]);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;
  if (interview === undefined) return <LoadingScreen title={t('survey.title')} back={() => goBack()} />;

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
    goBack();
  }

  async function remove() {
    if (!interview) return;
    if (timer.current) clearTimeout(timer.current);
    pending.current = null;
    await deleteInterview(db, interview.id);
    await interviews.reload();
    goBack();
  }
  const errorFor = (questionId: string) => errors?.find((e) => e.questionId === questionId);

  if (!interview || !definition) {
    return (
      <Screen title={interview?.formTitle ?? t('survey.title')} back={() => goBack()}>
        <Empty icon="folder-open" title={t('survey.gone')} text={interview ? t('survey.formGone') : t('survey.goneText')} />
      </Screen>
    );
  }
  const subtitle = editable
    ? t('survey.savedAsYouGo')
    : interview.status === 'queued'
      ? t('survey.finishedWaiting')
      : interview.sentAt
        ? t('survey.sentAt', { when: t.when(interview.sentAt) })
        : t('survey.sent');

  return (
    <Screen title={interview.formTitle} subtitle={subtitle} back={leave} scrollRef={scroll}>
      {interview.status === 'rejected' && interview.problems.length > 0 && (
        <Banner
          tone="danger"
          title={t('survey.serverDidNotAcceptThis')}
          text={[...interview.problems.map((p) => `• ${p.message}`), t('survey.fixBelowFinishAgain')].join('\n')}
          testID="server-problems"
        />
      )}
      {errors && errors.length > 0 && (
        <Banner
          tone="danger"
          title={t('survey.answersNeedAttention', { count: errors.length })}
          text={errors
            .filter((e) => e.questionId === null)
            .map((e) => e.message)
            .join('\n')}
          testID="finish-problems"
        />
      )}

      {definition.questions.map((question, index) => {
        const problem = errorFor(question.id);
        return (
          <View key={question.id} style={[styles.question, problem && styles.questionProblem]} testID="question">
            <Text style={styles.strong}>
              {`${index + 1}. ${question.label}`}
              {question.required ? <Text style={{ color: styles.warning.color }}> *</Text> : null}
            </Text>
            {editable ? (
              <QuestionInput question={question} value={answers[question.id]} onChange={(value) => change(question.id, value)} />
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
          <Button label={t('survey.finish')} onPress={() => void finish()} busy={busy} />
          <View style={{ marginTop: space.l }}>
            <Button kind="dangerQuiet" icon="delete-outline" label={t('survey.delete')} onPress={() => setConfirmDelete(true)} />
          </View>
          <ConfirmSheet
            open={confirmDelete}
            testID="confirm-delete"
            title={t('survey.deleteTitle')}
            text={t('survey.deleteText')}
            yes={t('survey.deleteYes')}
            no={t('survey.keep')}
            onYes={() => void remove()}
            onNo={() => setConfirmDelete(false)}
          />
        </>
      )}
    </Screen>
  );
}
