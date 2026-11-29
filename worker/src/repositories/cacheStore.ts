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
    try {
      const hit = await this.cache.match(this.buildCacheRequest(key, cacheVersion));
      if (!hit) return null;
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
    try {
      const response = new Response(JSON.stringify(payload), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${ttlSeconds}`,
        },
      });
      await this.cache.put(this.buildCacheRequest(key, cacheVersion), response);
    } catch {
      // Cache write errors must never break API responses
    }
  }

  async getResponse(key: string, cacheVersion: string): Promise<Response | null> {
    if (!this.cache) return null;
    try {
      const hit = await this.cache.match(this.buildCacheRequest(key, cacheVersion));
      if (!hit) return null;
      const storedStatus = Number(hit.headers.get("X-AirShare-Cached-Status") || hit.status);
      if (storedStatus !== hit.status) {
        const headers = new Headers(hit.headers);
        headers.delete("X-AirShare-Cached-Status");
        return new Response(hit.body, {
          status: storedStatus,
          statusText: storedStatus === 206 ? "Partial Content" : hit.statusText,
          headers,
        });
      }
      return hit;
    } catch {
      return null;
    }
  }

  async putResponse(
    key: string,
    cacheVersion: string,
    response: Response,
    ttlSeconds: number
  ): Promise<void> {
    if (!this.cache) return;
    try {
      const headers = new Headers(response.headers);
      headers.delete("Set-Cookie");
      headers.delete("Vary");
      headers.set("Cache-Control", `public, max-age=${ttlSeconds}`);
      // Cloudflare Cache API throws TypeError on 206 Partial Content; normalize to 200 and restore on read
      const cacheStatus = response.status === 206 ? 200 : response.status;
      if (response.status === 206) {
        headers.set("X-AirShare-Cached-Status", "206");
      }
      const clone = new Response(response.clone().body, {
        status: cacheStatus,
        statusText: cacheStatus === 200 ? "OK" : response.statusText,
        headers,
      });
      await this.cache.put(this.buildCacheRequest(key, cacheVersion), clone);
    } catch {
      // Cache write errors must never break streaming responses
    }
  }
}
