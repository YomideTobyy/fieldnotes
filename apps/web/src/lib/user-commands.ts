import { createUserSchema, newPasswordSchema, roleSchema, updateUserSchema, type PublicUser } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient } from './api';
import { failure, type CommandResult } from './form-commands';

// The user-management buttons, as plain functions (wrapped by server actions).
// Every argument is checked here; the API checks again, and also enforces the
// rules about admins (never remove your own ADMIN role, never deactivate
// yourself, always keep one active ADMIN).

const userIdSchema = z.uuid();

const issuesOf = (error: z.ZodError) =>
  error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export async function createUser(
  api: ApiClient,
  token: string,
  input: { email: unknown; name: unknown; role: unknown; password: unknown },
): Promise<CommandResult<{ user: PublicUser }>> {
  const parsed = createUserSchema.safeParse({
    email: text(input.email),
    name: text(input.name),
    role: text(input.role),
    password: text(input.password),
  });
  if (!parsed.success) return { ok: false, message: 'Please fix the problems marked below.', issues: issuesOf(parsed.error) };
  const reply = await api.send('POST', '/users', token, parsed.data);
  if (reply.status !== 201) return failure(reply) as CommandResult<{ user: PublicUser }>;
  return { ok: true, user: reply.body as PublicUser };
}

export async function updateUser(
  api: ApiClient,
  token: string,
  userId: unknown,
  input: { name: unknown; role: unknown },
): Promise<CommandResult> {
  if (!userIdSchema.safeParse(userId).success) return { ok: false, message: 'Unknown user.', issues: [] };
  const change: { name?: string; role?: string } = {};
  if (typeof input.name === 'string') change.name = input.name;
  if (typeof input.role === 'string' && input.role !== '') change.role = input.role;
  const parsed = updateUserSchema.safeParse(change);
  if (!parsed.success) return { ok: false, message: 'Please fix the problems marked below.', issues: issuesOf(parsed.error) };
  const reply = await api.send('PATCH', `/users/${userId}`, token, parsed.data);
  return reply.status === 200 ? { ok: true } : failure(reply);
}

export async function setActive(api: ApiClient, token: string, userId: unknown, active: unknown): Promise<CommandResult> {
  if (!userIdSchema.safeParse(userId).success || typeof active !== 'boolean') {
    return { ok: false, message: 'Unknown user.', issues: [] };
  }
  const reply = await api.send('POST', `/users/${userId}/${active ? 'reactivate' : 'deactivate'}`, token);
  return reply.status === 200 ? { ok: true } : failure(reply);
}

export async function resetPassword(
  api: ApiClient,
  token: string,
  userId: unknown,
  password: unknown,
): Promise<CommandResult> {
  if (!userIdSchema.safeParse(userId).success) return { ok: false, message: 'Unknown user.', issues: [] };
  const parsed = newPasswordSchema.safeParse(text(password));
  if (!parsed.success) {
    return {
      ok: false,
      message: 'Please fix the problem marked below.',
      issues: parsed.error.issues.map((i) => ({ path: 'password', message: i.message })),
    };
  }
  const reply = await api.send('POST', `/users/${userId}/reset-password`, token, { password: parsed.data });
  return reply.status === 200 ? { ok: true } : failure(reply);
}

/** Turns sign-up from the app on with a new join code, or replaces the code. */
export async function replaceJoinCode(api: ApiClient, token: string): Promise<CommandResult> {
  const reply = await api.send('POST', '/join-code', token);
  return reply.status === 200 ? { ok: true } : failure(reply);
}

/** Turns sign-up from the app off (existing accounts keep working). */
export async function turnOffJoinCode(api: ApiClient, token: string): Promise<CommandResult> {
  const reply = await api.send('DELETE', '/join-code', token);
  return reply.status === 204 ? { ok: true } : failure(reply);
}

export const ROLES = roleSchema.options;
