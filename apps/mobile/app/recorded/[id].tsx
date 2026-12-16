import type { FormDefinition } from '@fieldnotes/shared';
import {
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as Crypto from 'expo-crypto';
import { useKeepAwake } from 'expo-keep-awake';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSessionState } from '../../src/auth/session-context';
import { getVersion, type LocalFormVersion } from '../../src/forms/form-store';
import { useDb } from '../../src/forms/forms-context';
import { useInterviews } from '../../src/interviews/interviews-context';
import { deleteRecordingFile, keepRecording, RECORDING_OPTIONS } from '../../src/participants/audio-files';
import { uuidV7 } from '../../src/participants/ids';
import { getParticipant, type Participant } from '../../src/participants/participant-store';
import {
  addFollowUp,
  addRecording,
  deleteRecording,
  discardRecordedInterview,
  finishRecordedInterview,
  getRecordedInterview,
  listRecordings,
  markEntryShown,
  saveEntries,
  type LocalRecording,
  type RecordedEntry,
  type RecordedInterview,
} from '../../src/participants/recorded-interview-store';
import { ProblemBox } from '../../src/ui/field';
import { usePalette, useStyles } from '../../src/ui/theme';
import { t } from '../../src/i18n';

const SAVE_DELAY_MS = 300;

/** 75000 -> "1:15" */
function clock(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Keeps the screen on while it is shown (a locked phone would stop the recording). */
function KeepAwake() {
  useKeepAwake('recording');
  return null;
}

/**
 * A recorded interview, one question at a time: record one continuous file,
 * type short notes, add follow-up questions as they come up.
 * Entry data is saved as it changes; the audio file is kept when stopped.
 */
export default function RecordedInterviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const interviewId = String(id);
  const db = useDb();
  const state = useSessionState();
  const interviews = useInterviews();
  const reloadLists = useRef(interviews.reload);
  reloadLists.current = interviews.reload;
  const styles = useStyles();
  const palette = usePalette();

  const [interview, setInterview] = useState<RecordedInterview | null | undefined>(undefined);
  const [guide, setGuide] = useState<LocalFormVersion | null>(null);
  const [participant, setParticipant] = useState<Participant | null>(null);
  const [entries, setEntries] = useState<RecordedEntry[]>([]);
  const [recordings, setRecordings] = useState<LocalRecording[]>([]);
  const [index, setIndex] = useState(0);
  const [followUp, setFollowUp] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'finish' | 'discard' | null>(null);
  const [busy, setBusy] = useState(false);

  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 500);
  // Listening back: one take at a time, with pause and skipping (for transcribing by ear).
  const player = useAudioPlayer(null);
  const playback = useAudioPlayerStatus(player);
  const [activeTake, setActiveTake] = useState<string | null>(null);
  const [recordingStatus, setRecordingStatus] = useState<'idle' | 'recording' | 'paused' | 'stopping'>('idle');
  const recordingStarted = useRef(0);

  // Notes wait here until saved (like a survey's answers).
  const pending = useRef<RecordedEntry[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const toSave = pending.current;
    pending.current = null;
    if (toSave) await saveEntries(db, interviewId, toSave);
  }, [db, interviewId]);

  useEffect(() => {
    void (async () => {
      const found = await getRecordedInterview(db, interviewId);
      setInterview(found);
      if (!found) return;
      setEntries(found.entries);
      setRecordings(await listRecordings(db, interviewId));
      setGuide(await getVersion(db, found.formVersionId));
      setParticipant(await getParticipant(db, found.participantId));
    })();
    return () => void flush();
  }, [db, interviewId, flush]);

  const questions = (guide?.definition as FormDefinition | undefined)?.questions ?? [];
  const entry = entries[Math.min(index, entries.length - 1)];

  function changeEntries(next: RecordedEntry[]) {
    setEntries(next);
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
  }

  useEffect(() => {
    if (!entry || recordingStatus !== 'recording' || entry.startMs != null) return;
    const startMs = Math.max(0, Math.trunc(recorder.getStatus().durationMillis));
    const next = entries.map((item) => (item.key === entry.key ? { ...item, startMs } : item));
    changeEntries(next);
    void markEntryShown(db, interviewId, entry.key, startMs);
  }, [db, entries, entry?.key, interviewId, recordingStatus]);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;
  if (interview === undefined) {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  const editable = interview?.status === 'recording';
  const mayRecord = participant?.recordingConsent === true;
  const questionNumber = (e: RecordedEntry) => questions.findIndex((q) => q.id === e.questionId) + 1;
  const textOf = (e: RecordedEntry) => (e.questionId ? (questions.find((q) => q.id === e.questionId)?.label ?? e.questionId) : (e.prompt ?? ''));
  const titleOf = (e: RecordedEntry) => (e.questionId ? t('interview.questionE', { e: questionNumber(e) }) : t('interview.followUp'));
  const takes = entry ? recordings.filter((r) => r.entryKey === entry.key) : [];
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  async function startRecording() {
    if (!entry || recordingStatus !== 'idle') return;
    setProblem(null);
    stopListening();
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) {
      setProblem(t('interview.appMayNotUseMicrophone'));
      return;
    }
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      recordingStarted.current = Date.now();
      setRecordingStatus('recording');
    } catch (error) {
      setProblem(t('interview.couldnTStartRecordingMessage', { message: (error as Error).message }));
    }
  }

  async function pauseRecording() {
    if (recordingStatus !== 'recording') return;
    recorder.pause();
    setRecordingStatus('paused');
  }

  async function resumeRecording() {
    if (recordingStatus !== 'paused') return;
    recorder.record();
    setRecordingStatus('recording');
  }

  async function stopRecording(): Promise<boolean> {
    if (recordingStatus === 'idle') return true;
    if (recordingStatus === 'stopping') return false;
    const durationMs = recorder.getStatus().durationMillis || Date.now() - recordingStarted.current;
    setRecordingStatus('stopping');
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) throw new Error(t('interview.noFile'));
      const recordingId = uuidV7(Date.now(), Crypto.getRandomBytes(10));
      const kept = await keepRecording(uri, recordingId);
      if (kept.byteSize === 0) throw new Error(t('interview.emptyRecording'));
      await addRecording(db, {
        interviewId,
        entryKey: entries[0]!.key,
        uri: kept.uri,
        mimeType: kept.mimeType,
        durationMs,
        byteSize: kept.byteSize,
        sha256: kept.sha256,
        newId: () => recordingId,
      });
      setRecordings(await listRecordings(db, interviewId));
      return true;
    } catch (error) {
      setProblem(t('interview.recordingCouldNotBeSaved', { message: (error as Error).message }));
      return false;
    } finally {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
      setRecordingStatus('idle');
    }
  }

  async function go(next: number) {
    stopListening();
    setFollowUp(null);
    setConfirm(null);
    setIndex(Math.max(0, Math.min(entries.length - 1, next)));
  }

  async function addFollowUpQuestion() {
    if (!entry || !followUp?.trim()) return;
    const key = `f-${Crypto.randomUUID().slice(0, 8)}`;
    const next = addFollowUp(entries, entry.key, followUp, key);
    changeEntries(next);
    await flush();
    setFollowUp(null);
    setIndex(next.findIndex((e) => e.key === key));
  }

  async function removeTake(take: LocalRecording) {
    if (take.id === activeTake) stopListening();
    if (await deleteRecording(db, take.id)) deleteRecordingFile(take.uri);
    setRecordings(await listRecordings(db, interviewId));
  }

  function stopListening() {
    if (playback.playing) player.pause();
    setActiveTake(null);
  }

  /** Play, pause, or carry on (from the start again once it has ended). */
  function togglePlay(take: LocalRecording) {
    if (take.id !== activeTake) {
      player.replace({ uri: take.uri });
      setActiveTake(take.id);
      player.play();
      return;
    }
    if (playback.playing) {
      player.pause();
      return;
    }
    if (playback.duration > 0 && playback.currentTime >= playback.duration - 0.25) void player.seekTo(0);
    player.play();
  }

  function skip(seconds: number) {
    const end = playback.duration > 0 ? playback.duration : Number.MAX_SAFE_INTEGER;
    void player.seekTo(Math.min(end, Math.max(0, playback.currentTime + seconds)));
  }

  async function finish() {
    if (recordingStatus !== 'idle' && !(await stopRecording())) return;
    setBusy(true);
    await flush();
    const ok = await finishRecordedInterview(db, interviewId);
    setBusy(false);
    if (!ok) {
      setConfirm(null);
      setProblem(t('interview.nothingRecordedNotedYetRecord'));
      return;
    }
    interviews.setLastFinished(interview?.guideTitle ?? null);
    await reloadLists.current();
    void interviews.sendNow();
    back();
  }

  async function discard() {
    if (recordingStatus !== 'idle') {
      await recorder.stop().catch(() => undefined);
      setRecordingStatus('idle');
    }
    if (timer.current) clearTimeout(timer.current);
    pending.current = null;
    for (const take of await discardRecordedInterview(db, interviewId)) deleteRecordingFile(take.uri);
    await reloadLists.current();
    back();
  }

  return (
    <SafeAreaView style={styles.screen}>
      {recordingStatus !== 'idle' && Platform.OS !== 'web' && <KeepAwake />}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t('interview.back')}
          disabled={recordingStatus !== 'idle'}
          onPress={async () => {
            await flush();
            back();
          }}
        >
          <Text style={styles.link}>{recordingStatus !== 'idle' ? t('interview.stopRecordingBeforeLeaving') : t('interview.back2')}</Text>
        </Pressable>

        {!interview || !guide || !entry ? (
          <Text style={styles.text}>
            {interview ? t('interview.interviewGuideNotPhoneAny') : t('interview.thisInterviewNotPhoneAny')}
          </Text>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {interview.guideTitle}
            </Text>
            <Text style={styles.muted}>
              {`${participant?.code ?? ''} · ${
                editable
                  ? t('interview.savedThisPhoneAsYou')
                  : interview.status === 'queued'
                    ? t('interview.finishedWaitingSend')
                    : interview.status === 'sent'
                      ? 'sent'
                      : t('interview.notAcceptedByServer')
              }`}
            </Text>
            {editable && !mayRecord && (
              <View style={styles.note} testID="notes-only">
                <Text style={styles.noteText}>{t('interview.thisParticipantDidNotAgree')}</Text>
              </View>
            )}
            {editable && mayRecord && (
              <View style={styles.note} testID="recording-warning">
                <Text style={styles.noteText}>{t('interview.ifFieldnotesClosesBeforeYou')}</Text>
              </View>
            )}
            {interview.status === 'rejected' && (
              <ProblemBox
                problem={{ title: t('interview.serverDidNotAcceptThis'), detail: interview.problems.map((p) => p.message).join(' ') }}
                testID="recorded-rejected"
              />
            )}
            {problem && <ProblemBox problem={{ title: t('interview.somethingNeedsAttention'), detail: problem }} testID="recorder-problem" />}

            {/* The current question */}
            <View style={styles.questionCard} testID="entry">
              <Text style={styles.muted}>{t('interview.entryValueCount', { entry: titleOf(entry), value: index + 1, count: entries.length })}</Text>
              {entry.parentKey && <Text style={styles.muted}>{t('interview.followingUpTextof', { textOf: textOf(entries.find((e) => e.key === entry.parentKey) ?? entry) })}</Text>}
              <Text style={styles.cardTitle} testID="entry-text">
                {textOf(entry)}
              </Text>

              {editable && mayRecord && (
                <View style={{ gap: 8 }} testID="continuous-recorder">
                  {recordingStatus === 'idle' ? (
                    <Pressable style={styles.button} onPress={() => void startRecording()} accessibilityRole="button" accessibilityLabel={t('interview.startRecording')}>
                      <Text style={styles.buttonText}>{t('interview.startRecording2')}</Text>
                    </Pressable>
                  ) : (
                    <>
                      <Text style={styles.muted} accessibilityLiveRegion="polite">
                        {recordingStatus === 'paused' ? t('interview.recordingPausedDurationmillis', { durationMillis: clock(recorderState.durationMillis) }) : t('interview.recordingInterviewDurationmillis', { durationMillis: clock(recorderState.durationMillis) })}
                      </Text>
                      {recordingStatus === 'recording' ? (
                        <Pressable style={styles.secondaryButton} onPress={() => void pauseRecording()} accessibilityRole="button" accessibilityLabel={t('interview.pauseRecording')}>
                          <Text style={styles.secondaryButtonText}>{t('interview.pauseRecording')}</Text>
                        </Pressable>
                      ) : recordingStatus === 'paused' ? (
                        <Pressable style={styles.secondaryButton} onPress={() => void resumeRecording()} accessibilityRole="button" accessibilityLabel={t('interview.resumeRecording')}>
                          <Text style={styles.secondaryButtonText}>{t('interview.resumeRecording')}</Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        style={[styles.button, { backgroundColor: palette.danger }]}
                        onPress={() => void stopRecording()}
                        disabled={recordingStatus === 'stopping'}
                        accessibilityRole="button"
                        accessibilityLabel={t('interview.stopRecording')}
                      >
                        {recordingStatus === 'stopping' ? <ActivityIndicator color={palette.dangerBg} /> : <Text style={[styles.buttonText, { color: palette.dangerBg }]}>{t('interview.stopRecording2')}</Text>}
                      </Pressable>
                    </>
                  )}
                </View>
              )}
              {takes.map((take, n) => {
                const active = take.id === activeTake;
                const playing = active && playback.playing;
                return (
                  <View key={take.id} style={{ gap: 4 }} testID="take">
                    <View style={styles.row}>
                      <Text style={[styles.text, { flexGrow: 1 }]}>{t('interview.recordingValueDurationms', { value: n + 1, durationMs: clock(take.durationMs) })}</Text>
                      <Pressable
                        onPress={() => togglePlay(take)}
                        accessibilityRole="button"
                        accessibilityLabel={t('interview.valueRecordingValue2', { value: playing ? t('interview.pause') : t('interview.play'), value2: n + 1 })}
                      >
                        <Text style={styles.link}>{playing ? t('interview.pause2') : t('interview.play2')}</Text>
                      </Pressable>
                      {editable && (
                        <Pressable onPress={() => void removeTake(take)} accessibilityRole="button" accessibilityLabel={t('interview.deleteRecordingValue', { value: n + 1 })}>
                          <Text style={[styles.link, { color: palette.danger }]}>{t('interview.delete')}</Text>
                        </Pressable>
                      )}
                    </View>
                    {active && (
                      // Back and forward, and where you are: for listening closely or transcribing by ear.
                      <View style={styles.row} testID="player">
                        <Pressable onPress={() => skip(-10)} accessibilityRole="button" accessibilityLabel={t('interview.back10Seconds')}>
                          <Text style={styles.link}>« 10 s</Text>
                        </Pressable>
                        <Pressable onPress={() => skip(-3)} accessibilityRole="button" accessibilityLabel={t('interview.back3Seconds')}>
                          <Text style={styles.link}>‹ 3 s</Text>
                        </Pressable>
                        <Text style={[styles.muted, { flexGrow: 1, textAlign: 'center' }]} testID="player-position">
                          {`${clock(playback.currentTime * 1000)} / ${clock((playback.duration || take.durationMs / 1000) * 1000)}`}
                        </Text>
                        <Pressable onPress={() => skip(10)} accessibilityRole="button" accessibilityLabel={t('interview.forward10Seconds')}>
                          <Text style={styles.link}>{t('interview.n10S')}</Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                );
              })}

              <Text style={styles.label}>{t('interview.notesObservations')}</Text>
              {editable ? (
                <TextInput
                  style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]}
                  multiline
                  value={entry.notes}
                  placeholder={t('interview.shortNotesToneGesturesWhat')}
                  placeholderTextColor={palette.muted}
                  accessibilityLabel={t('interview.notesObservations')}
                  maxLength={5000}
                  onChangeText={(notes) => changeEntries(entries.map((e) => (e.key === entry.key ? { ...e, notes } : e)))}
                />
              ) : (
                <Text style={styles.text}>{entry.notes || '—'}</Text>
              )}

              {editable &&
                (followUp === null ? (
                  <Pressable onPress={() => setFollowUp('')} accessibilityRole="button" accessibilityLabel={t('interview.addFollowUpQuestion')}>
                    <Text style={styles.link}>{t('interview.followUpQuestion')}</Text>
                  </Pressable>
                ) : (
                  <>
                    <TextInput
                      style={styles.input}
                      value={followUp}
                      onChangeText={setFollowUp}
                      placeholder={t('interview.whatDidYouAsk')}
                      placeholderTextColor={palette.muted}
                      accessibilityLabel={t('interview.followUpQuestion2')}
                      maxLength={1000}
                      autoFocus
                    />
                    <View style={styles.row}>
                      <Pressable
                        style={[styles.secondaryButton, { flexGrow: 1 }]}
                        onPress={() => setFollowUp(null)}
                        accessibilityRole="button"
                        accessibilityLabel={t('interview.cancelFollowUp')}
                      >
                        <Text style={styles.secondaryButtonText}>{t('interview.cancel')}</Text>
                      </Pressable>
                      <Pressable
                        style={[styles.button, { flexGrow: 1 }]}
                        onPress={() => void addFollowUpQuestion()}
                        disabled={!followUp.trim()}
                        accessibilityRole="button"
                        accessibilityLabel={t('interview.addFollowUp')}
                      >
                        <Text style={styles.buttonText}>{t('interview.addFollowUp')}</Text>
                      </Pressable>
                    </View>
                  </>
                ))}
            </View>

            <View style={styles.row}>
              <Pressable
                style={[styles.secondaryButton, { flexGrow: 1 }]}
                onPress={() => void go(index - 1)}
                disabled={index === 0}
                accessibilityRole="button"
                accessibilityLabel={t('interview.previousQuestion')}
                accessibilityState={{ disabled: index === 0 }}
              >
                <Text style={[styles.secondaryButtonText, index === 0 && { color: palette.muted }]}>{t('interview.previous')}</Text>
              </Pressable>
              <Pressable
                style={[styles.secondaryButton, { flexGrow: 1 }]}
                onPress={() => void go(index + 1)}
                disabled={index >= entries.length - 1}
                accessibilityRole="button"
                accessibilityLabel={t('interview.nextQuestion')}
                accessibilityState={{ disabled: index >= entries.length - 1 }}
              >
                <Text style={[styles.secondaryButtonText, index >= entries.length - 1 && { color: palette.muted }]}>{t('interview.next')}</Text>
              </Pressable>
            </View>

            {/* Every question at a glance: jump to any. */}
            <Text style={styles.sectionTitle}>{t('interview.allQuestions')}</Text>
            {entries.map((e, n) => {
              const recorded = recordings.some((r) => r.entryKey === e.key);
              return (
                <Pressable
                  key={e.key}
                  style={[styles.option, n === index && styles.optionSelected, e.parentKey ? { marginLeft: 24 } : null]}
                  onPress={() => void go(n)}
                  accessibilityRole="button"
                  accessibilityLabel={t('interview.goEE2', { e: titleOf(e), e2: textOf(e) })}
                >
                  <Text style={styles.optionText}>
                    {`${e.parentKey ? '↳ ' : `${questionNumber(e)}. `}${textOf(e)}${recorded ? '  ●' : ''}${e.notes.trim() ? '  ✎' : ''}`}
                  </Text>
                </Pressable>
              );
            })}

            {editable &&
              (confirm === 'finish' ? (
                <View style={styles.note} testID="confirm-finish">
                  <Text style={styles.noteText}>
                    {t('interview.finishInterviewQuestionsNoRecording')}
                  </Text>
                  <View style={styles.row}>
                    <Pressable style={[styles.secondaryButton, { flexGrow: 1 }]} onPress={() => setConfirm(null)} accessibilityRole="button" accessibilityLabel={t('interview.notYet')}>
                      <Text style={styles.secondaryButtonText}>{t('interview.notYet')}</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.button, { flexGrow: 1 }]}
                      onPress={() => void finish()}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={t('interview.yesFinish')}
                    >
                      {busy ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>{t('interview.yesFinish')}</Text>}
                    </Pressable>
                  </View>
                </View>
              ) : confirm === 'discard' ? (
                <View style={styles.errorBox} testID="confirm-discard">
                  <Text style={styles.errorTitle}>{t('interview.discardThisInterview')}</Text>
                  <Text style={styles.errorText}>{t('interview.itsRecordingsNotesRemovedFrom')}</Text>
                  <View style={styles.row}>
                    <Pressable
                      style={[styles.button, { flexGrow: 1, backgroundColor: palette.danger }]}
                      onPress={() => void discard()}
                      accessibilityRole="button"
                      accessibilityLabel={t('interview.yesDiscard')}
                    >
                      <Text style={[styles.buttonText, { color: palette.dangerBg }]}>{t('interview.yesDiscard')}</Text>
                    </Pressable>
                    <Pressable style={[styles.secondaryButton, { flexGrow: 1 }]} onPress={() => setConfirm(null)} accessibilityRole="button" accessibilityLabel={t('interview.keep')}>
                      <Text style={styles.secondaryButtonText}>{t('interview.keep')}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <>
                  <Pressable style={styles.button} onPress={() => setConfirm('finish')} accessibilityRole="button" accessibilityLabel={t('interview.finishInterview')}>
                    <Text style={styles.buttonText}>{t('interview.finishInterview')}</Text>
                  </Pressable>
                  <Pressable onPress={() => setConfirm('discard')} accessibilityRole="button" accessibilityLabel={t('interview.discardInterview')}>
                    <Text style={[styles.link, { color: palette.danger, textAlign: 'center' }]}>{t('interview.discardInterview')}</Text>
                  </Pressable>
                </>
              ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
