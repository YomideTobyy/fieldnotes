import { describe, expect, it, vi } from 'vitest';
import { InterviewRecorder, type PhoneAudio, type RecorderStore } from './recorder';

/** A pretend phone: time passes when the test says so. */
function phone(opened = { savedMs: 0, cutOff: false }) {
  let running = false;
  let lost = false;
  let ms = 0;
  let onPause: (() => void) | null = null;
  const log: string[] = [];
  const audio: PhoneAudio = {
    allowed: vi.fn(async () => true),
    prepare: vi.fn(async (name: string) => {
      log.push(`prepare ${name}`);
      lost = false;
      ms = 0;
      return `file:///Audio/${name}.aac`;
    }),
    record: vi.fn(() => {
      log.push('record');
      running = true;
    }),
    pause: vi.fn(() => {
      running = false;
    }),
    status: () => ({ running, lost, ms: lost ? 0 : ms }),
    stop: vi.fn(async () => {
      running = false;
      return 'file:///Audio/x.aac';
    }),
    release: vi.fn(async () => undefined),
    onInterruption: (paused) => {
      onPause = paused;
      return () => (onPause = null);
    },
  };
  let total = opened.savedMs;
  let piece = 0;
  const store: RecorderStore = {
    nextPiece: async () => piece + 1,
    started: vi.fn(async (p: { number: number; uri: string } | null) => {
      piece = p!.number;
      log.push(`noted ${p!.uri}`);
    }),
    notStarted: vi.fn(async () => undefined),
    save: vi.fn(async () => (total += ms)),
  };
  return {
    audio, store, log,
    recorder: new InterviewRecorder('i1', audio, store, opened),
    pass(by: number) { if (running) ms += by; },
    call() { running = false; onPause?.(); },
    end() { running = false; lost = true; },
    listening: () => onPause !== null,
  };
}

describe('the recorder of an interview', () => {
  it('notes the file before the first sound, and gives the position while it runs', async () => {
    const { recorder, log, pass } = phone();
    expect(recorder.position()).toBeNull();
    await recorder.start();
    expect(log).toEqual(['prepare interview-i1-1', 'noted file:///Audio/interview-i1-1.aac', 'record']);
    expect(recorder.position()).toBe(0);
    pass(5_000);
    expect(recorder.position()).toBe(5_000);
    recorder.pause();
    expect(recorder.position()).toBeNull();
    pass(60_000);
    recorder.resume();
    pass(1_000);
    // The pause is not in the recording.
    expect(recorder.position()).toBe(6_000);
    await recorder.stop();
    expect(recorder.snapshot()).toEqual({ phase: 'idle', interrupted: false, ms: 6_000, problem: null });
  });

  it('started again after a stop, it counts on from where the recording was', async () => {
    const { recorder, log, pass } = phone();
    await recorder.start();
    pass(10_000);
    await recorder.stop();
    await recorder.start();
    pass(2_000);
    expect(recorder.position()).toBe(12_000);
    expect(log).toContain('prepare interview-i1-2');
  });

  it('a phone call pauses it and says so; the person resumes', async () => {
    const { recorder, pass, call } = phone();
    await recorder.start();
    pass(3_000);
    call();
    expect(recorder.snapshot()).toMatchObject({ phase: 'paused', interrupted: true, ms: 3_000 });
    recorder.resume();
    expect(recorder.snapshot()).toMatchObject({ phase: 'recording', interrupted: false });
    // Paused by the person: not an interruption.
    recorder.pause();
    expect(recorder.snapshot()).toMatchObject({ phase: 'paused', interrupted: false });
  });

  it('paused by the phone without a word (an iPhone does this): noticed at the next look', async () => {
    const { recorder, audio, pass } = phone();
    await recorder.start();
    pass(3_000);
    audio.pause();
    recorder.check();
    expect(recorder.snapshot()).toMatchObject({ phase: 'paused', interrupted: true, ms: 3_000 });
    // And when the phone carries on by itself, it shows as recording.
    audio.record();
    recorder.check();
    expect(recorder.snapshot()).toMatchObject({ phase: 'recording', interrupted: false });
  });

  it('when the microphone is still taken, resuming says so and stays paused', async () => {
    const { recorder, audio, call } = phone();
    await recorder.start();
    call();
    vi.mocked(audio.record).mockImplementationOnce(() => { throw new Error('in use'); });
    recorder.resume();
    expect(recorder.snapshot()).toMatchObject({ phase: 'paused', problem: { kind: 'start', message: 'in use' } });
    recorder.resume();
    expect(recorder.snapshot()).toMatchObject({ phase: 'recording', problem: null });
  });

  it('ended by the phone or from its notification: what there is is saved', async () => {
    const { recorder, store, audio, pass, end, listening } = phone();
    await recorder.start();
    pass(4_000);
    recorder.check();
    end();
    recorder.check();
    recorder.check();
    await vi.waitFor(() => expect(recorder.snapshot().phase).toBe('idle'));
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(audio.stop).not.toHaveBeenCalled();
    expect(listening()).toBe(false);
    expect(recorder.snapshot().ms).toBe(4_000);
  });

  it('saving fails (no space): nothing is lost, and it can be tried again', async () => {
    const { recorder, store, pass } = phone();
    await recorder.start();
    pass(4_000);
    vi.mocked(store.save).mockRejectedValueOnce(new Error('disk full'));
    await recorder.stop();
    expect(recorder.snapshot()).toMatchObject({ phase: 'unsaved', problem: { kind: 'save', message: 'disk full' } });
    // Not startable until what was recorded is saved.
    await recorder.start();
    expect(recorder.snapshot().phase).toBe('unsaved');
    await recorder.recover();
    expect(recorder.snapshot()).toMatchObject({ phase: 'idle', ms: 4_000, problem: null });
  });

  it('stopping fails (the phone lost the recorder): what was written is still saved', async () => {
    const { recorder, audio, store, pass } = phone();
    await recorder.start();
    pass(4_000);
    vi.mocked(audio.stop).mockRejectedValueOnce(new Error('stop failed'));
    await recorder.stop();
    expect(store.save).toHaveBeenCalledWith({ uri: null, startMs: 0, durationMs: 4_000 });
    expect(recorder.snapshot()).toMatchObject({ phase: 'idle', ms: 4_000 });
  });

  it('no microphone permission, or it can not start: says why and can be tried again', async () => {
    const { recorder, audio, store, listening } = phone();
    vi.mocked(audio.allowed).mockResolvedValueOnce(false);
    await recorder.start();
    expect(recorder.snapshot()).toMatchObject({ phase: 'idle', problem: { kind: 'microphone' } });
    vi.mocked(audio.prepare).mockRejectedValueOnce(new Error('busy'));
    await recorder.start();
    expect(recorder.snapshot()).toMatchObject({ phase: 'idle', problem: { kind: 'start', message: 'busy' } });
    expect(store.notStarted).toHaveBeenCalledOnce();
    expect(listening()).toBe(false);
    await recorder.start();
    expect(recorder.snapshot()).toMatchObject({ phase: 'recording', problem: null });
  });

  it('opened after being cut off: first what was recorded is saved', async () => {
    const { recorder, store } = phone({ savedMs: 1_000, cutOff: true });
    vi.mocked(store.save).mockResolvedValueOnce(61_000);
    expect(recorder.snapshot().phase).toBe('unsaved');
    await recorder.recover();
    expect(store.save).toHaveBeenCalledWith(null);
    expect(recorder.snapshot()).toMatchObject({ phase: 'idle', ms: 61_000, problem: null });
  });

  it('nothing in the recording: says so', async () => {
    const { recorder } = phone();
    await recorder.start();
    await recorder.stop();
    expect(recorder.snapshot()).toMatchObject({ phase: 'idle', problem: { kind: 'empty' } });
  });
});
