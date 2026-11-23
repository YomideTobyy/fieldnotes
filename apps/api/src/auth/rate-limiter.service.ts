import { HttpException, HttpStatus, Injectable, OnModuleDestroy } from '@nestjs/common';

interface Window {
  count: number;
  resetAt: number;
}

/**
 * Fixed-window counters kept in this process's memory: "at most N per key per
 * window". Enough for a single API server; with several servers behind a load
 * balancer, each keeps its own counts (move this to Redis then).
 */
@Injectable()
export class RateLimiter implements OnModuleDestroy {
  /**
   * Most counters kept at once (each is a few hundred bytes). A flood of new
   * keys first clears expired windows, then forgets the oldest ones, so memory
   * stays bounded whatever arrives.
   */
  maxEntries = 100_000;

  private readonly windows = new Map<string, Window>();
  // Expired windows are also swept regularly.
  private readonly sweeper = setInterval(() => this.sweep(), 60_000).unref();

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  /**
   * Counts one attempt for `key`. Throws 429 if this exceeds `limit`.
   *
   * Counting happens immediately (no `await` before it), so requests that are
   * still in progress already count. That is what makes the limit hold for
   * parallel requests too.
   */
  consume(key: string, limit: number, windowMs: number, message: string): void {
    const now = Date.now();
    let window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + windowMs };
      this.insert(key, window, now);
    }
    window.count += 1;
    if (window.count > limit) {
      throw tooManyRequests(message, window.resetAt - now);
    }
  }

  /** Gives back one attempt counted by `consume` (e.g. a login that succeeded). */
  refund(key: string): void {
    const window = this.windows.get(key);
    if (window && window.count > 0) {
      window.count -= 1;
    }
  }

  /** How many counters are held (for tests). */
  get size(): number {
    return this.windows.size;
  }

  /** Forgets every count. Used by the tests to start each scenario fresh. */
  clear(): void {
    this.windows.clear();
  }

  private insert(key: string, window: Window, now: number) {
    this.windows.delete(key); // re-inserting moves the key to the newest end
    if (this.windows.size >= this.maxEntries) {
      this.sweep(now);
    }
    // A Map iterates in insertion order, so the first key is the oldest.
    while (this.windows.size >= this.maxEntries) {
      this.windows.delete(this.windows.keys().next().value!);
    }
    this.windows.set(key, window);
  }

  private sweep(now = Date.now()) {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) {
        this.windows.delete(key);
      }
    }
  }
}

/** A 429 that also tells the client how long to wait (see TooManyRequestsFilter). */
export class TooManyRequestsException extends HttpException {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super(
      { statusCode: 429, error: 'Too Many Requests', message, retryAfterSeconds },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

function tooManyRequests(message: string, waitMs: number) {
  const seconds = Math.max(1, Math.ceil(waitMs / 1000));
  return new TooManyRequestsException(`${message} Try again in ${seconds} seconds.`, seconds);
}
