import { loadDotEnv, validateWorkerEnv } from './env.js';
import { handlers } from './jobs/index.js';
import { consoleLogger as log } from './logger.js';
import { startWorkers } from './worker.js';

/** After the first Ctrl+C, running jobs get this long to finish. */
const GRACE_PERIOD_MS = 30_000;

async function main() {
  loadDotEnv();
  const env = validateWorkerEnv(process.env);

  const running = await startWorkers({
    connection: { url: env.REDIS_URL },
    concurrency: env.WORKER_CONCURRENCY,
    handlers,
    log,
  });

  // Graceful shutdown. On Ctrl+C (SIGINT) or a server stopping the process
  // (SIGTERM), stop taking new jobs and let the running ones finish. A second
  // signal, or the grace period running out, cancels them instead: BullMQ
  // gives a cancelled job back to the queue, so it runs again later.
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) {
      log.warn(`${signal} again: cancelling running jobs (they will run again later)`);
      void running.close(true).finally(() => process.exit(1));
      return;
    }
    stopping = true;
    log.info(`${signal}: finishing running jobs, then stopping (press Ctrl+C again to force)`);
    const forceTimer = setTimeout(() => stop('grace period over'), GRACE_PERIOD_MS).unref();
    void running.close().then(() => {
      clearTimeout(forceTimer);
      log.info('stopped');
      process.exit(0);
    });
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

main().catch((error: unknown) => {
  log.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
