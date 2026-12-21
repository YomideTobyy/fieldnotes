'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { loginPageUrl } from '../../../../lib/auth-flow';
import { eraseItem, restoreItem, voidItem } from '../../../../lib/removal-commands';
import { requireUser, services } from '../../../../lib/server';
import { getT } from '../../../../i18n/server';

// Phase 11b: void, restore and erase a survey or interview. Each action checks
// the session itself, the command checks every argument, and the API decides
// who may (research leads of the project).

export type RemovalState = { ok: true } | { ok: false; message: string; field?: 'reason' | 'confirmCode' | 'password' };

async function run(projectId: string, command: (token: string) => ReturnType<typeof voidItem>): Promise<RemovalState> {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = await command(accessToken);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  if (!result.ok) {
    const field = result.issues[0]?.path;
    return {
      ok: false,
      message: result.issues[0]?.message ?? result.message ?? t('removal.couldNotDoIt'),
      ...(field === 'reason' || field === 'confirmCode' || field === 'password' ? { field } : {}),
    };
  }
  // Lists, counts and pages of the whole project change.
  if (z.uuid().safeParse(projectId).success) revalidatePath(`/projects/${projectId}`, 'layout');
  return { ok: true };
}

export async function voidAction(projectId: string, kind: string, id: string, reason: string): Promise<RemovalState> {
  const t = await getT();
  return run(projectId, (token) => voidItem(services().api, token, { projectId, kind, id, reason }, t));
}

export async function restoreAction(projectId: string, kind: string, id: string): Promise<RemovalState> {
  const t = await getT();
  return run(projectId, (token) => restoreItem(services().api, token, { projectId, kind, id }, t));
}

export async function eraseAction(projectId: string, kind: string, id: string, confirmCode: string, password: string): Promise<RemovalState> {
  const t = await getT();
  return run(projectId, (token) => eraseItem(services().api, token, { projectId, kind, id, confirmCode, password }, t));
}
