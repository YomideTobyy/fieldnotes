import {
  createRedactor,
  emptyRedactionCounts,
  isPersonalQuestion,
  type FormDefinition,
  type Question,
  type RedactionCounts,
} from '@fieldnotes/shared';
import { Prisma, type PrismaClient } from './generated/prisma/client.js';

// Collecting the answers an AI theme analysis would send, with personal
// details removed. Used by the API (preview: "what would be sent?") and the
// worker (the analysis itself), so the preview shows exactly what is sent.

type Db = PrismaClient | Prisma.TransactionClient;

/** Limits on what one analysis sends: the most recent answers, up to these. */
export const ANALYSIS_LIMITS = { maxAnswers: 1_000, maxCharacters: 200_000 };

export type AnalysisQuestion =
  | { status: 'ok'; question: Question; personalQuestionIds: string[] }
  | { status: 'form_not_found' }
  | { status: 'not_published' }
  | { status: 'question_not_found' }
  | { status: 'not_text' }
  | { status: 'personal' };

/** The question, if it can be analysed: a text question that isn't personal. */
export async function loadAnalysisQuestion(db: Db, formId: string, questionId: string): Promise<AnalysisQuestion> {
  const form = await db.form.findUnique({
    where: { id: formId },
    select: {
      versions: {
        where: { publishedAt: { not: null } },
        orderBy: { version: 'desc' },
        take: 1,
        select: { schemaJson: true },
      },
    },
  });
  if (!form) return { status: 'form_not_found' };
  const latest = form.versions[0];
  if (!latest) return { status: 'not_published' };
  const questions = (latest.schemaJson as FormDefinition).questions;
  const question = questions.find((q) => q.id === questionId);
  if (!question) return { status: 'question_not_found' };
  if (question.type !== 'short_text' && question.type !== 'long_text') return { status: 'not_text' };
  if (isPersonalQuestion(question)) return { status: 'personal' };
  return {
    status: 'ok',
    question,
    personalQuestionIds: questions.filter(isPersonalQuestion).map((q) => q.id),
  };
}

export interface PreparedAnswer {
  submissionId: string;
  original: string;
  redacted: string;
}

export interface AnalysisInput {
  /** Non-empty answers to the question, in all submissions of the form. */
  answersAvailable: number;
  /** The most recent answers, within the limits, with personal details removed. */
  answers: PreparedAnswer[];
  redactions: RedactionCounts;
}

/**
 * The answers to send, newest first, personal details removed. Names are
 * recognised from the users' names and from each respondent's own answers to
 * the form's personal questions (e.g. "Respondent name").
 */
export async function prepareAnalysisInput(
  db: Db,
  formId: string,
  questionId: string,
  personalQuestionIds: string[],
  limits = ANALYSIS_LIMITS,
): Promise<AnalysisInput> {
  const hasAnswer = Prisma.sql`
    v."formId" = ${formId}::uuid
    AND jsonb_typeof(s."answersJson" -> ${questionId}) = 'string'
    AND btrim(s."answersJson" ->> ${questionId}) <> ''`;

  const [{ count }] = await db.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM "Submission" s JOIN "FormVersion" v ON v.id = s."formVersionId"
    WHERE s."voidedAt" IS NULL AND ${hasAnswer}`;

  const rows = await db.$queryRaw<{ id: string; answers: Record<string, unknown> }[]>`
    SELECT s.id, s."answersJson" AS answers
    FROM "Submission" s JOIN "FormVersion" v ON v.id = s."formVersionId"
    WHERE s."voidedAt" IS NULL AND ${hasAnswer}
    ORDER BY s."collectedAt" DESC, s.id DESC
    LIMIT ${limits.maxAnswers}`;

  const userNames = (await db.user.findMany({ select: { name: true } })).map((u) => u.name);
  const redactions = emptyRedactionCounts();
  const answers: PreparedAnswer[] = [];
  let characters = 0;
  for (const row of rows) {
    const original = String(row.answers[questionId]).trim();
    // This respondent's own personal answers (their name, phone...) count as names.
    const ownDetails = personalQuestionIds
      .map((id) => row.answers[id])
      .filter((value): value is string => typeof value === 'string');
    const counts = emptyRedactionCounts();
    const { text: redacted } = createRedactor([...userNames, ...ownDetails])(original, counts);
    if (answers.length > 0 && characters + redacted.length > limits.maxCharacters) break;
    characters += redacted.length;
    answers.push({ submissionId: row.id, original, redacted });
    for (const kind of Object.keys(counts) as (keyof RedactionCounts)[]) redactions[kind] += counts[kind];
  }
  return { answersAvailable: count, answers, redactions };
}
