import { describe, expect, it } from 'vitest';
import { addFollowUp, type RecordedEntry } from '../participants/recorded-interview-store';
import { choose, firstOpen, recordingAt, tick, type Checklist } from './checklist';

const question = (key: string): RecordedEntry => ({ key, questionId: key, parentKey: null, prompt: null, notes: '' });
const list = (current = 'a'): Checklist => ({ entries: ['a', 'b', 'c', 'd'].map(question), current });
const times = ({ entries }: Checklist) => Object.fromEntries(entries.map((e) => [e.key, e.startMs ?? null]));
const done = ({ entries }: Checklist) => entries.filter((e) => e.done).map((e) => e.key);

describe('the question checklist', () => {
  it('asked in order: each question begins when the one before it is ticked', () => {
    let now = recordingAt(list(), 0);
    now = tick(now, 'a', 60_000);
    now = tick(now, 'b', 150_000);
    expect(times(now)).toEqual({ a: 0, b: 60_000, c: 150_000, d: null });
    expect(done(now)).toEqual(['a', 'b']);
    expect(now.current).toBe('c');
  });

  it('asked in any order: choosing a question notes when it began, and the skipped one gets no time', () => {
    let now = recordingAt(list(), 0);
    now = tick(now, 'a', 60_000); // the list moves on to b by itself ...
    now = choose(now, 'd', 63_000); // ... but d is asked
    expect(times(now)).toEqual({ a: 0, b: null, c: null, d: 63_000 });
    now = tick(now, 'd', 90_000);
    expect(now.current).toBe('d');
    now = choose(now, 'b', 95_000);
    expect(times(now)).toEqual({ a: 0, b: 95_000, c: null, d: 63_000 });
  });

  it('a question that was really talked about keeps its time when another is chosen', () => {
    let now = tick(recordingAt(list(), 0), 'a', 60_000);
    now = choose(now, 'c', 120_000);
    expect(times(now)).toMatchObject({ b: 60_000, c: 120_000 });
    // Also after a few seconds, when something was noted.
    let noted = tick(recordingAt(list(), 0), 'a', 60_000);
    noted = { ...noted, entries: noted.entries.map((e) => (e.key === 'b' ? { ...e, notes: 'Smiled' } : e)) };
    expect(times(choose(noted, 'c', 62_000))).toMatchObject({ b: 60_000 });
  });

  it('a time is noted once: going back, ticking again or unticking does not change it', () => {
    let now = choose(recordingAt(list(), 0), 'b', 30_000);
    now = choose(now, 'a', 50_000);
    now = choose(now, 'b', 70_000);
    now = tick(now, 'b', 80_000);
    now = tick(now, 'b', 90_000);
    expect(times(now)).toMatchObject({ a: 0, b: 30_000 });
    expect(done(now)).toEqual([]);
  });

  it('ticking a question that is not the current one notes its time and stays where you are', () => {
    const now = tick(recordingAt(list(), 0), 'c', 40_000);
    expect(times(now)).toEqual({ a: 0, b: null, c: 40_000, d: null });
    expect(now.current).toBe('a');
  });

  it('with no recording running: ticking works, without times', () => {
    let now = tick(list(), 'a', null);
    now = choose(now, 'c', null);
    now = tick(now, 'c', null);
    expect(times(now)).toEqual({ a: null, b: null, c: null, d: null });
    expect(done(now)).toEqual(['a', 'c']);
    // Started later: the question being asked then begins.
    expect(times(recordingAt(now, 0))).toEqual({ a: null, b: null, c: null, d: 0 });
  });

  it('a follow-up chosen under its question has its own time and tick', () => {
    let now = recordingAt(list(), 0);
    now = choose({ ...now, entries: addFollowUp(now.entries, 'a', 'Who helped?', 'f1') }, 'f1', 25_000);
    now = tick(now, 'f1', 40_000);
    expect(now.entries.map((e) => e.key)).toEqual(['a', 'f1', 'b', 'c', 'd']);
    expect(times(now)).toMatchObject({ a: 0, f1: 25_000, b: 40_000 });
    expect(done(now)).toEqual(['f1']);
  });

  it('opens at the first question not done', () => {
    const { entries } = tick(tick(list(), 'a', null), 'b', null);
    expect(firstOpen(entries)).toBe('c');
    expect(firstOpen([])).toBeNull();
  });
});
