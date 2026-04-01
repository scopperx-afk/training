export class Semaphore {
  private running = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrency: number) {}
  async acquire(): Promise<void> {
    if (this.running < this.maxConcurrency) {
      this.running++;
      return;
    }

    return new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
  }
  release(): void {
    const next = this.waiters.shift();
    if (next) {
      // Slot transferred directly to the next waiter — running count unchanged.
      // The waiter's resolve() signals it now holds the permit.
      next();
    } else {
      this.running = Math.max(0, this.running - 1);
    }
  }

  forceRelease(count = 1): void {
    for (let i = 0; i < count; i++) {
      const next = this.waiters.shift();
      if (next) {
        next(); // hand the slot to a waiter
      } else {
        this.running = Math.max(0, this.running - 1);
      }
    }
  }

  /** Current number of running jobs consuming a permit. */
  get currentlyRunning(): number {
    return this.running;
  }

  /** Number of jobs waiting for a permit. */
  get waiting(): number {
    return this.waiters.length;
  }

  /** Whether the semaphore is at full capacity. */
  get isFull(): boolean {
    return this.running >= this.maxConcurrency;
  }
}

// ─── Per-queue semaphore registry ─────────────────────────────────────────────

export class SemaphoreRegistry {
  private readonly global: Semaphore;
  private readonly perQueue = new Map<string, Semaphore>();

  constructor(
    globalConcurrency: number,
    perQueueOverrides: Record<string, number> = {},
  ) {
    this.global = new Semaphore(globalConcurrency);

    for (const [queueName, limit] of Object.entries(perQueueOverrides)) {
      this.perQueue.set(queueName, new Semaphore(limit));
    }
  }

  async acquire(queueName: string): Promise<void> {
    const queueSem = this.perQueue.get(queueName);

    if (queueSem) {
      // Acquire per-queue first (more restrictive), then global
      await queueSem.acquire();
      try {
        await this.global.acquire();
      } catch (err) {
        // If global acquire fails (shouldn't happen but be safe), release queue
        queueSem.release();
        throw err;
      }
    } else {
      await this.global.acquire();
    }
  }

  release(queueName: string): void {
    this.global.release();
    this.perQueue.get(queueName)?.release();
  }

  forceRelease(queueName: string): void {
    this.global.forceRelease();
    this.perQueue.get(queueName)?.forceRelease();
  }

  snapshot(): Record<string, { running: number; waiting: number }> {
    const result: Record<string, { running: number; waiting: number }> = {
      '*global*': {
        running: this.global.currentlyRunning,
        waiting: this.global.waiting,
      },
    };
    for (const [name, sem] of this.perQueue.entries()) {
      result[name] = { running: sem.currentlyRunning, waiting: sem.waiting };
    }
    return result;
  }
}
