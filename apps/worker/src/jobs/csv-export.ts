import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { csvExportLines, loadExportForm, Prisma, type PrismaClient } from '@fieldnotes/db';
import { csvExportJobSchema } from '@fieldnotes/shared';
import { UnrecoverableError } from 'bullmq';
import { defineJob } from '../job-handler.js';

export interface ExportJobDeps {
  db: PrismaClient;
  /** Where finished files go, as "<export id>.csv" (the API reads them from there). */
  exportsDir: string;
  retentionDays: number;
}

/** The longest an export may take before its database transaction is cut off. */
const EXPORT_TIMEOUT_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Builds the CSV file for one export and records the result on its row.
 *
 * Safe to run more than once (a retry, or BullMQ handing the job out again
 * after a crash):
 * - an export that already finished is left alone;
 * - the file is written under a temporary name and renamed into place only
 *   when complete, so a half-written file is never downloadable;
 * - every run reads one consistent snapshot of the database, so the file
 *   matches its `snapshotAt` exactly.
 */
export function csvExportJob({ db, exportsDir, retentionDays }: ExportJobDeps) {
  /** Marks an export that is still in progress as FAILED. */
  async function markFailed(exportId: string, message: string) {
    await db.export.updateMany({
      where: { id: exportId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED', finishedAt: new Date(), error: message },
    });
  }

  return defineJob({
    schema: csvExportJobSchema,

    async run({ exportId }, { attempt, maxAttempts, signal, log }) {
      const current = await db.export.findUnique({
        where: { id: exportId },
        select: { status: true, formId: true },
      });
      if (!current) {
        throw new UnrecoverableError(`Export ${exportId} does not exist`);
      }
      // Claim it: only an export still in progress can (re)start.
      const claimed = await db.export.updateMany({
        where: { id: exportId, status: { in: ['QUEUED', 'RUNNING'] } },
        data: { status: 'RUNNING', startedAt: new Date(), attempts: attempt, error: null },
      });
      if (claimed.count === 0) {
        log.info(`export ${exportId} is already ${current.status}; nothing to do`);
        return { skipped: current.status };
      }

      const finalPath = join(exportsDir, `${exportId}.csv`);
      const partPath = `${finalPath}.${randomUUID().slice(0, 8)}.part`;
      // Everything after the claim is inside `try`, so any failure (even
      // creating the folder) is recorded on the export, never left "RUNNING".
      try {
        await mkdir(exportsDir, { recursive: true });
        const { snapshotAt, rowCount } = await db.$transaction(
          async (tx) => {
            // A read-only REPEATABLE READ transaction sees the database exactly
            // as it was when it started, however long the export takes:
            // submissions arriving meanwhile are neither half-included nor
            // able to shift the batches.
            await tx.$executeRaw`SET TRANSACTION READ ONLY`;
            const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
            const form = await loadExportForm(tx, current.formId);
            if (form.status !== 'ok') {
              throw new UnrecoverableError(`The form can no longer be exported (${form.status})`);
            }
            const { formId } = current;
            const { questions } = form;
            let rows = -1; // the header is not a row
            async function* counted() {
              for await (const line of csvExportLines(tx, formId, questions)) {
                rows += 1;
                yield line;
              }
            }
            // flags "wx": fail rather than overwrite if the name somehow exists.
            await pipeline(Readable.from(counted()), createWriteStream(partPath, { flags: 'wx' }), { signal });
            return { snapshotAt: now, rowCount: rows };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
            timeout: EXPORT_TIMEOUT_MS,
            maxWait: 10_000,
          },
        );

        // Rename is atomic: the API sees either no file or the complete one.
        await rename(partPath, finalPath);
        const { size } = await stat(finalPath);
        const finishedAt = new Date();
        await db.export.update({
          where: { id: exportId },
          data: {
            status: 'SUCCEEDED',
            finishedAt,
            snapshotAt,
            rowCount,
            byteSize: size,
            error: null,
            expiresAt: new Date(finishedAt.getTime() + retentionDays * DAY_MS),
          },
        });
        log.info(`export ${exportId}: ${rowCount} rows, ${size} bytes`);
        return { rowCount, byteSize: size };
      } catch (error) {
        // Record the failure first, and never let a problem while cleaning up
        // replace the original error (which is what BullMQ and the admin see).
        const message = describeError(error);
        const final = error instanceof UnrecoverableError || attempt >= maxAttempts;
        try {
          if (final) {
            await markFailed(exportId, message);
          } else {
            await db.export.updateMany({
              where: { id: exportId, status: 'RUNNING' },
              data: { status: 'QUEUED', error: `Try ${attempt} of ${maxAttempts} failed (${message}); retrying.` },
            });
          }
        } catch (recordError) {
          log.error(`export ${exportId}: could not record the failure: ${describeError(recordError)}`);
        }
        // (On Linux this can fail too, e.g. ENOTDIR when the folder is broken.)
        await rm(partPath, { force: true }).catch(() => undefined);
        throw error;
      }
    },

    // Covers what `run` cannot: e.g. a worker that kept crashing mid-export.
    async onFailed({ exportId }, error) {
      await markFailed(exportId, describeError(error));
    },
  });
}

/** A short message for the export's `error` field (admins see it). */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').trim().slice(0, 500) || 'unknown error';
}
