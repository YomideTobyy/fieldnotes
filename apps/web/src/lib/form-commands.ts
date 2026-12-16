import { createFormSchema, formDefinitionSchema, formKindSchema } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient, ApiReply } from './api';
import { editorPath, type Issue } from './form-editing';
import { english, type T } from '../i18n/translate';

// What the form builder's buttons do on the server, as plain functions (the
// server actions in app/(dashboard)/projects/[projectId]/forms/actions.ts
// wrap them), so they can be tested with a fake API. Everything happens in
// one project: its id comes first, checked like every other argument.
//
// Server actions can be called by anyone who can send a request, with any
// arguments: every input is checked here, whatever the page would send.

export type CommandResult<T = object> =
  | ({ ok: true } & T)
  | { ok: false; message: string; issues: Issue[] }
  | { ok: false; sessionEnded: true };

const formIdSchema = z.uuid();
const projectIdSchema = z.uuid();
const inProject = (projectId: unknown) => (projectIdSchema.safeParse(projectId).success ? `/projects/${projectId}` : null);
const versionSchema = z.int().min(1).max(1_000_000_000);

/** Turns an API reply into a result: the API's own message and field issues. */
export function failure(reply: ApiReply, t: T = english): CommandResult {
  if (reply.status === 401) return { ok: false, sessionEnded: true };
  const body = (reply.body ?? {}) as { message?: unknown; issues?: unknown };
  const issues = Array.isArray(body.issues)
    ? body.issues
        .filter((i): i is { path: string; message: string } => typeof i?.path === 'string' && typeof i?.message === 'string')
        .map((i) => ({ path: editorPath(i.path), message: i.message }))
    : [];
  const message =
    typeof body.message === 'string' && body.message !== 'Validation failed'
      ? body.message
      : issues.length
        ? t('forms.pleaseFixProblemsMarkedBelow')
        : t('forms.serverRefusedThisChangeStatus', { status: reply.status });
  return { ok: false, message, issues };
}

const invalid = (message: string): CommandResult => ({ ok: false, message, issues: [] });
const ok2xx = (reply: ApiReply) => reply.status >= 200 && reply.status < 300;

export async function createForm(
  api: ApiClient,
  token: string,
  projectId: unknown,
  input: { title: unknown; description: unknown; kind?: unknown },
  t: T = english,
): Promise<CommandResult<{ formId: string }>> {
  const base = inProject(projectId);
  if (!base) return invalid(t('forms.unknownProject')) as CommandResult<{ formId: string }>;
  const parsed = createFormSchema.safeParse({
    kind: formKindSchema.safeParse(input.kind).data ?? 'SURVEY',
    title: typeof input.title === 'string' ? input.title : '',
    description: typeof input.description === 'string' ? input.description : null,
  });
  if (!parsed.success) {
    return {
      ok: false,
      message: t('forms.pleaseFixProblemsMarkedBelow'),
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    };
  }
  const reply = await api.send('POST', `${base}/forms`, token, parsed.data);
  if (!ok2xx(reply)) return failure(reply, t) as CommandResult<{ formId: string }>;
  return { ok: true, formId: (reply.body as { id: string }).id };
}

export async function saveDraft(
  api: ApiClient,
  token: string,
  projectId: unknown,
  formId: unknown,
  version: unknown,
  definition: unknown,
  t: T = english,
): Promise<CommandResult> {
  const base = inProject(projectId);
  if (!base || !formIdSchema.safeParse(formId).success || !versionSchema.safeParse(version).success) {
    return invalid(t('forms.unknownFormVersion'));
  }
  const parsed = formDefinitionSchema.safeParse(definition);
  if (!parsed.success) {
    return {
      ok: false,
      message: t('forms.pleaseFixProblemsMarkedBelow'),
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    };
  }
  const reply = await api.send('PUT', `${base}/forms/${formId}/versions/${version}`, token, { schemaJson: parsed.data });
  return ok2xx(reply) ? { ok: true } : failure(reply, t);
}

export async function publish(
  api: ApiClient,
  token: string,
  projectId: unknown,
  formId: unknown,
  version: unknown,
  t: T = english,
): Promise<CommandResult> {
  const base = inProject(projectId);
  if (!base || !formIdSchema.safeParse(formId).success || !versionSchema.safeParse(version).success) {
    return invalid(t('forms.unknownFormVersion'));
  }
  const reply = await api.send('POST', `${base}/forms/${formId}/versions/${version}/publish`, token);
  return ok2xx(reply) ? { ok: true } : failure(reply, t);
}

export async function startDraft(api: ApiClient, token: string, projectId: unknown, formId: unknown, t: T = english): Promise<CommandResult> {
  const base = inProject(projectId);
  if (!base || !formIdSchema.safeParse(formId).success) return invalid(t('forms.unknownForm'));
  const reply = await api.send('POST', `${base}/forms/${formId}/versions`, token);
  return ok2xx(reply) ? { ok: true } : failure(reply, t);
}
