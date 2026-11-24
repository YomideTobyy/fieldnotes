import { stableIdSchema } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient } from './api';
import { failure, type CommandResult } from './form-commands';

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
): Promise<CommandResult<{ exportId: string; created: boolean }>> {
  if (!projectIdSchema.safeParse(projectId).success || !formIdSchema.safeParse(formId).success) {
    return { ok: false, message: 'Unknown form.', issues: [] };
  }
  const reply = await api.send('POST', `/projects/${projectId}/forms/${formId}/exports`, token);
  if (reply.status !== 200 && reply.status !== 202) {
    return failure(reply) as CommandResult<{ exportId: string; created: boolean }>;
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
): Promise<CommandResult<{ analysisId: string; created: boolean }>> {
  if (
    !projectIdSchema.safeParse(projectId).success ||
    !formIdSchema.safeParse(formId).success ||
    !stableIdSchema.safeParse(questionId).success
  ) {
    return { ok: false, message: 'Unknown form or question.', issues: [] };
  }
  const reply = await api.send('POST', `/projects/${projectId}/forms/${formId}/analyses`, token, { questionId });
  if (reply.status !== 200 && reply.status !== 202) {
    return failure(reply) as CommandResult<{ analysisId: string; created: boolean }>;
  }
  return { ok: true, analysisId: (reply.body as { id: string }).id, created: reply.status === 202 };
}
