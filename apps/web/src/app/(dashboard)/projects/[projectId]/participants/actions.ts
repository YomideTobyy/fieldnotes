'use server';

import type { TranscriptView } from '@fieldnotes/shared';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { loginPageUrl } from '../../../../../lib/auth-flow';
import { requireUser, services } from '../../../../../lib/server';
import { saveTranscript } from '../../../../../lib/transcript-commands';
import { getT } from '../../../../../i18n/server';

// Server actions of the participant pages. Each checks the session itself,
// the command checks every argument, and the API decides who may.

export type SaveTranscriptState = { ok: true; transcript: TranscriptView | null } | { ok: false; message: string };

export async function saveTranscriptAction(
  projectId: string,
  participantId: string,
  interviewId: string,
  baseUpdatedAt: string | null,
  text: string,
): Promise<SaveTranscriptState> {
  const t = await getT();
  const { accessToken } = await requireUser();
  const result = await saveTranscript(services().api, accessToken, { projectId, interviewId, text, baseUpdatedAt }, t);
  if (!result.ok && 'sessionEnded' in result) redirect(loginPageUrl('expired'));
  if (!result.ok) return { ok: false, message: 'message' in result ? result.message : t('participants.couldNotSave') };
  if (z.uuid().safeParse(projectId).success && z.uuid().safeParse(participantId).success) {
    revalidatePath(`/projects/${projectId}/participants/${participantId}`);
  }
  return { ok: true, transcript: result.transcript };
}
