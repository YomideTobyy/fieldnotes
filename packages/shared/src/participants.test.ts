import { describe, expect, it } from 'vitest';
import { interviewGuideProblems } from './forms.js';
import { participantPrefixSchema } from './projects.js';
import {
  DOWNLOAD_NAME_PATTERN,
  entryLabels,
  interviewTimeline,
  interviewZipFileName,
  parseParticipantCode,
  recordingFileName,
  participantCode,
  syncInterviewItemSchema,
  syncParticipantItemSchema,
} from './participants.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('participant codes', () => {
  it('are a prefix and a number of at least three digits', () => {
    expect(participantCode('TO', 1)).toBe('TO-001');
    expect(participantCode('SZ', 1234)).toBe('SZ-1234');
    expect(parseParticipantCode('TO-007')).toEqual({ prefix: 'TO', number: 7 });
    for (const bad of ['TO-7', 'to-001', 'TO001', 'TOOLONG1-001', 'TO-001-2']) {
      expect(parseParticipantCode(bad), bad).toBeNull();
    }
  });

  it('prefixes: 1-6 letters or digits, typed any case', () => {
    expect(participantPrefixSchema.parse(' to ')).toBe('TO');
    expect(participantPrefixSchema.safeParse('T-O').success).toBe(false);
    expect(participantPrefixSchema.safeParse('ABCDEFG').success).toBe(false);
    expect(participantPrefixSchema.safeParse('').success).toBe(false);
  });

  it('a participant from the phone carries its consent; a blank note is none', () => {
    const item = syncParticipantItemSchema.parse({
      id: uuid(1).toUpperCase(),
      projectId: uuid(2),
      code: 'TO-001',
      consentDate: '2026-11-20',
      recordingConsent: false,
      consentNote: '  ',
      createdAt: '2026-11-20T09:00:00+02:00',
    });
    expect(item).toMatchObject({ id: uuid(1), consentNote: null, recordingConsent: false });
    expect(syncParticipantItemSchema.safeParse({ ...item, consentDate: '20/11/2026' }).success).toBe(false);
    expect(syncParticipantItemSchema.safeParse({ ...item, recordingConsent: undefined }).success).toBe(false);
    expect(syncParticipantItemSchema.safeParse({ ...item, createdById: uuid(3) }).success).toBe(false);
  });
});

describe('interviews', () => {
  const recording = (id: number, entryKey: string) => ({
    id: uuid(id),
    entryKey,
    mimeType: 'audio/mp4',
    durationMs: 1000,
    byteSize: 10,
    sha256: 'a'.repeat(64),
  });
  const base = {
    id: uuid(10),
    participantId: uuid(11),
    formVersionId: uuid(12),
    startedAt: '2026-11-24T09:00:00Z',
    endedAt: '2026-11-24T09:30:00Z',
    entries: [
      { key: 'q1', questionId: 'arrival', parentKey: null, prompt: null, notes: '' },
      { key: 'f1', questionId: null, parentKey: 'q1', prompt: 'Who helped?', notes: 'a cousin' },
    ],
    recordings: [recording(20, 'q1'), recording(21, 'f1')],
  };

  it('entries are guide questions or follow-ups of earlier entries; recordings belong to an entry', () => {
    expect(syncInterviewItemSchema.safeParse(base).success).toBe(true);
    expect(syncInterviewItemSchema.safeParse({
      ...base,
      entries: base.entries.map((entry, index) => ({ ...entry, startMs: index ? null : 0 })),
      recordings: [recording(20, 'q1')],
    }).success).toBe(true);
    expect(syncInterviewItemSchema.safeParse({
      ...base,
      entries: [{ ...base.entries[0], startMs: -1 }],
      recordings: [],
    }).success).toBe(false);
    const problems = (value: object) => {
      const result = syncInterviewItemSchema.safeParse(value);
      return result.success ? [] : result.error.issues.map((i) => i.path.join('.'));
    };
    expect(problems({ ...base, entries: [base.entries[1], base.entries[0]] })).toContain('entries.0.parentKey');
    expect(problems({ ...base, entries: [base.entries[0], base.entries[0]] })).toContain('entries.1.key');
    expect(problems({ ...base, recordings: [recording(20, 'zz')] })).toContain('recordings.0.entryKey');
    expect(problems({ ...base, recordings: [recording(20, 'q1'), recording(20, 'f1')] })).toContain('recordings.1.id');
    expect(problems({ ...base, endedAt: '2026-11-24T08:00:00Z' })).toContain('endedAt');
    // Both or neither of questionId and parentKey: not allowed.
    expect(problems({ ...base, entries: [{ key: 'x', questionId: 'a', parentKey: 'q1', prompt: null, notes: '' }] }).length).toBeGreaterThan(0);
    expect(problems({ ...base, recordings: [{ ...recording(20, 'q1'), mimeType: 'video/mp4' }] })).toContain('recordings.0.mimeType');
  });

  it('interview guides hold open questions only', () => {
    expect(
      interviewGuideProblems({
        questions: [
          { id: 'a', type: 'long_text', label: 'A', required: false },
          { id: 'b', type: 'yes_no', label: 'B', required: false },
        ],
      }),
    ).toEqual([{ path: 'questions.1.type', message: expect.stringMatching(/open questions only/) }]);
  });
});

describe('download names', () => {
  const guide = ['arrival', 'first_job', 'now'];
  const entries = [
    { key: 'a', questionId: 'arrival', parentKey: null },
    { key: 'f1', questionId: null, parentKey: 'a' },
    { key: 'f2', questionId: null, parentKey: 'f1' },
    { key: 'f3', questionId: null, parentKey: 'a' },
    // "first_job" was skipped: "now" is still Q3.
    { key: 'n', questionId: 'now', parentKey: null },
    { key: 'f4', questionId: null, parentKey: 'n' },
  ];

  it('label each entry by its place in the guide, follow-ups under their question', () => {
    expect([...entryLabels(entries, guide).values()]).toEqual(['Q1', 'Q1-followup-1', 'Q1-followup-1-1', 'Q1-followup-2', 'Q3', 'Q3-followup-1']);
  });

  it('say whose recording it is and which interview; the parts are numbered when there are several', () => {
    const name = { code: 'DW-001', startedAt: '2026-11-26T09:30:00.000Z', interviewNumber: 2, mimeType: 'audio/mp4' };
    expect(recordingFileName(name)).toBe('DW-001_2026-11-26_interview-2.m4a');
    expect(recordingFileName({ ...name, part: 2 })).toBe('DW-001_2026-11-26_interview-2_part-2.m4a');
    expect(recordingFileName({ ...name, part: 12, mimeType: 'audio/webm' })).toBe('DW-001_2026-11-26_interview-2_part-12.webm');
    expect(recordingFileName({ ...name, part: 2 })).toMatch(DOWNLOAD_NAME_PATTERN);
    expect(interviewZipFileName({ code: 'DW-001', startedAt: '2026-11-26T09:30:00.000Z', interviewNumber: 2 })).toBe(
      'DW-001_2026-11-26_interview-2_recordings.zip',
    );
  });

  it('names that could break a header or a path are not download names', () => {
    for (const bad of ['', '../x.m4a', 'a"b.m4a', 'a\r\nb', 'a b.m4a', '.hidden']) expect(bad).not.toMatch(DOWNLOAD_NAME_PATTERN);
  });
});

describe("an interview's audio as one timeline", () => {
  const entries = (times: (number | null)[]) => times.map((startMs, i) => ({ key: `q${i + 1}`, startMs }));
  const file = (id: string, entryKey: string, durationMs: number, startMs?: number) => ({ id, entryKey, durationMs, ...(startMs === undefined ? {} : { startMs }) });
  const starts = (t: { starts: Map<string, number | null> }) => [...t.starts.values()];

  it('one recording: the times as noted on the phone', () => {
    const t = interviewTimeline(entries([0, 90_000, null]), [file('a', 'q1', 600_000)]);
    expect(t.parts.map((p) => [p.id, p.startMs])).toEqual([['a', 0]]);
    expect(starts(t)).toEqual([0, 90_000, null]);
  });

  it('a very long one in several files: the times run on across them, whatever order they arrive in', () => {
    const t = interviewTimeline(entries([0, 5_500_000]), [file('b', 'q1', 600_000, 5_400_000), file('a', 'q1', 5_400_000, 0)]);
    expect(t.parts.map((p) => [p.id, p.startMs])).toEqual([['a', 0], ['b', 5_400_000]]);
    expect(starts(t)).toEqual([0, 5_500_000]);
  });

  it('older: several takes under question 1 are parts in order; times whose file is unknown are not shown', () => {
    const t = interviewTimeline(entries([0, 30_000, 10_000]), [file('2', 'q1', 60_000), file('1', 'q1', 45_000), file('3', 'q1', 5_000)]);
    expect(t.parts.map((p) => [p.id, p.startMs])).toEqual([['1', 0], ['2', 45_000], ['3', 105_000]]);
    expect(starts(t)).toEqual([0, null, null]);
  });

  it('oldest: a file per question, so each question begins where its own file does', () => {
    const t = interviewTimeline([{ key: 'q1' }, { key: 'f1' }, { key: 'q2' }], [file('x', 'q2', 20_000), file('z', 'q1', 10_000), file('y', 'f1', 5_000)]);
    expect(t.parts.map((p) => p.id)).toEqual(['z', 'y', 'x']);
    expect(starts(t)).toEqual([0, 10_000, 15_000]);
  });

  it('no audio: no parts, no times', () => {
    expect(interviewTimeline(entries([null]), [])).toEqual({ parts: [], starts: new Map([['q1', null]]) });
  });
});
