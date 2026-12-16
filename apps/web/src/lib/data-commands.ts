import { stableIdSchema } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient } from './api';
import { failure, type CommandResult } from './form-commands';
import { english, type T } from '../i18n/translate';

// The "Export CSV" and "Run analysis" buttons, as plain functions (wrapped by
// server actions). Every argument is checked: server actions can be called
// directly, with anything.

const formIdSchema = z.uuid();
const projectIdSchema = z.uuid();

export async function requestExport(
  api: ApiClient,
  token: string,
  projectId: unknown,
  formId: unknown,
  t: T = english,
): Promise<CommandResult<{ exportId: string; created: boolean }>> {
  if (!projectIdSchema.safeParse(projectId).success || !formIdSchema.safeParse(formId).success) {
    return { ok: false, message: t('themes.unknownForm'), issues: [] };
  }
  const reply = await api.send('POST', `/projects/${projectId}/forms/${formId}/exports`, token);
  if (reply.status !== 200 && reply.status !== 202) {
    return failure(reply, t) as CommandResult<{ exportId: string; created: boolean }>;
  }
  // 202: a new export; 200: the one already in progress for this form.
  return { ok: true, exportId: (reply.body as { id: string }).id, created: reply.status === 202 };
}

export async function requestAnalysis(
  api: ApiClient,
  token: string,
  projectId: unknown,
  formId: unknown,
  questionId: unknown,
  t: T = english,
): Promise<CommandResult<{ analysisId: string; created: boolean }>> {
  if (
    !projectIdSchema.safeParse(projectId).success ||
    !formIdSchema.safeParse(formId).success ||
    !stableIdSchema.safeParse(questionId).success
  ) {
    return { ok: false, message: t('themes.unknownFormQuestion'), issues: [] };
  }
  const reply = await api.send('POST', `/projects/${projectId}/forms/${formId}/analyses`, token, { questionId });
  if (reply.status !== 200 && reply.status !== 202) {
    return failure(reply, t) as CommandResult<{ analysisId: string; created: boolean }>;
  }
  return { ok: true, analysisId: (reply.body as { id: string }).id, created: reply.status === 202 };
}

/**
 * Phase 7: starts a theme analysis of one interview-guide question across its
 * interviews (formId and questionId), or of the whole project (both null).
 */
export async function requestThemeAnalysis(
  api: ApiClient,
  token: string,
  projectId: unknown,
  formId: unknown,
  questionId: unknown,
  t: T = english,
): Promise<CommandResult<{ analysisId: string; created: boolean }>> {
  if (!projectIdSchema.safeParse(projectId).success) return { ok: false, message: t('themes.unknownProject'), issues: [] };
  const whole = formId === null && questionId === null;
  if (!whole && (!formIdSchema.safeParse(formId).success || !stableIdSchema.safeParse(questionId).success)) {
    return { ok: false, message: t('themes.unknownInterviewGuideQuestion'), issues: [] };
  }
  const reply = whole
    ? await api.send('POST', `/projects/${projectId}/analyses/project`, token)
    : await api.send('POST', `/projects/${projectId}/analyses/interview-question`, token, { formId, questionId });
  if (reply.status !== 200 && reply.status !== 202) {
    return failure(reply, t) as CommandResult<{ analysisId: string; created: boolean }>;
  }
  return { ok: true, analysisId: (reply.body as { id: string }).id, created: reply.status === 202 };
}
