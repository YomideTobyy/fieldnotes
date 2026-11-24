'use server';

import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../../../../lib/auth-flow';
import * as commands from '../../../../../lib/data-commands';
import { requireUser, services } from '../../../../../lib/server';

// Server actions for a form's data. Each checks the session itself; the
// commands check every argument; the API checks the caller leads the project.

export async function requestExportAction(projectId: string, formId: string) {
  const { accessToken } = await requireUser();
  const result = await commands.requestExport(services().api, accessToken, projectId, formId);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result;
}

export async function requestAnalysisAction(projectId: string, formId: string, questionId: string) {
  const { accessToken } = await requireUser();
  const result = await commands.requestAnalysis(services().api, accessToken, projectId, formId, questionId);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  if (result.ok) redirect(`/projects/${projectId}/analyses/${result.analysisId}`);
  return result;
}
