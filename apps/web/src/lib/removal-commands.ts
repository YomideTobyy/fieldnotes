import { eraseInputSchema, voidInputSchema, type RemovalResult } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient } from './api';
import { failure, type CommandResult } from './form-commands';
import { english, type T } from '../i18n/translate';

// Phase 11b: voiding, restoring and erasing a survey or an interview, as plain
// functions wrapped by server actions. Every argument is checked here (server
// actions can be called with anything); the API checks again and decides who
// may (research leads of the project).

const idSchema = z.uuid();
const kindSchema = z.enum(['SURVEY', 'INTERVIEW']);

/** The API path of a survey or interview, or null if anything about it is wrong. */
function itemPath(projectId: unknown, kind: unknown, id: unknown): string | null {
  const k = kindSchema.safeParse(kind);
  if (!idSchema.safeParse(projectId).success || !idSchema.safeParse(id).success || !k.success) return null;
  return `/projects/${projectId}/${k.data === 'SURVEY' ? 'submissions' : 'interviews'}/${id}`;
}

type Result = CommandResult<{ result: RemovalResult }>;

async function post(api: ApiClient, token: string, path: string, body: unknown, t: T): Promise<Result> {
  const reply = await api.send('POST', path, token, body);
  if (reply.status !== 200) return failure(reply, t) as Result;
  return { ok: true, result: reply.body as RemovalResult };
}

export async function voidItem(
  api: ApiClient,
  token: string,
  input: { projectId: unknown; kind: unknown; id: unknown; reason: unknown },
  t: T = english,
): Promise<Result> {
  const path = itemPath(input.projectId, input.kind, input.id);
  if (!path) return { ok: false, message: t('removal.unknownItem'), issues: [] };
  const parsed = voidInputSchema.safeParse({ reason: typeof input.reason === 'string' ? input.reason : '' });
  if (!parsed.success) return { ok: false, message: t('removal.reasonProblem'), issues: [{ path: 'reason', message: t('removal.reasonProblem') }] };
  return post(api, token, `${path}/void`, parsed.data, t);
}

export async function restoreItem(
  api: ApiClient,
  token: string,
  input: { projectId: unknown; kind: unknown; id: unknown },
  t: T = english,
): Promise<Result> {
  const path = itemPath(input.projectId, input.kind, input.id);
  if (!path) return { ok: false, message: t('removal.unknownItem'), issues: [] };
  return post(api, token, `${path}/restore`, {}, t);
}

export async function eraseItem(
  api: ApiClient,
  token: string,
  input: { projectId: unknown; kind: unknown; id: unknown; confirmCode: unknown; password: unknown },
  t: T = english,
): Promise<Result> {
  const path = itemPath(input.projectId, input.kind, input.id);
  if (!path) return { ok: false, message: t('removal.unknownItem'), issues: [] };
  const parsed = eraseInputSchema.safeParse({
    confirmCode: typeof input.confirmCode === 'string' ? input.confirmCode : '',
    password: typeof input.password === 'string' ? input.password : '',
  });
  if (!parsed.success) return { ok: false, message: t('removal.typeCodeAndPassword'), issues: [] };
  return post(api, token, `${path}/erase`, parsed.data, t);
}
