import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { PrismaClient } from '@fieldnotes/db';
import { expireExportsJobSchema } from '@fieldnotes/shared';
import type { Mailer } from '../email/mailer.js';
import { defineJob } from '../job-handler.js';
import { sendEmailChanged } from './email.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A finished email change is kept this long (what changed, if someone asks), then removed. */
const EMAIL_CHANGE_DAYS = 30;
/** The email with the undo link is tried for about 4 hours by its own job; after that, hourly here. */
const UNDO_EMAIL_OVERDUE_MS = 5 * 60 * 60 * 1000;

interface HousekeepingDeps {
  db: PrismaClient;
  exportsDir: string;
  /** Absent: email is off. */
  mailer?: Mailer | null;
  publicWebUrl?: string | null;
}

/**
 * Housekeeping for exports, run hourly (see schedules.ts):
 * - deletes files past their expiry (exports hold personal data, so they
 *   should not pile up on disk) and marks those exports EXPIRED;
 * - marks exports that have been in progress for over a day FAILED, so a lost
 *   job can't block new exports of that form forever;
 * - removes partial files left behind by a crash, once they are a day old;
 * - removes email changes (Phase 10) that expired unused, or were finished 30
 *   days ago: they hold old, new and sometimes mistyped addresses;
 * - sends the email with the undo link again if it never went out (the mail
 *   server was down for hours, or the job was lost): it is the only way back
 *   for someone whose account was taken.
 */
export function expireExportsJob({ db, exportsDir, mailer, publicWebUrl }: HousekeepingDeps) {
  return defineJob({
    schema: expireExportsJobSchema,

    async run(_data, { log }) {
      const now = new Date();

      const due = await db.export.findMany({
        where: { status: 'SUCCEEDED', expiresAt: { lte: now } },
        select: { id: true },
      });
      let expired = 0;
      for (const { id } of due) {
        try {
          await rm(join(exportsDir, `${id}.csv`), { force: true });
        } catch (error) {
          // E.g. Windows refuses while the file is being downloaded: next hour.
          log.warn(`export ${id}: could not delete the file yet (${(error as Error).message})`);
          continue;
        }
        const { count } = await db.export.updateMany({
          where: { id, status: 'SUCCEEDED' },
          data: { status: 'EXPIRED' },
        });
        expired += count;
      }

      const { count: abandoned } = await db.export.updateMany({
        where: { status: { in: ['QUEUED', 'RUNNING'] }, createdAt: { lt: new Date(now.getTime() - DAY_MS) } },
        data: { status: 'FAILED', finishedAt: now, error: 'No worker finished this export within a day.' },
      });

      let partialFilesRemoved = 0;
      const names = await readdir(exportsDir).catch(() => [] as string[]);
      for (const name of names.filter((n) => n.endsWith('.part'))) {
        const path = join(exportsDir, name);
        const info = await stat(path).catch(() => null);
        if (info && now.getTime() - info.mtimeMs > DAY_MS) {
          await rm(path, { force: true }).catch(() => undefined);
          partialFilesRemoved += 1;
        }
      }

      const { count: emailChangesRemoved } = await db.emailChange.deleteMany({
        where: {
          OR: [{ usedAt: null, expiresAt: { lt: now } }, { usedAt: { lt: new Date(now.getTime() - EMAIL_CHANGE_DAYS * DAY_MS) } }],
        },
      });
      if (emailChangesRemoved) log.info(`email changes: ${emailChangesRemoved} old ones removed`);

      let undoEmailsSent = 0;
      if (mailer && publicWebUrl) {
        const overdue = await db.emailChange.findMany({
          where: {
            usedAt: { lt: new Date(now.getTime() - UNDO_EMAIL_OVERDUE_MS) },
            undoExpiresAt: { gt: now },
            undoEmailSentAt: null,
            undoneAt: null,
          },
          select: { id: true },
        });
        for (const { id } of overdue) {
          try {
            if (await sendEmailChanged(db, mailer, publicWebUrl, id)) undoEmailsSent += 1;
          } catch (error) {
            log.error(`email change ${id}: the email with the undo link still can't be sent (${(error as Error).message})`);
          }
        }
      }

      if (expired || abandoned || partialFilesRemoved) {
        log.info(`exports: ${expired} expired, ${abandoned} abandoned, ${partialFilesRemoved} partial files removed`);
      }
      return { expired, abandoned, partialFilesRemoved, emailChangesRemoved, undoEmailsSent };
    },
  });
}
