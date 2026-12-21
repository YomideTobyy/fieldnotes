import {
  exportHeader,
  exportRow,
  type FormDefinition,
  type Question,
} from '@fieldnotes/shared';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { notVoided } from './removal.js';

// Reading a form's submissions for a CSV export. Used by the API (direct
// download) and the worker (export job), so both produce the same file.

/** A client, or the client inside a transaction (the worker reads in one). */
type Db = PrismaClient | Prisma.TransactionClient;

/** Rows fetched per database round trip, so a large export never sits in memory. */
const BATCH = 500;

const rowSelect = {
  id: true,
  answersJson: true,
  collectedAt: true,
  receivedAt: true,
  enumerator: { select: { name: true } },
  formVersion: { select: { version: true } },
} satisfies Prisma.SubmissionSelect;
type ExportRowData = Prisma.SubmissionGetPayload<{ select: typeof rowSelect }>;

export type ExportForm =
  | { status: 'ok'; title: string; questions: Question[] }
  | { status: 'not_found' }
  | { status: 'not_published' };

/** The form's title and the questions of its latest published version (the CSV's columns). */
export async function loadExportForm(db: Db, formId: string): Promise<ExportForm> {
  const form = await db.form.findUnique({
    where: { id: formId },
    select: {
      title: true,
      versions: {
        where: { publishedAt: { not: null } },
        orderBy: { version: 'desc' },
        take: 1,
        select: { schemaJson: true },
      },
    },
  });
  if (!form) {
    return { status: 'not_found' };
  }
  const latest = form.versions[0];
  if (!latest) {
    return { status: 'not_published' };
  }
  return {
    status: 'ok',
    title: form.title,
    questions: (latest.schemaJson as FormDefinition).questions,
  };
}

/**
 * The CSV, line by line: the header, then every submission of the form, oldest
 * first (by collectedAt, then id). Reads in batches, continuing strictly after
 * the last row of the previous batch ("keyset" pagination).
 */
export async function* csvExportLines(
  db: Db,
  formId: string,
  questions: Question[],
): AsyncGenerator<string> {
  yield exportHeader(questions);

  let after: { collectedAt: Date; id: string } | null = null;
  for (;;) {
    const cursor: { collectedAt: Date; id: string } | null = after;
    const batch: ExportRowData[] = await db.submission.findMany({
      where: {
        ...notVoided,
        formVersion: { formId },
        ...(cursor && {
          OR: [
            { collectedAt: { gt: cursor.collectedAt } },
            { collectedAt: cursor.collectedAt, id: { gt: cursor.id } },
          ],
        }),
      },
      orderBy: [{ collectedAt: 'asc' }, { id: 'asc' }],
      take: BATCH,
      select: rowSelect,
    });
    for (const row of batch) {
      yield exportRow(questions, {
        id: row.id,
        version: row.formVersion.version,
        enumeratorName: row.enumerator.name,
        collectedAt: row.collectedAt,
        receivedAt: row.receivedAt,
        answers: row.answersJson as Record<string, unknown>,
      });
    }
    if (batch.length < BATCH) {
      return;
    }
    const last = batch[batch.length - 1]!;
    after = { collectedAt: last.collectedAt, id: last.id };
  }
}
