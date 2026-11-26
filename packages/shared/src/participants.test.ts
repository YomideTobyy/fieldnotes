import { describe, expect, it } from 'vitest';
import { interviewGuideProblems } from './forms.js';
import { participantPrefixSchema } from './projects.js';
import {
  DOWNLOAD_NAME_PATTERN,
  entryLabels,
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

  it('say whose recording it is, which interview, which question and which take', () => {
    const name = recordingFileName({
      code: 'DW-001',
      startedAt: '2026-11-26T09:30:00.000Z',
      interviewNumber: 2,
      entryLabel: 'Q1-followup-1',
      take: 1,
      mimeType: 'audio/mp4',
    });
    expect(name).toBe('DW-001_2026-11-26_interview-2_Q1-followup-1_take-1.m4a');
    expect(name).toMatch(DOWNLOAD_NAME_PATTERN);
    expect(recordingFileName({
      code: 'DW-001', startedAt: '2026-11-26T09:30:00.000Z', interviewNumber: 1,
      entryLabel: 'Q1', take: 1, mimeType: 'audio/mp4', continuous: true,
    })).toBe('DW-001_2026-11-26_interview-1.m4a');
    expect(recordingFileName({ code: 'TO-010', startedAt: '2026-01-02T00:00:00Z', interviewNumber: 1, entryLabel: 'Q2', take: 3, mimeType: 'audio/webm' })).toBe(
      'TO-010_2026-01-02_interview-1_Q2_take-3.webm',
    );
    expect(interviewZipFileName({ code: 'DW-001', startedAt: '2026-11-26T09:30:00.000Z', interviewNumber: 2 })).toBe(
      'DW-001_2026-11-26_interview-2_recordings.zip',
    );
  });

  it('names that could break a header or a path are not download names', () => {
    for (const bad of ['', '../x.m4a', 'a"b.m4a', 'a\r\nb', 'a b.m4a', '.hidden']) expect(bad).not.toMatch(DOWNLOAD_NAME_PATTERN);
  });
});
