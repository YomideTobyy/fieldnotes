import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CSV_EXPORT_JOB, DEFAULT_JOB_OPTIONS, QUEUES, type CsvExportJob } from '@fieldnotes/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Env } from '../config/env.js';

const logger = new Logger('ExportsQueue');

/** How long a request waits for the job queue before answering 503. */
const ADD_TIMEOUT_MS = 3_000;

/** The API's side of the "exports" queue: it only adds jobs; the worker runs them. */
@Injectable()
export class ExportsQueue implements OnModuleDestroy {
  // Our own Redis client, handed to BullMQ, so shutdown can always cut it off
  // (BullMQ's close() waits for a connection that, with Redis down, never comes).
  private readonly redis: Redis;
  private readonly queue: Queue;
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
    this.queue = new Queue(QUEUES.exports, {
      connection: this.redis,
      prefix: config.get('QUEUE_PREFIX', { infer: true }),
    });
    this.queue.on('error', () => undefined); // already reported by the client above
  }

  /**
   * Queues the CSV job for an export. The job id is the export id, so adding
   * the same export again (e.g. a retried request) queues it only once.
   */
  async addCsvExport(exportId: string): Promise<void> {
    const data: CsvExportJob = { exportId };
    const adding = this.queue.add(CSV_EXPORT_JOB, data, { ...DEFAULT_JOB_OPTIONS, jobId: exportId });
    // While Redis is unreachable, BullMQ waits for it to come back. A request
    // should not wait that long, so give up after a few seconds (the caller
    // answers 503). If the job still reaches Redis later, the worker skips it:
    // the caller has marked the export FAILED, and only QUEUED or RUNNING
    // exports are built.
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
    // Let the queue finish cleanly if Redis answers; either way, end the client.
    await Promise.race([this.queue.close().catch(() => undefined), sleep(2_000)]);
    this.redis.disconnect();
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
