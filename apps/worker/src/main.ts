import { writeFile } from 'node:fs/promises';
import { databaseTarget, PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { createThemeModel } from './ai/index.js';
import { aiConfig, emailStatusLine, isProduction } from '@fieldnotes/shared';
import { smtpMailer } from './email/mailer.js';
import { loadDotEnv, validateWorkerEnv } from './env.js';
import { buildHandlers } from './jobs/index.js';
import { consoleLogger as log } from './logger.js';
import { scheduleRecurringJobs } from './schedules.js';
import { startWorkers } from './worker.js';

/** After the first Ctrl+C, running jobs get this long to finish. */
const GRACE_PERIOD_MS = 30_000;

async function main() {
  loadDotEnv();
  const env = validateWorkerEnv(process.env);

  const db = new PrismaClient(prismaClientOptions(env.DATABASE_URL));
  try {
    // Fail at startup, not in the first job, if the database is unreachable.
    await db.$queryRaw`SELECT 1`;
  } catch (error) {
    throw new Error(
      `Cannot use Postgres at ${databaseTarget(env.DATABASE_URL)}: ${(error as Error).message}. Is it running? Try: pnpm infra:up`,
    );
  }
  log.info(`connected to Postgres at ${databaseTarget(env.DATABASE_URL)}; exports go to ${env.EXPORTS_DIR}`);

  const themeModel = createThemeModel(env.AI_PROVIDER, env.AI_MODEL);
  const ai = aiConfig(process.env);
  log.info(`AI theme analysis: ${env.AI_PROVIDER}, model ${themeModel.model}`);
  if (!ai.keyConfigured) {
    log.warn(`${ai.keyVariable} is not set: AI themes stay off until it is (see .env.example)`);
  }

  log.info(emailStatusLine(process.env));
  const mailer = env.email ? smtpMailer(env.email, isProduction(process.env)) : null;

  const connection = { url: env.REDIS_URL };
  const running = await startWorkers({
    connection,
    prefix: env.QUEUE_PREFIX,
    concurrency: env.WORKER_CONCURRENCY,
    handlers: buildHandlers({
      db,
      exportsDir: env.EXPORTS_DIR,
      recordingsDir: env.RECORDINGS_DIR,
      retentionDays: env.EXPORT_RETENTION_DAYS,
      themeModel,
      ai,
      mailer,
      publicWebUrl: env.email?.publicWebUrl ?? null,
    }),
    log,
  });
  await scheduleRecurringJobs(connection, env.QUEUE_PREFIX);

  // In the Docker image (WORKER_HEARTBEAT_FILE is set there): touch a file
  // every 15 s, so the container's health check can tell a stuck worker from
  // a working one (it has no web server to ask).
  const heartbeatFile = process.env.WORKER_HEARTBEAT_FILE;
  if (heartbeatFile) {
    const beat = () => writeFile(heartbeatFile, String(Date.now())).catch((error: unknown) => log.warn(`heartbeat: ${(error as Error).message}`));
    void beat();
    setInterval(() => void beat(), 15_000).unref();
  }

  // Graceful shutdown. On Ctrl+C (SIGINT) or a server stopping the process
  // (SIGTERM), stop taking new jobs and let the running ones finish. A second
  // signal, or the grace period running out, cancels them instead: a
  // cancelled job counts as a failed try and runs again later.
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) {
      log.warn(`${signal} again: cancelling running jobs (they will run again later)`);
      void running.close(true).finally(() => db.$disconnect()).finally(() => process.exit(1));
      return;
    }
    stopping = true;
    log.info(`${signal}: finishing running jobs, then stopping (press Ctrl+C again to force)`);
    const forceTimer = setTimeout(() => stop('grace period over'), GRACE_PERIOD_MS).unref();
    void running
      .close()
      .then(() => db.$disconnect())
      .then(() => {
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
