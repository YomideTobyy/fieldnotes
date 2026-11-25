import {
  createProjectSchema,
  joinProjectSchema,
  participantPrefixSchema,
  projectRoleSchema,
  updateProjectSchema,
  type ProjectSummary,
} from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient } from './api';
import { failure, type CommandResult } from './form-commands';

// The project buttons (create, rename, join code, members, join by code), as
// plain functions wrapped by server actions. Every argument is checked here,
// whatever the page would send; the API checks again and decides who may do
// what (only a project's research leads manage it).

const idSchema = z.uuid();
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const issuesOf = (error: z.ZodError) =>
  error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
const unknown = (what: string) => ({ ok: false as const, message: `Unknown ${what}.`, issues: [] });

export async function createProject(
  api: ApiClient,
  token: string,
  input: { name: unknown; description: unknown },
): Promise<CommandResult<{ projectId: string }>> {
  const description = text(input.description).trim();
  const parsed = createProjectSchema.safeParse({ name: text(input.name), ...(description ? { description } : {}) });
  if (!parsed.success) return { ok: false, message: 'Please fix the problems marked below.', issues: issuesOf(parsed.error) };
  const reply = await api.send('POST', '/projects', token, parsed.data);
  if (reply.status !== 201) return failure(reply) as CommandResult<{ projectId: string }>;
  return { ok: true, projectId: (reply.body as { id: string }).id };
}

export async function updateProject(
  api: ApiClient,
  token: string,
  projectId: unknown,
  input: { name: unknown; description: unknown },
): Promise<CommandResult> {
  if (!idSchema.safeParse(projectId).success) return unknown('project');
  const description = text(input.description).trim();
  const parsed = updateProjectSchema.safeParse({ name: text(input.name), description: description || null });
  if (!parsed.success) return { ok: false, message: 'Please fix the problems marked below.', issues: issuesOf(parsed.error) };
  const reply = await api.send('PATCH', `/projects/${projectId}`, token, parsed.data);
  return reply.status === 200 ? { ok: true } : failure(reply);
}

/** Turns joining by code on with a new code, or replaces the code. */
export async function replaceJoinCode(api: ApiClient, token: string, projectId: unknown): Promise<CommandResult> {
  if (!idSchema.safeParse(projectId).success) return unknown('project');
  const reply = await api.send('POST', `/projects/${projectId}/join-code`, token);
  return reply.status === 200 ? { ok: true } : failure(reply);
}

export async function turnOffJoinCode(api: ApiClient, token: string, projectId: unknown): Promise<CommandResult> {
  if (!idSchema.safeParse(projectId).success) return unknown('project');
  const reply = await api.send('DELETE', `/projects/${projectId}/join-code`, token);
  return reply.status === 204 ? { ok: true } : failure(reply);
}

/** Makes someone a research lead (OWNER) or a field worker (COLLECTOR). */
export async function setMemberRole(
  api: ApiClient,
  token: string,
  projectId: unknown,
  userId: unknown,
  role: unknown,
): Promise<CommandResult> {
  const parsedRole = projectRoleSchema.safeParse(role);
  if (!idSchema.safeParse(projectId).success || !idSchema.safeParse(userId).success || !parsedRole.success) {
    return unknown('member');
  }
  const reply = await api.send('PATCH', `/projects/${projectId}/members/${userId}`, token, { role: parsedRole.data });
  return reply.status === 200 ? { ok: true } : failure(reply);
}

/** Sets a member's participant prefix ("TO" gives TO-001...); empty clears it. */
export async function setParticipantPrefix(
  api: ApiClient,
  token: string,
  projectId: unknown,
  userId: unknown,
  prefix: unknown,
): Promise<CommandResult> {
  if (!idSchema.safeParse(projectId).success || !idSchema.safeParse(userId).success) return unknown('member');
  const typed = text(prefix).trim();
  const parsed = typed === '' ? { success: true as const, data: null } : participantPrefixSchema.safeParse(typed);
  if (!parsed.success) {
    return { ok: false, message: 'Use 1 to 6 letters or digits, e.g. TO.', issues: [{ path: 'participantPrefix', message: 'Use 1 to 6 letters or digits' }] };
  }
  const reply = await api.send('PATCH', `/projects/${projectId}/members/${userId}`, token, { participantPrefix: parsed.data });
  return reply.status === 200 ? { ok: true } : failure(reply);
}

export async function removeMember(api: ApiClient, token: string, projectId: unknown, userId: unknown): Promise<CommandResult> {
  if (!idSchema.safeParse(projectId).success || !idSchema.safeParse(userId).success) return unknown('member');
  const reply = await api.send('DELETE', `/projects/${projectId}/members/${userId}`, token);
  return reply.status === 200 ? { ok: true } : failure(reply);
}

export async function joinProject(
  api: ApiClient,
  token: string,
  code: unknown,
): Promise<CommandResult<{ project: ProjectSummary }>> {
  const parsed = joinProjectSchema.safeParse({ code: text(code) });
  if (!parsed.success) return { ok: false, message: 'Type the code your research lead gave you.', issues: [{ path: 'code', message: 'Required' }] };
  const reply = await api.send('POST', '/projects/join', token, parsed.data);
  if (reply.status !== 200) return failure(reply) as CommandResult<{ project: ProjectSummary }>;
  return { ok: true, project: reply.body as ProjectSummary };
}
