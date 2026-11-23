// `pnpm worker:ping [message]`: adds a ping job and waits for the worker's
// answer. A quick way to check that Redis and a running worker are connected.
import {
  DEFAULT_JOB_OPTIONS,
  PING_JOB,
  QUEUES,
  pingJobSchema,
  pingResultSchema,
} from '@fieldnotes/shared';
import { Queue, QueueEvents, type Job } from 'bullmq';
import { loadDotEnv, validateWorkerEnv } from '../env.js';

const WAIT_MS = 10_000;

loadDotEnv();
const env = validateWorkerEnv(process.env);
const connection = { url: env.REDIS_URL };
const data = pingJobSchema.parse({ message: process.argv.slice(2).join(' ') || 'hello' });

const queue = new Queue(QUEUES.system, { connection, prefix: env.QUEUE_PREFIX });
// QueueEvents listens for "job finished" announcements from the workers.
const events = new QueueEvents(QUEUES.system, { connection, prefix: env.QUEUE_PREFIX });

let job: Job | undefined;
try {
  await events.waitUntilReady();
  job = await queue.add(PING_JOB, data, DEFAULT_JOB_OPTIONS);
  console.log(`Added job ${QUEUES.system}/${PING_JOB} #${job.id}; waiting for a worker...`);
  const result = pingResultSchema.parse(await job.waitUntilFinished(events, WAIT_MS));
  console.log(`Worker answered: "${result.reply}" at ${result.handledAt}`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    /timed out/i.test(message)
      ? `No worker answered within ${WAIT_MS / 1000} seconds. Is it running? Start it with: pnpm worker:dev`
      : `Ping failed: ${message}`,
  );
  process.exitCode = 1;
  // Don't leave an unanswered ping behind for a worker started later.
  await job?.remove().catch(() => undefined);
} finally {
  await Promise.all([queue.close(), events.close()]);
}
