import { UnrecoverableError, Worker, type ConnectionOptions, type Job } from 'bullmq';
import type { QueueHandlers } from './job-handler.js';
import type { Logger } from './logger.js';

export interface WorkerSettings {
  connection: ConnectionOptions;
  /** Jobs per queue run at the same time. */
  concurrency: number;
  /** Handlers by queue name, then job name. */
  handlers: Record<string, QueueHandlers>;
  log: Logger;
  /** Namespace for the Redis keys. Tests use their own so they never touch real jobs. */
  prefix?: string;
}

export interface RunningWorkers {
  workers: Worker[];
  /**
   * Stops taking new jobs and waits for the running ones to finish.
   * With `force`, running jobs are cancelled instead (through their signal);
   * a cancelled job counts as a failed try and is retried later.
   */
  close(force?: boolean): Promise<void>;
}

/** After cancelling, how long running jobs get to stop before the worker stops anyway. */
const CANCEL_GRACE_MS = 5_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts one BullMQ Worker per queue. Resolves once all are connected. */
export async function startWorkers(settings: WorkerSettings): Promise<RunningWorkers> {
  const { connection, concurrency, handlers, log, prefix } = settings;

  const reportConnectionError = throttled(log, 30_000);

  const workers = Object.entries(handlers).map(([queue, jobs]) => {
    const worker = new Worker(
      queue,
      // Three parameters, so BullMQ passes the cancellation signal.
      (job: Job, _token?: string, signal?: AbortSignal) =>
        runJob(queue, jobs, job, signal ?? new AbortController().signal, log),
      { connection, concurrency, prefix },
    );

    worker.on('completed', (job) => {
      const ms = job.finishedOn && job.processedOn ? job.finishedOn - job.processedOn : 0;
      log.info(`${describe(queue, job)} completed in ${ms} ms`);
    });
    worker.on('failed', (job, error) => {
      if (!job) return;
      const attempts = job.opts.attempts ?? 1;
      const willRetry = !(error instanceof UnrecoverableError) && job.attemptsMade < attempts;
      const next = willRetry ? 'will retry' : 'gave up';
      log.warn(`${describe(queue, job)} failed (try ${job.attemptsMade} of ${attempts}, ${next}): ${error.message}`);
    });
    // Connection problems (e.g. Redis restarting). BullMQ keeps reconnecting by
    // itself; without a listener, Node would treat these as crashes.
    worker.on('error', (error) => {
      const unreachable = /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/.test(error.message);
      reportConnectionError(
        unreachable
          ? `cannot reach Redis (${error.message}); retrying. Is it running? Try: pnpm infra:up`
          : `queue ${queue}: ${error.message}`,
      );
    });
    return worker;
  });

  await Promise.all(workers.map((worker) => worker.waitUntilReady()));
  log.info(`listening on ${workers.map((w) => w.name).join(', ')} (concurrency ${concurrency})`);

  return {
    workers,
    async close(force = false) {
      if (!force) {
        await Promise.all(workers.map((worker) => worker.close()));
        return;
      }
      // Cancel the running jobs, then give them a moment to stop and be
      // recorded as failed (so they are retried right away). Closing at once
      // would leave them "active" until their lock expires (about 30 s).
      workers.forEach((worker) => worker.cancelAllJobs('worker shutting down'));
      const windDown = Promise.all(workers.map((worker) => worker.close()));
      const gaveUp = await Promise.race([
        windDown.then(() => false),
        sleep(CANCEL_GRACE_MS).then(() => true),
      ]);
      if (gaveUp) {
        // A job ignored its signal: stop anyway. BullMQ will find it "stalled"
        // when its lock expires and run it again.
        await Promise.all(workers.map((worker) => worker.close(true)));
      }
    },
  };
}

/** Finds the handler, checks the data, runs the job. */
async function runJob(
  queue: string,
  jobs: QueueHandlers,
  job: Job,
  signal: AbortSignal,
  log: Logger,
): Promise<unknown> {
  const handler = Object.hasOwn(jobs, job.name) ? jobs[job.name] : undefined;
  // UnrecoverableError = "retrying cannot help": the job fails at once, with
  // no further attempts. A job this worker doesn't know, or data in the wrong
  // shape, will be just as wrong on the next try.
  if (!handler) {
    throw new UnrecoverableError(`Unknown job "${job.name}" on queue "${queue}"`);
  }
  const parsed = handler.schema.safeParse(job.data);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '(data)'}: ${issue.message}`)
      .join('; ');
    throw new UnrecoverableError(`Invalid job data: ${problems}`);
  }
  log.info(`${describe(queue, job)} started (try ${job.attemptsMade + 1})`);
  return handler.run(parsed.data, {
    jobId: job.id ?? '',
    attempt: job.attemptsMade + 1,
    signal,
    log,
  });
}

/**
 * Logs an error, but the same message at most once per `intervalMs`
 * (reconnect attempts would otherwise print several lines a second).
 */
function throttled(log: Logger, intervalMs: number): (message: string) => void {
  const lastLogged = new Map<string, number>();
  return (message) => {
    const now = Date.now();
    if (now - (lastLogged.get(message) ?? -Infinity) >= intervalMs) {
      lastLogged.set(message, now);
      log.error(message);
    }
  };
}

function describe(queue: string, job: Job): string {
  return `${queue}/${job.name} #${job.id}`;
}
