import { pingJobSchema, type PingResult } from '@fieldnotes/shared';
import { defineJob } from '../job-handler.js';

/**
 * The simplest possible job: answers a message. It proves the whole path
 * works (something adds a job to Redis, the worker takes it, runs it, and the
 * result goes back) without touching any data. Try it with `pnpm worker:ping`.
 */
export const pingJob = defineJob({
  schema: pingJobSchema,
  async run({ message }): Promise<PingResult> {
    return { reply: `pong: ${message}`, handledAt: new Date().toISOString() };
  },
});
