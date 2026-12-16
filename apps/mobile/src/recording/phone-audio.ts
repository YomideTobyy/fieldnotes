import { createAudioPlayer, requestRecordingPermissionsAsync, setAudioModeAsync, type AudioPlayer, type AudioRecorder } from 'expo-audio';
import { Platform } from 'react-native';
import { recordingOptions } from '../participants/audio-files';
import type { PhoneAudio } from './recorder';

// The phone's microphone, through expo-audio.
//
// In the background: recording goes on when the screen is locked or another
// app is opened. Android then shows a "recording" notification (a
// "foreground service": the one way an app may use the microphone while it is
// not on screen).
//
// Phone calls: an iPhone pauses the recorder itself. Android does not tell a
// recorder that a call came in, but it does tell an app that is *playing*
// sound. So while recording, a silent sound is played in a loop: when the
// phone pauses that, a call or another app has taken over, and the recording
// is paused too.

const LISTENS_BY_PLAYING = Platform.OS === 'android';

export function phoneAudio(recorder: AudioRecorder): PhoneAudio {
  let silence: AudioPlayer | null = null;
  const mode = (background: boolean) =>
    setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      allowsBackgroundRecording: background,
      shouldPlayInBackground: background,
      interruptionMode: 'duckOthers',
    });

  return {
    allowed: async () => (await requestRecordingPermissionsAsync()).granted,

    async prepare(fileName) {
      const options = recordingOptions(fileName);
      try {
        await mode(Platform.OS !== 'web');
        await recorder.prepareToRecordAsync(options);
      } catch (error) {
        if (Platform.OS === 'web') throw error;
        // No background recording on this phone: record while the app is on screen.
        await mode(false);
        await recorder.prepareToRecordAsync(options);
      }
      return Platform.OS === 'web' ? null : recorder.uri;
    },

    record() {
      recorder.record();
      silence?.play();
    },

    pause() {
      if (recorder.isRecording) recorder.pause();
    },

    status() {
      const { isRecording, canRecord, durationMillis } = recorder.getStatus();
      return { running: isRecording, lost: Platform.OS !== 'web' && !isRecording && !canRecord, ms: durationMillis };
    },

    async stop() {
      await recorder.stop();
      return recorder.uri;
    },

    async release() {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, allowsBackgroundRecording: false, shouldPlayInBackground: false });
    },

    onInterruption(paused) {
      if (!LISTENS_BY_PLAYING) return () => undefined;
      const player = createAudioPlayer(require('../../assets/silence.wav') as number, { keepAudioSessionActive: true });
      silence = player;
      player.loop = true;
      player.volume = 0;
      let heard = false;
      const subscription = player.addListener('playbackStatusUpdate', (status) => {
        if (status.playing) heard = true;
        else if (heard && !status.isBuffering && !status.didJustFinish) {
          heard = false;
          paused();
        }
      });
      player.play();
      return () => {
        silence = null;
        subscription.remove();
        player.remove();
      };
    },
  };
}
