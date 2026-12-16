'use server';

import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../../../../lib/auth-flow';
import * as commands from '../../../../../lib/form-commands';
import type { CommandResult } from '../../../../../lib/form-commands';
import { requireUser, services } from '../../../../../lib/server';
import { getT } from '../../../../../i18n/server';

// Server actions: functions the form builder's pages call, which run on the
// web server. Next.js turns each into a POST endpoint (and checks the request
// came from this site). Anyone could call one directly, with any arguments,
// so each one checks the session itself (requireUser), the commands check
// every argument (the project id too), and the API checks that the caller is
// a research lead of that project.

/** A session that ended mid-edit goes to the login page; everything else goes back to the page. */
function settle<T extends object>(result: CommandResult<T>): CommandResult<T> {
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result;
}

export type FormState = { message: string; issues: { path: string; message: string }[] } | null;

/** The "New form" page's form (used with useActionState, bound to the project). */
export async function createFormAction(projectId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = settle(
    await commands.createForm(services().api, accessToken, projectId, {
      title: formData.get('title'),
      description: formData.get('description'),
      kind: formData.get('kind'),
    }, t),
  );
  if (result.ok) redirect(`/projects/${projectId}/forms/${result.formId}`);
  return 'message' in result ? { message: result.message, issues: result.issues } : null;
}

export async function saveDraftAction(projectId: string, formId: string, version: number, definition: unknown) {
  const t = await getT();
  const { accessToken } = await requireUser();
  return settle(await commands.saveDraft(services().api, accessToken, projectId, formId, version, definition, t));
}

export async function publishAction(projectId: string, formId: string, version: number) {
  const t = await getT();
  const { accessToken } = await requireUser();
  return settle(await commands.publish(services().api, accessToken, projectId, formId, version, t));
}

export async function startDraftAction(projectId: string, formId: string) {
  const t = await getT();
  const { accessToken } = await requireUser();
  return settle(await commands.startDraft(services().api, accessToken, projectId, formId, t));
}
