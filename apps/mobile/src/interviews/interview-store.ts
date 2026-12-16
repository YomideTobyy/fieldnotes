import {
  validateAnswers,
  type AnswerError,
  type Answers,
  type AnswerValue,
  type FormDefinition,
} from '@fieldnotes/shared';
import type { SqlDb } from '../db/sql';
import type { LocalFormVersion } from '../forms/form-store';
import { t } from '../i18n';

// Interviews filled in on this phone. Everything is saved here first, so
// nothing depends on having a signal:
//
//   draft     being filled in (saved as you go; continue any time)
//   queued    finished and checked, waiting to be sent
//   sent      the server has it
//   rejected  the server refused it (the reasons are kept); fix and finish again
//
// Each interview gets its id on the phone when it is started. That id is the
// submission's id on the server, so sending the same interview twice (e.g.
// the answer was lost on a bad connection) never stores it twice.

export type InterviewStatus = 'draft' | 'queued' | 'sent' | 'rejected';

/** Why the server refused an interview (from POST /sync/submissions). */
export interface Problem {
  questionId: string | null;
  code: string;
  message: string;
}

export interface Interview {
  id: string;
  userId: string;
  formVersionId: string;
  formTitle: string;
  formVersion: number;
  /** The project the form belongs to (its name when the interview was started). */
  projectName: string;
  /** The participant this survey is about (Phase 6), or null. */
  participantId: string | null;
  answers: Answers;
  status: InterviewStatus;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  sentAt: string | null;
  problems: Problem[];
}

interface Row {
  id: string;
  user_id: string;
  form_version_id: string;
  form_title: string;
  form_version: number;
  project_name: string;
  participant_id: string | null;
  answers: string;
  status: InterviewStatus;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
  sent_at: string | null;
  problems: string | null;
}

function parseJson<T>(text: string | null, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

function toInterview(row: Row): Interview {
  return {
    id: row.id,
    userId: row.user_id,
    formVersionId: row.form_version_id,
    formTitle: row.form_title,
    formVersion: row.form_version,
    projectName: row.project_name,
    participantId: row.participant_id ?? null,
    answers: parseJson<Answers>(row.answers, {}),
    status: row.status,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
    sentAt: row.sent_at,
    problems: parseJson<Problem[]>(row.problems, []),
  };
}

/** Starts a new, empty interview of `version` for `userId`. */
export async function startInterview(
  db: SqlDb,
  input: { userId: string; version: LocalFormVersion; participantId?: string | null; newId: () => string; now?: Date },
): Promise<Interview> {
  const id = input.newId().toLowerCase();
  const at = (input.now ?? new Date()).toISOString();
  await db.runAsync(
    `INSERT INTO interviews (id, user_id, form_version_id, form_title, form_version, project_name, participant_id, answers, status, started_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '{}', 'draft', ?, ?)`,
    id,
    input.userId,
    input.version.versionId,
    input.version.title,
    input.version.version,
    input.version.projectName,
    input.participantId ?? null,
    at,
    at,
  );
  return (await getInterview(db, id))!;
}

export async function getInterview(db: SqlDb, id: string): Promise<Interview | null> {
  const row = await db.getFirstAsync<Row>('SELECT * FROM interviews WHERE id = ?', id);
  return row ? toInterview(row) : null;
}

/** Whether this interview can still be changed (not yet finished, or refused by the server). */
export function isEditable(interview: Pick<Interview, 'status'>): boolean {
  return interview.status === 'draft' || interview.status === 'rejected';
}

/**
 * Saves the answers as they are (a draft may be incomplete or even wrong).
 * Only drafts and refused interviews can change; returns false otherwise.
 */
export async function saveAnswers(db: SqlDb, id: string, answers: Answers, now = new Date()): Promise<boolean> {
  const { changes } = await db.runAsync(
    `UPDATE interviews SET answers = ?, updated_at = ?
     WHERE id = ? AND status IN ('draft', 'rejected')`,
    JSON.stringify(answers),
    now.toISOString(),
    id,
  );
  return changes > 0;
}

/** Leaves out unanswered questions: what is sent contains real answers only. */
export function answeredOnly(answers: Answers): Record<string, AnswerValue> {
  const result: Record<string, AnswerValue> = {};
  for (const [id, value] of Object.entries(answers)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    result[id] = typeof value === 'string' ? value.trim() : value;
  }
  return result;
}

export type FinishResult = { ok: true; interview: Interview } | { ok: false; errors: AnswerError[] };

/**
 * Checks the answers with the same rules the server uses (validateAnswers,
 * shared code), then queues the interview for sending. With problems, nothing
 * changes and the problems are returned, one per question.
 */
export async function finishInterview(
  db: SqlDb,
  id: string,
  definition: FormDefinition,
  input: { newId: () => string; now?: Date },
): Promise<FinishResult> {
  const interview = await getInterview(db, id);
  if (!interview || !isEditable(interview)) {
    return { ok: false, errors: [{ questionId: null, code: 'invalid_answers', message: t('survey.thisInterviewAlreadyFinished') }] };
  }
  const answers = answeredOnly(interview.answers);
  const errors = validateAnswers(definition, answers);
  if (errors.length > 0) return { ok: false, errors };

  // The server keeps every id it has seen with its content. If it refused this
  // id because it already holds something else under it, send it as new.
  const needsNewId = interview.problems.some((p) => p.code === 'id_conflict');
  const finalId = needsNewId ? input.newId().toLowerCase() : id;
  const at = (input.now ?? new Date()).toISOString();
  await db.runAsync(
    `UPDATE interviews
     SET id = ?, answers = ?, status = 'queued', finished_at = ?, updated_at = ?, problems = NULL
     WHERE id = ?`,
    finalId,
    JSON.stringify(answers),
    at,
    at,
    id,
  );
  return { ok: true, interview: (await getInterview(db, finalId))! };
}

/** Deletes a draft or refused interview. Finished ones waiting to be sent, and sent ones, stay. */
export async function deleteInterview(db: SqlDb, id: string): Promise<boolean> {
  const { changes } = await db.runAsync(
    "DELETE FROM interviews WHERE id = ? AND status IN ('draft', 'rejected')",
    id,
  );
  return changes > 0;
}

export interface InterviewSummary {
  /** Started, not finished: continue them. */
  drafts: Interview[];
  /** Refused by the server: fix and finish again. */
  rejected: Interview[];
  /** Finished, waiting to be sent. */
  queued: number;
  /** Sent and still kept on the phone. */
  sent: number;
  /** Not sent yet, filled in by another account on this phone. */
  otherAccounts: number;
}

/** What the home screen shows for `userId`. */
export async function summary(db: SqlDb, userId: string): Promise<InterviewSummary> {
  const open = await db.getAllAsync<Row>(
    `SELECT * FROM interviews WHERE user_id = ? AND status IN ('draft', 'rejected')
     ORDER BY updated_at DESC`,
    userId,
  );
  const counts = await db.getAllAsync<{ status: InterviewStatus; n: number }>(
    'SELECT status, COUNT(*) AS n FROM interviews WHERE user_id = ? GROUP BY status',
    userId,
  );
  const count = (status: InterviewStatus) => counts.find((c) => c.status === status)?.n ?? 0;
  const others = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) AS n FROM interviews WHERE user_id <> ? AND status <> 'sent'",
    userId,
  );
  const interviews = open.map(toInterview);
  return {
    drafts: interviews.filter((i) => i.status === 'draft'),
    rejected: interviews.filter((i) => i.status === 'rejected'),
    queued: count('queued'),
    sent: count('sent'),
    otherAccounts: others?.n ?? 0,
  };
}

/** The surveys filled in for a participant on this phone, newest first. */
export async function surveysOf(db: SqlDb, participantId: string): Promise<Interview[]> {
  const rows = await db.getAllAsync<Row>('SELECT * FROM interviews WHERE participant_id = ? ORDER BY started_at DESC', participantId);
  return rows.map(toInterview);
}

/** Interviews of `userId` not sent yet (drafts, waiting, refused). */
export async function unsentCount(db: SqlDb, userId: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) AS n FROM interviews WHERE user_id = ? AND status <> 'sent'",
    userId,
  );
  return row?.n ?? 0;
}

/** How long sent interviews stay on the phone. */
export const KEEP_SENT_DAYS = 30;

/** Deletes sent interviews older than KEEP_SENT_DAYS: the server has them, the phone needn't. */
export async function forgetOldSent(db: SqlDb, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - KEEP_SENT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { changes } = await db.runAsync("DELETE FROM interviews WHERE status = 'sent' AND sent_at < ?", cutoff);
  return changes;
}
