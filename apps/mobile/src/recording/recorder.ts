// The recorder of one interview, as the interview screen sees it: what state
// it is in, and what each button does. The phone's own recorder is behind
// PhoneAudio (phone-audio.ts) and the database behind RecorderStore, so the
// rules here are tested without a phone.
//
//   idle -> starting -> recording <-> paused -> saving -> idle
//                                                  \-> unsaved (try again)
//
// "unsaved" also is how an interview opens whose recording was cut off: the
// sound is on the phone, but not yet a finished recording.

export interface PhoneAudio {
  /** Asks for the microphone if needed. */
  allowed(): Promise<boolean>;
  /** Gets ready. Returns the file that will grow while recording, or null if there is none until the end (a browser). */
  prepare(fileName: string): Promise<string | null>;
  record(): void;
  pause(): void;
  /** `lost`: the phone ended the recording itself, so it can't go on. */
  status(): { running: boolean; lost: boolean; ms: number };
  /** Ends the recording. Returns where the sound is. */
  stop(): Promise<string | null>;
  /** After stopping: gives the sound back to other apps. */
  release(): Promise<void>;
  /** Calls `paused` when a phone call or another app takes over the sound. */
  onInterruption(paused: () => void): () => void;
}

export interface RecorderStore {
  nextPiece(): Promise<number>;
  /** Noted before the first sound, so a cut-off recording can be found again. */
  started(piece: { number: number; uri: string } | null): Promise<void>;
  /** The start failed: nothing is being recorded. */
  notStarted(): Promise<void>;
  /** Makes the finished recording. Returns its whole length in milliseconds. */
  save(last: { uri: string | null; startMs: number; durationMs: number } | null): Promise<number>;
}

export type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'saving' | 'unsaved';
export type RecorderProblem = { kind: 'microphone' | 'empty' } | { kind: 'start' | 'save'; message: string };

export interface RecorderState {
  phase: Phase;
  /** Paused by the phone (a call, another app), not by the person. */
  interrupted: boolean;
  /** How long the whole recording is, in milliseconds. */
  ms: number;
  problem: RecorderProblem | null;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class InterviewRecorder {
  private state: RecorderState;
  private savedMs: number;
  private listeners = new Set<() => void>();
  private stopListening: (() => void) | null = null;

  constructor(
    private interviewId: string,
    private audio: PhoneAudio,
    private store: RecorderStore,
    opened: { savedMs: number; cutOff: boolean },
  ) {
    this.savedMs = opened.savedMs;
    this.state = { phase: opened.cutOff ? 'unsaved' : 'idle', interrupted: false, ms: opened.savedMs, problem: null };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly snapshot = (): RecorderState => this.state;

  private set(next: Partial<RecorderState>): void {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((listener) => listener());
  }

  /** Where the recording is now, to note a question's time; null when it is not running. */
  position(): number | null {
    if (this.state.phase !== 'recording') return null;
    this.check();
    return (this.state.phase as Phase) === 'recording' ? Math.round(this.state.ms) : null;
  }

  async start(): Promise<void> {
    if (this.state.phase !== 'idle') return;
    this.set({ phase: 'starting', problem: null, interrupted: false });
    try {
      if (!(await this.audio.allowed())) {
        this.set({ phase: 'idle', problem: { kind: 'microphone' } });
        return;
      }
      const number = await this.store.nextPiece();
      const uri = await this.audio.prepare(`interview-${this.interviewId}-${number}`);
      await this.store.started(uri === null ? null : { number, uri });
      this.audio.record();
      this.stopListening = this.audio.onInterruption(() => this.interrupt());
      this.set({ phase: 'recording', ms: this.savedMs });
    } catch (error) {
      await this.audio.stop().catch(() => null);
      await this.letGo();
      await this.store.notStarted().catch(() => undefined);
      this.set({ phase: 'idle', problem: { kind: 'start', message: messageOf(error) } });
    }
  }

  pause(): void {
    if (this.state.phase !== 'recording') return;
    this.audio.pause();
    this.set({ phase: 'paused', interrupted: false, ms: this.savedMs + this.audio.status().ms });
  }

  private interrupt(): void {
    if (this.state.phase !== 'recording') return;
    if (this.audio.status().running) this.audio.pause();
    this.set({ phase: 'paused', interrupted: true, ms: this.savedMs + this.audio.status().ms });
  }

  resume(): void {
    if (this.state.phase !== 'paused') return;
    try {
      this.audio.record();
      this.set({ phase: 'recording', interrupted: false, problem: null });
    } catch (error) {
      // Another app still has the microphone (the call goes on, say).
      this.set({ problem: { kind: 'start', message: messageOf(error) } });
    }
  }

  /** Looks at what the phone's recorder really does (a few times a second, and when the app is back on screen). */
  check(): void {
    if (this.state.phase !== 'recording' && this.state.phase !== 'paused') return;
    const { running, lost, ms } = this.audio.status();
    if (lost) {
      // Ended by the phone, or from its notification: keep what there is.
      void this.finish(false);
    } else if (running) {
      this.set({ phase: 'recording', interrupted: false, ms: this.savedMs + ms });
    } else if (this.state.phase === 'recording') {
      this.set({ phase: 'paused', interrupted: true, ms: this.savedMs + ms });
    }
  }

  async stop(): Promise<void> {
    if (this.state.phase === 'recording' || this.state.phase === 'paused') await this.finish(true);
  }

  /** Saves a recording that was cut off, or tries again after saving failed. */
  async recover(): Promise<void> {
    if (this.state.phase === 'unsaved') await this.finish(false);
  }

  /** The recording was deleted: start again from nothing. */
  forget(): void {
    if (this.state.phase !== 'idle') return;
    this.savedMs = 0;
    this.set({ ms: 0, problem: null });
  }

  private async finish(stopAudio: boolean): Promise<void> {
    const recovering = this.state.phase === 'unsaved';
    const durationMs = stopAudio ? this.audio.status().ms : Math.max(0, this.state.ms - this.savedMs);
    this.set({ phase: 'saving', interrupted: false, problem: null });
    // If ending it fails, what was written up to now is still there.
    const uri = stopAudio ? await this.audio.stop().catch(() => null) : null;
    if (!recovering) await this.letGo();
    try {
      const before = this.savedMs;
      this.savedMs = await this.store.save(stopAudio ? { uri, startMs: before, durationMs } : null);
      this.set({ phase: 'idle', ms: this.savedMs, problem: this.savedMs > before ? null : { kind: 'empty' } });
    } catch (error) {
      this.set({ phase: 'unsaved', problem: { kind: 'save', message: messageOf(error) } });
    }
  }

  private async letGo(): Promise<void> {
    this.stopListening?.();
    this.stopListening = null;
    await this.audio.release().catch(() => undefined);
  }
}
