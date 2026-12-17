/**
 * Runs tasks for the same key one after another. Student logins for one code are serialised so
 * parallel guesses cannot all pass the lock check and burn several card PIN tries at once.
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<unknown>>();

  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.catch(() => undefined);
    this.tails.set(key, tail);
    try {
      return await result;
    } finally {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}

/**
 * In-memory failure counter with a temporary lock, for admin password logins and password
 * changes. Entries that are neither failing nor locked are dropped, and the map is capped so random
 * usernames cannot grow it without bound.
 */
export class FailureLimiter {
  private readonly state = new Map<string, { failures: number; lockedUntil: number }>();
  private static readonly MAX_ENTRIES = 10_000;

  constructor(private readonly maxFailures: number, private readonly lockMs: number, private readonly now = Date.now) {}

  lockedUntil(key: string): number | null {
    const entry = this.state.get(key);
    return entry && entry.lockedUntil > this.now() ? entry.lockedUntil : null;
  }

  /** Returns the lock end when this failure triggers a lock. */
  fail(key: string): number | null {
    if (!this.state.has(key) && this.state.size >= FailureLimiter.MAX_ENTRIES) this.sweep();
    const entry = this.state.get(key) ?? { failures: 0, lockedUntil: 0 };
    entry.failures++;
    if (entry.failures >= this.maxFailures) {
      entry.failures = 0;
      entry.lockedUntil = this.now() + this.lockMs;
    }
    this.state.set(key, entry);
    return entry.lockedUntil > this.now() ? entry.lockedUntil : null;
  }

  reset(key: string): void {
    this.state.delete(key);
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, entry] of this.state) if (entry.lockedUntil <= now) this.state.delete(key);
    // Still full of live locks: drop the oldest entries rather than grow.
    for (const key of this.state.keys()) {
      if (this.state.size < FailureLimiter.MAX_ENTRIES) break;
      this.state.delete(key);
    }
  }
}

export function retryAfterSeconds(until: number): number {
  return Math.max(1, Math.ceil((until - Date.now()) / 1000));
}
