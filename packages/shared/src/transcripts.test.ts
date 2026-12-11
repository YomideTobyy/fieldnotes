import { describe, expect, it } from 'vitest';
import { saveTranscriptSchema, textFromTranscriptFile, transcriptFileName } from './transcripts.js';

describe('transcript files', () => {
  it('plain text is kept (line endings and a byte-order mark tidied)', () => {
    expect(textFromTranscriptFile('notes.TXT', '﻿Interviewer: Welcome.\r\nDW-001: Thank you.\r\n')).toBe(
      'Interviewer: Welcome.\nDW-001: Thank you.',
    );
  });

  it('subtitles (.srt) lose numbers and timings', () => {
    const srt = `1
00:00:01,000 --> 00:00:04,200
I came in 2015,

2
00:00:04,500 --> 00:00:07,000
through Johannesburg first.
`;
    expect(textFromTranscriptFile('DW-001_take-1.srt', srt)).toBe('I came in 2015,\nthrough Johannesburg first.');
  });

  it('WebVTT (.vtt): header and notes dropped, speakers kept', () => {
    const vtt = `WEBVTT

NOTE made with a free tool

00:01.000 --> 00:04.000
<v Interviewer>How did you come here?

00:04.500 --> 00:09.000 align:start
<v Participant>By road, <i>with my cousin</i>.
`;
    expect(textFromTranscriptFile('a.vtt', vtt)).toBe('Interviewer: How did you come here?\nParticipant: By road, with my cousin.');
  });

  it('named after the interview', () => {
    expect(transcriptFileName({ code: 'DW-001', startedAt: '2026-11-26T09:30:00.000Z', interviewNumber: 2 })).toBe(
      'DW-001_2026-11-26_interview-2_transcript.txt',
    );
  });

  it('a save says which version it started from', () => {
    expect(saveTranscriptSchema.safeParse({ text: 'Hello', baseUpdatedAt: null }).success).toBe(true);
    expect(saveTranscriptSchema.safeParse({ text: 'Hello' }).success).toBe(false);
    expect(saveTranscriptSchema.safeParse({ text: 'x'.repeat(500_001), baseUpdatedAt: null }).success).toBe(false);
    // Under the character limit, but over 900 KB with accents (2 bytes each): refused with a clear message.
    const accented = saveTranscriptSchema.safeParse({ text: 'é'.repeat(460_000), baseUpdatedAt: null });
    expect(accented.success).toBe(false);
    expect(accented.error?.issues[0]?.message).toMatch(/too large to save/);
    expect(saveTranscriptSchema.safeParse({ text: 'é'.repeat(400_000), baseUpdatedAt: null }).success).toBe(true);
  });
});
