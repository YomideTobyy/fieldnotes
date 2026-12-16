import type { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '../../../../../../lib/auth-flow';
import { proxyTranscriptText } from '../../../../../../lib/recording-audio';
import { services } from '../../../../../../lib/server';
import { getT } from '../../../../../../i18n/server';

/** GET /projects/:projectId/interviews/:id/transcript.txt - the interview's transcript as a file, from the API (which checks access). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ projectId: string; id: string }> }) {
  const { projectId, id } = await params;
  return proxyTranscriptText({ ...services(), t: await getT() }, request.cookies.get(SESSION_COOKIE)?.value, projectId.toLowerCase(), id.toLowerCase());
}
