import type { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '../../../../lib/auth-flow';
import { proxyExportDownload } from '../../../../lib/download';
import { services } from '../../../../lib/server';

/** GET /exports/:id/download - the finished CSV, streamed from the API. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return proxyExportDownload(services(), request.cookies.get(SESSION_COOKIE)?.value, id.toLowerCase());
}
