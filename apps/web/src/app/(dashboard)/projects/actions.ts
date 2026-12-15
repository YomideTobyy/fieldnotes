'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ResetLinkResult } from '../../../components/reset-link-button';
import { loginPageUrl } from '../../../lib/auth-flow';
import { dashboardAddress } from '../../../lib/dashboard-address';
import type { CommandResult } from '../../../lib/form-commands';
import * as commands from '../../../lib/project-commands';
import { makeLeadResetLink } from '../../../lib/reset-commands';
import { requireUser, services } from '../../../lib/server';

// Server actions for projects. Each checks the session itself, the commands
// check every argument, and the API decides who may do what (only research
// leads of a project manage it).

export type ProjectFormState =
  | { ok: true; message: string }
  | { ok: false; message: string; issues: { path: string; message: string }[] }
  | null;

function settle<T extends object>(result: CommandResult<T>): CommandResult<T> {
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  // The top bar's project switcher is part of a layout Next.js keeps between
  // pages: after a change to projects, rebuild it, so it shows the new list.
  if (result.ok) revalidatePath('/', 'layout');
  return result;
}

const asState = (result: CommandResult, okMessage: string): ProjectFormState =>
  result.ok ? { ok: true, message: okMessage } : 'message' in result ? result : null;

export async function createProjectAction(_previous: ProjectFormState, formData: FormData): Promise<ProjectFormState> {
  const { accessToken } = await requireUser();
  const result = settle(
    await commands.createProject(services().api, accessToken, {
      name: formData.get('name'),
      description: formData.get('description'),
    }),
  );
  if (result.ok) redirect(`/projects/${result.projectId}/forms?created=1`);
  return asState(result, '');
}

export async function joinProjectAction(_previous: ProjectFormState, formData: FormData): Promise<ProjectFormState> {
  const { accessToken } = await requireUser();
  const result = settle(await commands.joinProject(services().api, accessToken, formData.get('code')));
  if (result.ok) redirect(`/projects/${result.project.id}`);
  return asState(result, '');
}

export async function updateProjectAction(
  projectId: string,
  _previous: ProjectFormState,
  formData: FormData,
): Promise<ProjectFormState> {
  const { accessToken } = await requireUser();
  const result = settle(
    await commands.updateProject(services().api, accessToken, projectId, {
      name: formData.get('name'),
      description: formData.get('description'),
    }),
  );
  return asState(result, 'Saved.');
}

export async function replaceJoinCodeAction(projectId: string) {
  const { accessToken } = await requireUser();
  return settle(await commands.replaceJoinCode(services().api, accessToken, projectId));
}

export async function turnOffJoinCodeAction(projectId: string) {
  const { accessToken } = await requireUser();
  return settle(await commands.turnOffJoinCode(services().api, accessToken, projectId));
}

export async function setMemberRoleAction(projectId: string, userId: string, role: string) {
  const { accessToken } = await requireUser();
  return settle(await commands.setMemberRole(services().api, accessToken, projectId, userId, role));
}

/** The prefix form on the Team page (used with useActionState, bound to the member). */
export async function setPrefixAction(
  projectId: string,
  userId: string,
  _previous: ProjectFormState,
  formData: FormData,
): Promise<ProjectFormState> {
  const { accessToken } = await requireUser();
  const result = settle(await commands.setParticipantPrefix(services().api, accessToken, projectId, userId, formData.get('prefix')));
  return asState(result, 'Saved.');
}

export async function removeMemberAction(projectId: string, userId: string) {
  const { accessToken } = await requireUser();
  return settle(await commands.removeMember(services().api, accessToken, projectId, userId));
}

/** Phase 9: a one-time password reset link for a field worker (shown once). */
export async function leadResetLinkAction(projectId: string, userId: string): Promise<ResetLinkResult> {
  const { accessToken } = await requireUser();
  const result = await makeLeadResetLink(services().api, accessToken, projectId, userId, dashboardAddress(await headers()));
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result.ok ? { ok: true, url: result.url, expiresAt: result.expiresAt } : { ok: false, message: 'message' in result ? result.message : '' };
}
