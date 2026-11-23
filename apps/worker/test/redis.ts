import { randomUUID } from 'node:crypto';
import type { Job, Queue } from 'bullmq';
import { Redis } from 'ioredis';

export function redisUrl(): string {
  return process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
}

/**
 * A key prefix of our own: every queue and job these tests create lives under
 * it, so they can never see or delete real jobs, and cleanup is exact.
 */
export function testPrefix(): string {
  return `fieldnotes-test-${randomUUID().slice(0, 8)}`;
}

/** Connects, or fails at once with advice (instead of retrying forever). */
export async function connectRedis(): Promise<Redis> {
  const url = redisUrl();
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, retryStrategy: () => null });
  try {
    await redis.connect();
    return redis;
  } catch (error) {
    redis.disconnect();
    throw new Error(
      `Cannot reach Redis at ${new URL(url).host} (${(error as Error).message}). Is it running? Try: pnpm infra:up`,
    );
  }
}

/** Deletes every key under `prefix` (and nothing else). */
export async function deleteKeys(redis: Redis, prefix: string): Promise<void> {
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}:*`, 'COUNT', 500);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    cursor = next;
  } while (cursor !== '0');
}

/** Waits until the job is completed or (finally) failed, and returns it fresh. */
export async function settled(queue: Queue, id: string, timeoutMs = 15_000): Promise<Job> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await queue.getJobState(id);
    if (state === 'completed' || state === 'failed') {
      return (await queue.getJob(id))!;
    }
    if (Date.now() > deadline) {
      throw new Error(`job ${id} still "${state}" after ${timeoutMs} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
