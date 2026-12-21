import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CSV_EXPORT_JOB,
  DEFAULT_JOB_OPTIONS,
  DELETE_FILES_JOB,
  DELETE_FILES_JOB_OPTIONS,
  EMAIL_CHANGE_JOB,
  EMAIL_JOB_OPTIONS,
  PASSWORD_RESET_EMAIL_JOB,
  QUEUES,
  TEST_EMAIL_JOB,
  THEME_ANALYSIS_JOB,
  UNDO_EMAIL_JOB_OPTIONS,
  type CsvExportJob,
  type EmailChangeJob,
  type PasswordResetEmailJob,
  type TestEmailJob,
  type ThemeAnalysisJob,
} from '@fieldnotes/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Env } from '../config/env.js';

const logger = new Logger('JobQueues');

/** How long a request waits for the job queue before answering 503. */
const ADD_TIMEOUT_MS = 3_000;

/** The API's side of the job queues: it only adds jobs; the worker runs them. */
@Injectable()
export class JobQueues implements OnModuleDestroy {
  // Our own Redis client, handed to BullMQ, so shutdown can always cut it off
  // (BullMQ's close() waits for a connection that, with Redis down, never comes).
  private readonly redis: Redis;
  private readonly exports: Queue;
  private readonly analysis: Queue;
  private readonly email: Queue;
  private readonly system: Queue;
  private lastError = '';

  constructor(config: ConfigService<Env, true>) {
    this.redis = new Redis(config.get('REDIS_URL', { infer: true }), {
      // If the connection drops, fail commands at once instead of holding
      // them until Redis comes back.
      enableOfflineQueue: false,
    });
    // Without a listener, a lost connection would crash the API. Log each
    // distinct problem once; the client keeps reconnecting by itself.
    this.redis.on('error', (error: Error) => {
      if (error.message !== this.lastError) {
        this.lastError = error.message;
        logger.warn(`Job queue (Redis) problem: ${error.message}`);
      }
    });
    this.redis.on('ready', () => (this.lastError = ''));
    const prefix = config.get('QUEUE_PREFIX', { infer: true });
    this.exports = new Queue(QUEUES.exports, { connection: this.redis, prefix });
    this.analysis = new Queue(QUEUES.analysis, { connection: this.redis, prefix });
    this.email = new Queue(QUEUES.email, { connection: this.redis, prefix });
    this.system = new Queue(QUEUES.system, { connection: this.redis, prefix });
    // Already reported by the client above.
    this.system.on('error', () => undefined);
    this.exports.on('error', () => undefined);
    this.analysis.on('error', () => undefined);
    this.email.on('error', () => undefined);
  }

  /** Queues the CSV job for an export (job id = export id, so it is queued once). */
  addCsvExport(exportId: string): Promise<void> {
    const data: CsvExportJob = { exportId };
    return this.addWithin(this.exports.add(CSV_EXPORT_JOB, data, { ...DEFAULT_JOB_OPTIONS, jobId: exportId }));
  }

  /** Queues an AI theme analysis (job id = analysis id, so it is queued once). */
  addThemeAnalysis(analysisId: string): Promise<void> {
    const data: ThemeAnalysisJob = { analysisId };
    return this.addWithin(
      this.analysis.add(THEME_ANALYSIS_JOB, data, { ...DEFAULT_JOB_OPTIONS, jobId: analysisId }),
    );
  }

  /** Phase 9: a "Forgot password?" email. Only the account id goes in the job (the worker makes the link). */
  addPasswordResetEmail(userId: string, requestedById?: string): Promise<void> {
    const data: PasswordResetEmailJob = requestedById ? { userId, requestedById } : { userId };
    return this.addWithin(this.email.add(PASSWORD_RESET_EMAIL_JOB, data, EMAIL_JOB_OPTIONS));
  }

  /** Phase 9: the platform owner's test email, to their own address. */
  addTestEmail(userId: string): Promise<void> {
    const data: TestEmailJob = { userId };
    return this.addWithin(this.email.add(TEST_EMAIL_JOB, data, EMAIL_JOB_OPTIONS));
  }

  /** Phase 10: one of the emails of an email change. Only the change's id goes in the job. */
  addEmailChange(changeId: string, email: EmailChangeJob['email']): Promise<void> {
    const data: EmailChangeJob = { changeId, email };
    return this.addWithin(this.email.add(EMAIL_CHANGE_JOB, data, email === 'changed' ? UNDO_EMAIL_JOB_OPTIONS : EMAIL_JOB_OPTIONS));
  }

  /** Phase 11b: the worker tries again to delete audio files of erased interviews (listed in FileToDelete). */
  addDeleteFiles(): Promise<void> {
    return this.addWithin(this.system.add(DELETE_FILES_JOB, {}, DELETE_FILES_JOB_OPTIONS));
  }

  /**
   * While Redis is unreachable, BullMQ waits for it to come back. A request
   * should not wait that long, so give up after a few seconds (the caller
   * answers 503 and marks its record FAILED). If the job still reaches Redis
   * later, the worker skips it: only QUEUED or RUNNING records are worked on.
   */
  private async addWithin(adding: Promise<unknown>): Promise<void> {
    adding.catch(() => undefined); // a late failure, after giving up, is expected
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('the job queue did not answer in time')), ADD_TIMEOUT_MS);
    });
    try {
      await Promise.race([adding, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async onModuleDestroy() {
    // Let the queues finish cleanly if Redis answers; either way, end the client.
    await Promise.race([
      Promise.all([this.exports.close(), this.analysis.close(), this.email.close(), this.system.close()]).catch(() => undefined),
      sleep(2_000),
    ]);
    this.redis.disconnect();
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
