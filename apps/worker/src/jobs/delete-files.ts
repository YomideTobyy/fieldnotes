import { deleteErasedFiles, type PrismaClient } from '@fieldnotes/db';
import { deleteFilesJobSchema } from '@fieldnotes/shared';
import { defineJob } from '../job-handler.js';

/**
 * Phase 11b: deletes the audio files of erased interviews that are still on
 * disk (listed in FileToDelete). Queued by the API when it could not delete
 * them at once, and run every hour anyway (see schedules.ts). While any file
 * can't be deleted the job fails, so BullMQ tries again later; the file stays
 * listed, with the error, until it is gone.
 */
export function deleteFilesJob({ db, recordingsDir }: { db: PrismaClient; recordingsDir: string }) {
  return defineJob({
    schema: deleteFilesJobSchema,

    async run(_data, { log }) {
      const { deleted, left } = await deleteErasedFiles(db, recordingsDir);
      if (deleted > 0) log.info(`deleted ${deleted} audio file(s) of erased interviews`);
      if (left > 0) throw new Error(`${left} audio file(s) of erased interviews could not be deleted yet (see FileToDelete.lastError)`);
      return { deleted };
    },
  });
}
