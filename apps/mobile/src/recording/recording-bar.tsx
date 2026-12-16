import { Text, View } from 'react-native';
import { t } from '../i18n';
import { Banner, Button, IconButton } from '../ui/kit';
import { usePalette, useStyles } from '../ui/theme';
import { space } from '../ui/tokens';
import type { RecorderState } from './recorder';
import { clock } from '@fieldnotes/shared';
import type { Listening } from './use-listening';
import type { Warning } from './warnings';

const STATE = {
  idle: 'interview.stateReady',
  starting: 'interview.stateStarting',
  recording: 'interview.stateRecording',
  paused: 'interview.statePaused',
  saving: 'interview.stateSaving',
  unsaved: 'interview.stateUnsaved',
} as const;

/** The interview's one recording: fixed above the questions. Says what it is doing, and what can be done. */
export function RecordingBar({
  state,
  warnings,
  listening,
  editable,
  onStart,
  onPause,
  onResume,
  onStop,
  onRetry,
}: {
  state: RecorderState;
  warnings: Warning[];
  listening: Listening;
  /** The interview is not finished: it can be recorded. */
  editable: boolean;
  onStart(): void;
  onPause(): void;
  onResume(): void;
  onStop(): void;
  onRetry(): void;
}) {
  const styles = useStyles();
  const palette = usePalette();
  const { phase } = state;
  const live = phase === 'recording' || phase === 'paused';
  const saved = phase === 'idle' && listening.totalMs > 0;
  const full = warnings.find((w) => w.what === 'storage' && w.critical);
  const label = saved ? t('interview.stateSaved') : t(STATE[phase]);

  return (
    <View style={{ gap: space.s }}>
      <View style={[styles.recordingBar, phase === 'recording' && styles.recordingBarLive]} testID="recording-bar">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          {phase === 'recording' && <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: palette.record }} />}
          <Text style={[styles.strong, { flex: 1 }, phase === 'recording' && { color: palette.record }]} accessibilityLiveRegion="polite" testID="recording-state">
            {label}
          </Text>
          {saved && listening.ms > 0 ? (
            <Text style={styles.strong} testID="player-position">{`${clock(listening.ms)} / ${clock(listening.totalMs)}`}</Text>
          ) : (
            <Text style={styles.clock} accessibilityRole="timer" testID="recording-clock">
              {clock(saved ? listening.totalMs : state.ms)}
            </Text>
          )}
        </View>

        {live && (
          <View style={styles.row}>
            {phase === 'recording' ? (
              <Button grow kind="secondary" icon="pause" label={t('interview.pause')} spoken={t('interview.pauseRecording')} onPress={onPause} />
            ) : (
              <Button grow kind="record" icon="mic" label={t('interview.resume')} spoken={t('interview.resumeRecording')} onPress={onResume} />
            )}
            <Button grow kind={phase === 'recording' ? 'record' : 'secondary'} icon="stop" label={t('interview.stop')} spoken={t('interview.stopRecording')} onPress={onStop} />
          </View>
        )}
        {editable && !saved && (phase === 'idle' || phase === 'starting') && (
          <Button kind="record" icon="mic" label={t('interview.startRecording')} onPress={onStart} busy={phase === 'starting'} disabled={!!full} />
        )}
        {phase === 'saving' && <Text style={styles.muted}>{t('interview.savingHelp')}</Text>}
        {phase === 'unsaved' && <Button icon="refresh" label={t('interview.trySavingAgain')} onPress={onRetry} />}
        {saved && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }} testID="player">
            <IconButton
              icon={listening.playing ? 'pause' : 'play-arrow'}
              color={palette.accent}
              label={listening.playing ? t('interview.pauseListening') : t('interview.listen')}
              onPress={listening.toggle}
            />
            <IconButton icon="replay-10" color={palette.accent} label={t('interview.back10Seconds')} onPress={() => listening.seek(listening.ms - 10_000)} disabled={listening.ms === 0} />
            <IconButton icon="forward-10" color={palette.accent} label={t('interview.forward10Seconds')} onPress={() => listening.seek(listening.ms + 10_000)} disabled={listening.ms === 0} />
            <View style={{ flex: 1 }}>
              {editable && <Button kind="secondary" icon="mic" label={t('interview.recordMore')} spoken={t('interview.continueRecording')} onPress={onStart} disabled={!!full} />}
            </View>
          </View>
        )}
      </View>

      {state.interrupted && <Banner tone="warn" announce title={t('interview.interrupted')} text={t('interview.interruptedHelp')} testID="interrupted" />}
      {state.problem && <Banner tone="danger" {...problemText(state)} testID="recorder-problem" />}
      {warnings.map((w) => (
        <Banner
          key={w.what}
          tone={w.critical ? 'danger' : 'warn'}
          icon={w.what === 'battery' ? 'battery-alert' : 'sd-storage'}
          title={t(w.what === 'battery' ? 'interview.batteryLow' : 'interview.storageLow', { value: w.value })}
          text={t(warningHelp(w, live))}
          testID={`${w.what}-warning`}
        />
      ))}
    </View>
  );
}

function warningHelp(w: Warning, live: boolean) {
  if (w.what === 'battery') return 'interview.batteryHelp' as const;
  if (!w.critical) return 'interview.storageHelp' as const;
  return live ? ('interview.storageStopNow' as const) : ('interview.storageFull' as const);
}

function problemText({ problem, phase }: RecorderState): { title: string; text: string } {
  switch (problem!.kind) {
    case 'microphone':
      return { title: t('interview.noMicrophone'), text: t('interview.noMicrophoneHelp') };
    case 'empty':
      return { title: t('interview.emptyRecording'), text: t('interview.emptyRecordingHelp') };
    case 'save':
      return { title: t('interview.notSavedYet'), text: t('interview.notSavedYetHelp', { message: problem!.message }) };
    case 'start':
      return { title: phase === 'paused' ? t('interview.cantResume') : t('interview.cantStart'), text: t('interview.cantStartHelp', { message: problem!.message }) };
  }
}
