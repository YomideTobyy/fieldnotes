import { saveTranscriptSchema, type TranscriptView } from '@fieldnotes/shared';
import { z } from 'zod';
import type { ApiClient } from './api';
import { failure, type CommandResult } from './form-commands';

// Saving an interview's transcript (Phase 7), as a plain function wrapped by
// a server action. Every argument is checked here; the API checks again and
// decides who may (research leads, and the interviewer).

const idSchema = z.uuid();

export async function saveTranscript(
  api: ApiClient,
  token: string,
  input: { projectId: unknown; interviewId: unknown; text: unknown; baseUpdatedAt: unknown },
): Promise<CommandResult<{ transcript: TranscriptView | null }>> {
  if (!idSchema.safeParse(input.projectId).success || !idSchema.safeParse(input.interviewId).success) {
    return { ok: false, message: 'Unknown interview.', issues: [] };
  }
  const parsed = saveTranscriptSchema.safeParse({
    text: typeof input.text === 'string' ? input.text : '',
    baseUpdatedAt: typeof input.baseUpdatedAt === 'string' && input.baseUpdatedAt !== '' ? input.baseUpdatedAt : null,
  });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? 'This transcript cannot be saved.', issues: [] };
  const reply = await api.send('PUT', `/projects/${input.projectId}/interviews/${input.interviewId}/transcript`, token, parsed.data);
  if (reply.status !== 200) return failure(reply) as CommandResult<{ transcript: TranscriptView | null }>;
  return { ok: true, transcript: (reply.body as { transcript: TranscriptView | null }).transcript };
}
