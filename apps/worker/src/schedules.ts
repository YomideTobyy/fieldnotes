import { DEFAULT_JOB_OPTIONS, DELETE_FILES_JOB, EXPIRE_EXPORTS_JOB, QUEUES } from '@fieldnotes/shared';
import { Queue, type ConnectionOptions } from 'bullmq';

/**
 * Jobs that repeat on a timer. BullMQ's "job scheduler" adds the next job
 * each time; "upsert" (update or insert) means starting a worker again, or
 * starting several, keeps exactly one schedule per name.
 */
export async function scheduleRecurringJobs(connection: ConnectionOptions, prefix?: string) {
  const system = new Queue(QUEUES.system, { connection, prefix });
  try {
    await system.upsertJobScheduler(
      'expire-exports-hourly',
      { every: 60 * 60 * 1000 },
      { name: EXPIRE_EXPORTS_JOB, data: {}, opts: DEFAULT_JOB_OPTIONS },
    );
    // Phase 11b: audio files of erased interviews the API could not delete.
    await system.upsertJobScheduler(
      'delete-files-hourly',
      { every: 60 * 60 * 1000 },
      { name: DELETE_FILES_JOB, data: {}, opts: { ...DEFAULT_JOB_OPTIONS, attempts: 1 } },
    );
  } finally {
    await system.close();
  }
}
