import { z } from 'zod';

// Transcripts of recorded interviews (Phase 7): one per interview, typed,
// pasted or uploaded as a text file (often made with a free transcription
// tool from the downloaded recordings), and corrected over time.

export const MAX_TRANSCRIPT_CHARACTERS = 500_000;
/**
 * Also at most this many bytes (UTF-8): a save travels as JSON, and the API
 * takes at most 1 MB of JSON (Nginx in production as well). Letters with
 * accents take 2-3 bytes, so 500,000 such characters would not fit.
 */
export const MAX_TRANSCRIPT_BYTES = 900_000;

/** PUT /projects/:projectId/interviews/:id/transcript. Empty text removes the transcript. */
export const saveTranscriptSchema = z.strictObject({
  text: z
    .string()
    .max(MAX_TRANSCRIPT_CHARACTERS, `A transcript can have at most ${MAX_TRANSCRIPT_CHARACTERS.toLocaleString('en')} characters`)
    .refine(
      (text) => new TextEncoder().encode(text).length <= MAX_TRANSCRIPT_BYTES,
      'This transcript is too large to save in one piece (over 900 KB, about 150,000 words). Split the interview into parts.',
    ),
  /**
   * The version the edit started from (its updatedAt), or null for a new
   * transcript. If someone saved in between, the save is refused rather than
   * silently replacing their work.
   */
  baseUpdatedAt: z.iso.datetime().nullable(),
});
export type SaveTranscriptInput = z.infer<typeof saveTranscriptSchema>;

export const transcriptViewSchema = z.object({
  text: z.string(),
  updatedBy: z.object({ id: z.uuid(), name: z.string() }),
  updatedAt: z.iso.datetime(),
});
export type TranscriptView = z.infer<typeof transcriptViewSchema>;

/** The answer to a save: the transcript as stored, or null once removed. */
export const savedTranscriptSchema = z.object({ transcript: transcriptViewSchema.nullable() });

/** "DW-001_2026-11-26_interview-1_transcript.txt" */
export function transcriptFileName(input: { code: string; startedAt: string; interviewNumber: number }): string {
  return `${input.code}_${input.startedAt.slice(0, 10)}_interview-${input.interviewNumber}_transcript.txt`;
}

/** File types a transcript can be uploaded from. */
export const TRANSCRIPT_FILE_EXTENSIONS = ['.txt', '.srt', '.vtt'] as const;

const TIMESTAMP_LINE = /^\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}.*$/;

/**
 * The text of an uploaded transcript file. Plain text is kept as it is.
 * Subtitle files (.srt, .vtt), which many transcription tools produce, lose
 * their cue numbers, timestamps and headers; a WebVTT speaker tag
 * ("<v Taiwo>Hello") becomes "Taiwo: Hello".
 */
export function textFromTranscriptFile(fileName: string, content: string): string {
  const text = content.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const extension = fileName.toLowerCase().slice(fileName.lastIndexOf('.'));
  if (extension !== '.srt' && extension !== '.vtt') return text.trim();

  const lines: string[] = [];
  let skippingBlock = false;
  const blocks = text.split(/\n{2,}/);
  for (const block of blocks) {
    const blockLines = block.split('\n');
    const first = blockLines[0]?.trim() ?? '';
    // WebVTT header, notes and styling blocks carry no speech.
    skippingBlock = /^(WEBVTT|NOTE|STYLE|REGION)\b/.test(first);
    if (skippingBlock) continue;
    const speech: string[] = [];
    for (const line of blockLines) {
      if (/^\s*\d+\s*$/.test(line) || TIMESTAMP_LINE.test(line)) continue; // cue number, timing
      const cleaned = line
        .replace(/<v(?:\.[^\s>]*)?\s+([^>]+)>/g, '$1: ') // speaker
        .replace(/<\/?[^>]+>/g, '') // other tags (<i>, <c>, timestamps)
        .trim();
      if (cleaned) speech.push(cleaned);
    }
    if (speech.length > 0) lines.push(speech.join(' '));
  }
  return lines.join('\n').trim();
}
