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
  private readonly windows = new Map<string, Window>();
  // Expired windows are swept regularly, so memory stays bounded.
  private readonly sweeper = setInterval(() => this.sweep(), 60_000).unref();

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  /** Counts one attempt for `key`. Throws 429 if this exceeds `limit`. */
  consume(key: string, limit: number, windowMs: number, message: string): void {
    const now = Date.now();
    let window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + windowMs };
      this.windows.set(key, window);
    }
    window.count += 1;
    if (window.count > limit) {
      throw tooManyRequests(message, window.resetAt - now);
    }
  }

  /** Throws 429 if `key` has already reached `limit`, without counting an attempt. */
  check(key: string, limit: number, message: string): void {
    const window = this.windows.get(key);
    const now = Date.now();
    if (window && window.resetAt > now && window.count >= limit) {
      throw tooManyRequests(message, window.resetAt - now);
    }
  }

  /** Counts one attempt for `key` without checking (used after a failure). */
  record(key: string, windowMs: number): void {
    const now = Date.now();
    const window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + windowMs });
    } else {
      window.count += 1;
    }
  }

  /** Forgets every count. Used by the tests to start each scenario fresh. */
  clear(): void {
    this.windows.clear();
  }

  private sweep() {
    const now = Date.now();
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
