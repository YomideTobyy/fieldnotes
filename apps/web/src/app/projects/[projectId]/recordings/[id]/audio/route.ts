import type { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '../../../../../../lib/auth-flow';
import { proxyRecordingAudio } from '../../../../../../lib/recording-audio';
import { services } from '../../../../../../lib/server';
import { getT } from '../../../../../../i18n/server';

/** GET /projects/:projectId/recordings/:id/audio - an interview recording, streamed from the API (which checks access); ?download=NAME saves it as a file. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ projectId: string; id: string }> }) {
  const { projectId, id } = await params;
  return proxyRecordingAudio(
    { ...services(), t: await getT() },
    request.cookies.get(SESSION_COOKIE)?.value,
    projectId.toLowerCase(),
    id.toLowerCase(),
    request.headers.get('range'),
    // ?download=NAME: saved as a file under that name (only plain names are used).
    request.nextUrl.searchParams.get('download'),
  );
}
