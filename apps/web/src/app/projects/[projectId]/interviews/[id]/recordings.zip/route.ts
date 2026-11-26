import type { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '../../../../../../lib/auth-flow';
import { proxyInterviewZip } from '../../../../../../lib/recording-audio';
import { services } from '../../../../../../lib/server';

/** GET /projects/:projectId/interviews/:id/recordings.zip - all of an interview's recordings, from the API (which checks access). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ projectId: string; id: string }> }) {
  const { projectId, id } = await params;
  return proxyInterviewZip(services(), request.cookies.get(SESSION_COOKIE)?.value, projectId.toLowerCase(), id.toLowerCase());
}
