import { PING_JOB, QUEUES, pingResultSchema } from '@fieldnotes/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { validateWorkerEnv } from '../src/env.js';
import { defineJob, type QueueHandlers } from '../src/job-handler.js';
import { pingJob } from '../src/jobs/ping.js';
import { silentLogger } from '../src/logger.js';
import { startWorkers, type RunningWorkers } from '../src/worker.js';
import { connectRedis, deleteKeys, redisUrl, settled, testPrefix } from './redis.js';

const prefix = testPrefix();
const connection = { url: redisUrl() };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('worker (against a real Redis, under a test-only key prefix)', () => {
  let redis: Redis;
  const queues: Queue[] = [];
  const running: RunningWorkers[] = [];

  const queue = (name: string) => {
    const created = new Queue(name, { connection, prefix });
    queues.push(created);
    return created;
  };
  const start = async (queueHandlers: Record<string, QueueHandlers>, concurrency = 2) => {
    const started = await startWorkers({ connection, prefix, concurrency, handlers: queueHandlers, log: silentLogger });
    running.push(started);
    return started;
  };
  /** Retry quickly in tests (production waits 5 s, then 10 s). */
  const fastRetries = (attempts: number) => ({ attempts, backoff: { type: 'fixed', delay: 20 } });

  beforeAll(async () => {
    redis = await connectRedis();
  });

  afterAll(async () => {
    await Promise.all(running.map((r) => r.close(true)));
    await Promise.all(queues.map((q) => q.close()));
    if (redis) {
      await deleteKeys(redis, prefix);
      // Nothing of ours may be left behind.
      expect(await redis.keys(`${prefix}:*`)).toEqual([]);
      await redis.quit();
    }
  });

  // -------------------------------------------------------------------------
  describe('the real ping job, and jobs the worker cannot run', () => {
    it('runs a ping job and returns its answer', async () => {
      await start({ [QUEUES.system]: { [PING_JOB]: pingJob } });
      const system = queue(QUEUES.system);
      const job = await system.add(PING_JOB, { message: '  hello worker ' });

      const done = await settled(system, job.id!);
      expect(await done.getState()).toBe('completed');
      const result = pingResultSchema.parse(done.returnvalue);
      expect(result.reply).toBe('pong: hello worker');
      expect(Date.parse(result.handledAt)).toBeGreaterThan(Date.now() - 60_000);
    });

    it('fails data in the wrong shape at once, without retrying', async () => {
      const system = queue(QUEUES.system);
      const job = await system.add(PING_JOB, { message: 42, extra: true }, fastRetries(3));

      const done = await settled(system, job.id!);
      expect(await done.getState()).toBe('failed');
      expect(done.attemptsMade).toBe(1);
      expect(done.failedReason).toMatch(/^Invalid job data: message: .+; \(data\): Unrecognized key: "extra"$/);
    });

    it('fails an unknown job name at once, including inherited names like "constructor"', async () => {
      const system = queue(QUEUES.system);
      for (const name of ['export-everything', 'constructor', '__proto__']) {
        const job = await system.add(name, {}, fastRetries(3));
        const done = await settled(system, job.id!);
        expect(done.attemptsMade).toBe(1);
        expect(done.failedReason).toBe(`Unknown job "${name}" on queue "system"`);
      }
    });
  });

  // -------------------------------------------------------------------------
  describe('retries', () => {
    const flaky = (failures: number, seen: number[]) =>
      defineJob({
        schema: z.object({}),
        async run(_data, { attempt }) {
          seen.push(attempt);
          if (attempt <= failures) throw new Error(`temporary problem ${attempt}`);
          return { succeededOnTry: attempt };
        },
      });

    it('retries a failing job and counts the attempts', async () => {
      const seen: number[] = [];
      await start({ 'retry-ok': { flaky: flaky(2, seen) } });
      const q = queue('retry-ok');
      const job = await q.add('flaky', {}, fastRetries(3));

      const done = await settled(q, job.id!);
      expect(await done.getState()).toBe('completed');
      expect(done.returnvalue).toEqual({ succeededOnTry: 3 });
      expect(seen).toEqual([1, 2, 3]);
    });

    it('gives up after the last attempt and keeps the error', async () => {
      const seen: number[] = [];
      await start({ 'retry-fail': { flaky: flaky(99, seen) } });
      const q = queue('retry-fail');
      const job = await q.add('flaky', {}, fastRetries(3));

      const done = await settled(q, job.id!);
      expect(await done.getState()).toBe('failed');
      expect(done.attemptsMade).toBe(3);
      expect(done.failedReason).toBe('temporary problem 3');
      expect(seen).toEqual([1, 2, 3]);
    });
  });

  // -------------------------------------------------------------------------
  describe('concurrency and shutdown', () => {
    it('runs at most `concurrency` jobs at the same time', async () => {
      let now = 0;
      let most = 0;
      const slow = defineJob({
        schema: z.object({}),
        async run() {
          most = Math.max(most, ++now);
          await sleep(100);
          now--;
        },
      });
      await start({ 'busy': { slow } }, 2);
      const q = queue('busy');
      const jobs = await Promise.all([1, 2, 3, 4, 5].map(() => q.add('slow', {})));
      await Promise.all(jobs.map((job) => settled(q, job.id!)));
      expect(most).toBe(2);
    });

    it('a graceful close lets a running job finish first', async () => {
      let begun!: () => void;
      const started = new Promise<void>((resolve) => (begun = resolve));
      const slow = defineJob({
        schema: z.object({}),
        async run() {
          begun();
          await sleep(400);
          return 'finished';
        },
      });
      const workers = await start({ 'graceful': { slow } });
      const q = queue('graceful');
      const job = await q.add('slow', {});
      await started;

      await workers.close();
      // close() returned only after the job was done.
      expect(await q.getJobState(job.id!)).toBe('completed');
    });

    it('a forced close cancels a running job, which then runs again on the next worker', async () => {
      let begun!: () => void;
      const started = new Promise<void>((resolve) => (begun = resolve));
      const attempts: string[] = [];
      const patient = defineJob({
        schema: z.object({}),
        async run(_data, { attempt, signal }) {
          if (attempt === 1) {
            attempts.push('first try: waiting');
            begun();
            // A long job that listens for cancellation and stops early.
            await new Promise((_resolve, reject) =>
              signal.addEventListener('abort', () => reject(new Error('cancelled by shutdown'))),
            );
          }
          attempts.push(`try ${attempt}: done`);
          return 'done';
        },
      });
      const first = await start({ 'forced': { patient } });
      const q = queue('forced');
      const job = await q.add('patient', {}, fastRetries(3));
      await started;

      await first.close(true);
      expect(['waiting', 'delayed']).toContain(await q.getJobState(job.id!));

      await start({ 'forced': { patient } });
      const done = await settled(q, job.id!);
      expect(await done.getState()).toBe('completed');
      expect(attempts).toEqual(['first try: waiting', 'try 2: done']);
    });
  });
});

// ---------------------------------------------------------------------------
describe('worker settings', () => {
  it('uses defaults and accepts redis:// and rediss:// URLs', () => {
    const db = 'postgresql://u:p@127.0.0.1:5432/fieldnotes';
    const env = validateWorkerEnv({ DATABASE_URL: db, REDIS_URL: 'redis://127.0.0.1:6379' });
    expect(env).toMatchObject({
      REDIS_URL: 'redis://127.0.0.1:6379',
      WORKER_CONCURRENCY: 2,
      QUEUE_PREFIX: 'bull',
      EXPORT_RETENTION_DAYS: 7,
      AI_PROVIDER: 'openai',
    });
    // A relative EXPORTS_DIR is taken from the repository root.
    expect(env.EXPORTS_DIR.replaceAll('\\', '/')).toMatch(/\/storage\/exports$/);
    expect(validateWorkerEnv({ DATABASE_URL: db, REDIS_URL: 'rediss://cache.example.org:6380', WORKER_CONCURRENCY: '8' }).WORKER_CONCURRENCY).toBe(8);
  });

  it('explains every problem without printing the values', () => {
    let message = '';
    try {
      validateWorkerEnv({
        DATABASE_URL: 'mysql://user:s3cret-db@db/x',
        REDIS_URL: 'http://user:hunter2@cache',
        WORKER_CONCURRENCY: '0',
        QUEUE_PREFIX: 'bad prefix!',
        EXPORT_RETENTION_DAYS: '0',
        AI_PROVIDER: 'chatgpt',
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('Invalid worker configuration');
    expect(message).toContain('REDIS_URL: Must be a redis://');
    expect(message).toContain('WORKER_CONCURRENCY: Must be at least 1');
    expect(message).toContain('DATABASE_URL: Must be a postgresql:// URL');
    expect(message).toContain('QUEUE_PREFIX: Letters, digits');
    expect(message).toContain('EXPORT_RETENTION_DAYS: Must be at least 1');
    expect(message).toContain('AI_PROVIDER: Must be openai or anthropic');
    expect(message).not.toContain('s3cret-db');
    expect(message).not.toContain('hunter2');
    expect(() => validateWorkerEnv({})).toThrow(/DATABASE_URL: Required[\s\S]*REDIS_URL: Required/);
  });
});
