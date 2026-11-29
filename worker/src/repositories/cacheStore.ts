/**
 * Edge Cache wrapper backed by Cloudflare's native `caches.default` on custom domains.
 * Uses versioned synthetic cache keys so mutations invalidate stale folder/search responses instantly.
 */
export class CacheStore {
  private readonly cache: Cache | null;

  constructor(
    private readonly baseOrigin: string,
    injectedCache?: Cache
  ) {
    if (injectedCache) {
      this.cache = injectedCache;
    } else if (typeof caches !== "undefined" && "default" in caches) {
      this.cache = (caches as unknown as { default: Cache }).default;
    } else {
      this.cache = null;
    }
  }

  private buildCacheRequest(key: string, cacheVersion: string): Request {
    const origin = this.baseOrigin.replace(/\/$/, "");
    return new Request(`${origin}/__edge_cache/v${encodeURIComponent(cacheVersion)}/${encodeURIComponent(key)}`, {
      method: "GET",
    });
  }

  async getJson<T>(key: string, cacheVersion: string): Promise<T | null> {
    if (!this.cache) return null;
    const hit = await this.cache.match(this.buildCacheRequest(key, cacheVersion));
    if (!hit) return null;
    try {
      return (await hit.json()) as T;
    } catch {
      return null;
    }
  }

  async putJson(
    key: string,
    cacheVersion: string,
    payload: unknown,
    ttlSeconds: number
  ): Promise<void> {
    if (!this.cache) return;
    const response = new Response(JSON.stringify(payload), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${ttlSeconds}`,
      },
    });
    await this.cache.put(this.buildCacheRequest(key, cacheVersion), response);
  }

  async getResponse(key: string, cacheVersion: string): Promise<Response | null> {
    if (!this.cache) return null;
    const hit = await this.cache.match(this.buildCacheRequest(key, cacheVersion));
    return hit ?? null;
  }

  async putResponse(
    key: string,
    cacheVersion: string,
    response: Response,
    ttlSeconds: number
  ): Promise<void> {
    if (!this.cache) return;
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", `public, max-age=${ttlSeconds}`);
    const clone = new Response(response.clone().body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
    await this.cache.put(this.buildCacheRequest(key, cacheVersion), clone);
  }
}
