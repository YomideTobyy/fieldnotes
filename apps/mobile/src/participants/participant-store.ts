import { parseParticipantCode, participantCode } from '@fieldnotes/shared';
import type { SqlDb } from '../db/sql';

// Participants on this phone (Phase 6). Added here, with their consent, and
// sent to the server like interviews: queued -> sent (or rejected). Their
// code is the field worker's prefix and the next number ("TO-004"), counted
// on the phone so it works offline; the server's last number is taken into
// account so a reinstalled phone doesn't reuse a code.

export interface Participant {
  id: string;
  projectId: string;
  code: string;
  consentDate: string;
  recordingConsent: boolean;
  consentNote: string | null;
  createdAt: string;
  status: 'queued' | 'sent' | 'rejected';
  problems: { code: string; message: string }[];
}

interface Row {
  id: string;
  project_id: string;
  code: string;
  consent_date: string;
  recording_consent: number;
  consent_note: string | null;
  created_at: string;
  status: Participant['status'];
  problems: string | null;
}

function toParticipant(row: Row): Participant {
  let problems: Participant['problems'] = [];
  try {
    problems = row.problems ? (JSON.parse(row.problems) as Participant['problems']) : [];
  } catch {
    problems = [];
  }
  return {
    id: row.id,
    projectId: row.project_id,
    code: row.code,
    consentDate: row.consent_date,
    recordingConsent: row.recording_consent === 1,
    consentNote: row.consent_note,
    createdAt: row.created_at,
    status: row.status,
    problems,
  };
}

/** The code the next participant gets: after both the server's last number and this phone's. */
export async function nextParticipantCode(
  db: SqlDb,
  input: { serverUrl: string; projectId: string; prefix: string; serverLast: number },
): Promise<string> {
  const rows = await db.getAllAsync<{ code: string }>(
    'SELECT code FROM participants WHERE server_url = ? AND project_id = ?',
    input.serverUrl,
    input.projectId,
  );
  const local = rows
    .map((r) => parseParticipantCode(r.code))
    .filter((c) => c?.prefix === input.prefix)
    .reduce((max, c) => Math.max(max, c!.number), 0);
  return participantCode(input.prefix, Math.max(local, input.serverLast) + 1);
}

export interface NewParticipant {
  serverUrl: string;
  userId: string;
  projectId: string;
  prefix: string;
  serverLast: number;
  consentDate: string;
  recordingConsent: boolean;
  consentNote: string;
  newId: () => string;
  now?: Date;
}

/**
 * Adds a participant, with consent: nothing can be collected without it, so
 * there is no way to add one without a consent date.
 */
export async function addParticipant(db: SqlDb, input: NewParticipant): Promise<Participant> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.consentDate) || Number.isNaN(Date.parse(`${input.consentDate}T00:00:00Z`))) {
    throw new Error('Enter the day consent was given, like 2026-11-25.');
  }
  const id = input.newId().toLowerCase();
  let added: Participant | null = null;
  await db.withTransactionAsync(async () => {
    const code = await nextParticipantCode(db, input);
    await db.runAsync(
      `INSERT INTO participants (id, server_url, user_id, project_id, code, consent_date, recording_consent, consent_note, created_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued')`,
      id,
      input.serverUrl,
      input.userId,
      input.projectId,
      code,
      input.consentDate,
      input.recordingConsent ? 1 : 0,
      input.consentNote.trim() || null,
      (input.now ?? new Date()).toISOString(),
    );
    added = await getParticipant(db, id);
  });
  return added!;
}

export async function getParticipant(db: SqlDb, id: string): Promise<Participant | null> {
  const row = await db.getFirstAsync<Row>('SELECT * FROM participants WHERE id = ?', id);
  return row ? toParticipant(row) : null;
}

/** This field worker's participants in a project, by code. */
export async function listParticipants(db: SqlDb, input: { serverUrl: string; userId: string; projectId: string }): Promise<Participant[]> {
  const rows = await db.getAllAsync<Row>(
    'SELECT * FROM participants WHERE server_url = ? AND user_id = ? AND project_id = ? ORDER BY code',
    input.serverUrl,
    input.userId,
    input.projectId,
  );
  return rows.map(toParticipant);
}

/**
 * Participants the server already has (GET /sync/participants), e.g. on a
 * phone that was reset: stored as sent, so they aren't sent again.
 */
export async function rememberServerParticipants(
  db: SqlDb,
  serverUrl: string,
  userId: string,
  participants: { id: string; projectId: string; code: string; consentDate: string; recordingConsent: boolean; consentNote: string | null; createdAt: string }[],
): Promise<void> {
  await db.withTransactionAsync(async () => {
    for (const p of participants) {
      await db.runAsync(
        `INSERT INTO participants (id, server_url, user_id, project_id, code, consent_date, recording_consent, consent_note, created_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent')
         ON CONFLICT DO NOTHING`,
        p.id,
        serverUrl,
        userId,
        p.projectId,
        p.code,
        p.consentDate,
        p.recordingConsent ? 1 : 0,
        p.consentNote,
        p.createdAt,
      );
    }
  });
}

/** Participants waiting to be sent, oldest first. */
export async function queuedParticipants(db: SqlDb, userId: string): Promise<Participant[]> {
  const rows = await db.getAllAsync<Row>("SELECT * FROM participants WHERE user_id = ? AND status = 'queued' ORDER BY created_at, code", userId);
  return rows.map(toParticipant);
}

export async function markParticipant(
  db: SqlDb,
  id: string,
  result: { status: 'sent' } | { status: 'rejected'; problems: { code: string; message: string }[] },
): Promise<void> {
  await db.runAsync(
    "UPDATE participants SET status = ?, problems = ? WHERE id = ? AND status = 'queued'",
    result.status,
    result.status === 'rejected' ? JSON.stringify(result.problems) : null,
    id,
  );
}

/** How a participant's sending stands, in words. */
export const PARTICIPANT_STATUS_TEXT: Record<Participant['status'], string> = {
  queued: 'waiting to send',
  sent: 'sent',
  rejected: 'not accepted by the server',
};
