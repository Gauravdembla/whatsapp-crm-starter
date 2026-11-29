const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Smooth token bucket: `ratePerSec` tokens/s with a burst capacity of one second's worth. */
export class TokenBucket {
  private tokens: number;
  private last = Date.now();
  constructor(private readonly ratePerSec: number) { this.tokens = Math.max(1, ratePerSec); }

  private refill() {
    const now = Date.now();
    this.tokens = Math.min(Math.max(1, this.ratePerSec), this.tokens + ((now - this.last) / 1000) * this.ratePerSec);
    this.last = now;
  }

  async take(): Promise<void> {
    for (;;) {
      this.refill();
      if (this.tokens >= 1) { this.tokens -= 1; await sleep(15); return; }
      await sleep(40);
    }
  }
}

/** Sliding worker pool: at most `limit` tasks in flight; never rejects (results are settled). */
export async function runPool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try { results[i] = { status: 'fulfilled', value: await fn(items[i] as T) }; }
      catch (reason) { results[i] = { status: 'rejected', reason }; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}
