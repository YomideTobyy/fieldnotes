import {
  createRedactor,
  emptyRedactionCounts,
  formatAnswer,
  isPersonalQuestion,
  shareCharacters,
  shortenText,
  type FormDefinition,
  type Question,
  type RedactionCounts,
} from '@fieldnotes/shared';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { notVoided } from './removal.js';

// Collecting what an interview-question or whole-project theme analysis sends
// (Phase 7), with personal details removed. Used by the API (the preview:
// "what would be sent?") and the worker (the analysis), so the preview shows
// exactly what is sent.
//
// The unit is a "document": one interview (interview question) or one
// participant (project), plus, for the project, each survey response that has
// no participant. Documents are sent newest first, up to a limit; if all of
// them are too long for one request, each gets a fair share of the space
// (shareCharacters) and longer ones are shortened, which is counted and shown.

type Db = PrismaClient | Prisma.TransactionClient;

export const THEME_LIMITS = { maxDocuments: 300, maxCharacters: 400_000 };

export interface ThemeDocument {
  /** The participant it is about (null: a survey response without one). */
  participantId: string | null;
  participantCode: string | null;
  /** For a survey response without a participant. */
  submissionId: string | null;
  original: string;
  /** What is sent: personal details removed, and shortened if it had to be. */
  redacted: string;
  shortened: boolean;
}

export interface ThemeInput {
  label: string;
  documentsAvailable: number;
  documents: ThemeDocument[];
  redactions: RedactionCounts;
}

export type InterviewQuestionLookup =
  | { status: 'ok'; label: string }
  | { status: 'form_not_found' }
  | { status: 'not_a_guide' }
  | { status: 'not_published' }
  | { status: 'question_not_found' };

/** The question of an interview guide of the project (its latest published wording). */
export async function loadInterviewQuestion(db: Db, projectId: string, formId: string, questionId: string): Promise<InterviewQuestionLookup> {
  const form = await db.form.findFirst({
    where: { id: formId, projectId },
    select: {
      kind: true,
      versions: { where: { publishedAt: { not: null } }, orderBy: { version: 'desc' }, take: 1, select: { schemaJson: true } },
    },
  });
  if (!form) return { status: 'form_not_found' };
  if (form.kind !== 'INTERVIEW_GUIDE') return { status: 'not_a_guide' };
  const latest = form.versions[0];
  if (!latest) return { status: 'not_published' };
  const question = (latest.schemaJson as FormDefinition).questions.find((q) => q.id === questionId);
  if (!question) return { status: 'question_not_found' };
  return { status: 'ok', label: question.label };
}

type Entry = { key: string; questionId: string | null; parentKey: string | null; prompt: string | null; notes: string };

const clean = (text: string) => text.replace(/\r\n?/g, '\n').trim();

/** Every follow-up of an entry, and theirs, in interview order. */
function followUpsOf(entries: Entry[], key: string): Entry[] {
  const family = new Set([key]);
  const found: Entry[] = [];
  for (const entry of entries) {
    if (entry.parentKey !== null && family.has(entry.parentKey)) {
      family.add(entry.key);
      found.push(entry);
    }
  }
  return found;
}

async function knownNames(db: Db): Promise<string[]> {
  return (await db.user.findMany({ select: { name: true } })).map((u) => u.name);
}

/** Removes personal details, then fits everything into one request. */
function finish(
  label: string,
  candidates: Omit<ThemeDocument, 'redacted' | 'shortened'>[],
  namesFor: (index: number) => string[],
  limits: typeof THEME_LIMITS,
): ThemeInput {
  const redactions = emptyRedactionCounts();
  const chosen = candidates.slice(0, limits.maxDocuments);
  const redacted = chosen.map((doc, index) => {
    const counts = emptyRedactionCounts();
    const { text } = createRedactor(namesFor(index))(doc.original, counts);
    for (const kind of Object.keys(counts) as (keyof RedactionCounts)[]) redactions[kind] += counts[kind];
    return text;
  });
  const room = shareCharacters(
    redacted.map((text) => text.length),
    limits.maxCharacters,
  );
  const documents = chosen.map((doc, index) => {
    const text = redacted[index]!;
    const shortened = text.length > room[index]!;
    return { ...doc, redacted: shortened ? shortenText(text, room[index]!) : text, shortened };
  });
  return { label, documentsAvailable: candidates.length, documents, redactions };
}

/**
 * One interview question across every interview of its guide in the
 * project: for each interview where it was asked, the interviewer's notes on
 * it and its follow-ups, and the interview's transcript. Newest first.
 */
export async function prepareInterviewQuestionInput(
  db: Db,
  projectId: string,
  formId: string,
  questionId: string,
  label: string,
  limits = THEME_LIMITS,
): Promise<ThemeInput> {
  const interviews = await db.interview.findMany({
    where: { ...notVoided, formVersion: { formId }, participant: { projectId } },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    include: { participant: { select: { id: true, code: true } }, transcript: { select: { text: true } } },
  });
  const candidates: Omit<ThemeDocument, 'redacted' | 'shortened'>[] = [];
  for (const interview of interviews) {
    const entries = interview.entriesJson as Entry[];
    const asked = entries.find((e) => e.questionId === questionId);
    if (!asked) continue; // not asked in this interview
    const parts: string[] = [];
    if (clean(asked.notes)) parts.push(`Interviewer's notes on this question: ${clean(asked.notes)}`);
    for (const followUp of followUpsOf(entries, asked.key)) {
      const notes = clean(followUp.notes);
      parts.push(`Follow-up asked: "${clean(followUp.prompt ?? '')}"${notes ? `. Interviewer's notes: ${notes}` : ''}`);
    }
    const hasNotes = clean(asked.notes) !== '' || followUpsOf(entries, asked.key).some((f) => clean(f.notes) !== '');
    const transcript = interview.transcript ? clean(interview.transcript.text) : '';
    if (transcript) parts.push(`Transcript of the whole interview:\n${transcript}`);
    if (!hasNotes && !transcript) continue; // nothing to read
    candidates.push({
      participantId: interview.participant.id,
      participantCode: interview.participant.code,
      submissionId: null,
      original: parts.join('\n'),
    });
  }
  const names = await knownNames(db);
  return finish(label, candidates, () => names, limits);
}

type SurveyRow = {
  id: string;
  answersJson: Prisma.JsonValue;
  formVersion: { schemaJson: Prisma.JsonValue; form: { title: string } };
};

/** One survey response as text (personal questions left out), and its personal answers (names to remove). */
function surveyText(submission: SurveyRow): { text: string; personal: string[] } {
  const questions = (submission.formVersion.schemaJson as FormDefinition).questions;
  const answers = (submission.answersJson ?? {}) as Record<string, unknown>;
  const personal: string[] = [];
  const lines: string[] = [];
  for (const question of questions as Question[]) {
    const value = answers[question.id];
    if (isPersonalQuestion(question)) {
      if (typeof value === 'string') personal.push(value);
      continue;
    }
    const shown = String(formatAnswer(question, value)).trim();
    if (shown) lines.push(`${question.label}: ${shown}`);
  }
  return { text: lines.length ? `Survey "${submission.formVersion.form.title}":\n${lines.join('\n')}` : '', personal };
}

/**
 * Everything collected in the project, participant by participant (their
 * survey answers, the interviewers' notes and the transcripts), plus each
 * survey response that has no participant. Newest participants first.
 */
export async function prepareProjectInput(db: Db, projectId: string, limits = THEME_LIMITS): Promise<ThemeInput> {
  const survey = { select: { schemaJson: true, form: { select: { title: true } } } } as const;
  const participants = await db.participant.findMany({
    where: { projectId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      code: true,
      submissions: { where: notVoided, orderBy: { collectedAt: 'asc' }, select: { id: true, answersJson: true, formVersion: survey } },
      interviews: {
        where: notVoided,
        orderBy: { startedAt: 'asc' },
        select: { entriesJson: true, transcript: { select: { text: true } }, formVersion: survey },
      },
    },
  });
  const anonymous = await db.submission.findMany({
    where: { ...notVoided, participantId: null, formVersion: { form: { projectId, kind: 'SURVEY' } } },
    orderBy: [{ collectedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, answersJson: true, formVersion: survey },
  });

  const candidates: Omit<ThemeDocument, 'redacted' | 'shortened'>[] = [];
  const personalOf: string[][] = [];
  for (const p of participants) {
    const parts: string[] = [];
    const personal: string[] = [];
    for (const s of p.submissions) {
      const { text, personal: theirs } = surveyText(s);
      if (text) parts.push(text);
      personal.push(...theirs);
    }
    p.interviews.forEach((interview, n) => {
      const questions = new Map((interview.formVersion.schemaJson as FormDefinition).questions.map((q) => [q.id, q.label]));
      const lines: string[] = [];
      for (const e of interview.entriesJson as Entry[]) {
        const notes = clean(e.notes);
        if (!notes) continue;
        const asked = e.questionId ? (questions.get(e.questionId) ?? e.questionId) : `Follow-up: ${clean(e.prompt ?? '')}`;
        lines.push(`${asked} - interviewer's notes: ${notes}`);
      }
      const transcript = interview.transcript ? clean(interview.transcript.text) : '';
      if (lines.length === 0 && !transcript) return;
      parts.push(
        [`Interview ${n + 1} ("${interview.formVersion.form.title}"):`, ...lines, ...(transcript ? [`Transcript:\n${transcript}`] : [])].join('\n'),
      );
    });
    if (parts.length === 0) continue;
    candidates.push({ participantId: p.id, participantCode: p.code, submissionId: null, original: parts.join('\n\n') });
    personalOf.push(personal);
  }
  for (const s of anonymous) {
    const { text, personal } = surveyText(s);
    if (!text) continue;
    candidates.push({ participantId: null, participantCode: null, submissionId: s.id, original: text });
    personalOf.push(personal);
  }
  const names = await knownNames(db);
  return finish('Everything in the project', candidates, (index) => [...names, ...(personalOf[index] ?? [])], limits);
}
