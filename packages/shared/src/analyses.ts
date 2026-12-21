import { z } from 'zod';
import { stableIdSchema } from './form-definition.js';

// AI theme analysis (Phase 3c): of the answers to one open survey question;
// and since Phase 7 also of one interview question across all its interviews
// (the interviewers' notes and the transcripts), and of everything collected
// in a project, participant by participant.

export const analysisStatusSchema = z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED']);
export type AnalysisStatus = z.infer<typeof analysisStatusSchema>;

export const ANALYSIS_SCOPES = ['SURVEY_QUESTION', 'INTERVIEW_QUESTION', 'PROJECT'] as const;
export const analysisScopeSchema = z.enum(ANALYSIS_SCOPES);
export type AnalysisScope = z.infer<typeof analysisScopeSchema>;

/** POST /projects/:projectId/analyses/interview-question */
export const requestInterviewQuestionAnalysisSchema = z.strictObject({
  /** An interview guide of the project. */
  formId: z.uuid(),
  /** A question of its latest published version. */
  questionId: stableIdSchema,
});
export type RequestInterviewQuestionAnalysisInput = z.infer<typeof requestInterviewQuestionAnalysisSchema>;

/**
 * How many characters one interview or participant may send when everything
 * doesn't fit in one request: each gets an equal share of the budget, and what
 * the shorter ones leave over is shared among the longer ones. Returns each
 * one's limit (its own length when it fits whole).
 */
export function shareCharacters(lengths: number[], budget: number): number[] {
  const limits = lengths.map(() => 0);
  let left = Math.max(0, budget);
  // Shortest first: they take less than their share, leaving more for the rest.
  const order = lengths.map((length, index) => ({ length, index })).sort((a, b) => a.length - b.length);
  order.forEach(({ length, index }, position) => {
    const share = Math.floor(left / (order.length - position));
    limits[index] = Math.min(length, share);
    left -= limits[index]!;
  });
  return limits;
}

/** Cuts text to at most `limit` characters, at a word boundary when one is near, marking the cut. */
export function shortenText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const marker = ' [...]';
  const room = Math.max(0, limit - marker.length);
  const cut = text.slice(0, room);
  const space = cut.lastIndexOf(' ');
  return `${space > room * 0.8 ? cut.slice(0, space) : cut}${marker}`;
}

export const requestAnalysisSchema = z.strictObject({
  /** A short_text or long_text question of the form's latest published version. */
  questionId: stableIdSchema,
});
export type RequestAnalysisInput = z.infer<typeof requestAnalysisSchema>;

export const redactionCountsSchema = z.strictObject({
  email: z.int(),
  url: z.int(),
  phone: z.int(),
  idNumber: z.int(),
  name: z.int(),
});

export const themeSchema = z.strictObject({
  title: z.string(),
  description: z.string(),
  /** How many of the analysed answers express this theme. */
  answerCount: z.int(),
  /** Those answers' submissions, for looking them up. */
  submissionIds: z.array(z.uuid()),
  /** The participants they came from (interview and project analyses; Phase 7). */
  participantIds: z.array(z.uuid()).default([]),
  /** Short passages copied word for word from those answers (personal details removed). */
  quotes: z.array(z.string()),
});
export type Theme = z.infer<typeof themeSchema>;

export const analysisResultSchema = z.strictObject({
  summary: z.string(),
  themes: z.array(themeSchema),
});
export type AnalysisResult = z.infer<typeof analysisResultSchema>;

export const analysisViewSchema = z.strictObject({
  id: z.uuid(),
  scope: analysisScopeSchema,
  /** The survey or interview guide; null for a whole-project analysis. */
  formId: z.uuid().nullable(),
  formTitle: z.string().nullable(),
  questionId: z.string().nullable(),
  /** What was analysed, in words. */
  questionLabel: z.string(),
  status: analysisStatusSchema,
  requestedBy: z.strictObject({ id: z.uuid(), name: z.string() }),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  snapshotAt: z.iso.datetime().nullable(),
  attempts: z.int().min(0),
  /**
   * What there was to analyse at the snapshot: answers (survey question),
   * interviews (interview question) or participants and survey responses
   * without a participant (project).
   */
  answersAvailable: z.int().nullable(),
  /** How many of those were sent (the most recent, up to a size limit). */
  answersAnalysed: z.int().nullable(),
  /** How many of those sent were shortened to fit in one request. */
  documentsShortened: z.int().nullable(),
  /** Personal details removed before sending, by kind. */
  redactions: redactionCountsSchema.nullable(),
  /** The AI model that produced the result. */
  model: z.string().nullable(),
  result: analysisResultSchema.nullable(),
  error: z.string().nullable(),
  /** Phase 11b: something it read was voided, restored or erased since (null: up to date). */
  outdatedAt: z.iso.datetime().nullable().default(null),
  /** Phase 11b: its quotes were removed, because an erased item may be quoted. */
  quotesRemoved: z.boolean().default(false),
  /** The codes of the participants the themes refer to, for showing and linking them. */
  participants: z.array(z.strictObject({ id: z.uuid(), code: z.string() })),
});
export type AnalysisView = z.infer<typeof analysisViewSchema>;

export const listAnalysesQuerySchema = z.strictObject({
  formId: z.uuid().optional(),
  scope: analysisScopeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListAnalysesQuery = z.infer<typeof listAnalysesQuerySchema>;

export const redactionPreviewQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type RedactionPreviewQuery = z.infer<typeof redactionPreviewQuerySchema>;

/** What an analysis of this question would send, shown before anything is sent. */
export const redactionPreviewSchema = z.strictObject({
  questionLabel: z.string(),
  answersAvailable: z.int(),
  samples: z.array(
    z.strictObject({ submissionId: z.uuid(), original: z.string(), redacted: z.string() }),
  ),
  redactions: redactionCountsSchema,
});
export type RedactionPreview = z.infer<typeof redactionPreviewSchema>;

/**
 * What an interview-question or whole-project analysis would send: the
 * material of a few interviews or participants, before and after personal
 * details are removed. Shown before anything is sent.
 */
export const themePreviewSchema = z.strictObject({
  scope: z.enum(['INTERVIEW_QUESTION', 'PROJECT']),
  label: z.string(),
  /** Interviews (interview question) or participants and responses (project) with something to analyse. */
  documentsAvailable: z.int(),
  /** How many would be sent (up to a limit), and how many of those shortened to fit. */
  documentsSent: z.int(),
  documentsShortened: z.int(),
  /** Characters that would be sent in all. */
  characters: z.int(),
  samples: z.array(
    z.strictObject({
      /** "DW-001", or null for a survey response without a participant. */
      participantCode: z.string().nullable(),
      original: z.string(),
      redacted: z.string(),
    }),
  ),
  redactions: redactionCountsSchema,
});
export type ThemePreview = z.infer<typeof themePreviewSchema>;

export const themePreviewQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(10).default(3),
});
export type ThemePreviewQuery = z.infer<typeof themePreviewQuerySchema>;
