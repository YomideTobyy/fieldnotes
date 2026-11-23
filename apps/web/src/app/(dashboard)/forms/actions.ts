'use server';

import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../../lib/auth-flow';
import * as commands from '../../../lib/form-commands';
import type { CommandResult } from '../../../lib/form-commands';
import { requireAdmin, services } from '../../../lib/server';

// Server actions: functions the form builder's pages call, which run on the
// web server. Next.js turns each into a POST endpoint (and checks the request
// came from this site). Anyone could call one directly, so each one checks
// the session itself (requireAdmin) and the commands check every argument.

/** A session that ended mid-edit goes to the login page; everything else goes back to the page. */
function settle<T extends object>(result: CommandResult<T>): CommandResult<T> {
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result;
}

export type FormState = { message: string; issues: { path: string; message: string }[] } | null;

/** The "New form" page's form (used with useActionState). */
export async function createFormAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const { accessToken } = await requireAdmin();
  const result = settle(
    await commands.createForm(services().api, accessToken, {
      title: formData.get('title'),
      description: formData.get('description'),
    }),
  );
  if (result.ok) redirect(`/forms/${result.formId}`);
  return 'message' in result ? { message: result.message, issues: result.issues } : null;
}

export async function saveDraftAction(formId: string, version: number, definition: unknown) {
  const { accessToken } = await requireAdmin();
  return settle(await commands.saveDraft(services().api, accessToken, formId, version, definition));
}

export async function publishAction(formId: string, version: number) {
  const { accessToken } = await requireAdmin();
  return settle(await commands.publish(services().api, accessToken, formId, version));
}

export async function startDraftAction(formId: string) {
  const { accessToken } = await requireAdmin();
  return settle(await commands.startDraft(services().api, accessToken, formId));
}
