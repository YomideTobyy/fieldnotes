import type { z } from 'zod';
import type { Logger } from './logger.js';

/** What a handler gets besides the job's data. */
export interface JobContext {
  /** BullMQ's id for this job (unique within its queue). */
  jobId: string;
  /** 1 on the first try, 2 on the first retry, and so on. */
  attempt: number;
  /** How many tries the job gets in total (the last one is `attempt === maxAttempts`). */
  maxAttempts: number;
  /** Fires if the job is cancelled (e.g. a forced shutdown); long jobs should stop early. */
  signal: AbortSignal;
  log: Logger;
}

/**
 * One kind of job: the shape its data must have, and the work to do.
 *
 * Job data comes out of Redis, written by another program (the API), possibly
 * an older version of it. So it is checked against `schema` before `run`
 * sees it, just as the API checks request bodies.
 */
export interface JobHandler<Schema extends z.ZodType = z.ZodType, Result = unknown> {
  schema: Schema;
  run(data: z.output<Schema>, context: JobContext): Promise<Result>;
  /**
   * Called once the job has failed for good: no tries left, an error that
   * retrying cannot fix, or a worker that kept dying while running it (which
   * BullMQ detects without `run` ever seeing an error). Use it to record the
   * failure, e.g. so the export doesn't stay "running" forever.
   */
  onFailed?(data: z.output<Schema>, error: Error, log: Logger): Promise<void>;
}

/** Handlers for one queue, by job name. */
export type QueueHandlers = Record<string, JobHandler>;

/** Helper that keeps `run`'s data typed from the schema. */
export function defineJob<Schema extends z.ZodType, Result>(
  handler: JobHandler<Schema, Result>,
): JobHandler {
  return handler as unknown as JobHandler;
}
