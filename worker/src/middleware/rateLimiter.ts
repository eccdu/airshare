interface BucketEntry {
  bucket: number;
  count: number;
}

/**
 * In-isolate fixed-window rate limiter.
 * Avoids exhausting Cloudflare KV's 1,000 writes/day free-tier cap on read/stream/thumbnail bursts.
 */
export class InMemoryRateLimiter {
  private readonly counters = new Map<string, BucketEntry>();

  constructor(private readonly maxEntries = 5000) {}

  check(key: string, limitPerMinute: number): { allowed: boolean; remaining: number } {
    const nowBucket = Math.floor(Date.now() / 60_000);
    const existing = this.counters.get(key);

    if (!existing || existing.bucket !== nowBucket) {
      if (this.counters.size >= this.maxEntries) {
        this.counters.clear();
      }
      this.counters.set(key, { bucket: nowBucket, count: 1 });
      return { allowed: true, remaining: Math.max(0, limitPerMinute - 1) };
    }

    if (existing.count >= limitPerMinute) {
      return { allowed: false, remaining: 0 };
    }

    existing.count += 1;
    return { allowed: true, remaining: Math.max(0, limitPerMinute - existing.count) };
  }
}
