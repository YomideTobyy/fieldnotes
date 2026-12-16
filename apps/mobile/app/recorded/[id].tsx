import { interviewTimeline, type FormDefinition } from '@fieldnotes/shared';
import * as Crypto from 'expo-crypto';
import { useKeepAwake } from 'expo-keep-awake';
import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform, Text, Vibration, View } from 'react-native';
import { useSessionState } from '../../src/auth/session-context';
import { getVersion, type LocalFormVersion } from '../../src/forms/form-store';
import { useDb } from '../../src/forms/forms-context';
import { t } from '../../src/i18n';
import { useInterviews } from '../../src/interviews/interviews-context';
import { deleteRecordingFile } from '../../src/participants/audio-files';
import { getParticipant, type Participant } from '../../src/participants/participant-store';
import {
  addFollowUp,
  deleteRecordings,
  discardRecordedInterview,
  finishRecordedInterview,
  getRecordedInterview,
  listRecordings,
  saveEntries,
  type LocalRecording,
  type RecordedEntry,
  type RecordedInterview,
} from '../../src/participants/recorded-interview-store';
import { choose, firstOpen, recordingAt, tick, type Checklist } from '../../src/recording/checklist';
import { QuestionCard, type QuestionActions } from '../../src/recording/question-card';
import { RecordingBar } from '../../src/recording/recording-bar';
import { useListening } from '../../src/recording/use-listening';
import { useRecorder, useWarnings } from '../../src/recording/use-recorder';
import { Banner, Button, ConfirmSheet, Empty, goBack, LoadingScreen, Screen } from '../../src/ui/kit';
import { useStyles } from '../../src/ui/theme';
import { space } from '../../src/ui/tokens';

const SAVE_DELAY_MS = 300;

/** Keeps the screen on while it is shown. (Recording goes on when the phone is locked, but then nothing can be ticked.) */
function KeepAwake() {
  useKeepAwake('recording');
  return null;
}

interface Opened {
  interview: RecordedInterview;
  recordings: LocalRecording[];
  guide: LocalFormVersion;
  participant: Participant | null;
}

/** A recorded interview: read from the phone, then shown. */
export default function RecordedInterviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const state = useSessionState();
  const [opened, setOpened] = useState<Opened | null | undefined>(undefined);

  useEffect(() => {
    void (async () => {
      const interview = await getRecordedInterview(db, String(id));
      const guide = interview && (await getVersion(db, interview.formVersionId));
      if (!interview || !guide || interview.entries.length === 0) return setOpened(null);
      setOpened({
        interview,
        guide,
        recordings: await listRecordings(db, interview.id),
        participant: await getParticipant(db, interview.participantId),
      });
    })();
  }, [db, id]);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;
  if (opened === undefined) return <LoadingScreen title={t('interview.title')} back={() => goBack()} />;
  if (opened === null) {
    return (
      <Screen title={t('interview.title')} back={() => goBack()}>
        <Empty icon="folder-open" title={t('interview.gone')} text={t('interview.goneHelp')} />
      </Screen>
    );
  }
  return <Interview key={opened.interview.id} {...opened} />;
}

type Asking = 'leave' | 'finishRecording' | 'finish' | 'discard' | 'deleteRecording' | null;

/**
 * One recording for the whole interview, above the guide's questions as a
 * checklist. Choosing or ticking a question notes its time in the recording.
 * Everything is saved on the phone as it happens.
 */
function Interview({ interview, guide, participant, ...opened }: Opened) {
  const db = useDb();
  const interviews = useInterviews();
  const styles = useStyles();
  const { id } = interview;
  const editable = interview.status === 'recording';
  const mayRecord = participant?.recordingConsent === true;

  const [recordings, setRecordings] = useState(opened.recordings);
  const [list, setList] = useState<Checklist>({ entries: interview.entries, current: firstOpen(interview.entries) });
  const [asking, setAsking] = useState<Asking>(null);
  const [busy, setBusy] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [recovered, setRecovered] = useState(false);

  const { recorder, state } = useRecorder(db, {
    id,
    firstEntryKey: interview.entries[0]!.key,
    savedMs: opened.recordings.reduce((sum, r) => sum + r.durationMs, 0),
    cutOff: editable && interview.capture === 'recording',
  });
  const { phase } = state;
  const live = phase === 'starting' || phase === 'recording' || phase === 'paused' || phase === 'saving';
  const warnings = useWarnings(editable && mayRecord, state.ms);
  const timeline = useMemo(() => interviewTimeline(list.entries, recordings), [list.entries, recordings]);
  const listening = useListening(timeline.parts);

  // --- Saving what is typed and ticked --------------------------------------
  const latest = useRef(list);
  const unsaved = useRef<RecordedEntry[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const entries = unsaved.current;
    unsaved.current = null;
    if (entries) await saveEntries(db, id, entries);
  }, [db, id]);
  useEffect(() => () => void flush(), [flush]);

  const change = useCallback(
    (next: Checklist, now = false) => {
      if (next.entries !== latest.current.entries) {
        unsaved.current = next.entries;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), now ? 0 : SAVE_DELAY_MS);
      }
      latest.current = next;
      setList(next);
      setEmpty(false);
    },
    [flush],
  );

  const canListen = !live && recordings.length > 0;
  const seek = useRef(listening.seek);
  seek.current = listening.seek;
  const actions = useMemo<QuestionActions>(
    () => ({
      choose: (key) => change(choose(latest.current, key, recorder.position()), true),
      tick: (key) => change(tick(latest.current, key, recorder.position()), true),
      note: (key, notes) => change({ ...latest.current, entries: latest.current.entries.map((e) => (e.key === key ? { ...e, notes } : e)) }),
      addFollowUp: (parentKey, prompt) => {
        const key = `f-${Crypto.randomUUID().slice(0, 8)}`;
        const entries = addFollowUp(latest.current.entries, parentKey, prompt, key);
        change(choose({ ...latest.current, entries }, key, recorder.position()), true);
      },
      listenFrom: canListen ? (ms) => seek.current(ms) : null,
    }),
    [change, recorder, canListen],
  );

  // --- The recording ---------------------------------------------------------
  const reload = useCallback(async () => setRecordings(await listRecordings(db, id)), [db, id]);

  // Started or resumed: the question being asked begins now.
  useEffect(() => {
    if (phase === 'recording') change(recordingAt(latest.current, recorder.position()), true);
    if (phase === 'idle') void reload();
  }, [phase, recorder, change, reload]);

  // Opened after being cut off: save what was recorded, then say so.
  useEffect(() => {
    if (recorder.snapshot().phase !== 'unsaved') return;
    void recorder.recover().then(() => {
      const after = recorder.snapshot();
      if (after.phase === 'idle' && !after.problem) setRecovered(true);
      return interviews.reload();
    });
    // Once, when the interview is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recorder]);

  // Felt in a pocket or on a table: the recording was paused by a call.
  useEffect(() => {
    if (state.interrupted && Platform.OS !== 'web') Vibration.vibrate([0, 400, 200, 400]);
  }, [state.interrupted]);

  // --- Leaving, finishing ----------------------------------------------------
  const leave = useCallback(() => {
    if (live) setAsking('leave');
    else void flush().then(() => interviews.reload()).then(() => goBack());
  }, [live, flush, interviews]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => subscription.remove();
  }, [leave]);

  function askToFinish() {
    // Not while recording, nor before what was recorded is saved.
    if (phase === 'unsaved') void recorder.recover();
    else setAsking(live ? 'finishRecording' : 'finish');
  }

  async function finish() {
    setBusy(true);
    listening.stop();
    await flush();
    const result = await finishRecordedInterview(db, id);
    setBusy(false);
    setAsking(null);
    if (result === 'recording') return setAsking('finishRecording');
    if (result === 'empty') return setEmpty(true);
    interviews.setLastFinished(interview.guideTitle);
    await interviews.reload();
    void interviews.sendNow();
    goBack();
  }

  async function discard() {
    listening.stop();
    if (timer.current) clearTimeout(timer.current);
    unsaved.current = null;
    for (const uri of await discardRecordedInterview(db, id)) deleteRecordingFile(uri);
    await interviews.reload();
    goBack();
  }

  async function removeRecording() {
    listening.stop();
    await flush();
    for (const uri of await deleteRecordings(db, id)) deleteRecordingFile(uri);
    const now = await getRecordedInterview(db, id);
    if (now) change({ ...latest.current, entries: now.entries });
    recorder.forget();
    setRecovered(false);
    setRecordings([]);
    setAsking(null);
  }

  // --- The questions ---------------------------------------------------------
  const { questions } = guide.definition as FormDefinition;
  const textOf = (e: RecordedEntry) => (e.questionId ? (questions.find((q) => q.id === e.questionId)?.label ?? e.questionId) : (e.prompt ?? ''));
  const shown = list.entries.map((e) => (editable ? e : { ...e, startMs: timeline.starts.get(e.key) ?? null }));
  const groups = groupFollowUps(shown);
  const subtitle = { recording: null, queued: t('interview.finishedWaiting'), sent: t('interview.finishedSent'), rejected: t('interview.notAccepted') }[interview.status];

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: !live }} />
      {live && Platform.OS !== 'web' && <KeepAwake />}
      <Screen
        title={interview.guideTitle}
        subtitle={[participant?.code, subtitle].filter(Boolean).join(' · ')}
        back={leave}
        fixed={
          (editable ? mayRecord : recordings.length > 0) ? (
            <View style={{ paddingHorizontal: space.l, paddingBottom: space.s, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
              <RecordingBar
                state={state}
                warnings={warnings}
                listening={listening}
                editable={editable}
                onStart={() => {
                  listening.stop();
                  setRecovered(false);
                  void recorder.start();
                }}
                onPause={() => recorder.pause()}
                onResume={() => recorder.resume()}
                onStop={() => void recorder.stop()}
                onRetry={() => void recorder.recover()}
              />
            </View>
          ) : undefined
        }
      >
        {recovered && <Banner tone="ok" title={t('interview.recovered')} text={t('interview.recoveredHelp')} testID="recovered" announce />}
        {interview.status === 'rejected' && (
          <Banner tone="danger" title={t('interview.serverRefused')} text={interview.problems.map((p) => p.message).join(' ')} testID="recorded-rejected" />
        )}
        {editable && !mayRecord && <Banner tone="info" title={t('interview.notesOnly')} text={t('interview.notesOnlyHelp')} testID="notes-only" />}
        {editable && <Text style={styles.muted}>{t('interview.helper')}</Text>}

        {groups.map(({ entry, followUps }) => (
          <QuestionCard
            key={entry.key}
            entry={entry}
            number={entry.questionId ? questions.findIndex((q) => q.id === entry.questionId) + 1 : null}
            text={textOf(entry)}
            current={entry.key === list.current}
            followUps={followUps.map((f) => ({ entry: f, text: textOf(f), current: f.key === list.current }))}
            editable={editable}
            actions={actions}
          />
        ))}

        {editable && (
          <View style={{ gap: space.s, marginTop: space.m }}>
            {empty && <Banner tone="warn" announce title={t('interview.nothingYet')} text={t('interview.nothingYetHelp')} testID="nothing-yet" />}
            <Button label={t('interview.finish')} onPress={askToFinish} />
            <View style={{ marginTop: space.l }}>
              {recordings.length > 0 && !live && <Button kind="dangerQuiet" label={t('interview.deleteRecording')} onPress={() => setAsking('deleteRecording')} />}
              <Button kind="dangerQuiet" icon="delete-outline" label={t('interview.discard')} onPress={() => setAsking('discard')} disabled={live} />
            </View>
          </View>
        )}
      </Screen>

      <ConfirmSheet
        open={asking === 'leave' || asking === 'finishRecording'}
        testID="still-recording"
        title={t('interview.stillRecording')}
        text={t(asking === 'leave' ? 'interview.stillRecordingLeave' : 'interview.stillRecordingFinish')}
        yes={t('interview.stopRecording')}
        no={t('interview.keepRecording')}
        kind="record"
        busy={phase === 'saving' || phase === 'starting'}
        onYes={() => {
          setAsking(null);
          void recorder.stop();
        }}
        onNo={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === 'finish'}
        testID="confirm-finish"
        title={t('interview.finishTitle')}
        text={t('interview.finishText')}
        yes={t('interview.finishYes')}
        no={t('interview.notYet')}
        kind="primary"
        busy={busy}
        onYes={() => void finish()}
        onNo={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === 'discard'}
        testID="confirm-discard"
        title={t('interview.discardTitle')}
        text={t('interview.discardText')}
        yes={t('interview.discardYes')}
        no={t('interview.keep')}
        onYes={() => void discard()}
        onNo={() => setAsking(null)}
      />
      <ConfirmSheet
        open={asking === 'deleteRecording'}
        testID="confirm-delete-recording"
        title={t('interview.deleteRecordingTitle')}
        text={t('interview.deleteRecordingText')}
        yes={t('interview.deleteRecordingYes')}
        no={t('interview.keep')}
        onYes={() => void removeRecording()}
        onNo={() => setAsking(null)}
      />
    </>
  );
}

/** Each guide question with everything that followed it up (also follow-ups of follow-ups), in order. */
function groupFollowUps(entries: RecordedEntry[]): { entry: RecordedEntry; followUps: RecordedEntry[] }[] {
  const groups: { entry: RecordedEntry; followUps: RecordedEntry[] }[] = [];
  for (const entry of entries) {
    if (entry.parentKey !== null && groups.length > 0) groups.at(-1)!.followUps.push(entry);
    else groups.push({ entry, followUps: [] });
  }
  return groups;
}
