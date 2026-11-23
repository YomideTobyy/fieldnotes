'use server';

import { redirect } from 'next/navigation';
import { loginPageUrl } from '../../../lib/auth-flow';
import * as commands from '../../../lib/data-commands';
import { requireAdmin, services } from '../../../lib/server';

// Server actions for a form's data. Each checks the session itself; the
// commands check every argument (anyone could call these directly).

export async function requestExportAction(formId: string) {
  const { accessToken } = await requireAdmin();
  const result = await commands.requestExport(services().api, accessToken, formId);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  return result;
}

export async function requestAnalysisAction(formId: string, questionId: string) {
  const { accessToken } = await requireAdmin();
  const result = await commands.requestAnalysis(services().api, accessToken, formId, questionId);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  if (result.ok) redirect(`/analyses/${result.analysisId}`);
  return result;
}
