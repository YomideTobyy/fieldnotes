import { z } from 'zod';
import { stableIdSchema } from './form-definition.js';

// AI theme analysis of the answers to one open-ended question (Phase 3c).

export const analysisStatusSchema = z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED']);
export type AnalysisStatus = z.infer<typeof analysisStatusSchema>;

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
  formId: z.uuid(),
  formTitle: z.string(),
  questionId: z.string(),
  questionLabel: z.string(),
  status: analysisStatusSchema,
  requestedBy: z.strictObject({ id: z.uuid(), name: z.string() }),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  snapshotAt: z.iso.datetime().nullable(),
  attempts: z.int().min(0),
  /** Non-empty answers the form had at the snapshot. */
  answersAvailable: z.int().nullable(),
  /** How many of those were sent (the most recent, up to a size limit). */
  answersAnalysed: z.int().nullable(),
  /** Personal details removed before sending, by kind. */
  redactions: redactionCountsSchema.nullable(),
  /** The AI model that produced the result. */
  model: z.string().nullable(),
  result: analysisResultSchema.nullable(),
  error: z.string().nullable(),
});
export type AnalysisView = z.infer<typeof analysisViewSchema>;

export const listAnalysesQuerySchema = z.strictObject({
  formId: z.uuid().optional(),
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
