'use server';

import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../../../../lib/auth-flow';
import * as commands from '../../../../../lib/data-commands';
import { requireUser, services } from '../../../../../lib/server';
import { getT } from '../../../../../i18n/server';

// Server actions for a form's data. Each checks the session itself; the
// commands check every argument; the API checks the caller leads the project.

export async function requestExportAction(projectId: string, formId: string) {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = await commands.requestExport(services().api, accessToken, projectId, formId, t);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result;
}

export async function requestAnalysisAction(projectId: string, formId: string, questionId: string) {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = await commands.requestAnalysis(services().api, accessToken, projectId, formId, questionId, t);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  if (result.ok) redirect(`/projects/${projectId}/analyses/${result.analysisId}`);
  return result;
}

/** Phase 7: an interview question across its interviews (formId, questionId), or the whole project (both null). */
export async function requestThemeAnalysisAction(projectId: string, formId: string | null, questionId: string | null) {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = await commands.requestThemeAnalysis(services().api, accessToken, projectId, formId, questionId, t);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  if (result.ok) redirect(`/projects/${projectId}/analyses/${result.analysisId}`);
  return result;
}
